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


class NativeClock(unittest.TestCase):
    def setUp(self):
        import tempfile
        from pathlib import Path
        import sys
        sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
        import peer_clock
        self.clock = peer_clock
        root = tempfile.TemporaryDirectory()
        self.addCleanup(root.cleanup)
        self.file = Path(root.name) / 'game.log'
        self.ping = ('[2026.12.24-04.00.00:000]LogIGWPingPong: '
                     'Server demo has not responded ping for 120.0 seconds')
        self.t = peer_clock.timestamp(self.ping)
        self.ack = '[2026.12.24-04.00.01:000]LogNetTraffic: Missed Acks: AckedSeq: 3 Count: 127'
        self.delivery = '2026-12-24T06:50:14.000000000Z '

    def read(self, raw, now):
        return self.clock.transport(self.file, raw, {'demo': 3}, 2, now-600, now)

    def test_delayed_delivery_is_historical(self):
        self.file.write_text(self.ping+'\n')
        summary, paths = self.read([self.delivery+self.ping, self.delivery+self.ack], self.t+10214)
        self.assertFalse(paths)
        self.assertEqual(summary['clock']['max_delivery_lag_s'], 10214)
        self.assertEqual(summary['clock']['late_docker'], 2)
        self.assertEqual(summary['ack_events'], 0)

    def test_native_first_and_dedup(self):
        self.file.write_text(self.ping+'\n'+self.ack+'\n')
        for raw in ([], [self.delivery+self.ping, self.delivery+self.ack]):
            summary, paths = self.read(raw, self.t+100)
            self.assertEqual(paths, {'2→3': self.t})
            self.assertEqual(summary['pings'], 1)
            self.assertEqual(summary['ack_events'], 1)
            self.assertNotIn('demo', str(summary))

    def test_unknown_time_and_fallback(self):
        summary, paths = self.read(['Missed Acks: Count: 40', self.ping, 'NumOutRec 2047'], self.t+2)
        self.assertEqual(summary['clock']['native_unavailable'], 1)
        self.assertEqual(summary['clock']['unverified_time'], 1)
        self.assertEqual(summary['overflows'], 1)
        self.assertEqual(paths, {'2→3': self.t})

    def test_partial_and_rotated(self):
        self.file.write_text(self.ping)
        self.assertFalse(self.read([], self.t+1)[1])
        self.file.rename(self.file.with_suffix('.old'))
        self.file.write_text(self.ack+'\n')
        self.assertEqual(self.read([], self.t+5)[0]['ack_events'], 1)

    def test_future_and_expiry(self):
        self.file.write_text(self.ping+'\n')
        self.assertFalse(self.read([], self.t-10)[1])
        self.assertFalse(self.read([], self.t+601)[1])

    def test_color_and_rounding_preserve_multiplicity(self):
        self.file.write_text((self.ping+'\n') * 2)
        alternate = self.delivery+self.ping.replace(':000]', ':001]')+'\x1b[0m'
        self.assertEqual(self.read([alternate], self.t+2)[0]['pings'], 2)
        self.assertEqual(self.read([alternate]*3, self.t+2)[0]['pings'], 3)

    def test_unknown_peer_and_self(self):
        self.file.write_text(self.ping.replace('demo', 'missing')+'\n')
        self.assertEqual(self.read([], self.t+5)[1], {'2→unknown': self.t})
        self.file.write_text(self.ping+'\n')
        summary, paths = self.clock.transport(self.file, [], {'demo': 2}, 2, self.t-1, self.t+1)
        self.assertEqual(summary['self_pings'], 1)
        self.assertFalse(paths)

    def test_heartbeat_gate(self):
        import json
        def report(t, ready=True, owner='test'):
            return 'received server state message: '+json.dumps(
                dict(partitionId=2, serverId=owner, ready=ready, reportTimestamp=t))
        def gate(*rows):
            return self.clock.ready_reports(rows, {2: dict(sid='test')}, 100)
        self.assertEqual(gate(report(60), report(90)), {2})
        for row in [report(90), report(85, False), report(85, owner='replaced'),
                    report(1), report(110), 'received server state message: {']:
            self.assertFalse(gate(report(90), row))

    def test_complete_status_header_with_truncated_settings(self):
        header = 'received server state message: {"reportTimestamp":%d,"partitionId":2,"serverId":"test","ready":true,'
        rows = [header % t + '"settings":{' for t in (70, 90)]
        farm = {2: dict(sid='test')}
        self.assertEqual(self.clock.ready_reports(rows, farm, 100), {2})
        self.assertFalse(self.clock.ready_reports([s[:-18] for s in rows], farm, 100))

    def test_advisory_uses_event_time_and_excludes_pre_restart_waits(self):
        import advisory
        def warnings(peer_start, now):
            starts = {1:'1970-01-01T00:00:00Z', 2:peer_start}
            window = dict(max_wait_s={'2': 1900}, wait_times={'2': 100})
            data = dict(time=now, issues=['fixture'], signals={1:dict(peer_window=window)}, maps={})
            return advisory.monitor(data, starts, {}, set(starts))['warnings']
        self.assertEqual(warnings('1970-01-01T00:00:00Z', 699)['2']['time'], 100)
        self.assertFalse(warnings('1970-01-01T00:00:00Z', 700))
        self.assertFalse(warnings('1970-01-01T00:02:00Z', 150))


class SustainedWaits(unittest.TestCase):
    def test_holdoff_before_alarm_and_stable_text(self):
        alarms, current = peer_health.sustained({2: {'8': 2100, 'unknown': 9000, '2': 5000}}, {'2', '8'}, {}, 10000)
        self.assertEqual(current, {'2->8': 10000})
        self.assertFalse(alarms)
        alarms, current = peer_health.sustained({2: {'8': 4000}}, {'2', '8'}, current, 10300)
        self.assertEqual(current, {'2->8': 10000})
        self.assertEqual(alarms, {'Partition 8 has not answered pings from partition 2 for over 30 minutes'})

    def test_threshold_and_clearing(self):
        self.assertEqual(peer_health.sustained({2: {'8': 1799}}, {'8'}, {}, 0), (set(), {}))
        prior = {'2->8': 9000, '3->8': 9900}
        alarms, current = peer_health.sustained({2: {'8': 2000}}, {'8'}, prior, 10000)
        self.assertEqual(current, {'2->8': 9000})
        self.assertTrue(alarms)
        self.assertEqual(peer_health.sustained({}, {'8'}, current, 10100), (set(), {}))
