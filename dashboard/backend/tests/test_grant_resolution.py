import re
import unittest
from pathlib import Path

from services.character_service import CharacterService
from services.grant_resolution import (
    DEFAULT_ITEM_STATS,
    GHOST_RECIPE_IDS,
    MAX_GRANT_STACKS,
    classify_grant_template,
    family_token,
    recipe_tail,
    sibling_prefix,
    split_stack_sizes,
)

REPO_ROOT = Path(__file__).resolve().parents[3]
CATALOG_PATH = REPO_ROOT / "dashboard/frontend/src/lib/grant-catalog.ts"


def catalog_template_ids() -> set[str]:
    return set(re.findall(r'templateId:\s*"([^"]+)"', CATALOG_PATH.read_text(encoding="utf-8")))


class GrantResolutionTests(unittest.TestCase):
    def test_exact_match_is_case_sensitive(self):
        live = "Combat_Choam_Light06_Helmet"
        decision = classify_grant_template(
            "combat_choam_light06_helmet",
            in_items_exact=False,
            tail_match=None,
            in_known=False,
        )
        self.assertEqual(decision.outcome, "unknown")

        exact = classify_grant_template(
            live,
            in_items_exact=True,
            tail_match=None,
            in_known=True,
        )
        self.assertEqual(exact.outcome, "exact")
        self.assertEqual(exact.template_id, live)
        self.assertIsNone(exact.note)

    def test_recipe_style_tail_resolves_to_item_id(self):
        decision = classify_grant_template(
            "T2_Material_Silicone",
            in_items_exact=False,
            tail_match="Silicone",
            in_known=False,
        )
        self.assertEqual(decision.outcome, "recipe_tail")
        self.assertEqual(decision.template_id, "Silicone")
        self.assertIn("T2_Material_Silicone", decision.note or "")

    def test_known_unconfirmed_keeps_requested_id(self):
        decision = classify_grant_template(
            "HarkAr7",
            in_items_exact=False,
            tail_match=None,
            in_known=True,
        )
        self.assertEqual(decision.outcome, "known_unconfirmed")
        self.assertEqual(decision.template_id, "HarkAr7")

    def test_recipe_tail_helper(self):
        self.assertEqual(recipe_tail("T2_Material_Silicone"), "Silicone")
        self.assertIsNone(recipe_tail("Silicone"))

    def test_sibling_prefix_and_family_for_vehicle_parts(self):
        self.assertEqual(sibling_prefix("SandbikeLocomotion_6"), "SandbikeLocomotion_")
        self.assertEqual(sibling_prefix("BuggyLocomotion_3"), "BuggyLocomotion_")
        self.assertIsNone(sibling_prefix("Kindjal"))
        self.assertEqual(family_token("SandbikeLocomotion_6"), "Locomotion")
        self.assertIn("FCustomizationStats", DEFAULT_ITEM_STATS)


class GrantCatalogInvariantTests(unittest.TestCase):
    def test_catalog_ids_are_exact_known_templates(self):
        ids = catalog_template_ids()
        self.assertGreater(len(ids), 100)
        missing = sorted(ids - set(CharacterService.KNOWN_TEMPLATES))
        self.assertEqual(missing, [], f"catalog IDs missing from KNOWN_TEMPLATES: {missing}")

    def test_catalog_has_no_ghost_recipe_ids(self):
        ids = catalog_template_ids()
        ghosts = sorted(ids & GHOST_RECIPE_IDS)
        self.assertEqual(ghosts, [], f"catalog still ships ghost recipe IDs: {ghosts}")

    def test_known_templates_keep_ghosts_out_of_grant_buttons_only(self):
        # Back-compat aliases may remain in KNOWN_TEMPLATES; buttons must not.
        self.assertTrue(GHOST_RECIPE_IDS.isdisjoint(catalog_template_ids()))

    def test_known_templates_have_no_duplicate_keys(self):
        import ast
        source = (REPO_ROOT / "dashboard/backend/services/character_service.py").read_text(encoding="utf-8")
        tree = ast.parse(source)
        for node in ast.walk(tree):
            if isinstance(node, ast.AnnAssign) and getattr(node.target, "id", None) == "KNOWN_TEMPLATES":
                keys = [key.value for key in node.value.keys]
                self.assertEqual(len(keys), len(set(keys)))
                return
        self.fail("KNOWN_TEMPLATES not found")

    def test_catalog_is_complete_and_verified_against_live_snapshot(self):
        import json
        snapshot = json.loads((REPO_ROOT / "dashboard/backend/tests/fixtures/live_items.json").read_text(encoding="utf-8"))
        live = {row["id"]: row for row in snapshot["items"]}
        ids = catalog_template_ids()
        # Every live template except SolarisCoin (handled by quick Solari grant)
        # appears in the catalog, and nothing unverified appears in a button.
        expected = set(live) - {"SolarisCoin"}
        self.assertEqual(ids, expected)
        source = CATALOG_PATH.read_text(encoding="utf-8")
        # No duplicate individual entries and no HTML entities in labels.
        singles = re.findall(r"\{ kind: 'item', templateId: \"([^\"]+)\", quantity: (\d+), label: \"([^\"]+)\" \}", source)
        single_ids = [tid for tid, _, _ in singles]
        self.assertEqual(len(single_ids), len(set(single_ids)))
        self.assertNotIn("&apos;", source)
        labels = [label for _, _, label in singles]
        self.assertEqual(len(labels), len(set(labels)))
        for tid, quantity, _ in singles:
            self.assertLessEqual(int(quantity), int(live[tid]["max_stack"]), tid)

    def test_split_stack_sizes(self):
        self.assertEqual(split_stack_sizes(5, 10), [5])
        self.assertEqual(split_stack_sizes(25, 10), [10, 10, 5])
        self.assertEqual(split_stack_sizes(5, None), [5])
        with self.assertRaises(ValueError):
            split_stack_sizes(10000, 1)
        self.assertEqual(len(split_stack_sizes(MAX_GRANT_STACKS, 1)), MAX_GRANT_STACKS)


if __name__ == "__main__":
    unittest.main()
