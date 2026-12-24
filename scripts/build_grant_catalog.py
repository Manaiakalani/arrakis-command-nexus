#!/usr/bin/env python3
"""Build the dashboard grant catalog from the live dune.items snapshot.

The catalog only contains template IDs that have been observed in a real
`dune.items` table (see dashboard/backend/tests/fixtures/live_items.json).
Default quantities are capped at the largest stack observed for each template
so a one-click grant never knowingly asks the server for an oversized stack.

Usage:
    python3 scripts/build_grant_catalog.py
"""

from __future__ import annotations

import ast
import json
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SNAPSHOT = ROOT / "dashboard/backend/tests/fixtures/live_items.json"
SERVICE = ROOT / "dashboard/backend/services/character_service.py"
OUTPUT = ROOT / "dashboard/frontend/src/lib/grant-catalog.ts"

NAME_OVERRIDES = {
    "DewReaper_prototype": "Dew Reaper Prototype",
    "DewReaper_Prototype": "Dew Reaper Prototype (alt ID)",
    "HealthPack_Channeled": "Healkit Mk1 (variant)",
    "healthpack_channeled": "Healkit (Standard)",
    "healthpack_channeled_2": "Healkit Mk2",
    "HealthPack_Channeled_2": "Healkit Mk2 (variant)",
    "healthpack_channeled_4": "Healkit Mk4",
    "HealthPack_Channeled_3": "Healkit Mk4 (variant)",
    "HealthPack_Channeled_4": "Healkit Mk6 (variant)",
    "PowerPack": "Improvised Power Pack",
    "Powerpack": "Powerpack (alt ID)",
    "MiningTool_1h_Unique_01": "Sim's Cutter",
    "UniqueSda_Story_Ari": "Ari's Pistol",
    "FlourSand": "Flour Sand",
    "BuildingBlueprint_CopyDevice": "Solido Replicator",
    "HighCapacityLiterjon": "Hajra Literjon Mk1",
    "PartialStabilizationBelt": "Planar Suspensor Belt",
    "SuspensorBelt": "Leap Suspensor Belt",
    "FullSuspensorBelt": "Full Suspensor Belt",
    "HandHeldTorch": "Glowtube",
    "PowerPack_Unique_Regen_01": "Regen Power Pack",
    "Scanner_Base_1": "Resource Scanner",
    "OrnithopterTransportEngine_6": "Carrier Engine Mk6",
    "T3_Tool_SurveyProbeAmmo": "Survey Probe Ammo",
    "Radiation_Suit": "Radiation Suit",
    "Radiation_Suit_T5": "Radiation Suit Mk5",
    "CHOAMSword_1": "CHOAM Sword Mk1",
    "CHOAMSword_0": "Artisan CHOAM Sword",
    "CHOAMSword_2": "Adept CHOAM Sword",
    "CHOAMSword_3": "Regis CHOAM Sword",
    "CHOAMSword": "CHOAM Sword (Tier 0)",
    "DewReaper_Scythe": "Dew Reaper Scythe",
}

# (catId, banner, bannerIcon, title, description)
GROUPS = {
    "weapons": ("combat", "Combat & Armor", "⚔️", "Weapons",
                "Live-verified melee weapons, ranged weapons and unique firearms."),
    "ammo": ("combat", "Combat & Armor", "⚔️", "Ammunition",
             "Live-verified ammunition. Defaults stay within observed stack sizes."),
    "shields": ("combat", "Combat & Armor", "⚔️", "Shields",
                "Holtzman shield variants observed in the live world."),
    "tools": ("tools", "Tools & Equipment", "🛠️", "Tools and Equipment",
              "Mining tools, building tools, belts, scanners and utility items."),
    "vehicle_parts": ("vehicles", "Vehicles", "🚜", "Vehicle Parts",
                      "Live-verified vehicle modules. Parts can be combined into kits or granted individually."),
    "vehicle_kits": ("vehicles", "Vehicles", "🚜", "Vehicle Kits (live parts)",
                     "Kits assembled only from parts already observed in the live world."),
    "materials": ("materials", "Materials & Crafting", "📦", "Raw Materials",
                  "Crafting resources, ores, bars and fuel materials. Defaults match observed stack sizes."),
    "components": ("materials", "Materials & Crafting", "📦", "Crafting Components",
                   "Tiered servoks, capacitors, machinery, fabrics and spice-infused dusts."),
    "consumables": ("survival", "Survival & Consumables", "🍞", "Consumables and Survival",
                    "Healkits, blood sacks, water, spice food and other survival items."),
    "fuel": ("survival", "Survival & Consumables", "🍞", "Fuel Cells",
             "Vehicle fuel cells observed in the live world."),
    "armor": ("apparel", "Apparel & Armor", "🛡️", "Armor Sets & Pieces",
              "Live-verified armor pieces. Complete live sets also include a full-set batch."),
    "stillsuits": ("apparel", "Apparel & Armor", "🛡️", "Stillsuits",
                   "CHOAM and unique stillsuits observed in the live world."),
    "emotes": ("cosmetics", "Cosmetics, Schematics & Custom", "✨", "Emotes",
               "Character animations and gestures."),
    "schematics": ("cosmetics", "Cosmetics, Schematics & Custom", "✨", "Schematics",
                   "Schematics observed in the live world."),
    "social": ("cosmetics", "Cosmetics, Schematics & Custom", "✨", "Cosmetics & Social Outfits",
               "Social outfits observed in the live world."),
    "special": ("live", "Live & Special", "📡", "Quest, Contracts & Special Items",
                "Quest items, contracts, poisons and miscellaneous live templates."),
}

# A few complete sets whose every piece is present in the live snapshot.
ARMOR_SETS = {
    "Combat_Choam_Heavy01_": "CHOAM Heavy Mk1 (Full Set)",
    "Combat_Choam_Heavy02_": "CHOAM Heavy Mk2 (Full Set)",
    "Combat_Choam_Heavy03_": "CHOAM Heavy Mk3 (Full Set)",
    "Combat_Choam_Heavy04_": "CHOAM Heavy Mk4 (Full Set)",
    "Combat_Choam_Light06_": "CHOAM Light Mk6 (Full Set)",
}
STILLSUIT_SETS = {
    "Stillsuit_Choam_02_": "CHOAM Stillsuit Mk2 (Full Set)",
    "Stillsuit_Choam_04_": "CHOAM Stillsuit Mk4 (Full Set)",
    "Stillsuit_Unique_Efficient_05_": "Efficient Stillsuit Mk5 (Full Set)",
}
SOCIAL_SETS = {
    "Social_Smug_EntrepreneurCasual03_": "Smuggler Entrepreneur (Full Set)",
}

GROUP_FOR_CATEGORY = {
    "Weapons": "weapons",
    "Ammo": "ammo",
    "Shields": "shields",
    "Tools": "tools",
    "Utilities": "tools",
    "Structures": "tools",
    "Vehicle Parts": "vehicle_parts",
    "Vehicles": "vehicle_parts",
    "Resources": "materials",
    "Components": "components",
    "Consumables": "consumables",
    "Fuel": "fuel",
    "Armor": "armor",
    "Stillsuits": "stillsuits",
    "Emotes": "emotes",
    "Schematics": "schematics",
    "Cosmetics": "social",
    "Contracts": "special",
    "Misc": "special",
}


def load_known() -> dict[str, tuple[str, str]]:
    tree = ast.parse(SERVICE.read_text(encoding="utf-8"))
    for node in ast.walk(tree):
        if isinstance(node, ast.AnnAssign) and getattr(node.target, "id", None) == "KNOWN_TEMPLATES":
            return {k.value: ast.literal_eval(v) for k, v in zip(node.value.keys, node.value.values)}
    raise SystemExit("KNOWN_TEMPLATES not found")


def ts(value: object) -> str:
    return json.dumps(value, ensure_ascii=False)


def build() -> list[dict]:
    known = load_known()
    snapshot = json.loads(SNAPSHOT.read_text(encoding="utf-8"))
    live = {row["id"]: row for row in snapshot["items"]}
    # SolarisCoin is handled by the dedicated Solari quick-grant flow.
    item_ids = sorted(tid for tid in live if tid != "SolarisCoin")

    grouped: dict[str, list[str]] = defaultdict(list)
    names: dict[str, str] = {}
    missing: list[str] = []
    for tid in item_ids:
        category, default_name = known.get(tid, ("Unknown", tid))
        name = NAME_OVERRIDES.get(tid, default_name)
        names[tid] = name
        group = GROUP_FOR_CATEGORY.get(category)
        if group is None:
            missing.append(tid)
            continue
        grouped[group].append(tid)
    if missing:
        raise SystemExit(f"Uncategorised live templates: {missing}")

    # MelangeSpice lives in Quick Grants; keep it out of Raw Materials so a
    # template ID only appears once as an individual catalog entry.
    if "MelangeSpice" in grouped["materials"]:
        grouped["materials"].remove("MelangeSpice")

    # Sort each group by display name for predictable browsing.
    for ids in grouped.values():
        ids.sort(key=lambda tid: (names[tid].casefold(), tid))

    def item_entry(tid: str, quantity: int | None = None) -> dict:
        row = live[tid]
        qty = quantity if quantity is not None else max(1, min(int(row["max_stack"]), 500))
        return {"kind": "item", "templateId": tid, "quantity": qty, "label": names[tid]}

    def batch_entry(label: str, ids: list[str], copies: dict[str, int] | None = None) -> dict:
        copies = copies or {}
        items: list[dict] = []
        for tid in ids:
            for _ in range(copies.get(tid, 1)):
                items.append({"templateId": tid, "quantity": 1})
        return {"kind": "batch", "label": label, "items": items}

    def complete_sets(prefixes: dict[str, str], required: int) -> list[tuple[str, list[str]]]:
        result = []
        for prefix, label in prefixes.items():
            members = sorted(tid for tid in live if tid.startswith(prefix))
            if len(members) >= required:
                result.append((label, members))
        return result

    out: list[dict] = []

    # Quick grants
    out.append({
        "catId": "quick",
        "title": "Quick Grants",
        "description": "One-click common items and resources. Granted items are staged in the database and appear after the player relogs (no server restart needed).",
        "entries": [
            {"kind": "solari", "amount": 1000, "label": "+1,000 Solari"},
            {"kind": "solari", "amount": 10000, "label": "+10,000 Solari"},
            {"kind": "health", "hp": 300, "label": "300 HP"},
            {"kind": "health", "hp": 500, "label": "500 HP"},
            item_entry("MelangeSpice", 50),
        ],
    })

    for group_key in (
        "weapons", "ammo", "shields", "tools", "vehicle_parts", "vehicle_kits",
        "materials", "components", "consumables", "fuel", "armor", "stillsuits",
        "emotes", "schematics", "social", "special",
    ):
        cat_id, banner, icon, title, description = GROUPS[group_key]
        entries: list[dict] = []
        if group_key == "vehicle_kits":
            buggy_parts = [
                "BuggyChassis_6", "BuggyEngine_6", "BuggyHullFront_6", "BuggyHullBack_6",
                "BuggyGenerator_6", "BuggyBoost_6", "BuggyInventory_6", "BuggyMining_6",
                "BuggyLocomotion_6",
            ]
            if all(tid in live for tid in buggy_parts):
                entries.append(batch_entry("Buggy Mk6 Core Kit (live parts)", buggy_parts,
                                           copies={"BuggyLocomotion_6": 4}))
            # Keep any remaining live vehicle parts discoverable in this group.
            entries.extend(item_entry(tid) for tid in grouped[group_key])
        else:
            if group_key == "armor":
                for label, members in complete_sets(ARMOR_SETS, 5):
                    entries.append(batch_entry(label, members))
            if group_key == "stillsuits":
                for label, members in complete_sets(STILLSUIT_SETS, 4):
                    entries.append(batch_entry(label, members))
            if group_key == "social":
                for label, members in complete_sets(SOCIAL_SETS, 4):
                    entries.append(batch_entry(label, members))
            entries.extend(item_entry(tid) for tid in grouped[group_key])
        if entries:
            out.append({
                "catId": cat_id,
                "banner": banner,
                "bannerIcon": icon,
                "title": title,
                "description": description,
                "entries": entries,
            })
    return out


def render(groups: list[dict]) -> str:
    names: dict[str, str] = {}
    for group in groups:
        for entry in group["entries"]:
            if entry["kind"] == "item":
                names[entry["templateId"]] = entry["label"]
            elif entry["kind"] == "batch":
                for item in entry["items"]:
                    # Keep the individual item's friendly name if we have it;
                    # fallback to template id handled at runtime.
                    names.setdefault(item["templateId"], item["templateId"])
    lines = [
        "/** Generated by scripts/build_grant_catalog.py from the live dune.items snapshot. Do not edit by hand. */",
        "",
        "export type GrantItemRef = { templateId: string; quantity: number; requestId?: string };",
        "",
        "/** Repeat a non-stacking part as separate item rows (ornithopter wings, carrier hulls). */",
        "export function copies(templateId: string, count: number): GrantItemRef[] {",
        "  return Array.from({ length: count }, () => ({ templateId, quantity: 1 }));",
        "}",
        "",
        "export type GrantEntry =",
        "  | { kind: 'item'; templateId: string; quantity: number; label: string }",
        "  | { kind: 'batch'; label: string; items: GrantItemRef[] }",
        "  | { kind: 'solari'; amount: number; label: string }",
        "  | { kind: 'health'; hp: number; label: string };",
        "",
        "export interface GrantGroup {",
        "  catId: string;",
        "  banner?: string;",
        "  bannerIcon?: string;",
        "  title: string;",
        "  description?: string;",
        "  columns?: string;",
        "  entries: GrantEntry[];",
        "}",
        "",
        "export const GRANT_GROUPS: GrantGroup[] = [",
    ]
    for group in groups:
        lines.append("  {")
        lines.append(f"    catId: {ts(group['catId'])},")
        for key in ("banner", "bannerIcon"):
            if key in group:
                lines.append(f"    {key}: {ts(group[key])},")
        lines.append(f"    title: {ts(group['title'])},")
        if "description" in group:
            lines.append(f"    description: {ts(group['description'])},")
        lines.append("    entries: [")
        for entry in group["entries"]:
            if entry["kind"] == "item":
                lines.append(
                    f"      {{ kind: 'item', templateId: {ts(entry['templateId'])}, quantity: {entry['quantity']}, label: {ts(entry['label'])} }},"
                )
            elif entry["kind"] == "batch":
                parts = []
                for item in entry["items"]:
                    parts.append(f"{{ templateId: {ts(item['templateId'])}, quantity: {item['quantity']} }}")
                lines.append(
                    f"      {{ kind: 'batch', label: {ts(entry['label'])}, items: [{', '.join(parts)}] }},"
                )
            elif entry["kind"] == "solari":
                lines.append(f"      {{ kind: 'solari', amount: {entry['amount']}, label: {ts(entry['label'])} }},")
            else:
                lines.append(f"      {{ kind: 'health', hp: {entry['hp']}, label: {ts(entry['label'])} }},")
        lines.append("    ],")
        lines.append("  },")
    lines.extend([
        "];",
        "",
        "export const GRANT_TEMPLATE_IDS: string[] = GRANT_GROUPS.flatMap((group) =>",
        "  group.entries.flatMap((entry) => {",
        "    if (entry.kind === 'item') return [entry.templateId];",
        "    if (entry.kind === 'batch') return entry.items.map((item) => item.templateId);",
        "    return [];",
        "  }),",
        ");",
        "",
        "/** Friendly names for inventory and confirmation screens (template ID -> label). */",
        "export const GRANT_ITEM_NAMES: Record<string, string> = {",
    ])
    # Prefer single-item labels over batch fallbacks.
    single_names: dict[str, str] = {}
    for group in groups:
        for entry in group["entries"]:
            if entry["kind"] == "item":
                single_names[entry["templateId"]] = entry["label"]
    for tid in sorted(single_names):
        lines.append(f"  {ts(tid)}: {ts(single_names[tid])},")
    lines.extend([
        "};",
        "",
        "const NORMALIZED_NAMES = new Map(Object.entries(GRANT_ITEM_NAMES).map(([id, name]) => [id.toLowerCase(), name]));",
        "",
        "export function grantItemName(templateId: string): string {",
        "  return GRANT_ITEM_NAMES[templateId] ?? NORMALIZED_NAMES.get(templateId.toLowerCase()) ?? templateId;",
        "}",
        "",
    ])
    return "\n".join(lines)


if __name__ == "__main__":
    groups = build()
    OUTPUT.write_text(render(groups), encoding="utf-8")
    count = sum(1 for g in groups for e in g["entries"] if e["kind"] == "item")
    batches = sum(1 for g in groups for e in g["entries"] if e["kind"] == "batch")
    print(f"Wrote {OUTPUT.relative_to(ROOT)}: {len(groups)} groups, {count} single items, {batches} batches")
