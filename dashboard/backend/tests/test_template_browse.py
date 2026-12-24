import unittest
from types import SimpleNamespace
from unittest.mock import MagicMock, AsyncMock

from services.character_service import CharacterService


class TemplateBrowseTest(unittest.IsolatedAsyncioTestCase):
    async def test_browse_all_and_name_search(self):
        rows = [{"template_id": f"Test{i}", "count": 1} for i in range(520)]
        rows.append({"template_id": "Silicone", "count": 10})
        pool = MagicMock()
        pool.acquire.return_value.__aenter__.return_value = SimpleNamespace(fetch=AsyncMock(return_value=rows))
        service = CharacterService(SimpleNamespace(pool=pool))
        service.KNOWN_TEMPLATES = {
            "Test519": ("Minerals", "Red sandstone"),
            "T2_Material_Silicone": ("Materials", "Silicone"),
            "Extra": ("Other", "Extra"),
        }
        result = await service.list_item_templates("*")
        self.assertEqual(result, await service.list_item_templates())
        # Only live inventory templates are browsable; unverified catalog-only
        # aliases (such as "Extra") must not appear as grantable buttons.
        self.assertEqual(result["total"], 521)
        self.assertEqual(len(result["templates"]), 521)
        self.assertEqual(result["templates"][0]["id"], "Silicone")
        for query in ("sandstone", "MINERALS"):
            search = await service.list_item_templates(query)
            self.assertEqual(search["templates"][0]["source"], "inventory")
        self.assertFalse(any(item["id"] == "Extra" for item in result["templates"]))

    async def test_material_preserves_native_stats(self):
        connection = SimpleNamespace(fetchval=AsyncMock(
            return_value='{"FItemStackAndDurabilityStats":[[],{"DecayedMaxDurability":0.0}]}'
        ))
        stats = await CharacterService()._stats_for_template(connection, "Silicone")
        self.assertEqual(set(stats), {"FItemStackAndDurabilityStats"})

    async def test_equipment_still_gets_customization(self):
        connection = SimpleNamespace(fetchval=AsyncMock(
            return_value='{"FItemStackAndDurabilityStats":[[],{}]}'
        ))
        stats = await CharacterService()._stats_for_template(connection, "BuggyBoost_3")
        self.assertIn("FCustomizationStats", stats)
