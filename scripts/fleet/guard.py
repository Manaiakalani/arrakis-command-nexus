"""On-demand partition telemetry and offline-only recovery. Never persist raw logs or IDs."""
import os, sys, json, re, fcntl, time, datetime, subprocess, tempfile
import urllib.request
from pathlib import Path
from settings import STATE, HERE, require_owner, owned
base = STATE
sys.path.append(str(HERE.parent))
import manager as m
import observe, map_recovery as fatal
from peer_report import vehicle_context
import peer_clock
import restart_safety
ops = STATE / 'ops'
root = base / 'recovery'
services = {**m.FIXED, **m.SERVICES}
names = {i: 'dune-awakening-' + s + '-1' for (i, s) in services.items()}
maps = {int(i): v[0] for (i, v) in m.read('maps.json').items()}

def save(path, obj):
    with tempfile.NamedTemporaryFile(dir=path.parent, mode='w', delete=False) as f:
        json.dump(obj, f)
    os.replace(f.name, path)

def query():
    sql = """SELECT p.partition_id,p.map,coalesce(p.server_id,'-'),p.blocked,
          coalesce(f.ready AND f.alive AND f.map=p.map,false),
          coalesce(f.game_port,0),coalesce(f.igw_port,0),
          coalesce(f.incoming_s2s_connections,0),coalesce(f.outgoing_s2s_connections,0)
          FROM dune.world_partition p LEFT JOIN dune.farm_state f USING(server_id)
          WHERE p.dimension_index=0"""
    lines = m.run('exec', 'dune-awakening-postgres-1', 'sh', '-c', 'exec psql -XAt -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d dune_sb_1_4_0_0 -c "$1"', 'sh', sql).splitlines()
    rows = {}
    for line in lines:
        (i, name, sid, b, r, g, p, a, z) = line.split('|')
        rows[int(i)] = dict(map=name, sid=sid, blocked=b != 'f', ready=r == 't', game=int(g), igw=int(p), incoming=int(a), outgoing=int(z))
    if len(lines) != len(services) or set(rows) != set(services):
        raise ValueError('catalog mismatch')
    return rows

def inspect():
    fmt = '{{.State.Status}}|{{.State.StartedAt}}|{{.Id}}|{{.HostConfig.NetworkMode}}|' + '{{range .Config.Env}}{{if or (eq (index (split . "=") 0) "PARTITION_MAP_NAME") (eq (index (split . "=") 0) "GAME_PORT")}}{{.}};{{end}}{{end}}'
    lines = m.run('inspect', '-f', fmt, *names.values()).splitlines()
    if len(lines) != len(services):
        raise ValueError('container inventory')
    out = {}
    for (i, line) in zip(names, lines):
        (status, start, cid, network, values) = line.split('|')
        env = dict((v.split('=', 1) for v in values.split(';') if v))
        out[i] = (status, start, cid, network, env['PARTITION_MAP_NAME'], int(env['GAME_PORT']))
    return out

def fatal_tail(cid, start):
    """Check only this container lifetime, including a crash during cooldown."""
    raw = subprocess.check_output(
        ['docker', 'logs', '--tail', '250', '--since', start, cid],
        timeout=5, stderr=subprocess.STDOUT, text=True, errors='replace')
    return fatal.failed(raw)


def fatal_target(data):
    if data['online'] or data['pending']:
        return None
    for i in (1, 8):
        if data['maps'][i]['state'] != 'crashed':
            continue
        if set(data['issues']) <= {f'fatal partition {i}', f'readiness {i}'}:
            return i
    return None


def retry_fatal(data, containers):
    """Reuse the fatal watchdog's restart limits, identity and unchanged-log checks."""
    i = fatal_target(data)
    if i is None:
        return
    with (root / 'lock').open('w') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return
        fresh, _, current = snapshot()
        if fatal_target(fresh) != i or current[i] != containers[i]:
            return
        if any(m.DASH.glob('fleet-request-*')) or any(m.BASE.glob('wake-*')):
            return
        if owned(names[i]):
            fatal.check(names[i])


def manager_fresh(fleet):
    # Publication may occur during the DB and container queries. Compare
    # against read time, retaining the snapshot start for all safety checks.
    return 0 <= int(time.time()) - fleet['updated'] < 30

def snapshot():
    now = int(time.time())
    db = query()
    farm = m.farm(maps)
    containers = inspect()
    (_, pending, visible) = m.broker(maps)
    active = m.target_set()
    fleet = json.loads((m.DASH / 'fleet-status.json').read_text())
    sockets = {int(l.split()[1].split(':')[1], 16) for l in Path('/proc/net/udp').read_text().splitlines()[1:]}
    ports = [p for row in containers.values() for p in (row[-1], row[-1] + 111)]
    issues = []
    if len(set(ports)) != 2 * len(services) or set(ports) != set(range(7777, 7811)) | set(range(7816, 7823)) | set(range(7888, 7922)) | set(range(7927, 7934)):
        issues.append('port catalog')
    if active != set(m.SERVICES) or not manager_fresh(fleet):
        issues.append('manager')
    status = {}
    for (i, d) in db.items():
        (st, start, cid, network, name, game) = containers[i]
        view = fleet['maps'].get(names[i], {})
        sleeping = st in ('exited', 'created') and i in active
        pair = {game, game + 111}
        if d['map'] != name or maps[i] != name or d['blocked'] or (network != 'host') or (view.get('partition') != i) or (view.get('managed') != (i in active)) or (i not in visible) or (i not in farm):
            issues.append('registration ' + str(i))
        if sleeping:
            if d['sid'] != '-' or pair & sockets or view.get('state') != 'sleeping':
                issues.append('sleep ' + str(i))
        elif st != 'running' or not d['ready'] or d['game'] != game or (d['igw'] != game + 111) or (not pair <= sockets):
            issues.append('readiness ' + str(i))
        status[i] = dict(map=name, state='sleeping' if sleeping else 'ready' if d['ready'] else 'unready', listener=i in visible, game=game, igw=game + 111, assigned=d['sid'] != '-', incoming=d['incoming'], outgoing=d['outgoing'])
        if i in m.CORE and st == 'running':
            try:
                if fatal_tail(cid, start):
                    status[i]['state'] = 'crashed'
                    issues.append(f'fatal partition {i}')
            except (OSError, subprocess.SubprocessError):
                issues.append(f'log check unavailable {i}')
    online = max((r[3] for r in farm.values()), default=-1)
    result = dict(time=now, maps=status, issues=issues, pending=sorted(pending), online=online, udp=observe.counters())
    restart_safety.annotate(result, m, maps, ops, farm)
    return (result, db, containers)

def parse(lines, db, i):
    ids = {d['sid']: k for (k, d) in db.items() if d['sid'] != '-'}
    ports = {d['igw']: k for (k, d) in db.items() if d['igw']}
    out = dict(pings={}, overflow=[], index=0, fatal=False, quad1076=False)
    for line in lines.splitlines():
        p = re.search('Server (\\S+) has not responded ping for ([0-9.]+)', line)
        if p:
            peer = str(ids.get(p[1], 'unknown'))
            out['pings'][peer] = max(out['pings'].get(peer, 0), int(float(p[2])))
        if 'NumOutRec 2047' in line:
            p = re.search('RemoteAddr: [\\d.]+:(\\d+),.*?Remote: ([^,]+), Local: ([^,]+),', line)
            if p:
                out['overflow'].append(dict(peer=ids.get(p[2], ports.get(int(p[1]), 'unknown')), same_id=p[2] == p[3] and p[2] not in ('NULL', ''), port=int(p[1])))
            else:
                out['overflow'].append(dict(peer='unknown'))
        if 'has no server index' in line or 'Quadtree entry for local server is invalid' in line:
            out['index'] += 1
        if 'DuneWorldPartitioner.cpp' in line and 'Line: 1076' in line:
            out['quad1076'] = True
        if 'Signal 11 caught.' in line or 'Fatal error:' in line or 'Unhandled Exception: SIGSEGV' in line:
            out['fatal'] = True
    return out

def evidence(data, db, containers, since):
    events = {}
    for (i, (state, start, cid, *_)) in containers.items():
        if state != 'running':
            continue
        raw = subprocess.check_output(['docker', 'logs', '--since', str(since), '--until', str(data['time']), cid], stderr=subprocess.STDOUT, timeout=7, text=True, errors='replace')
        events[i] = parse(raw, db, i)
        peers = {v['sid']: k for k, v in db.items() if v['sid'] != '-'}
        # Keep audit counters interval-based. Use a separate lookback for buffered warnings.
        events[i]['transport'], _ = peer_clock.transport(
            peer_clock.native_path(i), raw.splitlines(), peers, i, since, data['time'])
        events[i]['pings'] = events[i]['transport']['max_wait_s']
        if i in m.CORE:
            earlier, _ = peer_clock.window(peer_clock.native_path(i), raw.splitlines(), peers, i,
                                           data['time'] - 600, data['time'])
            routes = earlier['routes']
            events[i]['routes'] = routes
            events[i]['native_ok'] = not earlier['clock'].get('native_unavailable')
            events[i]['peak_wait_s'] = earlier['max_wait_s']
            events[i]['pings'] = peer_clock.growing(routes)
            if i == 1:
                events[i]['peer_window'] = dict(max_wait_s=events[i]['pings'],
                                                 wait_times={k: v['at'] for k,v in routes.items()})
        events[i]['audio_world_mismatch'] = raw.count('AudioSubsys->m_CurrentWorld == World')
        events[i]['character_layout_warnings'] = sum(
            'MutableCharacterUtilities.cpp' in line and 'Ensure condition failed' in line
            for line in raw.splitlines())
        events[i]['joins'] = raw.count('Join succeeded')
        if events[i]['fatal']:
            try:
                # Include pre-crash hits from the previous polling interval.
                lines = subprocess.check_output(
                    ['docker', 'logs', '--timestamps', '--since', str(int(since) - 10),
                     '--until', str(data['time']), cid], stderr=subprocess.STDOUT,
                    timeout=4, text=True, errors='replace')
                events[i]['vehicle_context'] = vehicle_context(lines.splitlines(), int(since))
            except (OSError, subprocess.SubprocessError, ValueError):
                events[i]['vehicle_context'] = None
    data['signals'] = events

def safe(d, i):
    return i in (1, 8) and d['online'] == 0 and (not d['pending']) and (set(d['issues']) <= {'readiness ' + str(i)}) and all((v['state'] == 'sleeping' for (k, v) in d['maps'].items() if k not in m.CORE)) and all((v['state'] == 'ready' for (k, v) in d['maps'].items() if k in m.CORE and k != i)) and all((v['listener'] for v in d['maps'].values()))

def reason(d, i, prior, uptime):
    if not safe(d, i) or uptime < 300:
        return ''
    signal = d['signals'][i]
    if signal['fatal']:
        return ''
    if signal['index'] and prior.get('index') and (signal['overflow'] or 0 <= d['time'] - prior.get('overflow_at', 0) <= 180):
        return 'repeated partition index loss with network errors'
    if d['maps'][i]['state'] == 'unready' and uptime >= 480 and (d['time'] - prior.get('unready_since', d['time']) >= 180):
        return 'sustained loss of readiness'
    return ''

PEER_LOSS = 'persistent core peer loss'
ACCUSE_WAIT = 1800       # unanswered-ping seconds that accuse a live core peer
ACCUSE_VOTES = 2         # accusers required before ping evidence selects a target
REPEAT_WINDOW = 6 * 3600 # a fingerprint matches a restart only within this window
GLOBAL_COOLDOWN = 900    # spacing between preventive restarts on different maps


def accusations(data):
    """Sustained unanswered-ping votes against live core peers."""
    votes = {}
    for i in m.CORE:
        for peer, wait in (data.get('signals', {}).get(i, {}).get('pings') or {}).items():
            if peer.isdigit() and int(peer) in m.CORE and int(peer) != i and wait >= ACCUSE_WAIT:
                votes[int(peer)] = votes.get(int(peer), 0) + 1
    return {peer: count for peer, count in votes.items() if count >= ACCUSE_VOTES}


def peer_context(data, containers):
    """Fleet conditions that allow peer-loss recovery at all."""
    if (data['issues'] or set(data['maps']) != set(names)
            or not safe(data, 1) or data['maps'][1]['state'] != 'ready'):
        return False
    for i in m.CORE:
        started = datetime.datetime.fromisoformat(containers[i][1].replace('Z', '+00:00'))
        if data['time'] - started.timestamp() < 600:
            return False
        row = data['maps'][i]
        if any(type(n) is not int or n < 0 for n in (row['incoming'], row['outgoing'])):
            return False
    return True


def peer_losses(data):
    """Count missing core links per map."""
    losses = {}
    for i in m.CORE:
        row = data['maps'][i]
        missing = sum(max(0, len(m.CORE) - 1 - n) for n in (row['incoming'], row['outgoing']))
        if missing:
            losses[i] = missing
    return losses


def peer_window(data, losses, i):
    # Only extend a single map's small deficit. Losing two peers in either
    # direction, or seeing a deficit elsewhere, keeps the standard response.
    row = data['maps'][i]
    if len(losses) == 1 and min(row['incoming'], row['outgoing']) >= len(m.CORE) - 2:
        return 900
    return 300


def peer_due(data, losses, votes, i, since):
    """Evidence must persist a full window before any map becomes a target."""
    if i not in losses and i not in votes:
        return False
    return data['time'] - since.get(str(i), data['time']) >= peer_window(data, losses, i)


def peer_evidence(i, losses, votes):
    if i in losses:
        return 'both' if i in votes else 'links'
    return 'pings' if i in votes else None


def peer_candidate(data, containers, old, new):
    """Prefer the map accused by sustained ping waits, then the largest deficit."""
    if not peer_context(data, containers):
        new['peer_since'] = {}
        new['peer_evidence'] = {}
        return None
    losses = peer_losses(data)
    votes = accusations(data)
    pool = sorted(set(losses) | set(votes))
    previous = old.get('peer_since', {}) if 0 < data['time'] - old.get('time', 0) <= 90 else {}
    # A link deficit must not inherit the elapsed time of a ping-only warning
    # or vice versa. Legacy timer records lack this information, so reset once.
    kinds = new['peer_evidence'] = {str(i): peer_evidence(i, losses, votes) for i in pool}
    since = new['peer_since'] = {
        key: previous[key] if key in previous and old.get('peer_evidence', {}).get(key) == kind
        else data['time'] for key, kind in kinds.items()
    }
    eligible = [i for i in pool if peer_due(data, losses, votes, i, since)]
    return min(eligible, key=lambda i: (-votes.get(i, 0), -losses.get(i, 0), i), default=None)


def peer_fingerprint(losses, votes):
    """Identity of a peer-loss incident, recorded across a preventive restart."""
    return dict(losses={str(i): losses[i] for i in sorted(losses)}, accused=sorted(votes))


def peer_repeat(old, fingerprint, now):
    """True when the same incident persisted after a preventive restart."""
    prior = old.get('peer_fingerprint', {})
    return (0 < now - prior.get('time', 0) <= REPEAT_WINDOW
            and prior.get('losses') == fingerprint['losses']
            and prior.get('accused') == fingerprint['accused'])


def peer_decision(data, containers, old, new):
    """Select a peer-loss target; a repeated fingerprint alarms without restarting."""
    target = peer_candidate(data, containers, old, new)
    if target is None:
        return None
    fingerprint = peer_fingerprint(peer_losses(data), accusations(data))
    if peer_repeat(old, fingerprint, data['time']):
        return (target, PEER_LOSS + ' unchanged after preventive restart', None)
    return (target, PEER_LOSS, dict(votes=accusations(data), fingerprint=fingerprint))


def travel_queues_idle():
    """Require listener and depth evidence from the same broker scrape."""
    try:
        with urllib.request.urlopen(m.METRICS, timeout=3) as response:
            text = response.read().decode()
        _, pending, visible = m.metrics(text, maps)
    except (OSError, ValueError, IndexError):
        return False
    if pending or visible != set(maps):
        return False
    # Delivery queues are transient even on running maps. Any metric naming
    # one makes its depth mandatory, regardless of the order of the series.
    required = {name + '_travelAgency' for name in maps.values()}
    empty = set()
    for line in text.splitlines():
        if 'travelAgency' not in line or line.startswith('#'):
            continue
        match = re.search(r'\bqueue="([^"]+)"', line)
        if not match:
            continue
        queue = match[1]
        if queue.startswith('travelAgency_'):
            required.add(queue)
        if queue in required and line.startswith('rabbitmq_detailed_queue_messages{'):
            if line.split()[-1] != '0':
                return False
            empty.add(queue)
    return required <= empty


def preventive_blocker(name, snapshot_time):
    if any(m.DASH.glob('fleet-request-*')) or any(m.BASE.glob('wake-*')):
        return 'travel requested'
    if (ops / 'guard.pause').exists() or (root / (name + '.hold')).exists():
        return 'paused'
    if not 0 <= time.time() - snapshot_time <= 5:
        return 'stale'
    return None


def recover(i, container, why, peer=None):
    name = names[i]
    with (root / 'lock').open('w') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        path = root / (name + '.json')
        now = time.time()
        recent = [t for t in json.loads(path.read_text()) if now - t < 3600] if path.exists() else []
        marker = root / 'preventive.last'
        if recent or (marker.exists() and now - marker.stat().st_mtime < GLOBAL_COOLDOWN):
            return 'cooldown'
        time.sleep(5)
        (fresh, db, cs) = snapshot()
        if why == PEER_LOSS:
            observed = json.loads((ops / 'guard-state.json').read_text())
            votes = peer['votes'] if peer else {}
            if i in votes:
                signals = peer.get('signals', {})
                if peer_clock.confirm(i, db, signals, set(m.CORE), time.time(), ACCUSE_WAIT) < ACCUSE_VOTES:
                    return 'ping evidence expired'
            if (cs[i] != container or not 0 <= fresh['time'] - observed['time'] <= 90
                    or not peer_context(fresh, cs)):
                return 'recheck refused'
            losses = peer_losses(fresh)
            if (peer_evidence(i, losses, votes) != observed.get('peer_evidence', {}).get(str(i))
                    or not peer_due(fresh, losses, votes, i, observed.get('peer_since', {}))):
                return 'recheck refused'
        elif not safe(fresh, i) or cs[i] != container:
            return 'recheck refused'
        if why.startswith('sustained') and db[i]['ready']:
            return 'ready again'
        if why.startswith('repeated'):
            raw = subprocess.check_output(['docker', 'logs', '--since', '40s', container[2]], stderr=subprocess.STDOUT, timeout=4, text=True, errors='replace')
            latest = parse(raw, db, i)
            if latest['fatal'] or not latest['index']:
                return 'no current index loss'
        blocked = preventive_blocker(name, fresh['time'])
        if blocked:
            return blocked
        if m.run('inspect', '-f', '{{.State.StartedAt}}', container[2]) != container[1]:
            return 'changed'
        if not owned(container[2]):
            return 'wrong owner'
        if not travel_queues_idle():
            return 'queue'
        farm = m.farm(maps)
        if restart_safety.sample(m, maps, ops, farm) != (0, 'clear'):
            return 'session'
        blocked = preventive_blocker(name, fresh['time'])
        if blocked:
            return blocked
        if not restart_safety.allowed(m, ops):
            return 'occupancy or travel hold'
        marker.touch()
        save(path, [time.time()])
        if why == PEER_LOSS and peer and peer.get('fingerprint'):
            # Remember the incident shape so a restart that changes nothing
            # alarms instead of restarting again.
            state = json.loads((ops / 'guard-state.json').read_text())
            state['peer_fingerprint'] = dict(peer['fingerprint'], time=int(time.time()))
            save(ops / 'guard-state.json', state)
        fatal.event(name, 'preventive recovery ' + why)
        # A wake request or a stale observation during bookkeeping must still
        # prevent the restart. Keep the cooldown reservation in that rare case.
        blocked = preventive_blocker(name, fresh['time'])
        if blocked:
            fatal.event(name, 'preventive recovery cancelled: ' + blocked)
            return blocked
        if not restart_safety.allowed(m, ops):
            fatal.event(name, 'preventive recovery cancelled: occupancy or travel')
            return 'occupancy or travel hold'
        m.run('restart', '-t', '90', container[2], timeout=120)
        fatal.event(name, 'preventive restart returned')
        return 'restart returned'

def tick(apply):
    state = ops / 'guard-state.json'
    old = json.loads(state.read_text()) if state.exists() else {}
    (d, db, cs) = snapshot()
    now = d['time']
    contiguous = 0 < now - old.get('time', 0) <= 90
    evidence(d, db, cs, old['time'] if contiguous else now - 60)
    new = {'time': now}
    fingerprint = old.get('peer_fingerprint')
    if fingerprint and 0 < now - fingerprint.get('time', 0) <= REPEAT_WINDOW:
        # Keep the restart fingerprint across ticks so a repeat can latch.
        new['peer_fingerprint'] = fingerprint
    candidates = []
    for i in (1, 8):
        start = cs[i][1]
        last = old.get(str(i), {})
        if not contiguous or last.get('start') != start:
            last = {}
        if i not in d['signals']:
            new[str(i)] = dict(start=start, index=0, overflow_at=0)
            continue
        uptime = now - datetime.datetime.fromisoformat(start.replace('Z', '+00:00')).timestamp()
        why = reason(d, i, last, uptime)
        if why:
            candidates.append((i, why))
        new[str(i)] = dict(start=start, index=d['signals'][i]['index'], overflow_at=now if d['signals'][i]['overflow'] else last.get('overflow_at', 0))
        if not db[i]['ready']:
            new[str(i)]['unready_since'] = last.get('unready_since', now)
    peer = peer_decision(d, cs, old, new)
    if peer is not None and not candidates:
        candidates.append((peer[0], peer[1]))
    d['candidates'] = candidates
    try:
        import advisory
        new['advisory'] = advisory.monitor(d, {i: cs[i][1] for i in m.CORE},
                                           old.get('advisory', {}), set(m.CORE))
        d['advisory'] = new['advisory']
    except Exception as error:
        # Diagnostics must never interrupt existing recovery checks.
        print(now, 'advisory unavailable', type(error).__name__, flush=True)
    save(ops / 'fleet-audit.json', d)
    history = ops / 'partition-history.jsonl'
    if history.exists() and history.stat().st_size > 32 * 1024 ** 2:
        history.replace(ops / 'partition-history.previous')
    with history.open('a') as f:
        print(json.dumps(d, separators=(',', ':')), file=f)
    save(state, new)
    if apply and fatal_target(d) is not None:
        retry_fatal(d, cs)
        return d
    if len(candidates) == 1 and apply and not (peer is not None and peer[2] is None):
        (i, why) = candidates[0]
        context = dict(peer[2], signals=d['signals']) if peer is not None and why == PEER_LOSS else None
        print(now, i, why, recover(i, cs[i], why, context), flush=True)
    return d
if __name__ == '__main__':
    require_owner()
    os.umask(0o077)
    if '--audit' in sys.argv:
        (d, _, _) = snapshot()
        print('catalog', len(d['maps']), 'listening', sum((v['listener'] for v in d['maps'].values())), 'sleeping', sum((v['state'] == 'sleeping' for v in d['maps'].values())), 'issues', d['issues'], 'online', d['online'])
        sys.exit(bool(d['issues']))
    with (ops / 'guard.lock').open('w') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            sys.exit()
        for n in range(3 if '--apply' in sys.argv else 1):
            start = time.monotonic()
            try:
                d = tick('--apply' in sys.argv)
                if '--apply' not in sys.argv:
                    print(d['issues'], d['candidates'])
            except Exception as error:
                print(int(time.time()), type(error).__name__, flush=True)
                if '--apply' not in sys.argv:
                    raise
            if n < 2 and '--apply' in sys.argv:
                time.sleep(max(0, 20 - time.monotonic() + start))
