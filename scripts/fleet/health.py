"""Watch Dune logs and publish aggregate status without forwarding raw logs or player data."""
import os, datetime as dt, fcntl, json, subprocess as sp, re, time, sqlite3, urllib.request, tempfile, shutil
from pathlib import Path
import sys
sys.path.append(str(Path(__file__).resolve().parent.parent))
import peer_health
from peer_report import peer_counts
import peer_clock
from backup import game, root, ops, inventory, check_mount
dashboard = game / 'dashboard-data'
now = int(time.time())

def load(path):
    try:
        return json.loads(path.read_text())
    except (ValueError, OSError):
        return {}

def publish(name, data):
    with tempfile.NamedTemporaryFile(mode='w', dir=dashboard, delete=False) as f:
        json.dump(data, f)
        os.fchmod(f.fileno(), 0o644)
    os.replace(f.name, dashboard / name)

def hook():
    if not (ops / 'discord.enabled').is_file() or not (dashboard / 'dashboard.db').is_file():
        return None
    with sqlite3.connect('file:' + str(dashboard / 'dashboard.db') + '?mode=ro', uri=True) as db:
        rows = db.execute('select url,enabled,notify_system from discord_webhooks').fetchall()
    if len(rows) == 1:
        (url, on, system) = rows[0]
        if on and system and re.fullmatch('https://discord\\.com/api/webhooks/\\d+/[\\w.-]+', url):
            return url
    return None

def notify(url, message):
    req = urllib.request.Request(url, data=json.dumps(dict(content=message[:1800], allowed_mentions={'parse': []})).encode(), headers={'Content-Type': 'application/json', 'User-Agent': 'Dune fleet-operations/1'})
    with urllib.request.urlopen(req, timeout=7) as r:
        if r.status not in (200, 204):
            raise RuntimeError()

def main():
    with (ops / 'health.lock').open('w') as f:
        fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
        run()

def run():
    old = load(ops / 'health.json')
    alarms = set()
    catalog = load(ops / 'catalog.json')
    if now - catalog.get('time', 0) > 27 * 3600:
        alarms.add('Full map preset check overdue')
    elif catalog.get('absentFromDeployment'):
        alarms.add(str(catalog['configured']) + '/' + str(catalog['fullPreset']) + ' preset maps configured. Offline ' + ', '.join(catalog['absentFromDeployment']))
    if catalog.get('missingLevelNames'):
        alarms.add('Missing map level names in server package')
    audit = load(ops / 'fleet-audit.json')
    if now - audit.get('time', 0) > 100:
        alarms.add('Partition diagnostics delayed')
    else:
        for problem in audit.get('issues', []):
            if not problem.startswith('readiness '):
                alarms.add('Map audit ' + problem)
        for (i, issue) in audit.get('candidates', []):
            alarms.add('Partition ' + str(i) + ' recovery candidate ' + issue)
    if (ops / 'guard.pause').exists():
        alarms.add('Preventive recovery paused')
    cpu = list(map(int, open('/proc/stat').readline().split()[1:9]))
    prev = old.get('cpu', cpu)
    total = sum(cpu) - sum(prev)
    busy = 100 * (1 - (cpu[3] - prev[3] + cpu[4] - prev[4]) / total) if total > 0 else 0
    high = old.get('high', 0) + 1 if busy >= 90 else 0
    if high >= 5:
        alarms.add('CPU over 90% for five samples')
    stalled = {}
    heartbeats = None
    recovery_events = []
    fleet = load(dashboard / 'fleet-status.json')
    if now - fleet.get('updated', 0) > 40:
        alarms.add('Map manager heartbeat late')
    rows = fleet.get('maps', {})
    if len(rows) != 41:
        alarms.add('Map inventory incomplete')
    udp = [s.split()[1:] for s in open('/proc/net/snmp') if s.startswith('Udp:')]
    drops = int(dict(zip(*udp))['RcvbufErrors'])
    if drops > old.get('drops', drops):
        alarms.add('Host UDP receive errors increased')
    if int(re.search('MemAvailable:\\s+(\\d+)', open('/proc/meminfo').read())[1]) < 4194304:
        alarms.add('Under 4 GiB available RAM')
    if shutil.disk_usage(game).free < 30 * 1024 ** 3:
        alarms.add('Under 30 GiB SSD free')
    last = 'Unavailable'
    try:
        check_mount()
        for (scope, age) in [('db', 3), ('daily', 27), ('weekly', 174)]:
            series = inventory(scope)
            if not series or now - series[-1].stat().st_mtime > age * 3600:
                alarms.add('Overdue ' + scope + ' backup')
            elif scope == 'db':
                last = series[-1].name
        if shutil.disk_usage(root).free < 40 * 1024 ** 3:
            alarms.add('Low HDD capacity')
    except Exception:
        alarms.add('Backup HDD unavailable')
    if any(ops.glob('*.failed')):
        alarms.add('Backup or replication failed')
    if (ops / 'remote.json').exists() and (not (ops / 'remote.ok').exists() or now - (ops / 'remote.ok').stat().st_mtime > 28 * 3600):
        alarms.add('Off-machine backup overdue')
    since = str(max(now - 180, old.get('checked', now - 65) - 2))
    recent = peer_health.retain(old.get('pingPaths', {}), now) if old.get('nativeClock') else {}
    expected, short, resolved = 0, [], False
    extra = []
    peers = {}
    ping_waits = {}
    try:
        from guard import query
        farm = query()
        peers = {v['sid']: i for i, v in farm.items() if v['sid'] != '-'}
        expected, short, extra = peer_counts(farm)
        resolved = True
        for i in short:
            v = farm[i]
            alarms.add(f"Partition {i} below {expected} remote peers ({v['incoming']} in, {v['outgoing']} out)")
    except Exception:
        alarms.add('Peer identity lookup unavailable')
    live = {str(i) for i in peers.values()}

    transport = {}
    latest = old.get('lastCrash', '')
    last_epoch = old.get('lastEpoch', 0)
    for (name, v) in rows.items():
        if not re.fullmatch('dune-awakening-[a-z0-9_]+-1', name):
            continue
        local = int(v['partition'])
        n = 'Partition ' + str(local)
        if v['managed'] and (not v.get('queue')):
            alarms.add(n + ' queue unavailable')
        if v['state'] == 'sleeping':
            continue
        if not v['managed'] and v['state'] != 'ready':
            alarms.add(n + ' core map not ready')
        try:
            logs = sp.check_output(['docker', 'logs', '--timestamps', '--since', since, name], stderr=sp.STDOUT, timeout=4).decode(errors='replace')
        except Exception:
            alarms.add(n + ' Docker log unavailable')
            logs = ''
        stalled[n] = now if logs.strip() else old.get('lastTraffic', {}).get(n, now)
        confirmed = (resolved and farm.get(local, {}).get('ready') and v['state'] in ('ready', 'idle', 'held')
                     and local not in short and local not in extra and expected > 0
                     and 0 <= now - fleet.get('updated', 0) <= 40
                     and 0 <= now - audit.get('time', 0) <= 100 and not audit.get('issues'))
        if now - stalled[n] >= 600 and confirmed and heartbeats is None:
            try:
                # Director messages may include secrets. Never log them or exceptions.
                reports = sp.check_output(
                    ['docker', 'logs', '--since', '90s', '--tail', '600', 'dune-awakening-director-1'],
                    stderr=sp.STDOUT, timeout=4).decode(errors='replace')
                heartbeats = peer_clock.ready_reports(reports.splitlines(), farm, now)
                del reports
            except (OSError, sp.SubprocessError):
                heartbeats = set()
        if now - stalled[n] >= 600 and not (confirmed and local in heartbeats):
            alarms.add(n + ' no logs for ten minutes, inspect readiness')
        if 'NumOutRec 2047' in logs:
            alarms.add(n + ' reliable channel overflow')
        if 'has no server index' in logs or 'Quadtree entry for local server is invalid' in logs:
            alarms.add(n + ' partition index missing')
        summary, paths = peer_clock.transport(peer_clock.native_path(local), logs.splitlines(),
                                               peers, local, now - peer_health.WINDOW, now)
        transport[n] = summary
        if resolved and summary['max_wait_s']:
            ping_waits[local] = peer_clock.growing(summary['routes'])
        if summary['clock'].get('native_unavailable'):
            alarms.add(n + ' native peer log unavailable, using timestamped Docker events')
        if summary['clock'].get('unverified_time'):
            alarms.add(n + ' peer event time unverified')
        if summary.get('self_overflows'):
            alarms.add(n + ' overflow on self-connection')
        for path, stamp in paths.items():
            recent[path] = max(recent.get(path, 0), stamp)
        if re.search('SIGSEGV|Signal 11 caught|Fatal error|Critical error:', logs):
            alarms.add(n + ' crash signature')
            last_epoch = now
            latest = n + dt.datetime.now(dt.timezone.utc).strftime(' at %H:%M UTC')
    if ping_waits:
        wait_alarms, sustained_waits = peer_health.sustained(ping_waits, live, old.get('sustainedWaits', {}), now)
        alarms |= wait_alarms
    else:
        sustained_waits = {}
    recovery = ops.parent / 'recovery/events.log'
    if recovery.exists():
        for line in recovery.read_text().splitlines()[-25:]:
            fields = line.split()
            if len(fields) < 4 or not re.fullmatch('dune-awakening-[a-z0-9_]+-1', fields[1]):
                continue
            when = dt.datetime.fromisoformat(fields[0])
            if 'confirmed crash' in line and when.timestamp() > last_epoch:
                last_epoch = when.timestamp()
                latest = fields[1][15:-2] + ' ' + when.strftime('%d %b %H:%M UTC')
            if when.timestamp() >= int(since) and 'rate limited' in line:
                alarms.add('Crash recovery rate limit reached')
            if when.timestamp() > old.get('checked', now) and 'restart returned' in line:
                recovery_events.append(fields[1][15:-2] + ' recovery restart completed. Check readiness.')
    if load(dashboard / 'update_check_state.json').get('update_available'):
        alarms.add('Steam server update available for review')
    net = str(int(open('/proc/sys/net/core/rmem_max').read()) // 1048576) + ' MiB ceiling · ' + str(max(0, drops - old.get('drops', drops))) + ' new UDP errors'
    ack = sum((v['ack_events'] for v in transport.values()))
    stray = sum((v['stray'] for v in transport.values()))
    lag = max((v['clock'].get('max_delivery_lag_s', 0) for v in transport.values()), default=0)
    net += f' · Last 10 min: {ack} ACK gaps and {stray} stray replies'
    if lag:
        net += f' · Docker delivery lag up to {lag}s'
    self_count = sum(v['self_pings'] for v in transport.values())
    net += f' · {self_count} self-ping warnings'
    if extra:
        net += ' · Above remote peer count: ' + ', '.join(map(str, extra))
    if recent:
        notice = peer_health.notice(recent, short, extra, expected, resolved)
        # Full link counts with a quiet ping path are advisory, not an alarm:
        # they flap every few minutes on a healthy fleet and drown real issues.
        # Sustained waits toward live peers are alarmed separately instead.
        if not (resolved and expected and not short and not extra):
            alarms.add(notice)
        net += peer_clock.describe(transport)
    today = dt.datetime.now(dt.timezone.utc).date().isoformat()
    url = hook()
    mode = 'Discord enabled' if url else 'Local only'
    diff = alarms - set(old.get('alarms', []))
    cleared = set(old.get('alarms', [])) - alarms
    report = old.get('report')
    if url and (diff or cleared or recovery_events or (report != today)):
        msg = ['Dune fleet · ' + today + ' UTC']
        msg.extend(recovery_events)
        if diff:
            msg.append('Attention — ' + ', '.join(sorted(diff)))
        if cleared:
            msg.append('No longer detected — ' + ', '.join(sorted(cleared)))
        if report != today:
            msg.append('Daily status · ' + str(len(alarms)) + ' notices · ' + last + ' · ' + net)
        try:
            notify(url, '\n'.join(msg))
            report = today
        except Exception:
            mode = 'Discord delivery failed'
    if diff or cleared:
        print(today, now, 'new', sorted(diff), 'cleared', sorted(cleared), flush=True)
    try:
        from advisory import display
        local, net = display(audit.get('advisory', {}), now, net)
    except Exception:
        local = {'Fleet advisory unavailable'}
    state = dict(nativeClock=True, advisories=sorted(local), pingPaths=recent, sustainedWaits=sustained_waits, transport=transport, cpu=cpu, high=high, lastTraffic=stalled, lastEpoch=last_epoch, drops=drops, alarms=sorted(alarms), checked=now, report=report, lastCrash=latest)
    (ops / 'health.json').write_text(json.dumps(state))
    if (ops / 'remote.ok').exists():
        last += ' · Remote copy verified ' + dt.datetime.fromtimestamp((ops / 'remote.ok').stat().st_mtime, dt.timezone.utc).strftime('%d %b %H:%M UTC')
    publish('fleet-health.json', dict(lastBackup=last, lastRestore=(ops / 'restore.ok').read_text().strip() if (ops / 'restore.ok').exists() else 'Pending', lastCrash=latest, network=net, alert=mode, warning=' · '.join(sorted(alarms | local)), checked=now))
if __name__ == '__main__':
    main()
