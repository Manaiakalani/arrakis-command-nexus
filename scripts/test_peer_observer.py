import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from scripts import peer_observer as observer


class ObserverTests(unittest.TestCase):
    @patch('scripts.peer_observer.subprocess.check_output', return_value='0|0|1|1\n')
    def test_phantom_is_separate(self, run):
        self.assertEqual(observer.presence(), dict(connected=0, active=0, deleted=1, unresolved=1))
        self.assertIn('default_transaction_read_only=on', ' '.join(run.call_args.args[0]))
        run.return_value = '|0|1|1'
        with self.assertRaises(ValueError):
            observer.presence()

    def test_history_is_sanitized_and_fresh(self):
        audit = dict(time=100, pending=['sensitive'], advisory=dict(
            time=100, full=True, verification=dict(start=10, maps=[38], status='verified',
                                                  ten_minute='sustained', other='sensitive')))
        report = observer.verification(audit, 120)
        self.assertEqual(report['checks'][0]['maps'], ['extra_38'])
        self.assertEqual(report['pending'], 1)
        self.assertNotIn('sensitive', str(report))
        for now in [99, 166]:
            self.assertIsNone(observer.verification(audit, now))

    def test_atomic_failure(self):
        with tempfile.TemporaryDirectory() as directory:
            p = Path(directory) / 'snapshot'
            observer.publish(p, [1])
            with self.assertRaises(ValueError):
                observer.publish(p, [float('nan')])
            self.assertEqual(p.read_text(), '[1]')
            self.assertEqual(list(p.parent.iterdir()), [p])

    @patch('scripts.peer_observer.sockets')
    @patch('scripts.peer_observer.subprocess.run')
    def test_listener_replaced_during_capture(self, capture, sockets):
        ports = {7888: 11, 7929: 22, 40000: 11}
        sockets.side_effect = [ports, ports, ports, {**ports, 7929: 33}]
        capture.return_value.returncode = 124
        capture.return_value.stderr = ''
        capture.return_value.stdout = ''.join(
            f'{n/20} IP test.7929 > test.40000: UDP, length 11\n' for n in range(200))
        health = observer.MapHealth()
        self.assertEqual(observer.sample([], 7888, health)['routes'],
                         [('survival_1', 'extra_38', 200, 39.0)])
        self.assertFalse(observer.sample([], 7888, health)['routes'])
        self.assertFalse(health.shifts)
