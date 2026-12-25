import datetime as dt
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import guard as g
import advisory
import peer_clock as pc


class Progress(unittest.TestCase):
    def test_expiry_reset_and_duplicate(self):
        a = [(0, 1800), (30, 1830), (60, 1860)]
        def result(rows, now=70):
            return pc.growing(pc.progress({'2': rows}, now))
        self.assertEqual(result(a), {'2': 1860})
        self.assertFalse(result(a, 121))
        self.assertFalse(result(a[:1]*5))
        self.assertFalse(result(a+[(70,30)]))
        self.assertFalse(result([(0,1800),(30,1800),(60,1800)]))
        self.assertFalse(result(a[:2]+[(80,1880)], 90))

    def test_native_recheck(self):
        with tempfile.TemporaryDirectory() as d:
            log = Path(d)/'sample'
            def line(t,w):
                stamp = dt.datetime.fromtimestamp(t,dt.timezone.utc).strftime('%Y.%m.%d-%H.%M.%S:000')
                return f'[{stamp}]LogIGWPingPong: Server demo has not responded ping for {w}.0 seconds\n'
            base = 1798100000
            data = ''.join(line(base+i,1800+i) for i in range(0,301,30))
            log.write_text(data)
            now = base+310
            def read():
                return pc.window(log, [], {'demo':1}, 2, now-600, now)[0]
            old = read()
            with patch.object(pc,'native_path',return_value=log):
                def confirm():
                    return pc.confirm(1,{1:{'sid':'demo'}},{2:old,3:old},{1,2,3},now,1800)
                self.assertEqual(confirm(),2)
                log.write_text(data+line(base+309,30))
                self.assertEqual(confirm(),0)
                self.assertEqual(read()['max_wait_s']['1'],2100)
                self.assertEqual(read()['routes']['1']['seconds'],30)
                log.unlink()
                self.assertEqual(confirm(),0)
                r,_ = pc.window(log,data.splitlines(),{'demo':1},2,now-600,now)
                self.assertFalse(r['routes'])

    def test_outbound_and_recovery(self):
        core = set(g.m.CORE)
        starts = {i:'1970-01-01T00:00:00Z' for i in core}
        d = dict(time=10000,issues=[],pending=[],online=0,
                 maps={i:dict(state='ready',listener=True,incoming=len(core)-1,outgoing=len(core)-1) for i in core},
                 signals={i:dict(routes={},native_ok=True) for i in core})
        old = advisory.monitor(d, starts, {}, core)
        starts[1]='1970-01-01T02:46:40Z'
        d['time']+=20
        old=advisory.monitor(d,starts,old,core)
        d['time']+=20
        d['signals'][1]['routes']={str(i):dict(at=d['time'],samples=3,seconds=1600) for i in (2,3,4)}
        result=advisory.monitor(d,starts,old,core)
        self.assertTrue(result['full'])
        self.assertEqual(result['outbound'],{'1':[2,3,4]})
        self.assertEqual(result['verification']['peer_activity'],'delayed')
        self.assertIn('relapse',result['verification'])
        self.assertFalse(g.accusations(d))
        self.assertTrue(advisory.notices(result,d['time']))

    def test_unchanged_peak_cannot_trigger(self):
        from test_guard import PeerLoss
        case = PeerLoss()
        case.setUp()
        old = {}
        for now in range(10000,10401,20):
            case.d['time'] = now
            for i in (2,3):
                summary = pc.progress({'1': [(10000,1800)]}, now)
                case.d['signals'][i].update(pings=pc.growing(summary),peak_wait_s={'1':1800})
            new = dict(time=now)
            self.assertIsNone(g.peer_decision(case.d,case.cs,old,new))
            old = new

    def test_display_latest_peak(self):
        s = {'Partition 3': dict(routes={'4': dict(seconds=119)},max_wait_s={'4':828})}
        self.assertIn('3→4 119s (10m peak 828s)',pc.describe(s))
        s['Partition 3']['routes'] = {}
        self.assertIn('no fresh warning',pc.describe(s))
