"""Time peer diagnostics by UTC game stamps. No service or recovery actions."""
import datetime as dt
import os
import re
import stat
from collections import Counter

from peer_report import STAMP, PING, summarize
from settings import GAME, CATALOG


def native_path(local):
    service = next(r['service'] for r in CATALOG if r['id'] == local)
    return GAME / "data/server-saved" / service / "Logs" / f"DuneSandbox_PIDX-{local}.log"

LIMIT = 2 * 1024 * 1024
DIAGNOSTIC = ('has not responded ping', 'Missed Acks:', 'Got stray pong')


def tail(path):
    """Read only a bounded tail, excluding partial records. Re-open after rotation."""
    if not stat.S_ISREG(path.lstat().st_mode):
        raise OSError('not a regular log')
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), 'rb') as src:
        if not stat.S_ISREG(os.fstat(src.fileno()).st_mode):
            raise OSError('not a regular log')
        end = src.seek(0, 2)
        offset = max(0, end - LIMIT)
        src.seek(offset)
        raw = src.read(LIMIT)
        if offset:
            raw = raw.partition(b'\n')[2]
        if path.stat().st_ino != os.fstat(src.fileno()).st_ino:
            raise OSError('log rotated')
    return raw.rpartition(b'\n')[0].decode(errors='replace').splitlines(), bool(offset)


def timestamp(line):
    match = STAMP.search(line)
    if match:
        try:
            return dt.datetime.strptime(match[1], '%Y.%m.%d-%H.%M.%S:%f').replace(
                tzinfo=dt.timezone.utc).timestamp()
        except ValueError:
            pass
    return None


def window(path, docker, peers, local, since, now):
    """Merge by native message, preserving repeated lines in a single source."""
    counts = Counter()
    native = []
    try:
        native, clipped = tail(path)
        counts['tail_clipped'] = int(clipped)
    except OSError:
        counts['native_unavailable'] = 1
    merged = []
    unmatched = Counter()
    latest = {}
    wait_times = {}
    samples = {}
    for source, lines in [('file', native), ('docker', docker)]:
        for line in lines:
            if not any(marker in line for marker in DIAGNOSTIC):
                continue
            t = timestamp(line)
            if t is None or t > now + 1:
                counts['unverified_time'] += 1
                continue
            if source == 'docker':
                try:
                    stamp = line.split(' ', 1)[0]
                    if not stamp.endswith('Z'):
                        raise ValueError
                    delivery = dt.datetime.fromisoformat(stamp[:-1][:26] + '+00:00')
                    if delivery.tzinfo:
                        counts['max_delivery_lag_s'] = max(counts['max_delivery_lag_s'],
                                                           int(delivery.timestamp() - t))
                except ValueError:
                    pass
            if t < since:
                if source == 'docker':
                    counts['late_docker'] += 1
                continue
            if t > now:
                continue
            body = re.sub(r'\x1b\[[0-9;]*m', '', line[STAMP.search(line).start():]).strip()
            # Separate engine sinks can round the same record a millisecond apart.
            # Pair copies one-to-one, retaining repeated records from one source.
            ms = round(t * 1000)
            detail = body[STAMP.match(body).end():]
            if source == 'file':
                unmatched[ms, detail] += 1
            else:
                duplicate = next((k for k in (ms, ms-1, ms+1) if unmatched[k, detail]), None)
                if duplicate is not None:
                    unmatched[duplicate, detail] -= 1
                    continue
            merged.append(body)
            ping = PING.search(line)
            if source == 'file' and ping and ping[1] in peers and peers[ping[1]] != local:
                samples.setdefault(str(peers[ping[1]]), []).append((t, int(float(ping[2]))))
            if ping and float(ping[2]) >= 90:
                remote = str(peers.get(ping[1], 'unknown'))
                wait = int(float(ping[2]))
                if (wait, t) > wait_times.get(remote, (0, 0)):
                    wait_times[remote] = (wait, t)
                if remote != str(local):
                    key = f'{local}→{remote}'
                    latest[key] = max(latest.get(key, 0), t)
    summary = summarize(merged, peers, local)
    summary['clock'] = dict(counts)
    summary['routes'] = progress(samples, now)
    summary['wait_times'] = {k: stamp for k, (_, stamp) in wait_times.items()}
    return summary, latest


def transport(path, docker, peers, local, since, now):
    # Keep existing crash, overflow and refusal evidence independent of ping timing.
    result = summarize(docker, peers, local)
    timed, paths = window(path, docker, peers, local, since, now)
    for key in ('pings', 'self_pings', 'max_wait_s', 'stray', 'stray_from',
                'stray_near_ack', 'ack_events', 'largest_ack_gap', 'clock', 'wait_times', 'routes'):
        result[key] = timed[key]
    return result, paths


def ready_reports(lines, farm, now):
    """Require fresh, distinct application reports for the current owner. Return only partitions."""
    import json
    samples = {}
    for line in lines:
        _, marker, payload = line.partition('received server state message: ')
        if not marker:
            continue
        try:
            # This build truncates long JSON bodies after the complete status header.
            # Match the exact field order and delimiters before ignoring the body.
            header = re.match(
                r'^\{"reportTimestamp":(\d+),"partitionId":(\d+),"serverId":"([^"\\]{1,128})",'
                r'"ready":(true|false),', payload)
            if header:
                event = dict(reportTimestamp=int(header[1]), partitionId=int(header[2]),
                             serverId=header[3], ready=header[4] == 'true')
            else:
                event = json.loads(payload)
            i = event['partitionId']
            t = event['reportTimestamp']
            if type(i) is not int or type(t) is not int or not 0 <= now - t <= 90:
                continue
            owner = farm.get(i, {}).get('sid')
            if not owner or owner == '-' or event['serverId'] != owner:
                continue
            samples.setdefault(i, {})[t] = event['ready'] is True
        except (KeyError, TypeError, ValueError):
            continue
    return {i for i, reports in samples.items()
            if len(reports) >= 2 and now - max(reports) <= 45 and all(reports.values())}


def progress(samples, now):
    # Only native, identity-resolved messages can supply recovery evidence.
    routes = {}
    for peer, rows in samples.items():
        run = []
        for t, wait in sorted(set(rows)):
            if t > now:
                continue
            if run:
                gap = t - run[-1][0]
                delta = wait - run[-1][1]
                if not (20 <= gap <= 45 and delta > 0 and abs(delta-gap) <= 3):
                    run = []
            run.append((t, wait))
        if not run:
            continue
        t, wait = run[-1]
        if now - t <= 60:
            routes[peer] = dict(at=t, seconds=wait, samples=len(run), span=t-run[0][0])
    return routes


def growing(routes, minimum=0):
    return {k: r['seconds'] for k, r in routes.items()
            if r['samples'] >= 3 and r['seconds'] >= minimum}


def confirm(target, db, signals, core, now, minimum):
    # Re-open the native log after the safety delay. Never reuse stored votes.
    peers = {v['sid']: k for k, v in db.items() if v['sid'] != '-'}
    key = str(target)
    count = 0
    for i in core - {target}:
        prior = signals.get(i, {}).get('routes', {}).get(key)
        if not prior or prior['seconds'] < minimum or prior['samples'] < 3:
            continue
        fresh, _ = window(native_path(i), [], peers, i, now-600, now)
        r = fresh['routes'].get(key)
        if (r and r['span'] >= 295 and now-r['at'] <= 40
                and r['at'] >= prior['at'] and r['seconds'] >= prior['seconds']
                and r['seconds'] >= minimum + 290):
            count += 1
    return count


def describe(transport):
    labels = []
    for name, summary in transport.items():
        for peer, peak in summary.get('max_wait_s', {}).items():
            if not peer.isdigit() or peer == name.split()[-1] or peak < 90:
                continue
            current = summary.get('routes', {}).get(peer)
            value = str(current['seconds']) + 's' if current else 'no fresh warning'
            labels.append(f"{name.split()[-1]}→{peer} {value} (10m peak {peak}s)")
    return ' · Recent waits ' + ', '.join(labels) if labels else ''
