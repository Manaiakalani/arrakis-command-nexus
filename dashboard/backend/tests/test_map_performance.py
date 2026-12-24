import unittest
from unittest.mock import mock_open, patch

from fastapi import HTTPException

from middleware.redaction import redact
from routers.system import map_performance


class PerformanceTests(unittest.TestCase):
    def test_vendor_secrets(self):
        for line in [
            'Received server state: {"loginPassword":"a secret value"}',
            "Command Line: -ServerLoginPassword=a secret value",
            "ServiceAuthToken=private",
            "postgresql://dune:private@postgres/db",
        ]:
            self.assertNotIn("secret", redact(line))
            self.assertNotIn("private", redact(line))
            self.assertIn("[REDACTED]", redact(line))

    def test_history(self):
        with patch("pathlib.Path.open", side_effect=FileNotFoundError):
            self.assertEqual(map_performance()["samples"], [])
        with patch("pathlib.Path.open", mock_open(read_data=b"invalid")):
            with self.assertRaises(HTTPException):
                map_performance()
        payload = (
            b'[{"at":1,"wait":0,"hz":null,"peak":null,"p95":null,"temp":null,'
            b'"udp":0,"throttle":null,"events":[],"unexpected":"private"}]'
        )
        with patch("pathlib.Path.open", mock_open(read_data=payload)):
            data = map_performance()
            self.assertTrue(data["stale"])
            self.assertNotIn("private", str(data))

    def test_alerts_schema_allows_core_maps_and_unresolved_peer(self):
        payload = (
            b'[{"at":9999999999,"wait":0,"hz":null,"peak":null,"p95":null,"temp":null,'
            b'"udp":0,"throttle":null,"events":[],"alerts":['
            b'["deep_desert_1","ping","extra_38",95],'
            b'["extra_38","ping","unresolved",120],'
            b'["arrakeen","slow","harko_village",9],'
            b'["survival_1","stalled","",31]]}]'
        )
        with patch("pathlib.Path.open", mock_open(read_data=payload)):
            rows = map_performance()["samples"]
            self.assertEqual(len(rows[0].alerts), 4)
            self.assertEqual(rows[0].alerts[0][0], "deep_desert_1")
            self.assertEqual(rows[0].alerts[1][2], "unresolved")
