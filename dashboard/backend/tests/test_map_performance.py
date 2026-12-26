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

    def test_optional_peer_snapshot(self):
        import json
        from routers.system import peer_observation
        payload = dict(at=100, routes=[["overmap", "extra_38", 200, 67.0]],
                       watch=[["overmap", "extra_38"]], presence=None, private="secret",
                       fleet=dict(at=60, full=True, pending=0, checks=[]))
        with patch("pathlib.Path.open", mock_open(read_data=json.dumps(payload).encode())):
            with patch("routers.system.time.time", return_value=101):
                report = peer_observation()
                self.assertEqual(report.watch, [("overmap", "extra_38")])
                self.assertTrue(report.fleet.full)
                self.assertNotIn("secret", str(report))
            with patch("routers.system.time.time", return_value=130):
                self.assertIsNone(peer_observation().fleet)
            for now in (99, 136):
                with patch("routers.system.time.time", return_value=now):
                    self.assertIsNone(peer_observation())
        with patch("pathlib.Path.open", mock_open(read_data=b"broken")):
            self.assertIsNone(peer_observation())


class DashboardPresenceTests(unittest.IsolatedAsyncioTestCase):
    async def test_deleted_characters_are_excluded_from_both_lists(self):
        from unittest.mock import AsyncMock, MagicMock
        from services.postgres_service import PostgresService

        service = PostgresService()
        service.pool = MagicMock()
        fetch = AsyncMock(return_value=[])
        service.pool.acquire.return_value.__aenter__.return_value.fetch = fetch
        await service.get_online_players()
        await service.get_all_players()
        self.assertEqual(fetch.await_count, 2)
        for call in fetch.await_args_list:
            self.assertIn("character_state::text IS DISTINCT FROM 'Deleted'", call.args[0])
        self.assertIn("online_status::text = 'Online'", fetch.await_args_list[0].args[0])


class OperationsTests(unittest.IsolatedAsyncioTestCase):
    def test_operations_freshness_and_redaction(self):
        import json
        from routers.system import operations_snapshot
        payload = dict(at=100, audit_at=55, udp=[], history=[], queues=[], events=[],
                       token=dict(level='urgent', days=4, secret='sensitive'))
        with patch('pathlib.Path.open', mock_open(read_data=json.dumps(payload).encode())):
            with patch('routers.system.time.time', return_value=101):
                report = operations_snapshot()
                self.assertEqual(report.token.days, 4)
                self.assertNotIn('sensitive', str(report))
            for now in (99, 121, 136):
                with patch('routers.system.time.time', return_value=now):
                    self.assertIsNone(operations_snapshot())

    async def test_legacy_fleet_blocks_dashboard_update(self):
        import asyncio
        import tempfile
        from pathlib import Path
        from unittest.mock import AsyncMock
        from services.update_service import UpdateService
        with tempfile.TemporaryDirectory() as d, patch.dict('os.environ', {}, clear=True):
            service = UpdateService.__new__(UpdateService)
            service._update_lock = asyncio.Lock()
            service.state_file = Path(d) / 'update_check_state.json'
            service._do_trigger_update = AsyncMock()
            (Path(d) / 'fleet-status.json').touch()
            self.assertFalse((await service.trigger_update())['success'])
            service._do_trigger_update.assert_not_awaited()
