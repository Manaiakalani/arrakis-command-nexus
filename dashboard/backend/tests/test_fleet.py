import json
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import HTTPException
from services import fleet


class FleetTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        override = patch.object(fleet, "ROOT", self.root)
        override.start()
        self.addCleanup(override.stop)
        self.row = dict(partition=19, managed=True, state="sleeping", players=0, online=0)
        self.publish()

    def publish(self, age=0):
        data = dict(updated=time.time() - age, maps={"station": self.row})
        (self.root / "fleet-status.json").write_text(json.dumps(data))

    def test_wake_is_idempotent(self):
        for _ in range(2):
            self.assertTrue(fleet.action("station", "wake"))
        self.assertTrue((self.root / "fleet-request-wake-19").is_file())

    def test_sleep_requires_idle_and_offline(self):
        for state, online in [("occupied", 1), ("idle", 1), ("starting", 0)]:
            self.row.update(state=state, online=online)
            self.publish()
            with self.assertRaises(HTTPException):
                fleet.action("station", "drain")
        self.row.update(state="idle", online=0)
        self.publish()
        self.assertTrue(fleet.action("station", "drain"))

    def test_stale_and_unknown(self):
        with self.assertRaises(HTTPException):
            fleet.action("../unknown", "wake")
        self.publish(60)
        with self.assertRaises(HTTPException):
            fleet.action("station", "hold")
        self.assertTrue(fleet.enrich([{"name": "station"}])[0]["fleet"]["stale"])

    def test_core_and_player_count(self):
        self.row.update(managed=False, players=2)
        self.publish()
        self.assertFalse(fleet.action("station", "restart"))
        self.assertEqual(fleet.enrich([{"name": "station"}])[0]["players"], 2)

    def test_default_installation(self):
        with patch.object(fleet, "ROOT", None):
            self.assertFalse(fleet.action("station", "wake"))
            self.assertEqual(fleet.enrich([{}]), [{}])
