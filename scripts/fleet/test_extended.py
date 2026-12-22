import unittest
import advisory
class Review(unittest.TestCase):
    def run_case(self,bad,skip=()):
        old={}
        for t in range(-20,641,20):
            if t in skip:continue
            maps={i:dict(state='ready',listener=True,incoming=4,outgoing=4) for i in [1,2,3,4,8]}
            if t in bad:maps[4]['incoming']=3
            data=dict(time=1000+t,maps=maps,signals={i:{} for i in maps},issues=[])
            old=advisory.monitor(data,{i:str(int(t>=0 and i==1)) for i in maps},old,set(maps))
        return old
    def test_residual(self):
        r=self.run_case(range(0,650,20))
        self.assertEqual(r['verification']['status'],'unverified')
        self.assertTrue(r['verification']['target_links_ok'])
        self.assertEqual(r['verification']['affected'],[4])
        self.assertIn('Restarted map links healthy',advisory.display(r,r['time'],'')[1])
    def test_latched(self):
        self.assertEqual(self.run_case([360])['verification']['ten_minute'],'relapsed')
        self.assertEqual(self.run_case([])['verification']['ten_minute'],'sustained')
    def test_gap(self):
        self.assertEqual(self.run_case([],range(200,340,20))['verification']['ten_minute'],'incomplete')
