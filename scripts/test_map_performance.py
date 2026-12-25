import unittest
from unittest.mock import patch

from scripts.map_performance import MAPS, MapHealth, configured_maps


class ConfigTest(unittest.TestCase):
    def test_default_maps_match_log_directories(self):
        # Names must match data/server-saved/<name> on the six-core fleet.
        self.assertEqual(
            set(MAPS.values()),
            {"survival_1", "overmap", "deep_desert_1", "arrakeen", "harko_village", "extra_38"},
        )
        self.assertEqual(MAPS[2], "deep_desert_1")
        self.assertEqual(MAPS[41], "extra_38")
        with patch.dict("os.environ", {}, clear=True):
            self.assertEqual(configured_maps(), MAPS)

    def test_dune_map_ports_override(self):
        with patch.dict("os.environ", {"DUNE_MAP_PORTS": "0:survival_1,1:overmap,41:extra_38"}):
            self.assertEqual(configured_maps(), {0: "survival_1", 1: "overmap", 41: "extra_38"})
        with patch.dict("os.environ", {"DUNE_MAP_PORTS": "bogus"}):
            self.assertEqual(configured_maps(), MAPS)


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

    def test_unresolved_peer_ping_still_alerts(self):
        h = MapHealth()
        msg = b"LogIGWPingPong: Warning: Server unknownpcid has not responded ping for "
        h.observe("deep_desert_1", b"local", msg + b"120.01 seconds", 10)
        alerts = h.alerts({"deep_desert_1": (1, 2)}, 10)
        self.assertIn(("deep_desert_1", "ping", "unresolved", 120), alerts)
        self.assertNotIn(
            ("deep_desert_1", "ping", "unresolved", 120), h.alerts({"deep_desert_1": (1, 2)}, 86)
        )

    def test_identity_from_inactive_map_resolves_peer(self):
        # Identities register from every globbed log, so a ping warning resolves
        # even when the peer map is outside the active event set.
        h = MapHealth()
        h.observe("extra_38", b"pcid-extra", b"", 1)
        h.observe("deep_desert_1", b"pcid-dd", b"", 1)
        msg = b"LogIGWPingPong: Warning: Server pcid-extra has not responded ping for "
        h.observe("deep_desert_1", b"pcid-dd", msg + b"95.02 seconds", 5)
        alerts = h.alerts({"deep_desert_1": (1, 1)}, 5)
        self.assertIn(("deep_desert_1", "ping", "extra_38", 95), alerts)

    def test_cadence_includes_offset_41(self):
        from scripts.map_performance import cadence

        ports = {7888: 1, 7929: 6, 45000: 1}
        lines = [f"{i/10} IP 127.0.0.1.45000 > 127.0.0.1.7929: UDP" for i in range(5)]
        times, rates = cadence(lines, ports, 7888, 45000)
        self.assertEqual(len(times), 5)
        self.assertFalse(rates)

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

class ReturnSizeTest(unittest.TestCase):
    def test_length_only_without_changes_to_cadence(self):
        from scripts.map_performance import cadence
        ports = {7888: 1, 7889: 2, 45000: 1, 45001: 2}
        lines = [f"{i/20} IP 127.0.0.1.7889 > 127.0.0.1.45000: UDP, length 39" for i in range(190)]
        lines += ["9.5 IP 127.0.0.1.7889 > 127.0.0.1.45000: UDP",
                  "9.6 IP 127.0.0.1.7889 > 127.0.0.1.45001: UDP, length 11"]
        sizes = {}
        result = cadence(lines, ports, 7888, 45000, sizes=sizes)
        self.assertEqual(result, cadence(lines, ports, 7888, 45000))
        self.assertEqual(sizes, {("survival_1", "overmap"): [190, 190*67]})

    def test_return_shift_is_only_a_diagnostic(self):
        h = MapHealth()
        def read(t, mean):
            return h.size_watch([("a", "b", 200, mean)], t)
        self.assertFalse(read(10, 67))
        self.assertFalse(read(20, 39))
        self.assertFalse(read(30, 67))
        self.assertEqual(read(40, 67), [("a", "b")])
        self.assertFalse(h.alerts({}, 40))
        self.assertFalse(read(60, 67))
        self.assertFalse(read(70, 39))
        self.assertFalse(read(80, 67))
        h.observe("a", b"replacement", b"", 85)
        self.assertFalse(read(90, 67))
