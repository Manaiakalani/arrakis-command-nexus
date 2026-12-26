import base64
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from scripts import operations_observer as ops
from scripts.fleet import maintenance


class OperationsTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)

    def test_socket_deltas_reset(self):
        line = '123: 00000000:1ED0 00000000:0000 07 00000000:000000FF 00:0 0 0 0 123 2 0 4'
        ports = {7888: 1}
        current = ops.sockets([line], ports)
        self.assertEqual(current, {1: ('123', 255, 4)})
        for prev, state, drops in [(('123', 128, 1), 'growing', 3),
                                   (('123', 300, 4), 'draining', 0),
                                   (('999', 300, 2), 'unknown', None),
                                   (('123', 200, 5), 'unknown', None)]:
            row = ops.trends(current, {1: prev}, [1])[0]
            self.assertEqual((row['state'], row['drops']), (state, drops))
        self.assertIsNone(ops.sockets([line, line], ports)[1])
        self.assertIsNone(ops.trends({}, current, [1])[0]['queue'])

    def test_expiry_boundaries_and_privacy(self):
        path = self.root / '.env'
        now = 1800000000
        for days, level in [(31, 'ok'), (30, 'soon'), (7, 'urgent'), (0, 'expired')]:
            payload = json.dumps({'exp': now + days * 86400, 'extra': 'private'}).encode()
            body = base64.urlsafe_b64encode(payload).decode().rstrip('=')
            path.write_text(f'FLS_SECRET="fake.{body}.fake"')
            self.assertEqual(ops.token_status(self.root, now), dict(level=level, days=days))
        (self.root / 'secrets').mkdir()
        (self.root / 'secrets/funcom-token.txt').write_text('not-a-token')
        self.assertIsNone(ops.token_status(self.root, now))

    def test_restart_verification_persists_and_deduplicates(self):
        log = self.root / 'result.json'
        audit = self.root / 'audit.json'
        data = dict(time=100, pending=[38], maps={'38':dict(state='starting')},
                    advisory=dict(verification=dict(maps=[38], start=90, status='pending')))
        audit.write_text(json.dumps(data))
        observer = ops.Observer(self.root, audit, self.root, log)
        observer.tick(100)
        self.assertEqual(observer.events[0]['event'], 'queued')
        data.update(time=110, pending=[], maps={'38':dict(state='ready', igw=7929)})
        data['advisory']['verification'].update(end=110, status='verified')
        audit.write_text(json.dumps(data))
        observer.tick(110)
        self.assertEqual({e['event'] for e in observer.events}, {'queued','cleared','ready'})
        observer = ops.Observer(self.root, audit, self.root, log)
        observer.tick(120)
        self.assertEqual(len(observer.history), 1)
        self.assertEqual(observer.history[0]['seconds'], 20)
        self.assertEqual(ops.recovery(observer.history, {'advisory': {}}, 800, {})[0]['outcome'], 'incomplete')
        observer.tick(200)
        self.assertEqual(json.loads(log.read_text())['at'], 120)

    def test_log_cursor_and_privacy(self):
        p = self.root / 'log'
        p.write_bytes(b'Join succeeded: old\n')
        cursor = {}
        self.assertEqual(ops.tail(p, cursor), [])
        with p.open('ab') as f:
            f.write(b'Initiating travel to [private]\nJoin succeeded: private')
        self.assertEqual(list(ops.travel(ops.tail(p, cursor), 2, 40)),
                         [dict(at=40, partition=2, event='departure')])
        with p.open('ab') as f:
            f.write(b'\nTravelFailure private\n')
        rows = list(ops.travel(ops.tail(p, cursor), 2, 41))
        self.assertEqual([r['event'] for r in rows], ['join', 'failure'])
        self.assertNotIn('private', str(rows))

    def test_recovery_lock_both_directions(self):
        import fcntl
        folder = self.root / 'recovery'
        folder.mkdir()
        path = folder / 'lock'
        with path.open('w') as locked, patch.object(maintenance.subprocess, 'run') as run:
            fcntl.flock(locked, fcntl.LOCK_EX)
            with self.assertRaises(SystemExit):
                maintenance.run(self.root, ['false'])
            run.assert_not_called()
        program = """import sys,fcntl
with open(sys.argv[1], 'w') as lock:
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        sys.exit(0)
    sys.exit(1)
"""
        self.assertEqual(maintenance.run(self.root, [sys.executable, '-c', program, str(path)]), 0)
        self.assertEqual(maintenance.run(self.root, [sys.executable, '-c', 'exit(7)']), 7)
