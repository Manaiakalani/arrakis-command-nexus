"""Read-only occupancy checks for automatic restarts. No player identifiers leave SQL."""
import datetime as dt
import json
import re
import time
import urllib.request


SQL = """
WITH people AS (SELECT * FROM dune.encrypted_player_state),
replaced AS (
 SELECT e.id FROM people e
 WHERE e.online_status='Online' AND e.character_state='Deleted'
 AND e.server_id IS NULL AND e.previous_server_partition_id IS NULL
 AND e.return_dimension_index IS NULL AND e.pending_respawn_location_id IS NULL
 AND e.last_avatar_activity IS NULL AND e.reconnect_grace_period_end IS NULL
 AND e.logoff_persistence_end_time IS NULL
 AND e.last_character_state_change < now() - interval '15 minutes'
 AND abs(extract(epoch FROM e.last_login_time-e.last_character_state_change)) <= 5
 AND (SELECT count(*) FROM dune.account_removal_log r WHERE r.account_id=e.account_id
      AND r.reason='new char in fls'
      AND abs(extract(epoch FROM r.event_time-e.last_character_state_change))<=5)=1
 AND (SELECT count(*) FROM people c WHERE c.account_id=e.account_id
      AND c.character_state='Active' AND c.online_status='Offline'
      AND c.last_character_state_change>=e.last_character_state_change)=1
 AND (SELECT count(*) FROM dune.actors a
      WHERE a.id IN (e.player_controller_id,e.player_pawn_id,e.player_state_id)
      AND a.partition_id IS NULL AND a.map IS NULL)=3
 AND NOT EXISTS (SELECT FROM dune.travel_return_info t WHERE t.player_controller_id=e.player_controller_id)
)
SELECT count(*) FILTER(WHERE online_status IS DISTINCT FROM 'Offline'),
 (SELECT count(*) FROM replaced),
 (SELECT count(*) FROM dune.player_state WHERE online_status IS DISTINCT FROM 'Offline'),
 (SELECT coalesce(sum(connected_players),0) FROM dune.farm_state),
 (SELECT count(*) FROM dune.farm_state WHERE connected_players IS NULL OR connected_players<0),
 (SELECT count(*) FROM dune.travel_actor_parent),
 count(*) FILTER(WHERE greatest(last_login_time,last_avatar_activity,last_character_state_change,
                  reconnect_grace_period_end,logoff_persistence_end_time) >= now()-interval '5 minutes'),
 (SELECT count(*) FROM dune.active_server_ids)
FROM people
"""


def counts(m):
    raw = m.run('exec', 'dune-awakening-postgres-1', 'sh', '-c',
                'export PGOPTIONS="-c default_transaction_read_only=on -c timezone=UTC -c statement_timeout=2000"; '
                'exec psql -XAt -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d dune_sb_1_4_0_0 -c "$1"',
                'sh', SQL)
    return tuple(map(int, raw.strip().split('|')))


def classify(rows, maps, values):
    raw, replaced, active, connected, invalid, transit, recent, servers = values
    if (set(rows) != set(maps) or len(maps) != 41 or min(values) < 0 or replaced > raw
            or invalid or servers == 0 or sum(r[1] for r in rows.values()) != connected
            or any(r[1] < 0 or r[3] != max(raw, connected) for r in rows.values())):
        return -1, 'inconsistent'
    online = max(raw - replaced, active, connected)
    if online:
        return online, 'occupied'
    if transit or recent:
        return 0, 'recent activity'
    return 0, 'clear'


def queues_empty(text, maps):
    """All listeners and every observed transient queue need complete zero depths."""
    expected = {name + '_travelAgency' for name in maps.values()}
    depths = {}
    consumers = set()
    for line in text.splitlines():
        if 'travelAgency' not in line or line.startswith('#'):
            continue
        metric = line.split('{', 1)[0]
        match = re.search(r'\bqueue="([^"]+)"', line)
        if not match:
            return False
        q = match[1]
        if q not in expected and not q.startswith('travelAgency_'):
            continue
        found = depths.setdefault(q, set())
        value = line.split()[-1]
        if metric == 'rabbitmq_detailed_queue_consumers' and q in expected:
            if q in consumers or not value.isdecimal() or int(value) < 1:
                return False
            consumers.add(q)
        if metric in DEPTHS:
            if value != '0':
                return False
            found.add(metric)
    return expected <= consumers and all(fields == DEPTHS for fields in depths.values())


DEPTHS = {'rabbitmq_detailed_queue_messages' + suffix for suffix in ('', '_ready', '_unacked')}


def markers(m, ops):
    return ((ops / 'guard.pause').exists() or any(m.BASE.glob('wake-*'))
            or any(m.DASH.glob('fleet-request-*')) or (m.BASE / 'disabled').exists())


def recent_logs(m, fleet, now):
    cutoff = dt.datetime.fromtimestamp(now - 300, dt.timezone.utc).strftime('[%Y.%m.%d-%H.%M.%S').encode()
    for i, svc in {**m.FIXED, **m.SERVICES}.items():
        row = fleet['maps']['dune-awakening-' + svc + '-1']
        if row['partition'] != i or row['players'] != 0:
            return True
        if row['state'] == 'sleeping' and i not in m.CORE:
            continue
        if row['state'] not in ('ready', 'protected', 'idle', 'held'):
            return True
        path = m.GAME / 'data/server-saved' / svc / 'Logs' / f'DuneSandbox_PIDX-{i}.log'
        with path.open('rb') as stream:
            size = stream.seek(0, 2)
            if not size:
                return True
            stream.seek(max(0, size - 262144))
            for line in stream:
                if line.startswith(b'[20') and line >= cutoff and any(x in line for x in (
                        b'Login request', b'Join succeeded', b'Initiating travel', b'TravelFailure',
                        b'UNetConnection::Close:', b'NotifyAcceptingConnection accepted')):
                    return True
    return False


def travel_idle(m, maps):
    with urllib.request.urlopen(m.METRICS, timeout=3) as response:
        return queues_empty(response.read().decode(), maps)


def sample(m, maps, ops, farm=None, *, confirm=False):
    """Only an actual restart attempt needs the additional post-query checks."""
    try:
        then = time.time()
        rows = m.farm(maps) if farm is None else farm
        fleet = json.loads((m.DASH / 'fleet-status.json').read_text())
        if not travel_idle(m, maps) or markers(m, ops):
            return -1, 'travel or pause'
        if not 0 <= time.time() - fleet['updated'] < 30 or recent_logs(m, fleet, then):
            return -1, 'manager or logs'
        values = counts(m)
        expected = max(values[0], values[3])
        if (len(fleet['maps']) != len(maps) or values[-1] < len(m.CORE)
                or any(row['online'] != expected for row in fleet['maps'].values())):
            return -1, 'inconsistent'
        verdict = classify(rows, maps, values)
        if confirm and verdict == (0, 'clear'):
            # A login, queue delivery or map transition can occur while SQL runs.
            # Re-read independent evidence without waiting on a second SQL call.
            checked = time.monotonic()
            if not travel_idle(m, maps):
                return -1, 'travel or pause'
            latest = json.loads((m.DASH / 'fleet-status.json').read_text())
            if (latest['updated'] < fleet['updated'] or len(latest['maps']) != len(maps)
                    or any(row['online'] != expected for row in latest['maps'].values())
                    or recent_logs(m, latest, then)):
                return -1, 'manager or logs'
            fleet = latest
            if time.monotonic() - checked > 1:
                return -1, 'stale or busy'
        now = time.time()
        if not 0 <= now - then <= 5 or not 0 <= now - fleet['updated'] < 30 or markers(m, ops):
            return -1, 'stale or busy'
        return verdict
    except Exception:
        return -1, 'unavailable'


def annotate(result, m, maps, ops, farm):
    online, status = sample(m, maps, ops, farm)
    result['raw_online'] = result['online']
    result['restart_status'] = status
    # Never reinterpret an uncertain count as empty.
    result['online'] = online if status in ('clear', 'occupied') else (result['online'] or -1)


def quiet(history, now):
    previous = now
    if not history or not 0 <= now - history[-1]['time'] <= 35:
        return False
    for row in reversed(history):
        stamp = row['time']
        if (not 0 <= previous - stamp <= 35 or row.get('restart_status') != 'clear'
                or row['online'] != 0 or row['pending']):
            return False
        if history[-1]['time'] - stamp >= 120:
            return True
        previous = stamp
    return False


def recent_history(path):
    with path.open('rb') as f:
        pos = max(0, f.seek(0, 2) - 1024 * 1024)
        f.seek(pos)
        if pos:
            f.readline()
        return [json.loads(line) for line in f.readlines()[-12:]]


def allowed(m, ops):
    try:
        maps = {int(k): v[0] for k, v in m.read('maps.json').items()}
        path = ops / 'partition-history.jsonl'
        if not quiet(recent_history(path), time.time()):
            return False
        if sample(m, maps, ops, confirm=True) != (0, 'clear'):
            return False
        return quiet(recent_history(path), time.time()) and not markers(m, ops)
    except Exception:
        return False
