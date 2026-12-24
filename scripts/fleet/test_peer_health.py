import unittest
from unittest.mock import patch

import peer_health
import self_guard
import observe
from settings import CORE


class PeerHealth(unittest.TestCase):
    def test_stale_and_future_samples(self):
        self.assertEqual(peer_health.retain({'old': 0, 'recent': 1, 'future': 601}, 600),
                         {'recent': 1})

    def test_full_mesh_still_warns(self):
        self.assertIn('full link counts', peer_health.notice(True, [], [], 5, True))
        self.assertNotIn('full link counts', peer_health.notice(True, [1], [], 5, True))
        self.assertNotIn('full link counts', peer_health.notice(True, [], [], 5, False))
        self.assertFalse(peer_health.notice(False, [], [], 5, True))

    def test_polar_counter_and_rule(self):
        self.assertEqual(7929 in observe.PORTS, 38 in CORE)
        self.assertEqual(dict(zip(self_guard.ports, self_guard.names))[7929], 'extra_38')
        with patch.object(self_guard, 'address', '192.0.2.30', create=True):
            rule = self_guard.setup(7929, ('system.slice/docker-test.scope', 1))
        self.assertIn('oifname "lo" ip daddr 192.0.2.30 udp dport 7929', rule)
        self.assertIn('socket cgroupv2 level 2 "system.slice/docker-test.scope"', rule)
        self.assertNotIn('7888', rule)
