"""No live Docker, queue or scheduler calls."""
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch, Mock

import install
import manager
import seed


class ProvisionTests(unittest.TestCase):
    def test_catalog(self):
        rows = install.CATALOG
        self.assertEqual({r["id"] for r in rows}, set(range(1, 42)))
        self.assertEqual(len({r["service"] for r in rows}), 41)
        self.assertEqual(len({r["name"] for r in rows}), 41)
        self.assertEqual({r["port"] for r in rows}, set(range(7777, 7811)) | set(range(7816, 7823)))
        maps, host = install.render()
        self.assertEqual(maps.count('profiles: ["on-demand"]'), len(install.OPTIONAL))
        self.assertEqual(host.splitlines().count('    network_mode: host'), 41)
        for row in rows:
            if row["id"] > 9:
                self.assertIn("ServerDefaultMap="+row["path"]+"."+row["name"], maps)

    def test_seed_conflict_and_online(self):
        for wrong in [[(1, "other", 0, False)], [(1, "Survival_1", 0, True)], []]:
            cur = Mock()
            cur.fetchall.return_value = wrong
            cur.fetchone.return_value = [True]
            with self.assertRaises(ValueError):
                seed.extend(cur, '{}')
            self.assertFalse(any("INSERT" in c.args[0] for c in cur.execute.call_args_list))

    def test_activation_uses_only_stopped_creates(self):
        rows = {i: (i in manager.CORE, 0, False, 0) for i in range(1,42)}
        states = {i: ("created",) for i in manager.SERVICES}
        with tempfile.TemporaryDirectory() as folder, patch.multiple(
                install, STATE=Path(folder), DASH=Path(folder), require_owner=Mock(),
                validate=Mock(), owned=Mock(return_value=True), cron=Mock()), patch.multiple(
                manager, farm=Mock(return_value=rows), broker=Mock(return_value=({}, set(), set(rows))),
                containers=Mock(return_value=states)), patch.dict(
                install.os.environ, DUNE_MANAGED_FLEET="41"), patch.object(
                install.shutil, "which", return_value=True), patch.object(install.sp, "run") as run:
            install.activate()
            command = run.call_args.args[0]
            self.assertTrue({"--no-start","--no-deps","--no-recreate"} <= set(command))
            self.assertEqual(set(command[-len(manager.SERVICES):]),set(manager.SERVICES.values()))
            install.cron.assert_called_once_with(True)
            rows[1] = (True, 1, True, 1)
            with self.assertRaises(SystemExit):
                install.activate()
            run.assert_called_once()

    def test_publish_and_sleep_gate(self):
        with tempfile.TemporaryDirectory() as folder, patch.object(manager, 'DASH', Path(folder)):
            reports = {i:dict(state='sleeping',queue=True) for i in manager.SERVICES}
            core = {i:(True,0,False,0) for i in manager.CORE}
            manager.publish(set(reports), reports, core)
            status = json.loads((manager.DASH/'fleet-status.json').read_text())
            self.assertEqual(len(status['maps']),41)
            self.assertEqual(sum(v['managed'] for v in status['maps'].values()),len(manager.SERVICES))
            self.assertFalse(manager.eligible((True,1,False,1),901,False))
            self.assertFalse(manager.eligible((True,0,True,0),901,False))


if __name__ == '__main__':
    unittest.main()
