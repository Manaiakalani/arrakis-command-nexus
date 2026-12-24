import guard as g
import unittest
from unittest.mock import patch

class TestGuard(unittest.TestCase):

    def setUp(self):
        self.d = dict(time=10000, issues=[], pending=[], online=0, maps={i: dict(listener=True, state='ready' if i in g.m.CORE else 'sleeping') for i in g.names}, signals={8: dict(index=1, pings={}, overflow=[], fatal=False)})
        self.prior = dict(index=1, overflow_at=9900)

    def reason(self):
        return g.reason(self.d, 8, self.prior, 800)

    def test_index(self):
        self.assertTrue(self.reason())
        self.prior['overflow_at'] = 9700
        self.assertFalse(self.reason())

    def test_fatal(self):
        self.d['signals'][8]['fatal'] = True
        self.assertFalse(self.reason())

    def test_transient(self):
        self.prior['index'] = 0
        self.assertFalse(self.reason())

    def test_pings_alone(self):
        self.d['signals'][8].update(index=0, pings={'2': 9999})
        self.assertFalse(self.reason())

    def test_not_ready(self):
        self.prior = dict(unready_since=9800)
        self.d['maps'][8]['state'] = 'unready'
        self.assertTrue(self.reason())
        self.assertFalse(g.reason(self.d, 8, self.prior, 410))

    def test_busy(self):
        for (key, value) in [('online', 1), ('pending', [3]), ('issues', ['manager'])]:
            with patch.dict(self.d, {key: value}):
                self.assertFalse(self.reason())
        self.d['maps'][19]['state'] = 'ready'
        self.assertFalse(self.reason())

    def test_cooldown(self):
        self.assertFalse(g.safe(self.d, 3))
        self.assertFalse(g.reason(self.d, 8, self.prior, 100))

    def test_recheck(self):
        fresh = dict(self.d, online=1)
        directory = g.tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        with patch.object(g, 'root', g.Path(directory.name)), patch.object(g.time, 'sleep'), patch.object(g, 'snapshot', return_value=(fresh, {}, {})), patch.object(g.m, 'run') as run:
            self.assertEqual(g.recover(8, (), 'test'), 'recheck refused')
            run.assert_not_called()
    def test_fatal_target(self):
        self.d['maps'][1]['state'] = 'crashed'
        self.d['issues'] = ['fatal partition 1']
        self.assertEqual(g.fatal_target(self.d), 1)
        for key, value in [('online', 1), ('pending', [1]), ('issues', ['manager']),
                           ('issues', ['fatal partition 1', 'readiness 8'])]:
            self.assertIsNone(g.fatal_target(dict(self.d, **{key: value})))
        self.d['maps'][1]['state'] = 'ready'
        self.assertIsNone(g.fatal_target(self.d))

    def test_fatal_tail(self):
        with patch.object(g.subprocess, 'check_output') as read:
            read.return_value = 'AudioSubsys->m_CurrentWorld == World'
            self.assertFalse(g.fatal_tail('container', 'start'))
            read.return_value = 'Signal 11 caught.\nMalloc Size=123'
            self.assertTrue(g.fatal_tail('container', 'start'))
            self.assertEqual(read.call_args.args[0][-3:], ['--since', 'start', 'container'])

    def test_retry_rechecks_session(self):
        import tempfile
        self.d['maps'][8]['state'] = 'crashed'
        self.d['issues'] = ['fatal partition 8']
        with tempfile.TemporaryDirectory() as tmp, patch.object(g, 'root', g.Path(tmp)), \
                patch.object(g, 'snapshot', return_value=(dict(self.d, online=1), {}, {})), \
                patch.object(g.fatal, 'check') as restart:
            g.retry_fatal(self.d, {})
            restart.assert_not_called()

    def test_retry_requires_same_container_and_no_wake_request(self):
        import tempfile
        self.d['maps'][1]['state'] = 'crashed'
        self.d['issues'] = ['fatal partition 1']
        current = {1: 'current'}
        with tempfile.TemporaryDirectory() as tmp, patch.object(g, 'root', g.Path(tmp)), \
                patch.object(g.m, 'BASE', g.Path(tmp)), patch.object(g.m, 'DASH', g.Path(tmp)), \
                patch.object(g, 'snapshot', return_value=(self.d, {}, current)), \
                patch.object(g, 'owned', return_value=False) as owned, \
                patch.object(g.fatal, 'check') as check:
            g.retry_fatal(self.d, current)
            owned.return_value = True
            g.retry_fatal(self.d, {1: 'previous'})
            for marker in ('wake-1', 'fleet-request-1'):
                path = g.Path(tmp) / marker
                path.touch()
                g.retry_fatal(self.d, current)
                path.unlink()
            check.assert_not_called()
            g.retry_fatal(self.d, current)
            check.assert_called_once_with(g.names[1])


    def test_overmap_crash_does_not_expand_retry_authority(self):
        self.d['maps'][2]['state'] = 'crashed'
        self.d['issues'] = ['fatal partition 2']
        self.assertIsNone(g.fatal_target(self.d))
        self.assertFalse(g.safe(self.d, 1))

if __name__ == '__main__':
    unittest.main()
