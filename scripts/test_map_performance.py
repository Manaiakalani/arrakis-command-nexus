import unittest

from scripts.map_performance import MapHealth


class HealthTest(unittest.TestCase):
    def test_persistent_warning_then_expiry(self):
        h = MapHealth()
        h.observe("overmap", b"peer", b"", 1)
        msg = b"LogIGWPingPong: Warning: Server peer has not responded ping for "
        h.observe("arrakeen", b"local", msg + b"30.01 seconds", 1)
        progress = {"arrakeen": (1, 2)}
        self.assertFalse(h.alerts(progress, 1))
        h.observe("arrakeen", b"local", msg + b"90.02 seconds", 11)
        self.assertEqual(h.alerts(progress, 11), [("arrakeen", "ping", "overmap", 90)])
        self.assertFalse(h.alerts({"arrakeen": (1, 3)}, 87))

    def test_restart_and_stall(self):
        h = MapHealth()
        state = {"arrakeen": (1, 1)}
        self.assertFalse(h.alerts(state, 1))
        self.assertEqual(h.alerts(state, 31)[0][1], "stalled")
        h.observe("arrakeen", b"old", b"Executing StaticShutdownAfterError", 31)
        self.assertEqual(h.alerts(state, 32)[0][1], "fatal")
        h.observe("arrakeen", b"new", b"", 33)
        self.assertFalse(h.alerts({"arrakeen": (2, 1)}, 33))
        self.assertFalse(h.alerts({"arrakeen": (None, None)}, 34))
        self.assertEqual(h.alerts({"arrakeen": (None, None)}, 65)[0][1], "missing")

    def test_return_bursts_and_recovery(self):
        from scripts.map_performance import cadence

        ports = {7888: 1, 7889: 2, 7892: 3, 45000: 1, 45001: 2}
        lines = [f"{i/10} IP 127.0.0.1.7892 > 127.0.0.1.45001: UDP" for i in range(95)]
        lines += ["10 IP 127.0.0.1.45000 > 127.0.0.1.7889: UDP"] * 2
        times, rates = cadence(lines, ports, 7888, 45000)
        self.assertEqual(times, [10])
        h = MapHealth()
        for _ in range(2):
            h.record_rates(rates)
            self.assertFalse(h.alerts({}, 1))
        h.record_rates(rates)
        self.assertEqual(h.alerts({}, 1), [("overmap", "slow", "harko_village", 10)])
        h.record_rates({})
        self.assertFalse(h.alerts({}, 2))
