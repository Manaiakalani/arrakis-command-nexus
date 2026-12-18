"""Summarize UE peer log events without emitting the underlying lines or identifiers."""
import datetime as dt
import json
import re
import sys
from bisect import bisect_left
from collections import Counter

STAMP = re.compile(r"\[(\d{4}\.\d\d\.\d\d-\d\d\.\d\d\.\d\d:\d{3})\]")
PING = re.compile(r"Server (\S+) has not responded ping for (\d+(?:\.\d+)?) seconds")
PONG = re.compile(r"Got stray pong from ([^!\s]+)")
ENDPOINTS = re.compile(r"Remote: ([^,\s]+), Local: ([^,\s]+),")
ACK = re.compile(r"Missed Acks:.*?Count:\s*(\d+)")


def summarize(lines, peers=None, local=None):
    """Use a single map's logs. Resolve IDs only against a trusted farm snapshot."""
    peers = peers or {}
    acks, replies = [], []
    sources, delays = Counter(), {}
    counts = Counter(pings=0, stray=0, ack_events=0, largest_ack_gap=0, refused=0,
                     overflows=0, self_overflows=0, self_pings=0)
    for line in lines:
        if 'SE_ECONNREFUSED' in line:
            counts['refused'] += 1
        if 'NumOutRec 2047' in line:
            counts['overflows'] += 1
            pair = ENDPOINTS.search(line)
            if pair and pair[1] == pair[2] and pair[1].lower() not in {'null', 'none', '-'}:
                counts['self_overflows'] += 1
        if 'LogIGWPingPong' in line:
            ping = PING.search(line)
            if ping:
                key = str(peers.get(ping[1], 'unknown'))
                counts['pings'] += 1
                counts['self_pings'] += int(local is not None and key == str(local))
                delays[key] = max(delays.get(key, 0), int(float(ping[2])))
                continue
        elif 'Missed Acks:' not in line:
            continue
        ack, pong = ACK.search(line), PONG.search(line)
        if ack:
            counts['ack_events'] += 1
            counts['largest_ack_gap'] = max(counts['largest_ack_gap'], int(ack[1]))
        elif pong:
            counts['stray'] += 1
            sources[str(peers.get(pong[1], 'unknown'))] += 1
        else:
            continue
        stamp = STAMP.search(line)
        if stamp:
            try:
                value = dt.datetime.strptime(stamp[1], '%Y.%m.%d-%H.%M.%S:%f').replace(
                    tzinfo=dt.timezone.utc).timestamp()
            except ValueError:
                continue
            (acks if ack else replies).append(value)
    acks.sort()
    nearby = 0
    for value in replies:
        pos = bisect_left(acks, value - 1)
        if pos < len(acks) and acks[pos] <= value + 1:
            nearby += 1
    return dict(counts, stray_near_ack=nearby, max_wait_s=delays, stray_from=dict(sources))


def vehicle_context(lines, since):
    """Aggregate the ten seconds before the first fatal line of each process."""
    from collections import deque
    hits = deque()
    result = []
    crashed = False
    for line in lines:
        stamp, _, body = line.partition(' ')
        if not stamp.endswith('Z'):
            continue
        try:
            now = dt.datetime.fromisoformat(stamp[:-1][:26] + '+00:00').timestamp()
        except ValueError:
            continue
        if '[pre-start]' in body or 'LogInit: Display: Running engine' in body:
            hits.clear()
            crashed = False
        while hits and hits[0][0] < now - 10:
            hits.popleft()
        hit = 'OnVehicleHit' in body and 'LogDuneVehicle:' in body
        if not any(s in body for s in ('Signal 11 caught', 'Unhandled Exception:', 'Fatal error')):
            if hit:
                hits.append((now, 'ornithopter' in body.lower()))
            continue
        if not crashed and now >= since:
            result.append(dict(epoch_ms=round(now * 1000), hits=len(hits), same_line_hit=hit,
                               ornithopter=sum(h[1] for h in hits),
                               last_hit_ms=round((now - hits[-1][0]) * 1000) if hits else None))
        crashed = True
    return result


def peer_counts(farm):
    """Count possible remote peers, excluding the local partition and sleeping maps."""
    active = {i: v for i, v in farm.items() if v['ready']}
    expected = max(0, len(active) - 1)
    short, extra = [], []
    for i, v in active.items():
        counts = (v['incoming'], v['outgoing'])
        if min(counts) < expected:
            short.append(i)
        if max(counts) > expected:
            extra.append(i)
    return expected, sorted(short), sorted(extra)


def delayed_paths(summary, local):
    """Keep unknown peers visible, but count self-pings separately."""
    return [f'{local}→{peer}' for peer, wait in summary['max_wait_s'].items()
            if peer != str(local) and wait >= 90]


if __name__ == '__main__':
    print(json.dumps(summarize(sys.stdin), sort_keys=True))
