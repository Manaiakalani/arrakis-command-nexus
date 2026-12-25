import json
import unittest
from settings import CORE
from advisory import monitor, notices


class TestAdvisory(unittest.TestCase):
    def setUp(self):
        self.starts = {i: 'first' for i in CORE}
        self.d = dict(time=10000, issues=[], maps={}, signals={})
        for i in self.starts:
            self.d['maps'][i] = dict(listener=True, state='ready', incoming=len(CORE)-1, outgoing=len(CORE)-1)
            self.d['signals'][i] = {}
        self.state = {}

    def tick(self, step=20):
        self.d['time'] += step
        self.state = json.loads(json.dumps(monitor(self.d, self.starts, self.state, set(self.starts))))
        return self.state

    def test_warn_once(self):
        waits = {'1': 1950, 'unknown': 1900, '2': 1799}
        self.d['signals'][1]['transport'] = dict(max_wait_s=waits)
        self.assertFalse(self.tick()['warnings'])
        waits['2'] = 1800
        warning = self.tick()['warnings']
        self.assertEqual(list(warning), ['2'])
        self.assertEqual(self.tick()['warnings'], warning)
        self.assertTrue(notices(self.state, self.d['time']))
        waits.clear()
        self.assertFalse(self.tick(600)['warnings'])

    def test_suppress_on_fault_and_restart(self):
        self.d['signals'][1] = dict(transport=dict(max_wait_s={'4': 1810}), overflow=[{}])
        self.assertFalse(self.tick()['warnings'])
        self.d['signals'][1]['overflow'] = []
        self.assertTrue(self.tick()['warnings'])
        self.starts[1] = 'next'
        self.assertFalse(self.tick()['warnings'])

    def test_verify(self):
        self.assertFalse(self.tick()['verification'])
        self.starts[4] = 'next'
        self.assertEqual(self.tick()['verification']['status'], 'pending')
        self.assertEqual(self.tick(95)['verification']['streak'], 1)
        self.d['maps'][8]['outgoing'] = 3
        self.assertEqual(self.tick()['verification']['streak'], 0)
        self.d['maps'][8]['outgoing'] = len(CORE)-1
        self.tick()
        self.assertEqual(self.tick()['verification']['status'], 'verified')

    def test_timeout(self):
        self.tick()
        self.starts[1] = 'changed'
        self.d['maps'][2]['listener'] = False
        self.tick()
        self.assertEqual(self.tick(301)['verification']['status'], 'unverified')
        self.assertTrue(notices(self.state, self.d['time']))
        self.assertIn('Fleet advisory data stale', notices(self.state, self.d['time']+91))

    def test_active_station(self):
        self.d['maps'][19] = dict(state='sleeping')
        self.assertTrue(self.tick()['full'])
        self.d['maps'][19] = dict(state='ready', listener=True, incoming=len(CORE), outgoing=len(CORE))
        self.d['signals'][19] = {}
        self.assertFalse(self.tick()['full'])
        for row in self.d['maps'].values():
            row.update(incoming=len(CORE), outgoing=len(CORE))
        self.assertTrue(self.tick()['full'])
        self.d['issues'] = ['unknown']
        self.assertFalse(self.tick()['full'])

    def test_integration_preserves_candidates(self):
        import guard
        import tempfile
        from pathlib import Path
        from unittest.mock import patch
        self.d['signals'][1].update(transport=dict(max_wait_s={'2': 1810}))
        for i in (1, 8):
            self.d['signals'][i].update(index=0, overflow=[], fatal=False)
        self.d.update(online=0, pending=[])
        starts = {i: ('running', '1970-01-01T00:00:00Z') for i in self.starts}
        db = {i: {'ready': True} for i in self.starts}
        with tempfile.TemporaryDirectory() as tmp, patch.object(guard, 'ops', Path(tmp)), \
                patch.object(guard, 'snapshot', return_value=(self.d, db, starts)), \
                patch.object(guard, 'evidence'), patch.object(guard, 'recover') as recover:
            guard.tick(True)
            audit = json.loads((Path(tmp) / 'fleet-audit.json').read_text())
            self.assertEqual(list(audit['advisory']['warnings']), ['2'])
            self.assertEqual(audit['candidates'], [])
            recover.assert_not_called()

    def test_independent_peers(self):
        waits = {'2': 1810}
        self.d['signals'][1] = dict(transport=dict(max_wait_s=waits))
        self.tick()
        waits['8'] = 1900
        self.assertEqual(set(self.tick()['warnings']), {'2', '8'})
        self.starts[2] = 'restart'
        self.assertEqual(set(self.tick()['warnings']), {'8'})

    def test_late_recovery_and_unrelated_degradation(self):
        self.tick()
        self.starts[1] = 'recovered'
        self.d['signals'][1] = dict(index=1, quad1076=True)
        self.tick()
        self.assertEqual(self.tick(300)['verification']['status'], 'unverified')
        self.d['signals'][1] = {}
        self.tick()
        self.assertEqual(self.tick()['verification']['status'], 'late_verified')
        self.d['maps'][3]['incoming'] = 2
        self.tick()
        self.assertEqual(notices(self.state, self.d['time']), set())

    def test_stopped_core_and_monitor_failure(self):
        import guard
        import tempfile
        from pathlib import Path
        from unittest.mock import patch
        del self.d['signals'][1]
        self.d['signals'][8].update(index=0, overflow=[], fatal=False)
        self.d.update(online=0, pending=[], issues=['readiness 1'])
        starts = {i: ('running', '1970-01-01T00:00:00Z') for i in self.starts}
        starts[1] = ('exited', '0001-01-01T00:00:00Z')
        db = {i: {'ready': i != 1} for i in self.starts}
        with tempfile.TemporaryDirectory() as tmp, patch.object(guard, 'ops', Path(tmp)), \
                patch.object(guard, 'snapshot', return_value=(self.d, db, starts)), \
                patch.object(guard, 'evidence'), patch.object(guard, 'recover') as recover:
            self.assertFalse(guard.tick(True)['advisory']['full'])
            self.d.pop('advisory')
            with patch('advisory.monitor', side_effect=ValueError):
                self.assertEqual(guard.tick(True)['candidates'], [])
            recover.assert_not_called()

    def test_overlap_keeps_independent_deadlines(self):
        from advisory import display
        self.starts = dict.fromkeys(CORE, '1970-01-01T00:00:00Z')
        for signal in self.d['signals'].values():
            signal.update(routes={}, native_ok=True)
        self.tick()
        self.starts[2] = '1970-01-01T02:47:00Z'
        first = self.tick()['verification']['start']
        self.tick()
        self.starts[3] = '1970-01-01T02:47:40Z'
        state = self.tick()
        self.assertEqual(state['verification']['maps'], [3])
        self.assertEqual(state['overlapping'][0]['maps'], [2])
        self.assertEqual(state['overlapping'][0]['start'], first)
        self.d['signals'][4]['routes']['2'] = dict(at=first+60, seconds=120, samples=4)
        state = self.tick()
        self.assertEqual(state['verification']['delayed_routes'], [])
        self.assertEqual(state['overlapping'][0]['delayed_routes'], ['4→2'])
        alerts, text = display(state, state['time'], '')
        self.assertIn('Core peer delays 4→2', alerts)
        self.assertIn('Earlier restart (2)', text)
        while self.d['time'] < first + 600:
            state = self.tick()
        self.assertEqual(state['overlapping'][0]['ten_minute'], 'relapsed')
        self.assertNotIn('ten_minute', state['verification'])
        self.assertEqual(self.tick(40)['verification']['ten_minute'], 'sustained')
        self.assertEqual(self.tick(60)['overlapping'], [])

    def test_fleet_delays_without_restart_and_expiry(self):
        self.starts = dict.fromkeys(CORE, '1970-01-01T00:00:00Z')
        self.d['signals'][4]['routes'] = {
            '2': dict(at=10000, seconds=90, samples=3),
            '4': dict(at=10000, seconds=300, samples=10),
            '8': dict(at=10000, seconds=60, samples=2),
            'unknown': dict(at=10000, seconds=300, samples=10),
        }
        state = self.tick()
        self.assertTrue(state['full'])
        self.assertFalse(state['verification'])
        self.assertEqual(state['fleet_delays'], ['4→2'])
        self.assertIn('Core peer delays 4→2', notices(state, state['time']))
        self.assertFalse(self.tick(41)['fleet_delays'])

    def test_restart_supersedes_only_same_map_and_excludes_old_waits(self):
        self.starts = dict.fromkeys(CORE, '1970-01-01T00:00:00Z')
        self.tick()
        self.starts[2] = self.starts[3] = '1970-01-01T02:47:00Z'
        first = self.tick()['verification']['start']
        self.d['signals'][4]['routes'] = {'2': dict(at=first, seconds=600, samples=20)}
        self.starts[2] = '1970-01-01T02:47:30Z'
        state = self.tick()
        self.assertFalse(state['fleet_delays'])
        self.assertEqual(state['verification']['maps'], [2])
        self.assertEqual([c['maps'] for c in state['overlapping']], [[3]])
        self.assertEqual(state['overlapping'][0]['start'], first)

    def test_native_unavailable_without_restart(self):
        self.d['signals'][4]['native_ok'] = False
        state = self.tick()
        self.assertIn('Peer logs unavailable for 4', notices(state, state['time']))
