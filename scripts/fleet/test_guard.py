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
if __name__ == '__main__':
    unittest.main()
