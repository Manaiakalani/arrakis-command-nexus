import guard as g
import unittest
import os, tempfile, time
from pathlib import Path
from unittest.mock import patch, MagicMock
from contextlib import ExitStack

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


class PeerLoss(unittest.TestCase):
    def setUp(self):
        self.full = len(g.m.CORE) - 1
        self.d = dict(time=10000, issues=[], pending=[], online=0,
                      maps={i: dict(listener=True, state='ready' if i in g.m.CORE else 'sleeping',
                                    incoming=self.full if i in g.m.CORE else 0,
                                    outgoing=self.full if i in g.m.CORE else 0) for i in g.names},
                      signals={i: dict(pings={}) for i in g.m.CORE})
        self.cs = {i: ('running', '1970-01-01T00:00:00Z', 'cid' + str(i)) for i in g.m.CORE}

    def test_context_gates(self):
        self.assertTrue(g.peer_context(self.d, self.cs))
        self.assertEqual(g.peer_losses(self.d), {})
        for key, value in [('online', 1), ('pending', [3]), ('issues', ['manager'])]:
            with patch.dict(self.d, {key: value}):
                self.assertFalse(g.peer_context(self.d, self.cs))
        with patch.dict(self.cs, {1: ('running', '1970-01-01T02:50:00Z', 'cid1')}):
            self.assertFalse(g.peer_context(self.d, self.cs))
        with patch.dict(self.d['maps'][4], incoming='x'):
            self.assertFalse(g.peer_context(self.d, self.cs))
        self.d['maps'][19]['state'] = 'ready'
        self.assertFalse(g.peer_context(self.d, self.cs))

    def test_deficit_selection(self):
        core = sorted(g.m.CORE)
        self.d['maps'][core[2]]['incoming'] = self.full - 1
        self.d['maps'][core[3]]['outgoing'] = 1
        old, new = {}, {'time': 10000}
        for t in range(10000, 10301, 20):
            self.d['time'] = t
            old, new = new, {'time': t}
            self.assertEqual(g.peer_candidate(self.d, self.cs, old, new),
                             core[3] if t == 10300 else None)
        self.d['time'] += 91
        self.assertIsNone(g.peer_candidate(self.d, self.cs, new, {}))

    def test_accused_target_preferred_over_bystander(self):
        core = sorted(g.m.CORE)
        accused, bystander = core[-1], core[0]
        self.d['maps'][bystander]['incoming'] = self.full - 1
        self.d['signals'][core[1]]['pings'] = {str(accused): 2000}
        self.d['signals'][core[2]]['pings'] = {str(accused): 4500, 'unknown': 9000, str(core[2]): 7000}
        self.assertEqual(g.accusations(self.d), {accused: 2})
        old, new = {}, {'time': 10000}
        for t in range(10000, 10901, 20):
            self.d['time'] = t
            old, new = new, {'time': t}
            self.assertEqual(g.peer_candidate(self.d, self.cs, old, new),
                             accused if t == 10900 else None)
        # Without votes the same deficit falls back to the bystander, and a
        # single accuser or a wait below the threshold selects no one.
        self.d['signals'][core[2]]['pings'] = {}
        self.d['time'] = 11500
        old = dict(time=11480, peer_since={str(bystander): 10000, str(accused): 10000},
                   peer_evidence={str(bystander): 'links', str(accused): 'pings'})
        self.assertEqual(g.peer_candidate(self.d, self.cs, old, {}), bystander)
        self.d['signals'][core[1]]['pings'] = {str(accused): 1799}
        self.d['maps'][bystander]['incoming'] = self.full
        self.assertIsNone(g.peer_candidate(self.d, self.cs, old, {}))

    def test_accusation_without_deficit(self):
        core = sorted(g.m.CORE)
        accused = core[-1]
        for i in (core[1], core[2]):
            self.d['signals'][i]['pings'] = {str(accused): 2400}
        old, new = {}, {'time': 10000}
        for t in range(10000, 10301, 20):
            self.d['time'] = t
            old, new = new, {'time': t}
            self.assertEqual(g.peer_candidate(self.d, self.cs, old, new),
                             accused if t == 10300 else None)
        self.d['signals'][core[2]]['pings'] = {}
        self.d['time'] += 91
        self.assertIsNone(g.peer_candidate(self.d, self.cs, new, {}))

    def test_timer_resets_on_evidence_change(self):
        old = dict(time=9980, peer_since={'1': 9000})
        for expected in ('links', 'pings', 'both', 'links'):
            self.d['maps'][1]['incoming'] = self.full if expected == 'pings' else 0
            for i in (2, 3):
                self.d['signals'][i]['pings'] = {} if expected == 'links' else {'1': 2500}
            new = {'time': self.d['time']}
            self.assertIsNone(g.peer_candidate(self.d, self.cs, old, new))
            self.assertEqual(new['peer_since'], {'1': self.d['time']})
            self.assertEqual(new['peer_evidence'], {'1': expected})
            self.d['time'] += 20
            old = new

    def test_peer_due_windows(self):
        self.assertFalse(g.peer_due(self.d, {1: 2}, {}, 1, {'1': 9101}))
        self.assertTrue(g.peer_due(self.d, {1: 2}, {}, 1, {'1': 9100}))
        self.assertTrue(g.peer_due(self.d, {1: 2, 4: 1}, {}, 1, {'1': 9700}))
        self.assertTrue(g.peer_due(self.d, {}, {1: 2}, 1, {'1': 9700}))
        self.assertFalse(g.peer_due(self.d, {}, {1: 2}, 2, {'2': 9000}))
        self.assertFalse(g.peer_due(self.d, {1: 2}, {}, 1, {}))

    def test_fingerprint_and_repeat(self):
        fingerprint = g.peer_fingerprint({3: 1, 4: 4}, {8: 2})
        self.assertEqual(fingerprint, dict(losses={'3': 1, '4': 4}, accused=[8]))
        self.assertFalse(g.peer_repeat({}, fingerprint, 10000))
        self.assertFalse(g.peer_repeat({'peer_fingerprint': dict(fingerprint, time=9800)},
                                       g.peer_fingerprint({3: 1}, {8: 2}), 10000))
        self.assertTrue(g.peer_repeat({'peer_fingerprint': dict(fingerprint, time=9800)},
                                      fingerprint, 10000))
        stale = {'peer_fingerprint': dict(fingerprint, time=10000 - g.REPEAT_WINDOW - 1)}
        self.assertFalse(g.peer_repeat(stale, fingerprint, 10000))

    def test_decision_latches_repeat(self):
        core = sorted(g.m.CORE)
        accused = core[-1]
        for i in (core[1], core[2]):
            self.d['signals'][i]['pings'] = {str(accused): 2400}
        self.d['time'] = 10300
        old = dict(time=10280, peer_since={str(accused): 10000}, peer_evidence={str(accused): 'pings'})
        target, why, evidence = g.peer_decision(self.d, self.cs, old, {})
        self.assertEqual(target, accused)
        self.assertEqual(why, g.PEER_LOSS)
        self.assertEqual(evidence['votes'], {accused: 2})
        recorded = dict(evidence['fingerprint'], time=10280)
        target, why, evidence = g.peer_decision(self.d, self.cs, dict(old, peer_fingerprint=recorded), {})
        self.assertEqual(why, g.PEER_LOSS + ' unchanged after preventive restart')
        self.assertIsNone(evidence)

    def test_manager_update_during_snapshot(self):
        with patch.object(g.time, 'time', return_value=101.2):
            self.assertTrue(g.manager_fresh({'updated': 101}))
            self.assertTrue(g.manager_fresh({'updated': 72}))
            self.assertFalse(g.manager_fresh({'updated': 71}))
            self.assertFalse(g.manager_fresh({'updated': 102}))

    def test_preventive_cooldown_windows(self):
        fresh = dict(self.d, online=1)
        container = ('running', '1970-01-01T00:00:00Z', 'cid8')
        with tempfile.TemporaryDirectory() as tmp, patch.object(g, 'root', Path(tmp)), \
                patch.object(g.time, 'sleep'), patch.object(g, 'owned', return_value=True), \
                patch.object(g, 'snapshot', return_value=(fresh, {}, self.cs)):
            marker = g.root / 'preventive.last'
            marker.touch()
            age = time.time() - 899
            os.utime(marker, (age, age))
            self.assertEqual(g.recover(8, container, 'test'), 'cooldown')
            age = time.time() - 901
            os.utime(marker, (age, age))
            self.assertEqual(g.recover(8, container, 'test'), 'recheck refused')
            # A map restarted preventively stays blocked for the full hour.
            g.save(g.root / (g.names[8] + '.json'), [time.time() - 3599])
            self.assertEqual(g.recover(8, container, 'test'), 'cooldown')


class PreventiveGates(unittest.TestCase):
    def setUp(self):
        stack = ExitStack()
        self.addCleanup(stack.close)
        self.enter = stack.enter_context
        self.lines = []
        for i, name in g.maps.items():
            self.lines.append(f'rabbitmq_detailed_queue_consumers{{queue="{name}_travelAgency"}} 1')
            self.lines.append(f'rabbitmq_detailed_queue_messages{{queue="{name}_travelAgency"}} 0')
            if i in g.m.CORE:
                self.lines.append(f'rabbitmq_detailed_queue_messages{{queue="travelAgency_{name}{i}"}} 0')
                self.lines.append(f'rabbitmq_detailed_queue_consumers{{queue="travelAgency_{name}{i}"}} 0')
        response = MagicMock()
        response.__enter__.return_value.read.side_effect = lambda: '\n'.join(self.lines).encode()
        self.enter(patch.object(g.urllib.request, 'urlopen', return_value=response))

    def test_queue_depth_coverage(self):
        self.assertTrue(g.travel_queues_idle())
        original = self.lines[:]
        for prefix in ('rabbitmq_detailed_queue_consumers', 'rabbitmq_detailed_queue_messages{queue="travelAgency_',
                       'rabbitmq_detailed_queue_messages{queue="' + g.maps[1] + '_travelAgency'):
            self.lines = original[:]
            self.lines.remove(next(line for line in self.lines if line.startswith(prefix)))
            self.assertFalse(g.travel_queues_idle())
        self.lines = original + [f'rabbitmq_detailed_queue_messages{{queue="travelAgency_{g.maps[1]}1"}} 1']
        self.assertFalse(g.travel_queues_idle())

    def test_delivery_queues_are_transient(self):
        self.lines = [line for line in self.lines if 'queue="travelAgency_' not in line]
        self.assertTrue(g.travel_queues_idle())
        for i in (1, 3, 19):
            name = f'travelAgency_{g.maps[i]}{i}'
            self.lines.append(f'rabbitmq_detailed_queue_consumers{{queue="{name}"}} 0')
            self.assertFalse(g.travel_queues_idle())
            self.lines.append(f'rabbitmq_detailed_queue_messages{{queue="{name}"}} 0')
            self.assertTrue(g.travel_queues_idle())
        self.lines.append('rabbitmq_detailed_channel_messages_delivered_total{queue="travelAgency_extra"} 5')
        self.assertFalse(g.travel_queues_idle())
        self.lines.insert(0, 'rabbitmq_detailed_queue_messages{queue="travelAgency_extra"} 0')
        self.assertTrue(g.travel_queues_idle())
        self.lines.append('rabbitmq_detailed_queue_messages{queue="travelAgency_extra"} 2')
        self.assertFalse(g.travel_queues_idle())

    def test_final_recheck(self):
        root = Path(self.enter(tempfile.TemporaryDirectory()))
        for obj, attr in ((g, 'root'), (g, 'ops'), (g.m, 'DASH'), (g.m, 'BASE')):
            self.enter(patch.object(obj, attr, root))
        case = PeerLoss()
        case.setUp()
        self.enter(patch.object(g, 'snapshot', return_value=(case.d, {}, case.cs)))
        self.enter(patch.object(g.time, 'sleep'))
        clock = self.enter(patch.object(g.time, 'time', return_value=10001))
        run = self.enter(patch.object(g.m, 'run', return_value=case.cs[8][1]))
        self.enter(patch.object(g, 'owned', return_value=True))
        event = self.enter(patch.object(g.fatal, 'event'))
        idle = {i: (True, 0, False, 0) for i in g.maps}
        farm = self.enter(patch.object(g.m, 'farm', return_value=idle))
        self.enter(patch.object(g.restart_safety, 'allowed', return_value=True))
        self.enter(patch.object(g.restart_safety, 'sample', side_effect=lambda m, maps, ops, rows:
                                (1, 'occupied') if any(r[1] for r in rows.values()) else (0, 'clear')))
        def recover():
            return g.recover(8, case.cs[8], 'test')
        with patch.object(g, 'travel_queues_idle', return_value=False):
            self.assertEqual(recover(), 'queue')
        with patch.dict(idle, {1: (True, 1, False, 1)}):
            self.assertEqual(recover(), 'session')
        for marker in ('wake-4', 'fleet-request-4', 'guard.pause'):
            path = root / marker
            farm.side_effect = lambda _: path.touch() or idle
            self.assertEqual(recover(), 'paused' if marker == 'guard.pause' else 'travel requested')
            path.unlink()
        farm.side_effect = lambda _: setattr(clock, 'return_value', 10006) or idle
        self.assertEqual(recover(), 'stale')
        self.assertFalse((root / 'preventive.last').exists())
        farm.side_effect = None
        clock.return_value = 10001
        event.side_effect = lambda *_: (root / 'wake-4').touch()
        self.assertEqual(recover(), 'travel requested')
        self.assertTrue(all(call.args[0] == 'inspect' for call in run.call_args_list))

if __name__ == '__main__':
    unittest.main()
