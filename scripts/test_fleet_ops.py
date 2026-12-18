import copy
import unittest

from check_fleet import check
from peer_report import summarize, peer_counts, delayed_paths


class FleetOps(unittest.TestCase):
    def setUp(self):
        self.data = dict(updated=99, maps=dict(
            a=dict(partition=1, map='A', managed=False, state='ready'),
            b=dict(partition=2, map='B', managed=True, state='sleeping', queue=True)))

    def test_self_overflow(self):
        lines = ['NumOutRec 2047 Remote: fake1, Local: fake1,',
                 'NumOutRec 2047 Remote: fake2, Local: fake1,',
                 'NumOutRec 2047 Remote: NULL, Local: NULL,',
                 'NumOutRec 2047']
        report = summarize(lines)
        self.assertEqual(report['overflows'], 4)
        self.assertEqual(report['self_overflows'], 1)
        self.assertNotIn('fake', str(report))

    def test_ping_paths(self):
        summary = dict(max_wait_s={'1': 901, '2': 89, '3': 90, 'unknown': 95})
        self.assertEqual(delayed_paths(summary, 1), ['1→3', '1→unknown'])

    def test_peer_counts(self):
        farm = {i: dict(ready=True, incoming=5, outgoing=5) for i in range(5)}
        farm[0].update(incoming=4, outgoing=4)
        farm[9] = dict(ready=False, incoming=0, outgoing=0)
        self.assertEqual(peer_counts(farm), (4, [], [1, 2, 3, 4]))
        farm[0].update(incoming=3)
        self.assertEqual(peer_counts(farm), (4, [0], [1, 2, 3, 4]))
        for row in farm.values():
            row.update(incoming=3, outgoing=3)
        self.assertEqual(peer_counts(farm), (4, list(range(5)), []))
        self.assertEqual(peer_counts({}), (0, [], []))

    def test_fleet(self):
        self.assertEqual(check(self.data, 100), (2, 1, 1, 1))
        with self.assertRaises(ValueError):
            check(self.data, 100, 41)
        for now in (98, 130):
            with self.assertRaises(ValueError):
                check(self.data, now)
        for key, field, value in [('a', 'state', 'starting'), ('b', 'queue', False),
                                  ('b', 'partition', 1), ('b', 'map', 'A')]:
            bad = copy.deepcopy(self.data)
            bad['maps'][key][field] = value
            with self.assertRaises(ValueError):
                check(bad, 100)

    def test_replies(self):
        logs = [
            '[2026.12.17-23.55.02:789] Missed Acks: AckedSeq: 3860 Count: 2979',
            '[2026.12.17-23.55.02:839] LogIGWPingPong: Got stray pong from example!',
            '[2026.12.17-23.55.06:839] LogIGWPingPong: Got stray pong from unknown-id!',
            'LogIGWPingPong: Server example has not responded ping for 90.7 seconds',
            'SE_ECONNREFUSED', 'NumOutRec 2047']
        result = summarize(logs, {'example': 3}, 3)
        self.assertEqual(result['stray'], 2)
        self.assertEqual(result['stray_near_ack'], 1)
        self.assertEqual(result['largest_ack_gap'], 2979)
        self.assertEqual(result['stray_from'], {'3': 1, 'unknown': 1})
        self.assertEqual(result['max_wait_s'], {'3': 90})
        self.assertEqual(result['self_pings'], 1)
        self.assertEqual(result['refused'], 1)
        self.assertEqual(result['overflows'], 1)
        self.assertNotIn('example', str(result))
        self.assertNotIn('unknown-id', str(result))


if __name__ == '__main__':
    unittest.main()
