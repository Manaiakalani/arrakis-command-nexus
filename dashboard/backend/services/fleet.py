"""Optional bridge to the local map manager."""
import json
import os
import time
from pathlib import Path

from fastapi import HTTPException

ROOT = Path(os.environ["DUNE_FLEET_DIR"]) if os.getenv("DUNE_FLEET_DIR") else None


def read(name):
    try:
        return json.loads((ROOT / name).read_text())
    except (OSError, ValueError):
        return {}


def snapshot():
    data = read("fleet-status.json")
    return data.get("maps", {}), not 0 <= time.time() - data.get("updated", 0) < 30


def enrich(rows):
    if ROOT is None:
        return rows
    maps, stale = snapshot()
    for row in rows:
        info = maps.get(row["name"])
        if info:
            row["fleet"] = dict(info, stale=stale)
            row["players"] = info.get("players")
            if info["managed"]:
                row["maxPlayers"] = None
    if rows:
        health = read("fleet-health.json")
        if time.time() - health.get("checked", 0) > 180 or stale:
            health["warning"] = "Monitoring delayed. Check manager and health jobs."
        rows[0]["operations"] = health
    return rows


def action(name, verb):
    if ROOT is None:
        return False
    maps, stale = snapshot()
    info = maps.get(name)
    if stale or not info:
        raise HTTPException(503, "No fresh manager status")
    if not info["managed"]:
        return False
    if verb not in ("wake", "hold", "drain") or (
        verb == "drain" and (info["online"] or info["state"] not in ("idle", "held"))
    ):
        raise HTTPException(409, "Wait for an empty map before requesting sleep")
    partition = int(info["partition"])
    try:
        (ROOT / f"fleet-request-{verb}-{partition}").touch(exist_ok=False)
    except FileExistsError:
        pass
    except OSError as exc:
        raise HTTPException(503, "Manager queue unavailable") from exc
    return True
