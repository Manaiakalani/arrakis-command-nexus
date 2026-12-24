import unittest
from datetime import timedelta
from types import SimpleNamespace

from starlette.requests import Request

from routers.system import _parse_range_to_duration, _RANGE_TO_DURATION, get_system_history


class _FakeMetrics:
    async def get_history(self, duration):
        return []


class SystemHistoryDirectCallTests(unittest.IsolatedAsyncioTestCase):
    async def test_direct_call_with_hours_none_does_not_leak_query_object(self):
        # The overview endpoint calls this route function directly. Passing
        # hours=None must work; previously FastAPI's Query default leaked into
        # timedelta(hours=Query(...)) and the overview silently lost history.
        app = SimpleNamespace(state=SimpleNamespace(metrics_service=_FakeMetrics()))
        request = Request({"type": "http", "method": "GET", "path": "/", "headers": [], "app": app})
        result = await get_system_history(request, range="1h", hours=None)
        self.assertEqual(result, {"range": "1h", "points": []})


class ParseRangeToDurationTests(unittest.TestCase):
    def test_named_ranges_are_unchanged(self):
        for label, expected in _RANGE_TO_DURATION.items():
            with self.subTest(label=label):
                self.assertEqual(_parse_range_to_duration(label), expected)
                self.assertEqual(_parse_range_to_duration(label.upper()), expected)

    def test_custom_quantities_still_parse(self):
        self.assertEqual(_parse_range_to_duration("45m"), timedelta(minutes=45))
        self.assertEqual(_parse_range_to_duration("48h"), timedelta(hours=48))
        self.assertEqual(_parse_range_to_duration("90d"), timedelta(days=90))
        self.assertEqual(_parse_range_to_duration(" 2H "), timedelta(hours=2))

    def test_zero_quantity_is_at_least_one(self):
        self.assertEqual(_parse_range_to_duration("0h"), timedelta(hours=1))

    def test_unknown_value_falls_back_to_24h(self):
        self.assertEqual(_parse_range_to_duration("bogus"), timedelta(hours=24))
        self.assertEqual(_parse_range_to_duration(""), timedelta(hours=24))

    def test_long_digit_string_is_rejected(self):
        many_nines = "9" * 20 + "h"
        self.assertEqual(_parse_range_to_duration(many_nines), timedelta(hours=24))

    def test_unbounded_nines_without_unit_are_rejected(self):
        many_nines = "9" * 10000
        self.assertEqual(_parse_range_to_duration(many_nines), timedelta(hours=24))

    def test_public_status_v1_is_safe_path(self):
        from middleware.auth import SAFE_PATHS
        self.assertIn("/api/v1/public/status", SAFE_PATHS)
        self.assertIn("/api/public/status", SAFE_PATHS)


if __name__ == "__main__":
    unittest.main()
