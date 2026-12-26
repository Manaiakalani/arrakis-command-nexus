"""Read-only Linux fleet observer. Retain aggregate events, never log lines or token data."""
import argparse
import base64
import json
import math
import re
import time
from pathlib import Path

if __package__:
    from .peer_observer import ERRORS, publish
else:
    from peer_observer import ERRORS, publish


def token_status(project, now):
    """Read exp as an untrusted scheduling hint, never for authentication."""
    try:
        path = project / 'secrets/funcom-token.txt'
        if path.is_file() and path.stat().st_size:
            token = path.read_text().strip()
        else:
            values = [m[1].strip().strip('"').strip("'") for line in (project / '.env').read_text().splitlines()
                      if (m := re.fullmatch(r'\s*(?:export\s+)?FLS_SECRET\s*=\s*(.*)', line))]
            token, = values
        _, body, _ = token.split('.')
        if len(body) > 16384:
            return None
        seconds = json.loads(base64.urlsafe_b64decode(body + '==='))['exp']
        if type(seconds) is not int or not 0 < seconds < 253402300800:
            return None
        days = math.ceil((seconds - now) / 86400)
        level = 'expired' if days <= 0 else 'urgent' if days <= 7 else 'soon' if days <= 30 else 'ok'
        return dict(days=days, level=level)
    except ERRORS:
        return None


def sockets(lines, ports):
    result = {}
    for line in lines:
        fields = line.split()
        if len(fields) < 13 or fields[0] == 'sl':
            continue
        index = ports.get(int(fields[1].split(':')[1], 16))
        if index is not None:
            # A shared port cannot safely be attributed to one socket.
            result[index] = None if index in result else (
                fields[9], int(fields[4].split(':')[1], 16), int(fields[-1]))
    return result


def trends(current, previous, expected):
    rows = []
    for i in sorted(expected):
        a, b = previous.get(i), current.get(i)
        queue = b[1] if b else None
        drops = None
        state = 'unknown'
        if a and b and a[0] == b[0] and b[2] >= a[2]:
            drops = b[2] - a[2]
            state = ('draining' if b[1] < a[1] else 'growing' if b[1] > a[1]
                     else 'queued' if b[1] else 'clear')
        rows.append(dict(partition=i, queue=queue, drops=drops, state=state))
    return rows


def load(path, default):
    try:
        return json.loads(path.read_text())
    except ERRORS:
        return default


def tail(path, cursors):
    """Start at EOF. Read complete lines only and limit catch-up after rotation."""
    try:
        with path.open('rb') as f:
            inode = path.stat().st_ino
            end = f.seek(0, 2)
            last, offset = cursors.get(path, (inode, end))
            if inode != last or offset > end:
                offset = 0
            f.seek(max(offset, end - 262144))
            if end - offset > 262144:
                f.readline()
            pos = f.tell()
            chunk = f.read(262144)
            n = chunk.rfind(b'\n') + 1
            cursors[path] = inode, pos + n
            return chunk[:n].splitlines()
    except OSError:
        return []


def travel(lines, i, now):
    for line in lines:
        if b'Initiating travel to [' in line:
            event = 'departure'
        elif b'Join succeeded:' in line:
            event = 'join'
        elif b'TravelFailure' in line:
            event = 'failure'
        else:
            continue
        yield dict(at=now, partition=i, event=event)


def recovery(history, audit, now, reasons):
    """One entry per partition and boot observation. Do not fabricate missing results."""
    a = audit['advisory']
    records = {(r['partition'], r['start']): r for r in history}
    for check in [a.get('verification'), *a.get('overlapping', [])]:
        if not check:
            continue
        start = int(check['start'])
        for i in check['maps']:
            i = int(i)
            row = records.setdefault((i, start), dict(partition=i, start=start, source='unknown'))
            if i in reasons and 0 <= start - reasons[i][0] <= 120:
                row['source'] = reasons[i][1]
            end = check.get('end')
            row.update(status=check['status'], seconds=int(end - start) if end and end >= start else None,
                       outcome=check.get('ten_minute'))
    for row in records.values():
        if not row['outcome'] and now - row['start'] > 690:
            row['outcome'] = 'incomplete'
    return sorted(records.values(), key=lambda r: r['start'], reverse=True)[:64]


class Observer:
    def __init__(self, project, audit, state, output):
        self.project, self.audit, self.state, self.output = project, audit, state, output
        self.manager = state / 'manager'
        self.previous, self.queued, self.ready, self.cursors, self.reasons = {}, {}, {}, {}, {}
        self.last = 0
        old = load(output, {})
        self.events = old.get('events', [])[:120]
        self.history = old.get('history', [])[:64]
        self.catalog = {int(r['id']): r['service'] for r in
                        json.loads(Path(__file__).with_name('fleet').joinpath('catalog.json').read_text())}

    def tick(self, now):
        audit = load(self.audit, {})
        contiguous = 0 < now - self.last <= 20
        if not 0 <= now - audit.get('time', 0) <= 65:
            self.queued, self.ready, self.previous = {}, {}, {}
            return
        maps = {int(k): v for k, v in audit['maps'].items() if int(k) in self.catalog}
        ports = {int(v['igw']): i for i, v in maps.items() if v['state'] == 'ready' and v.get('igw')}
        try:
            current = sockets(Path('/proc/net/udp').read_text().splitlines(), ports)
        except ERRORS:
            current = {}
        udp = trends(current, self.previous if contiguous else {}, ports.values())
        self.previous, self.last = current, now
        if not contiguous:
            self.queued, self.ready = {}, {}
        pending = set(map(int, audit['pending'])) & maps.keys()
        changes = []
        for i, v in maps.items():
            if i in pending and i not in self.queued:
                changes.append(dict(at=now, partition=i, event='queued'))
            if i in self.queued and i not in pending:
                changes.append(dict(at=now, partition=i, event='cleared'))
            ready = v['state'] == 'ready'
            if ready and self.ready.get(i) is False:
                changes.append(dict(at=now, partition=i, event='ready'))
            self.ready[i] = ready
            log = self.project / 'data/server-saved' / self.catalog[i] / 'Logs' / f'DuneSandbox_PIDX-{i}.log'
            if log not in self.cursors and not log.exists():
                self.cursors[log] = (None, 0)
            changes.extend(travel(tail(log, self.cursors), i, now))
        self.queued = {i: self.queued.get(i, audit['time']) for i in pending}
        for line in tail(self.manager / 'events.log', self.cursors):
            match = re.fullmatch(rb'\S+ (\d{1,2}) demand', line)
            if match and int(match[1]) in self.catalog:
                changes.append(dict(at=now, partition=int(match[1]), event='request'))
        self.events = (changes[::-1] + self.events)[:120]
        lookup = {'dune-awakening-' + svc + '-1': i for i, svc in self.catalog.items()}
        for line in tail(self.state / 'recovery/events.log', self.cursors):
            fields = line.decode(errors='replace').split(maxsplit=2)
            if len(fields) == 3 and fields[1] in lookup:
                i = lookup[fields[1]]
                if fields[2].startswith('confirmed crash, restarting'):
                    self.reasons[i] = now, 'crash'
                elif fields[2].startswith('preventive recovery cancelled'):
                    self.reasons.pop(i, None)
                elif fields[2].startswith('preventive recovery '):
                    self.reasons[i] = now, 'preventive'
        self.history = recovery(self.history, audit, now, self.reasons)
        publish(self.output, dict(at=now, audit_at=audit['time'], udp=udp,
                                  token=token_status(self.project, now), history=self.history,
                                  events=self.events, queues=[dict(partition=i, since=t)
                                                            for i, t in sorted(self.queued.items())]))


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--project', type=Path, required=True)
    ap.add_argument('--audit', type=Path, required=True)
    ap.add_argument('--state', type=Path, required=True)
    ap.add_argument('--manager', type=Path)
    ap.add_argument('--once', action='store_true')
    args = ap.parse_args()
    path = args.project / 'dashboard-data/operations-observer.json'
    observer = Observer(args.project, args.audit, args.state, path)
    if args.manager:
        observer.manager = args.manager
    while not path.with_suffix('.disabled').exists():
        try:
            observer.tick(int(time.time()))
        except ERRORS as exc:
            print('Observation unavailable', type(exc).__name__, flush=True)
            if args.once:
                raise SystemExit(1) from None
        if args.once:
            return
        time.sleep(10)


if __name__ == '__main__':
    main()
