"""Single health vocabulary for REST /status and SSE ChangeDetector."""

from __future__ import annotations

from typing import Any

HEALTH_MAP = {
    "running": "healthy",
    "stopped": "stopped",
    "completed": "completed",
    "error": "offline",
    "exited": "stopped",
}

READINESS_TO_HEALTH = {"ok": "healthy", "warn": "degraded", "fail": "offline"}

INIT_CONTAINERS = {"db-init", "db_init", "dbinit"}

# Mirrors DockerService.role_patterns for the map roles. Kept here so the
# frontend projection can classify stopped maps without importing Docker.
_MAP_ROLE_PATTERNS = (
    "overmap",
    "survival",
    "sietch",
    "hagga",
    "deep_desert",
    "deepdesert",
    "arrakeen",
    "harko_village",
    "harko",
    "extra_",
    "testing_",
    "proces_verbal",
    "testing_carthag",
    "testing_hephaestus",
    "testing_waterfat",
)


def is_init_container(name: str) -> bool:
    short = name.replace("dune-awakening-", "").replace("-1", "").lower()
    return any(tag in short for tag in INIT_CONTAINERS)


def is_map_container(name: str) -> bool:
    lowered = name.lower()
    return any(pattern in lowered for pattern in _MAP_ROLE_PATTERNS)


def service_to_frontend(svc: Any) -> dict:
    """Convert a Docker ServiceStatus object into the dashboard payload."""
    name = getattr(svc, "name", "") or ""
    raw_status = getattr(svc, "status", "stopped")
    health = getattr(svc, "health", None)
    fe_status = HEALTH_MAP.get(raw_status, "offline")
    # A container that exited while unhealthy (for example an on-demand map
    # stopped cleanly after a healthcheck failed) is not currently degraded.
    # Only a running container with an unhealthy check is degraded.
    if health == "unhealthy" and raw_status == "running":
        fe_status = "degraded"
    init = is_init_container(name)
    if init and raw_status in ("completed", "exited"):
        fe_status = "completed"
    sleeping = (not init and is_map_container(name)
                and raw_status in ("exited", "stopped", "created", "dead"))
    if sleeping:
        fe_status = "sleeping"
    label = name.replace("dune-awakening-", "").replace("-1", "").replace("_", " ").title()
    message = health or raw_status
    if sleeping:
        message = "sleeping"
    if init and fe_status == "completed":
        message = "Finished successfully"
    return {
        "name": name,
        "label": label,
        "status": fe_status,
        "latencyMs": getattr(svc, "latency_ms", 0),
        "message": message,
        "isInit": init,
    }


def readiness_to_health(readiness_status: str) -> str:
    return READINESS_TO_HEALTH.get(readiness_status, "offline")
