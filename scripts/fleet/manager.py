"""On-demand map lifecycle manager. Only operates on existing non-core containers."""
import datetime, fcntl, json, os, re, subprocess, time, urllib.request
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
from settings import STATE, GAME, CORE, CATALOG, require_owner, owned
BASE = STATE / 'manager'
SERVICES = {r['id']: r['service'] for r in CATALOG if r['id'] not in CORE}
NAMES = {i: 'dune-awakening-' + s + '-1' for (i, s) in SERVICES.items()}
METRICS = 'http://10.80.0.3:15692/metrics/detailed?family=queue_coarse_metrics&family=channel_queue_metrics&family=queue_consumer_count'
SQL = """WITH people AS (SELECT * FROM dune.encrypted_player_state),
saved AS (SELECT DISTINCT a.partition_id,a.map FROM people e JOIN dune.actors a
ON a.id IN (e.player_controller_id,e.player_pawn_id,e.player_state_id)),
session AS (SELECT count(*) FILTER(WHERE online_status IS DISTINCT FROM 'Offline') AS online,
 EXISTS (SELECT FROM people e WHERE online_status IS NULL OR online_status NOT IN ('Offline','Online')
 OR (online_status='Online' AND NOT EXISTS (SELECT FROM dune.farm_state x WHERE x.server_id=e.server_id
 AND x.ready AND x.alive AND x.connected_players>0))) AS unresolved FROM people)
SELECT p.partition_id,p.map,coalesce(f.ready AND f.alive AND NOT p.blocked AND p.map=f.map,false),
coalesce(f.connected_players,0),
unresolved OR EXISTS(SELECT FROM people WHERE server_id=p.server_id)
 OR EXISTS(SELECT FROM saved WHERE partition_id=p.partition_id OR map=p.map)
 OR EXISTS(SELECT FROM dune.travel_return_info WHERE map=p.map),
online,(SELECT coalesce(sum(connected_players),0) FROM dune.farm_state)
FROM dune.world_partition p CROSS JOIN session LEFT JOIN dune.farm_state f USING(server_id)
WHERE p.dimension_index=0;"""

def run(*args, timeout=8):
    return subprocess.check_output(['docker', *args], text=True, stderr=subprocess.DEVNULL, timeout=timeout).strip()

def log(i, msg):
    with (BASE / 'events.log').open('a') as out:
        print(datetime.datetime.now(datetime.timezone.utc).isoformat(), i, msg, file=out)

def write(file, data):
    tmp = BASE / (file + '.tmp')
    tmp.write_text(json.dumps(data, sort_keys=True))
    tmp.replace(BASE / file)

def read(file):
    if file == 'maps.json':
        return {str(r['id']): [r['name'], r['path']] for r in CATALOG}
    return json.loads((BASE / file).read_text())

def config():
    maps = read('maps.json')
    return {i: maps[str(i)][0] for i in SERVICES}

def farm(maps):
    result = run('exec', 'dune-awakening-postgres-1', 'sh', '-c', 'exec psql -XAt -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d dune_sb_1_4_0_0 -c "$1"', 'sh', SQL)
    rows = {}
    for line in result.splitlines():
        (num, name, ready, count, hold, online, total) = line.split('|')
        i = int(num)
        if i in maps and name == maps[i]:
            if i in rows:
                raise ValueError('duplicate partition')
            rows[i] = (ready == 't', int(count), hold != 'f', max(int(online), int(total)))
    return rows

def containers():
    text = run('inspect', '-f', '{{.Name}} {{.State.Status}} {{.Id}} {{.State.StartedAt}} {{index .Config.Labels "com.docker.compose.service"}}', *NAMES.values())
    byname = {name: i for (i, name) in NAMES.items()}
    rows = {}
    for line in text.splitlines():
        (name, status, cid, started, svc) = line.split()
        i = byname[name.lstrip('/')]
        if svc != SERVICES[i]:
            raise ValueError('unexpected service')
        rows[i] = (status, cid, started)
    return rows

def metrics(data, maps):
    travel = {m + '_travelAgency': i for (i, m) in maps.items()}
    part = {'travelAgency_' + m + str(i): i for (i, m) in maps.items()}
    counters = {i: {} for i in maps}
    pending = set()
    visible = set()
    for line in data.splitlines():
        if 'travelAgency' not in line:
            continue
        (metric, _, labels) = line.partition('{')
        q = re.search('\\bqueue="([^"]+)"', labels)
        if not q:
            continue
        queue = q[1]
        i = travel.get(queue, part.get(queue))
        if i is None:
            continue
        value = int(line.split()[-1])
        if metric == 'rabbitmq_detailed_queue_messages' and value:
            pending.add(i)
        if queue not in travel:
            continue
        if metric == 'rabbitmq_detailed_queue_consumers' and value > 0:
            visible.add(i)
        if metric in ('rabbitmq_detailed_channel_messages_delivered_total', 'rabbitmq_detailed_channel_messages_delivered_ack_total'):
            counters[i][line.rsplit(' ', 1)[0]] = value
    return (counters, pending, visible)

def broker(maps):
    with urllib.request.urlopen(METRICS, timeout=3) as r:
        return metrics(r.read().decode(), maps)

def increased(old, new):
    return any((n > old.get(key, 0) for (key, n) in new.items()))

class Overmap:
    path = GAME / 'data/server-saved/overmap/Logs/DuneSandbox_PIDX-2.log'
    station = {'089': 19, '152': 20, '024': 21, '195': 22, '136': 23}
    pattern = re.compile(b'LogTravelDestination: Log: BP_TravelRequestVolume_Overmap_C_\\d+: \\[[^\\]\\r\\n]+\\]: Initiating travel to \\[Overland_to_Ecolab(089|152|024|195|136)\\] dimension ', re.I)

    def __init__(self):
        self.pos = self.inode = 0
        self.tail = b''
        if self.path.exists():
            st = self.path.stat()
            (self.pos, self.inode) = (st.st_size, st.st_ino)

    def poll(self):
        with self.path.open('rb') as f:
            st = os.fstat(f.fileno())
            if st.st_ino != self.inode or st.st_size < self.pos:
                (self.pos, self.inode, self.tail) = (0, st.st_ino, b'')
            if st.st_size == self.pos:
                return set()
            f.seek(max(self.pos, st.st_size - 1048576))
            data = self.tail + f.read()
            self.pos = f.tell()
            (lines, _, self.tail) = data.rpartition(b'\n')
            self.tail = self.tail[-8192:]
            return {self.station[c.decode()] for c in self.pattern.findall(lines)}

def eligible(row, idle, manual):
    (ready, players, hold, online) = row
    return ready and players == 0 and (not hold) and (idle >= 900 or (manual and online == 0))

def action(i, identity, verb):
    if i not in SERVICES or (BASE / 'disabled').exists():
        return
    if containers()[i] != identity or not owned(identity[1]):
        return
    if verb == 'stop':
        run('stop', '-t', '90', identity[1], timeout=105)
    elif verb == 'start':
        run('start', identity[1], timeout=45)
    log(i, verb + ' returned')

def target_set():
    return set(SERVICES)
DASH = GAME / 'dashboard-data'
FIXED = {1: 'survival_1', 2: 'overmap', 3: 'arrakeen', 4: 'harko_village', 8: 'deep_desert_1'}

def requests(enabled):
    for marker in DASH.glob('fleet-request-*'):
        match = re.fullmatch('fleet-request-(wake|drain|hold)-(\\d+)', marker.name)
        if not match or int(match[2]) not in enabled:
            continue
        i = int(match[2])
        age = time.time() - marker.lstat().st_mtime
        marker.unlink()
        if age < 0 or age > 60:
            continue
        if match[1] == 'hold':
            (BASE / f'hold-{i}').touch()
        if match[1] == 'drain':
            (BASE / f'hold-{i}').unlink(missing_ok=True)
        action = 'drain' if match[1] == 'drain' else 'wake'
        (BASE / f'{action}-{i}').touch()
        log(i, 'dashboard ' + match[1])

def held(i):
    path = BASE / f'hold-{i}'
    return max(0, int(path.stat().st_mtime + 3600 - time.time())) if path.exists() else 0

def publish(enabled, report, rows):
    import tempfile
    maps = read('maps.json')
    data = {}
    for (i, svc) in {**FIXED, **SERVICES}.items():
        if i not in CORE and i not in enabled:
            continue
        row = rows.get(i, (False, 0, True, 0))
        info = {'state': 'ready' if row[0] else 'starting', 'players': row[1]} if i in CORE else report[i].copy()
        info.update(partition=i, map=maps[str(i)][0], managed=i not in CORE, held=held(i), online=row[3])
        data['dune-awakening-' + svc + '-1'] = info
    with tempfile.NamedTemporaryFile(dir=DASH, delete=False, mode='w') as out:
        json.dump({'updated': int(time.time()), 'maps': data}, out)
        os.fchmod(out.fileno(), 0o644)
    os.replace(out.name, DASH / 'fleet-status.json')

def main():
    require_owner()
    os.umask(0o077)
    lock = (BASE / 'lock').open('w')
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        return
    maps = config()
    source = Overmap()
    pool = ThreadPoolExecutor(max_workers=4)
    jobs = {}
    wake = set()
    retry = {}
    idle = {}
    prior = {}
    report = {}
    last = None
    cache = BASE / 'counts.json'
    if cache.exists() and time.time() - cache.stat().st_mtime < 120:
        last = {int(k): v for (k, v) in read('counts.json').items()}
    visible = set()
    pending = set()
    due = check = 0
    previous_error = None
    log(0, 'watching')
    while not (BASE / 'disabled').exists():
        try:
            now = time.monotonic()
            enabled = target_set()
            requests(enabled)
            for (i, (verb, future)) in list(jobs.items()):
                if future.done():
                    del jobs[i]
                    if future.exception():
                        log(i, verb + ' failed')
                        if verb == 'start':
                            wake.add(i)
                    check = 0
            try:
                hits = source.poll()
            except OSError:
                hits = set()
                idle.clear()
            if now >= due:
                (current, pending, visible) = broker(maps)
                if last is not None:
                    hits.update((i for i in maps if increased(last.get(i, {}), current[i])))
                if current != last:
                    write('counts.json', current)
                last = current
                due = now + 2
                hits.update(pending)
            for i in enabled:
                marker = BASE / ('wake-' + str(i))
                if marker.exists():
                    hits.add(i)
                    marker.unlink()
            for i in hits & enabled:
                if i not in wake:
                    log(i, 'demand')
                wake.add(i)
                idle.pop(i, None)
                (BASE / ('drain-' + str(i))).unlink(missing_ok=True)
                check = 0
            if now >= check:
                check = now + 4
                states = containers()
                rows = farm({int(k): v[0] for (k, v) in read('maps.json').items()})
                if set(rows) != set(SERVICES) | CORE:
                    raise ValueError('incomplete partition inventory')
                running = sum((1 for i in enabled if states[i][0] == 'running' and (not rows.get(i, (False,))[0])))
                running += sum((verb == 'start' and states[i][0] != 'running' for (i, (verb, f)) in jobs.items()))
                available = int(re.search('MemAvailable:\\s+(\\d+)', Path('/proc/meminfo').read_text())[1]) / 1048576
                candidates = []
                for i in sorted(enabled):
                    (status, cid, started) = states[i]
                    row = rows.get(i, (False, 0, True, 1))
                    (ready, count, hold, online) = row
                    marker = BASE / ('drain-' + str(i))
                    manual = marker.exists() and 0 <= time.time() - marker.stat().st_mtime < 90
                    state = status
                    if states[i] != prior.get(i) or i not in visible or i in pending or (not eligible(row, 900, False)):
                        idle.pop(i, None)
                    if i in jobs:
                        state = 'stopping' if jobs[i][0] == 'stop' else 'starting'
                    elif status in ('exited', 'created'):
                        state = 'sleeping'
                        marker.unlink(missing_ok=True)
                        if i in wake and now >= retry.get(i, 0):
                            reserve = 12 if i == 38 else 6 if i in (39, 40, 41) else 3
                            if running < 2 and available >= reserve + 3 and (i != 38 or not running):
                                running += 1
                                available -= reserve
                                jobs[i] = ('start', pool.submit(action, i, states[i], 'start'))
                                log(i, 'starting on demand')
                                state = 'starting'
                                retry[i] = now + 60
                                wake.discard(i)
                            else:
                                state = 'waiting for capacity'
                    elif status == 'running':
                        state = 'starting'
                        if ready:
                            wake.discard(i)
                            state = 'occupied' if count else 'protected' if hold or i in pending or i not in visible else 'idle'
                            if state == 'idle' and held(i):
                                idle.pop(i, None)
                                state = 'held'
                            if state == 'idle':
                                idle.setdefault(i, now)
                                if eligible(row, now - idle[i], manual) and now >= retry.get(i, 0):
                                    candidates.append((i, manual))
                        if manual and (not eligible(row, 0, True)):
                            marker.unlink(missing_ok=True)
                            log(i, 'initial drain refused')
                    if report.get(i, {}).get('state') != state:
                        log(i, state)
                    report[i] = dict(state=state, idle=int(now - idle.get(i, now)), queue=i in visible, players=count)
                prior = states
                publish(enabled, report, rows)
                write('status.json', dict(updated=int(time.time()), maps={i: report[i] for i in enabled}))
                if candidates and len(jobs) < 3:
                    time.sleep(1)
                    current_states = containers()
                    confirmed = farm(maps)
                    (counters, busy, seen) = broker(maps)
                    recent = source.poll()
                    wake.update(recent & enabled)
                    for (i, manual) in candidates[:3 - len(jobs)]:
                        if held(i) or i not in seen or i in busy or (i in wake) or (i not in target_set()) or (current_states[i] != states[i]) or increased(last[i], counters[i]) or (BASE / ('wake-' + str(i))).exists() or (not eligible(confirmed.get(i, (False, 0, True, 1)), now - idle[i], manual)):
                            idle.pop(i, None)
                            continue
                        (BASE / ('drain-' + str(i))).unlink(missing_ok=True)
                        log(i, 'empty rollout stop' if manual else '15 minute idle stop')
                        jobs[i] = ('stop', pool.submit(action, i, states[i], 'stop'))
                        retry.pop(i, None)
                        idle.pop(i, None)
                    check = 0
            previous_error = None
        except Exception as e:
            idle.clear()
            error = type(e).__name__
            if previous_error != error:
                log(0, 'check failed ' + error)
            previous_error = error
            time.sleep(2)
        time.sleep(0.35)
    pool.shutdown()
if __name__ == '__main__':
    main()
