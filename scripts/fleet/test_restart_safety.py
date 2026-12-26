import io
import json
import tempfile
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import restart_safety as gate


class Safety(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.maps = {i: f'map{i}' for i in range(1, 42)}
        self.rows = {i: (i <= 6, 0, True, 2) for i in self.maps}
        self.now = int(time.time())
        self.values = (2, 2, 0, 0, 0, 0, 0, 6)
        self.fleet = dict(updated=self.now, maps={})
        for i, name in self.maps.items():
            self.fleet['maps']['dune-awakening-' + name + '-1'] = dict(
                state='ready' if i <= 6 else 'sleeping', players=0, online=2, partition=i)
            if i <= 6:
                log = self.root / 'data/server-saved' / name / 'Logs' / f'DuneSandbox_PIDX-{i}.log'
                log.parent.mkdir(parents=True)
                log.write_text('[2020.01.01-00.00.00]Join succeeded\n')
        self.fleet_path = self.root / 'fleet-status.json'
        self.fleet_path.write_text(json.dumps(self.fleet))
        self.history = [dict(time=self.now-i, restart_status='clear', pending=[], online=0)
                        for i in range(120, -1, -20)]
        self.history_path = self.root / 'partition-history.jsonl'
        self.history_path.write_text(''.join(json.dumps(x)+'\n' for x in self.history))
        self.m = SimpleNamespace(BASE=self.root, GAME=self.root, DASH=self.root, METRICS='mock',
                                 CORE=set(range(1,7)), FIXED={}, SERVICES=self.maps,
                                 farm=lambda _: self.rows, read=lambda _: {i:[k] for i,k in self.maps.items()})
        self.metrics = ''.join(self.queue(name+'_travelAgency', True) for name in self.maps.values())
        for target, name, callback in [(gate.urllib.request, 'urlopen',
                                         lambda *a, **k: io.BytesIO(self.metrics.encode())),
                                        (gate, 'counts', lambda _: self.values)]:
            ctx = patch.object(target, name, side_effect=callback)
            ctx.start()
            self.addCleanup(ctx.stop)

    @staticmethod
    def queue(q, consumer=False):
        suffix = '{queue="' + q + '"} '
        return (('rabbitmq_detailed_queue_consumers'+suffix+'1\n' if consumer else '')
                + ''.join(metric+suffix+'0\n' for metric in sorted(gate.DEPTHS)))

    def allowed(self):
        return gate.allowed(self.m, self.root)

    def test_only_confirmed_replacements_ignored(self):
        self.assertTrue(self.allowed())
        for values in [(2,1,0,0,0,0,0,6), (2,2,1,0,0,0,0,6), (2,2,0,1,0,0,0,6),
                       (2,2,0,0,1,0,0,6), (2,2,0,0,0,1,0,6), (2,2,0,0,0,0,1,6),
                       (2,2,0,0,0,0,0,5), (0,0,0,0,0,0,0,6)]:
            self.values = values
            self.assertFalse(self.allowed(), values)

    def test_queues(self):
        base = self.metrics
        self.metrics += self.queue('travelAgency_dynamic')
        self.assertTrue(self.allowed())
        for metric in gate.DEPTHS:
            self.metrics = base.replace(metric + '{queue="map3_travelAgency"} 0',
                                        metric + '{queue="map3_travelAgency"} 1')
            self.assertFalse(self.allowed())
            self.metrics = base + metric + '{queue="travelAgency_dynamic"} 0\n'
            self.assertFalse(self.allowed())
        self.metrics = base.replace(self.queue('map8_travelAgency', True), '')
        self.assertFalse(self.allowed())

    def test_log_and_wake_veto(self):
        for marker in ['wake-3', 'fleet-request-wake-2', 'guard.pause','disabled']:
            path = self.root / marker
            path.touch()
            self.assertFalse(self.allowed())
            path.unlink()
        path = self.root / 'data/server-saved/map2/Logs/DuneSandbox_PIDX-2.log'
        for text in ['Login request','Join succeeded','Initiating travel','UNetConnection::Close:']:
            path.write_text(time.strftime('[%Y.%m.%d-%H.%M.%S]', time.gmtime()) + text)
            self.assertFalse(self.allowed())
        path.unlink()
        self.assertFalse(self.allowed())

    def test_gaps_and_source_failures(self):
        self.assertTrue(self.allowed())
        self.assertFalse(gate.quiet(self.history[1:], self.now))
        self.assertFalse(gate.quiet(self.history, self.now+36))
        self.assertFalse(gate.quiet(self.history[:2]+self.history[3:], self.now))
        self.history[1]['pending'] = [38]
        self.assertFalse(gate.quiet(self.history, self.now))
        with patch.object(gate, 'counts', side_effect=TimeoutError):
            self.assertFalse(self.allowed())
        self.fleet_path.write_text('broken')
        self.assertFalse(self.allowed())

    def test_late_evidence_after_empty_database_read(self):
        log = self.root / 'data/server-saved/map1/Logs/DuneSandbox_PIDX-1.log'
        original = log.read_bytes(), self.metrics, self.history_path.read_bytes()
        for change in ('queue', 'unacked', 'login', 'travel', 'players', 'online',
                       'starting', 'history', 'marker', 'missing'):
            def count(_):
                row = self.fleet['maps']['dune-awakening-map1-1']
                if change in ('queue', 'unacked'):
                    metric = 'rabbitmq_detailed_queue_messages' + ('_unacked' if change == 'unacked' else '')
                    label = metric + '{queue="map38_travelAgency"} '
                    self.metrics = self.metrics.replace(label + '0', label + '1')
                elif change in ('login', 'travel'):
                    msg = 'Login request' if change == 'login' else 'Initiating travel'
                    log.write_text(time.strftime('[%Y.%m.%d-%H.%M.%S]', time.gmtime()) + msg)
                elif change == 'history':
                    with self.history_path.open('a') as f:
                        f.write(json.dumps(dict(self.history[-1], pending=[38])) + '\n')
                elif change == 'marker':
                    (self.root / 'wake-38').touch()
                elif change == 'missing':
                    self.fleet_path.unlink()
                else:
                    field, value = ('state', 'starting') if change == 'starting' else (change, 1)
                    old = row[field]
                    row[field] = value
                    self.fleet_path.write_text(json.dumps(self.fleet))
                    row[field] = old
                return self.values

            with self.subTest(change=change), patch.object(gate, 'counts', side_effect=count):
                self.assertFalse(self.allowed())
            log.write_bytes(original[0])
            self.metrics = original[1]
            self.history_path.write_bytes(original[2])
            self.fleet_path.write_text(json.dumps(self.fleet))
            (self.root / 'wake-38').unlink(missing_ok=True)
        self.assertTrue(self.allowed())

    def test_expiry_and_ambiguous_evidence(self):
        with patch.object(gate.time, 'monotonic', side_effect=[1, 2.5]):
            self.assertFalse(self.allowed())
        clock = [self.now]
        def delayed(_):
            clock[0] += 2
            return self.values
        with patch.object(gate.time, 'time', side_effect=lambda: clock[0]), \
                patch.object(gate, 'counts', side_effect=delayed):
            self.fleet['updated'] = self.now - 29
            self.fleet_path.write_text(json.dumps(self.fleet))
            self.assertFalse(self.allowed())
            self.fleet['updated'] = self.now
            self.fleet_path.write_text(json.dumps(self.fleet))
            clock[0] = self.now + 34
            self.fleet['updated'] = clock[0]
            self.fleet_path.write_text(json.dumps(self.fleet))
            self.assertFalse(self.allowed())
        self.fleet['updated'] = self.now
        self.fleet_path.write_text(json.dumps(self.fleet))
        extra = 'rabbitmq_detailed_queue_consumers{queue="map38_travelAgency"} 0\n'
        self.assertFalse(gate.queues_empty(self.metrics + extra, self.maps))
        (self.root / 'data/server-saved/map1/Logs/DuneSandbox_PIDX-1.log').write_bytes(b'')
        self.assertFalse(self.allowed())
