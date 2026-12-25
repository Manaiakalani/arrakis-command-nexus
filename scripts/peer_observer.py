"""Passive six-core observer. Never writes to the game, guard or sampler."""
import argparse
import json
import os
import re
import subprocess
import tempfile
import time
from collections import deque
from pathlib import Path

if __package__:
    from .map_performance import MAPS, MapHealth, cadence
else:
    from map_performance import MAPS, MapHealth, cadence

PARTITIONS = {1: MAPS[0], 2: MAPS[1], 3: MAPS[3], 4: MAPS[4], 8: MAPS[2], 38: MAPS[41]}
PRESENCE = """
SELECT (SELECT sum(connected_players) FROM dune.farm_state
        JOIN dune.active_server_ids USING(server_id) WHERE alive),
       (SELECT count(*) FROM dune.player_state WHERE online_status='Online'),
       count(*) FILTER (WHERE online_status='Online' AND character_state='Deleted'),
       count(*) FILTER (WHERE online_status IS DISTINCT FROM 'Offline')
FROM dune.encrypted_player_state
"""
ERRORS = (OSError, ValueError, KeyError, AttributeError, TypeError, RuntimeError, subprocess.SubprocessError)


def presence():
    result = subprocess.check_output([
        'docker', 'exec', 'dune-awakening-postgres-1', 'sh', '-c',
        'export PGOPTIONS="-c default_transaction_read_only=on -c statement_timeout=2000"; '
        'exec psql -XAt -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d dune_sb_1_4_0_0 -c "$1"',
        'sh', PRESENCE], text=True, timeout=5)
    connected, active, deleted, unresolved = map(int, result.strip().split('|'))
    return dict(connected=connected, active=active, deleted=deleted, unresolved=unresolved)


def verification(audit, now):
    if not isinstance(audit, dict):
        return None
    if not 0 <= now - audit['time'] <= 65:
        return None
    a = audit['advisory']
    if not 0 <= now - a['time'] <= 65:
        return None
    checks = []
    for entry in [a.get('verification'), *a.get('overlapping', [])]:
        if entry:
            checks.append(dict(maps=[PARTITIONS[int(i)] for i in entry['maps']],
                               start=int(entry['start']), status=entry['status'],
                               outcome=entry.get('ten_minute')))
    return dict(at=audit['time'], pending=len(audit['pending']), full=a['full'],
                checks=checks[:6])


def sockets(command):
    raw = subprocess.check_output([*command, 'ss', '-unap'], text=True, timeout=4)
    return {int(p): int(pid) for p, pid in re.findall(
        r':(\d+)\s+\S+\s+users:\(\("DuneSandboxServ",pid=(\d+)', raw)}


def sample(command, target, health):
    ports = sockets(command)
    expression = 'ip and udp and (' + ' or '.join(f'src port {target+i}' for i in MAPS) + ')'
    capture = subprocess.run([*command, 'timeout', '-s', 'INT', '10', 'tcpdump',
                              '-p', '-i', 'lo', '-nn', '-q', '-tt', '-K', '-s', '42', expression],
                             text=True, capture_output=True, timeout=15)
    if capture.returncode != 124 or re.search(r'^[1-9]\d* packets dropped', capture.stderr, re.M):
        raise RuntimeError('capture unavailable')
    after = sockets(command)
    stable = {p: pid for p, pid in ports.items() if after.get(p) == pid}
    for offset, name in MAPS.items():
        health.observe(name, stable.get(target + offset), b'', 0)
    sizes = {}
    active = {i: name for i, name in MAPS.items() if target + i in stable}
    _, rates = cadence(capture.stdout.splitlines(), stable, target, None, active, sizes=sizes)
    now = int(time.time())
    rows = [(a, b, n, round(total/n, 1)) for (a, b), (n, total) in sorted(sizes.items())
            if (a, b) in rates]
    return dict(at=now, routes=rows, watch=health.size_watch(rows, now))


def publish(path, data):
    # A failed or interrupted write must not replace the last complete snapshot.
    with tempfile.NamedTemporaryFile(dir=path.parent, mode='w', delete=False) as stream:
        try:
            json.dump(data, stream, allow_nan=False)
            stream.flush()
            os.fchmod(stream.fileno(), 0o644)
            os.replace(stream.name, path)
        finally:
            Path(stream.name).unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--audit', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--port', type=int, default=7888)
    parser.add_argument('--container', default='dune-map-performance')
    parser.add_argument('--once', action='store_true')
    args = parser.parse_args()
    health = MapHealth()
    history = deque(maxlen=360)
    while args.once or not args.output.with_suffix('.disabled').exists():
        try:
            data = sample(['docker', 'exec', args.container], args.port, health)
            try:
                data['fleet'] = verification(json.loads(args.audit.read_text()), data['at'])
            except ERRORS:
                data['fleet'] = None
            try:
                data['presence'] = presence()
            except ERRORS:
                data['presence'] = None
            publish(args.output, data)
            history.append({key: data[key] for key in ('at', 'routes', 'watch')})
            publish(args.output.with_suffix('.history.json'), list(history))
            if args.once:
                return
        except ERRORS as exc:
            if args.once:
                raise SystemExit(type(exc).__name__) from None
            health = MapHealth()
            time.sleep(10)


if __name__ == '__main__':
    main()
