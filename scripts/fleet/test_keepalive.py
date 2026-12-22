import subprocess
import unittest
from pathlib import Path


class Keepalive(unittest.TestCase):
    def test_launch_arguments(self):
        launcher = Path(__file__).resolve().parents[1] / 'survival-pre-start.sh'
        subprocess.run(['bash', '-n', launcher], check=True)
        block = launcher.read_text().split('# BEGIN optional core keepalive\n')[1].split('# END optional core keepalive')[0]
        for enabled in (False, True):
            script = 'set -eu\n' + block.replace('/workspace/config/enable-core-keepalive-2205802',
                                                '/dev/null/nonexistent' if not enabled else str(launcher))
            script += 'printf "%s\\0" "$@"\n'
            for port in range(7777, 7823):
                for extra in ([], ['-ini:Dreamworld:[driver]:KeepAliveTime=1']):
                    args = ['-FarmRegion=North America', f'-Port={port}', f'-IGWPort={port + 111}', *extra]
                    result = subprocess.check_output(['bash', '-s', '--', *args], input=script.encode())
                    expected = args.copy()
                    if enabled and port <= 7781 and not extra:
                        expected.append('-ini:Dreamworld:[/Script/InfiniteGameWorlds.IgwNetDriver]:KeepAliveTime=0.025')
                    self.assertEqual(result.decode().split(chr(0))[:-1], expected)
