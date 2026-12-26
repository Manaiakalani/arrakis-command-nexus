import unittest, tempfile, pathlib, sys
from unittest.mock import patch
import map_recovery as job
crash = 'Signal 11 caught.\nMalloc Size=262146'

class Recovery(unittest.TestCase):

    def test_pair(self):
        self.assertTrue(job.failed(crash))
        self.assertTrue(job.failed('Unhandled Exception: SIGSEGV: invalid attempt to read memory at address 0x10\n\nFatal error!'))
        for entry in ('Join succeeded', 'Fatal error!', 'Signal 11 caught.', 'Timeout'):
            self.assertFalse(job.failed(entry))

    @patch.object(job.restart_safety, 'allowed', return_value=True)
    def test_action(self, allowed):
        info = 'abc start running'
        for (new_info, new_log, expect) in [(info, crash, 1), (info, crash + '\nJoin succeeded', 0), ('abc new running', crash, 0)]:
            with tempfile.TemporaryDirectory() as d, patch.object(job, 'root', pathlib.Path(d)), patch.object(job.time, 'sleep'), patch.object(sys, 'argv', ['test', '--apply']), patch.object(job, 'cmd', side_effect=[info, crash, new_info, new_log, 'abc', info, crash]) as cmd:
                job.check('testing')
                if expect:
                    job.check('testing')
                self.assertEqual(sum((c.args[0] == 'restart' for c in cmd.call_args_list)), expect)
    def test_watchdog_refuses_occupancy_even_after_final_check(self):
        info = 'abc start running'
        for checks in ([False], [True, False], [True, True, False]):
            with tempfile.TemporaryDirectory() as d, patch.object(job, 'root', pathlib.Path(d)), \
                    patch.object(job.time, 'sleep'), patch.object(sys, 'argv', ['test', '--apply']), \
                    patch.object(job.restart_safety, 'allowed', side_effect=checks), \
                    patch.object(job, 'cmd', side_effect=[info, crash, info, crash]) as cmd:
                job.check('testing')
                self.assertFalse(any(c.args[0] == 'restart' for c in cmd.call_args_list))

if __name__ == '__main__':
    unittest.main()
