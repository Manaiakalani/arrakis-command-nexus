from __future__ import annotations

import logging
import os
import re
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import PlainTextResponse, Response
from pydantic import BaseModel, Field

from middleware.auth import verify_admin_token
from services.env_file import ENV_PATH, write_env_var
from services.taking_a_break import BREAK_STATE, helper_installed, run_taking_a_break

router = APIRouter(tags=["system"])
logger = logging.getLogger(__name__)

_BOOT_TIME: float | None = None
_PROCESS_START_TIME = time.monotonic()
_RANGE_TO_DURATION = {
    "15m": timedelta(minutes=15),
    "1h": timedelta(hours=1),
    "6h": timedelta(hours=6),
    "12h": timedelta(hours=12),
    "24h": timedelta(hours=24),
    "7d": timedelta(days=7),
    "30d": timedelta(days=30),
}
_MAX_RANGE_VALUE_LEN = 16
_CUSTOM_RANGE_RE = re.compile(r"([0-9]{1,9})([mhd])")
_DEGRADED_CPU_THRESHOLD = 95
_DEGRADED_MEMORY_THRESHOLD = 90
_DEGRADED_DISK_THRESHOLD = 90


def _get_uptime_seconds() -> float:
    """Return host uptime in seconds via psutil or /proc/uptime."""
    global _BOOT_TIME
    if _BOOT_TIME is None:
        try:
            import psutil

            _BOOT_TIME = psutil.boot_time()
        except Exception:
            try:
                with open("/proc/uptime") as f:
                    return float(f.read().split()[0])
            except Exception:
                return 0
    return max(0, time.time() - _BOOT_TIME)


def _parse_range_to_duration(range_value: str) -> timedelta:
    normalized = (range_value or "24h").strip().lower()
    if len(normalized) > _MAX_RANGE_VALUE_LEN:
        return _RANGE_TO_DURATION["24h"]
    if normalized in _RANGE_TO_DURATION:
        return _RANGE_TO_DURATION[normalized]

    match = _CUSTOM_RANGE_RE.fullmatch(normalized)
    if not match:
        return _RANGE_TO_DURATION["24h"]

    quantity = max(int(match.group(1)), 1)
    unit = match.group(2)
    if unit == "m":
        return timedelta(minutes=quantity)
    if unit == "d":
        return timedelta(days=quantity)
    return timedelta(hours=quantity)


def _format_snapshot(raw: dict) -> dict:
    """Convert a raw SystemMetricSnapshot dict to the frontend's camelCase format."""
    return {
        "timestamp": raw.get("timestamp"),
        "cpuPercent": round(raw.get("cpu_percent", 0), 1),
        "memoryPercent": round(raw.get("memory_percent", 0), 1),
        "memoryUsedGb": round(raw.get("memory_used_mb", 0) / 1024, 2),
        "memoryTotalGb": round(raw.get("memory_total_mb", 0) / 1024, 2),
        "diskPercent": round(raw.get("disk_percent", 0), 1),
        "diskUsedGb": round(raw.get("disk_used_gb", 0), 2),
        "diskTotalGb": round(raw.get("disk_total_gb", 0), 2),
        "networkInMbps": round(raw.get("network_recv_bps", 0) * 8 / 1_000_000, 3),
        "networkOutMbps": round(raw.get("network_sent_bps", 0) * 8 / 1_000_000, 3),
        "uptimeSeconds": round(_get_uptime_seconds()),
    }


def _snapshot_status(snapshot: Any) -> str:
    cpu_percent = getattr(snapshot, "cpu_percent", 0)
    memory_percent = getattr(snapshot, "memory_percent", 0)
    disk_percent = getattr(snapshot, "disk_percent", 0)
    if (
        cpu_percent >= _DEGRADED_CPU_THRESHOLD
        or memory_percent >= _DEGRADED_MEMORY_THRESHOLD
        or disk_percent >= _DEGRADED_DISK_THRESHOLD
    ):
        return "degraded"
    return "up"


def _append_segment(segments: list[dict[str, Any]], start: datetime, end: datetime, status: str) -> None:
    if end <= start:
        return
    if segments and segments[-1]["status"] == status and segments[-1]["end"] >= start - timedelta(seconds=1):
        segments[-1]["end"] = max(segments[-1]["end"], end)
        return
    segments.append({"start": start, "end": end, "status": status})


def _build_uptime_payload(snapshots: list[Any], duration: timedelta, interval_seconds: int) -> dict[str, Any]:
    now = datetime.now(timezone.utc)
    window = max(duration, timedelta(minutes=1))
    range_start = now - window
    gap_tolerance = timedelta(seconds=max(interval_seconds * 0.75, 10))
    expected_gap = timedelta(seconds=max(interval_seconds, 1))
    segments: list[dict[str, Any]] = []

    ordered = sorted((snapshot for snapshot in snapshots if getattr(snapshot, "timestamp", now) >= range_start), key=lambda snapshot: snapshot.timestamp)
    if not ordered:
        total_seconds = int(window.total_seconds())
        return {
            "availabilityPercent": 0.0,
            "totalUpSeconds": 0,
            "totalDownSeconds": total_seconds,
            "events": [
                {
                    "timestamp": range_start.isoformat(),
                    "status": "down",
                    "durationSeconds": total_seconds,
                }
            ],
        }

    first_snapshot = ordered[0]
    active_status = _snapshot_status(first_snapshot)
    active_start = range_start
    previous_snapshot = first_snapshot

    for current_snapshot in ordered[1:]:
        current_time = min(current_snapshot.timestamp, now)
        expected_next = min(previous_snapshot.timestamp + expected_gap, now)
        if current_time > expected_next + gap_tolerance:
            _append_segment(segments, active_start, expected_next, active_status)
            _append_segment(segments, expected_next, current_time, "down")
            active_start = current_time
            active_status = _snapshot_status(current_snapshot)
        else:
            current_status = _snapshot_status(current_snapshot)
            if current_status != active_status:
                _append_segment(segments, active_start, current_time, active_status)
                active_start = current_time
                active_status = current_status
        previous_snapshot = current_snapshot

    last_expected = min(previous_snapshot.timestamp + expected_gap, now)
    if now > last_expected + gap_tolerance:
        _append_segment(segments, active_start, last_expected, active_status)
        _append_segment(segments, last_expected, now, "down")
    else:
        _append_segment(segments, active_start, now, active_status)

    total_seconds = max(sum(int((segment["end"] - segment["start"]).total_seconds()) for segment in segments), 1)
    total_down_seconds = sum(int((segment["end"] - segment["start"]).total_seconds()) for segment in segments if segment["status"] == "down")
    total_up_seconds = max(total_seconds - total_down_seconds, 0)
    availability_percent = round((total_up_seconds / total_seconds) * 100, 2)

    return {
        "availabilityPercent": availability_percent,
        "totalUpSeconds": total_up_seconds,
        "totalDownSeconds": total_down_seconds,
        "events": [
            {
                "timestamp": segment["start"].astimezone(timezone.utc).isoformat(),
                "status": segment["status"],
                "durationSeconds": int((segment["end"] - segment["start"]).total_seconds()),
            }
            for segment in segments
            if segment["status"] != "up"
        ][-50:],  # Cap at 50 most recent incidents to prevent frontend freeze
    }


def _format_prometheus_payload(raw: dict[str, Any]) -> str:
    metrics = {
        "dune_cpu_percent": raw.get("cpu_percent", 0),
        "dune_memory_percent": raw.get("memory_percent", 0),
        "dune_memory_used_bytes": raw.get("memory_used_mb", 0) * 1024 * 1024,
        "dune_memory_total_bytes": raw.get("memory_total_mb", 0) * 1024 * 1024,
        "dune_disk_percent": raw.get("disk_percent", 0),
        "dune_disk_used_bytes": raw.get("disk_used_gb", 0) * 1024 * 1024 * 1024,
        "dune_disk_total_bytes": raw.get("disk_total_gb", 0) * 1024 * 1024 * 1024,
        "dune_network_sent_bytes_per_second": raw.get("network_sent_bps", 0),
        "dune_network_recv_bytes_per_second": raw.get("network_recv_bps", 0),
        "dune_uptime_seconds": max(0.0, time.monotonic() - _PROCESS_START_TIME),
    }
    lines: list[str] = []
    for name, value in metrics.items():
        lines.append(f"# TYPE {name} gauge")
        lines.append(f"{name} {float(value)}")
    return "\n".join(lines) + "\n"


@router.get("/system")
@router.get("/system/metrics")
async def get_system_metrics(request: Request) -> dict[str, object]:
    raw = await request.app.state.metrics_service.get_current_metrics()
    return _format_snapshot(raw)


# Widget -> field mapping for selective export
_WIDGET_FIELDS: dict[str, list[str]] = {
    "cpu": ["timestamp", "cpuPercent"],
    "memory": ["timestamp", "memoryPercent", "memoryUsedGb", "memoryTotalGb"],
    "disk": ["timestamp", "diskPercent", "diskUsedGb", "diskTotalGb"],
    "network": ["timestamp", "networkInMbps", "networkOutMbps"],
}


@router.get("/system/export", response_model=None)
async def export_system_metrics(
    request: Request,
    range: str = Query(default="24h", alias="range"),
    widget: str | None = Query(default=None, description="Filter by widget: cpu, memory, disk, network"),
    format: str = Query(default="csv", description="Export format: csv or json"),
) -> PlainTextResponse:
    """Export stored system metrics as CSV or JSON, optionally filtered to a single widget."""
    import io
    import json as json_module

    duration = _parse_range_to_duration(range)
    history = await request.app.state.metrics_service.get_history(duration=duration)
    points = [_format_snapshot(snapshot) for snapshot in history]

    # Filter fields if widget specified
    widget_key = (widget or "").strip().lower()
    fields = _WIDGET_FIELDS.get(widget_key) if widget_key else None

    if fields:
        points = [{k: p[k] for k in fields if k in p} for p in points]

    stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    widget_suffix = f"-{widget_key}" if widget_key and widget_key in _WIDGET_FIELDS else ""

    if format.strip().lower() == "json":
        content = json_module.dumps({"range": range, "widget": widget_key or "all", "points": points}, indent=2, default=str)
        return PlainTextResponse(
            content=content,
            media_type="application/json",
            headers={"Content-Disposition": f'attachment; filename="nexus-system{widget_suffix}-{stamp}.json"'},
        )

    # CSV format
    if not points:
        return PlainTextResponse(
            content="No data points available for the selected range.",
            media_type="text/csv",
            headers={"Content-Disposition": f'attachment; filename="nexus-system{widget_suffix}-{stamp}.csv"'},
        )

    headers = list(points[0].keys())
    buf = io.StringIO()
    buf.write(",".join(headers) + "\n")
    for point in points:
        buf.write(",".join(str(point.get(h, "")) for h in headers) + "\n")

    return PlainTextResponse(
        content=buf.getvalue(),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="nexus-system{widget_suffix}-{stamp}.csv"'},
    )


@router.get(
    "/system/prometheus",
    response_class=PlainTextResponse,
    dependencies=[Depends(verify_admin_token)],
)
async def get_prometheus_metrics(request: Request) -> Response:
    raw = await request.app.state.metrics_service.get_current_metrics()
    return Response(
        content=_format_prometheus_payload(raw),
        media_type="text/plain; version=0.0.4; charset=utf-8",
    )


@router.get("/system/history")
async def get_system_history(
    request: Request,
    range: str = Query(default="24h", alias="range"),
    hours: int | None = Query(default=None, ge=1, le=720),
) -> dict[str, object]:
    time_range = range  # avoid shadowing builtin range()
    duration = timedelta(hours=hours) if hours is not None else _parse_range_to_duration(time_range)
    history = await request.app.state.metrics_service.get_history(duration=duration)
    points = [_format_snapshot(snapshot) for snapshot in history]

    # Downsample to prevent frontend freeze on large ranges.
    max_points = 500
    total = len(points)
    if total > max_points:
        bucket_size = total // max_points
        downsampled = []
        idx = 0
        while idx < total:
            bucket = points[idx : idx + bucket_size]
            avg_point = {k: bucket[0][k] for k in bucket[0]}
            for key in ("cpu", "memory", "disk"):
                vals = [p.get(key, 0) for p in bucket if isinstance(p.get(key), (int, float))]
                if vals:
                    avg_point[key] = round(sum(vals) / len(vals), 2)
            avg_point["timestamp"] = bucket[len(bucket) // 2].get("timestamp", avg_point.get("timestamp"))
            downsampled.append(avg_point)
            idx += bucket_size
        points = downsampled

    return {"range": time_range, "points": points}


@router.get("/system/uptime")
async def get_uptime(request: Request, range: str = Query(default="24h", alias="range")) -> dict[str, Any]:
    """Get uptime and availability data for the requested range."""
    duration = _parse_range_to_duration(range)
    metrics_service = request.app.state.metrics_service
    snapshots = await metrics_service.get_snapshots(duration=duration)
    payload = _build_uptime_payload(snapshots, duration=duration, interval_seconds=metrics_service.interval_seconds)
    return {"range": range, **payload}


@router.get("/system/version")
async def get_version(request: Request) -> dict[str, str]:
    del request
    # The release version lives in VERSION at the repository root, which is not
    # part of this service's Docker build context (./dashboard/backend), so it
    # is not baked into the image. Compose mounts the project root read-only at
    # /workspace/compose, which is where it is found in a deployed stack; the
    # source-tree path is the fallback for running the API outside a container.
    # DUNE_IMAGE_TAG is the Funcom game build, not the release, so it is only a
    # last resort.
    version = os.getenv("DUNE_IMAGE_TAG", "unknown")
    candidates = [Path("/app/VERSION"), Path("/workspace/compose/VERSION")]
    # In a source checkout this module is dashboard/backend/routers/system.py, so
    # parents[3] is the repository root. In the image it is /app/routers/system.py,
    # which only has three parents -- indexing it unguarded raised IndexError while
    # the candidate list was being built, before any path was ever tested.
    module_path = Path(__file__).resolve()
    if len(module_path.parents) > 3:
        candidates.append(module_path.parents[3] / "VERSION")
    for candidate in candidates:
        if candidate.exists():
            version = candidate.read_text(encoding="utf-8").strip() or version
            break
    return {
        "version": version,
        "profile": os.getenv("DEPLOYMENT_PROFILE", "basic"),
        "environment": os.getenv("DUNE_FLS_ENV", "retail"),
    }


# ---------------------------------------------------------------------------
# Resource Tuning: read/write .env resource limits
# ---------------------------------------------------------------------------

# Resolved from services.env_file so that reads here and writes performed by
# write_env_var() always target the same file. Deriving it independently from
# DUNE_PROJECT_ROOT meant a custom DUNE_ENV_FILE made saved resource limits
# read back stale.
_ENV_FILE = Path(ENV_PATH)

_RESOURCE_VARS: dict[str, dict[str, str]] = {
    "MEM_LIMIT_SURVIVAL": {
        "label": "Survival Map Memory",
        "description": "RAM limit for each Survival partition server (Hagga Basin). The largest memory consumer.",
        "category": "game-servers",
        "default": "12g",
    },
    "MEM_LIMIT_OVERMAP": {
        "label": "Overmap Memory",
        "description": "RAM limit for the Overmap (lobby/travel hub). Lightweight, needs far less than game maps.",
        "category": "game-servers",
        "default": "8g",
    },
    "MEM_LIMIT_DEEP_DESERT": {
        "label": "Deep Desert Memory",
        "description": "RAM limit for the Deep Desert map server. Second largest consumer after Survival.",
        "category": "game-servers",
        "default": "10g",
    },
    "MEM_LIMIT_DEFAULT_MAP": {
        "label": "Default Map Memory",
        "description": "RAM limit for any additional map servers (story maps, labs, etc).",
        "category": "game-servers",
        "default": "8g",
    },
    "CPU_LIMIT_SURVIVAL": {
        "label": "Survival Map CPU Cores",
        "description": "Max CPU cores allocated to each Survival server. Higher = smoother gameplay.",
        "category": "game-servers",
        "default": "4",
    },
    "CPU_LIMIT_OVERMAP": {
        "label": "Overmap CPU Cores",
        "description": "Max CPU cores for the Overmap server.",
        "category": "game-servers",
        "default": "2",
    },
    "MEM_LIMIT_POSTGRES": {
        "label": "PostgreSQL Memory",
        "description": "RAM limit for the PostgreSQL database. Stores player data, sessions, and analytics.",
        "category": "infrastructure",
        "default": "1g",
    },
    "MEM_LIMIT_RMQ": {
        "label": "RabbitMQ Memory",
        "description": "RAM limit for the RabbitMQ message broker. Handles inter-service communication. Must be at least 1g - lower values trigger system_memory_high_watermark alarms during travel that block publishers and cause client P83 errors.",
        "category": "infrastructure",
        "default": "1g",
    },
    "MEM_LIMIT_DIRECTOR": {
        "label": "Director Memory",
        "description": "RAM limit for the Battlegroup Director service.",
        "category": "infrastructure",
        "default": "512m",
    },
    "MEM_LIMIT_TEXT_ROUTER": {
        "label": "Text Router Memory",
        "description": "RAM limit for the text/chat routing service.",
        "category": "infrastructure",
        "default": "256m",
    },
    "MEM_LIMIT_GATEWAY": {
        "label": "Gateway Memory",
        "description": "RAM limit for the API gateway service.",
        "category": "infrastructure",
        "default": "256m",
    },
}

_MEM_OPTIONS = [
    {"value": "256m", "label": "256 MB"},
    {"value": "512m", "label": "512 MB"},
    {"value": "1g", "label": "1 GB"},
    {"value": "2g", "label": "2 GB"},
    {"value": "4g", "label": "4 GB"},
    {"value": "6g", "label": "6 GB"},
    {"value": "8g", "label": "8 GB"},
    {"value": "10g", "label": "10 GB"},
    {"value": "12g", "label": "12 GB"},
    {"value": "16g", "label": "16 GB"},
    {"value": "20g", "label": "20 GB"},
    {"value": "24g", "label": "24 GB"},
    {"value": "32g", "label": "32 GB"},
]

_CPU_OPTIONS = [
    {"value": "1", "label": "1 core"},
    {"value": "2", "label": "2 cores"},
    {"value": "3", "label": "3 cores"},
    {"value": "4", "label": "4 cores"},
    {"value": "6", "label": "6 cores"},
    {"value": "8", "label": "8 cores"},
]


def _read_env_file() -> dict[str, str]:
    """Read .env file and return key=value pairs."""
    values: dict[str, str] = {}
    if not _ENV_FILE.exists():
        return values
    for line in _ENV_FILE.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        if "=" in line:
            key, _, val = line.partition("=")
            values[key.strip()] = val.strip()
    return values


class ResourceUpdateRequest(BaseModel):
    values: dict[str, str]


@router.get("/system/resources")
async def get_resource_limits() -> dict[str, Any]:
    """Get current Docker resource limits from .env file."""
    env_values = _read_env_file()
    resources = []
    for var_name, meta in _RESOURCE_VARS.items():
        current = env_values.get(var_name, meta["default"])
        is_cpu = "CPU" in var_name
        resources.append({
            "key": var_name,
            "label": meta["label"],
            "description": meta["description"],
            "category": meta["category"],
            "value": current,
            "default": meta["default"],
            "options": _CPU_OPTIONS if is_cpu else _MEM_OPTIONS,
        })
    return {"resources": resources, "requiresRestart": True}


@router.put("/system/resources")
async def update_resource_limits(payload: ResourceUpdateRequest) -> dict[str, Any]:
    """Update Docker resource limits in .env file. Requires container restart to apply."""
    import asyncio

    def _apply():
        changed: list[str] = []
        for key, value in payload.values.items():
            if key not in _RESOURCE_VARS:
                raise ValueError(f"Unknown resource variable: {key}")
            write_env_var(key, value)
            changed.append(key)
            logger.info("Resource limit updated: %s = %s", key, value)
        return changed

    try:
        changed = await asyncio.to_thread(_apply)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from None
    return {
        "status": "ok",
        "changed": changed,
        "message": f"Updated {len(changed)} resource limit(s). Restart affected containers to apply.",
    }


# ----------------------------------------------------------------------------
# Graceful host shutdown preparation
# ----------------------------------------------------------------------------
# This endpoint runs the in-game-visible portion of a shutdown: warning
# announcements, a final backup, then stopping the GAME containers. It does
# NOT stop the dashboard (the dashboard is running this code) and does NOT
# power off the host. The matching CLI (`dune shutdown-host`) takes over from
# here to bring the dashboard down and run `sudo shutdown` from the host.
import asyncio as _asyncio  # noqa: E402  - imported here to keep the addition self-contained


class PrepareShutdownRequest(BaseModel):
    warning_minutes: int = 5
    skip_backup: bool = False
    stop_game_servers: bool = True


_GAME_CONTAINER_NAMES = (
    "dune-awakening-survival_1-1",
    "dune-awakening-overmap-1",
    "dune-awakening-deepdesert_1-1",
)
_INFRA_CONTAINER_NAMES = (
    "dune-awakening-director-1",
    "dune-awakening-gateway-1",
    "dune-awakening-text-router-1",
    "dune-awakening-rmq-auth-shim-1",
    "dune-awakening-game-rmq-1",
    "dune-awakening-admin-rmq-1",
    "dune-awakening-partition-repair-1",
    "dune-awakening-seed-guardian-1",
)


@router.post("/system/prepare-shutdown")
async def prepare_shutdown(payload: PrepareShutdownRequest, request: Request) -> dict[str, Any]:
    """Run the safe-to-do-from-the-dashboard portion of a host shutdown.

    Phase 1 (this endpoint, ~payload.warning_minutes + ~30s):
      - Sends in-game warnings at warning_minutes / 1 minute / 10s.
      - At T-0: creates a final full backup, then stops the game containers
        (and infra containers like director/gateway/RMQ in dependency order).
      - Leaves PostgreSQL, the docker socket proxy, and the dashboard itself
        running so the operator can still see what happened.

    Phase 2 (operator runs `dune shutdown-host` from the host):
      - Stops PostgreSQL + remaining containers via `docker compose down`.
      - Optionally runs `sudo shutdown -h now`.

    The split exists because the dashboard runs INSIDE a container — if it
    stopped the whole stack including itself, docker would kill it mid-flush.
    """
    if payload.warning_minutes < 0 or payload.warning_minutes > 60:
        raise HTTPException(status_code=400, detail="warning_minutes must be between 0 and 60")

    docker_service = request.app.state.docker_service
    backup_service = request.app.state.backup_service
    announce_service = request.app.state.announce_service
    discord_service = getattr(request.app.state, "discord_service", None)

    # Background task so the API call returns immediately. The frontend can
    async def _run_real():
        _SHUTDOWN_STATE.clear()
        _SHUTDOWN_STATE.update({
            "phase": "warning",
            "started_at": datetime.now(timezone.utc).isoformat(),
            "warning_minutes": payload.warning_minutes,
            "details": [],
        })

        async def step(msg: str) -> None:
            logger.info("[shutdown] %s", msg)
            _SHUTDOWN_STATE["details"].append({
                "ts": datetime.now(timezone.utc).isoformat(), "msg": msg,
            })

        try:
            if discord_service is not None:
                try:
                    await discord_service.enqueue(
                        "scheduled_restart",
                        f"Server shutdown in **{payload.warning_minutes} minute(s)**.\n"
                        f"Players will be disconnected; host will power off.\n"
                        f"Final backup runs automatically.",
                        title="🛑 Host Shutdown Starting",
                    )
                except Exception:  # noqa: BLE001
                    logger.exception("Failed to enqueue Discord shutdown notification")

            # Build a list of (seconds_from_start, message) waypoints.
            total_seconds = payload.warning_minutes * 60
            waypoints: list[tuple[int, str]] = []
            if payload.warning_minutes >= 5:
                waypoints.append((0, f"Server shutting down in {payload.warning_minutes} minutes for maintenance."))
            elif payload.warning_minutes > 0:
                waypoints.append((0, f"Server shutting down in {payload.warning_minutes} minute(s) for maintenance."))
            if payload.warning_minutes >= 2:
                waypoints.append((total_seconds - 60, "Server shutting down in 1 minute. Please log out safely."))
            if total_seconds >= 10:
                waypoints.append((total_seconds - 10, "Server shutting down in 10 seconds. Goodbye!"))

            elapsed = 0
            for at_seconds, message in waypoints:
                gap = at_seconds - elapsed
                if gap > 0:
                    await _asyncio.sleep(gap)
                    elapsed = at_seconds
                _SHUTDOWN_STATE["phase"] = f"warning_T-{total_seconds - elapsed}s"
                await step(f"Announcing: {message}")
                try:
                    await _asyncio.to_thread(announce_service.send_announcement, message)
                except Exception:  # noqa: BLE001
                    logger.exception("Announcement send failed (continuing)")

            # Final wait until T-0.
            if total_seconds - elapsed > 0:
                await _asyncio.sleep(total_seconds - elapsed)

            if not payload.skip_backup:
                _SHUTDOWN_STATE["phase"] = "backup"
                await step("Creating final pre-shutdown backup (full scope)")
                try:
                    entry = await backup_service.create_backup(scope="full")
                    await step(f"Backup ok: {getattr(entry, 'filename', 'unknown')}")
                except Exception as exc:  # noqa: BLE001
                    logger.error("Pre-shutdown backup failed: %s", exc, exc_info=True)
                    await step("Backup FAILED (continuing). Check server logs for details.")

            if payload.stop_game_servers:
                _SHUTDOWN_STATE["phase"] = "stopping_game"
                for name in _GAME_CONTAINER_NAMES:
                    try:
                        await docker_service.stop_container(name)
                        await step(f"Stopped {name}")
                    except KeyError:
                        await step(f"Skipped {name} (not deployed on this profile)")
                    except Exception as exc:  # noqa: BLE001
                        msg = str(exc)
                        if "404" in msg or "No such container" in msg:
                            await step(f"Skipped {name} (not deployed on this profile)")
                        else:
                            logger.error("Stop %s failed: %s", name, exc, exc_info=True)
                            await step(f"Stop {name} failed. Check server logs.")
                _SHUTDOWN_STATE["phase"] = "stopping_infra"
                for name in _INFRA_CONTAINER_NAMES:
                    try:
                        await docker_service.stop_container(name)
                        await step(f"Stopped {name}")
                    except KeyError:
                        await step(f"Skipped {name} (not deployed on this profile)")
                    except Exception as exc:  # noqa: BLE001
                        msg = str(exc)
                        if "404" in msg or "No such container" in msg:
                            await step(f"Skipped {name} (not deployed on this profile)")
                        else:
                            logger.error("Stop %s failed: %s", name, exc, exc_info=True)
                            await step(f"Stop {name} failed. Check server logs.")

            _SHUTDOWN_STATE["phase"] = "ready_for_host_shutdown"
            await step("Phase 1 complete. Run `dune shutdown-host --confirm` to power off.")
            if discord_service is not None:
                try:
                    await discord_service.enqueue(
                        "scheduled_restart",
                        "Game and infra containers stopped. Run `dune shutdown-host --confirm` from the host to power off.",
                        title="🛑 Phase 1 Complete",
                    )
                except Exception:  # noqa: BLE001
                    pass
        except Exception as exc:  # noqa: BLE001
            logger.exception("Shutdown phase 1 failed")
            _SHUTDOWN_STATE["phase"] = "error"
            _SHUTDOWN_STATE["error"] = "Shutdown failed. Check server logs for details."

    # Start the background task; the API returns immediately so the operator
    # can navigate away or watch progress via /system/shutdown-status.
    _asyncio.create_task(_run_real(), name="shutdown-phase-1")
    return {
        "status": "started",
        "warning_minutes": payload.warning_minutes,
        "skip_backup": payload.skip_backup,
        "stop_game_servers": payload.stop_game_servers,
        "message": "Shutdown phase 1 running in background. Poll GET /system/shutdown-status.",
    }


_SHUTDOWN_STATE: dict[str, Any] = {"phase": "idle"}


@router.get("/system/shutdown-status")
async def get_shutdown_status() -> dict[str, Any]:
    """Return the current shutdown phase + recent log entries."""
    return dict(_SHUTDOWN_STATE)


def _shutdown_in_progress() -> bool:
    phase = str(_SHUTDOWN_STATE.get("phase") or "idle")
    return phase not in {"idle", "error", "ready_for_host_shutdown"}


class TakingABreakRequest(BaseModel):
    warning_minutes: int = 5


@router.get("/system/taking-a-break")
async def get_taking_a_break() -> dict[str, Any]:
    """Whether this host can power itself off, and the current break phase."""
    return {
        "helper_installed": helper_installed(),
        "phase": BREAK_STATE.get("phase", "idle"),
        "started_at": BREAK_STATE.get("started_at"),
        "warning_minutes": BREAK_STATE.get("warning_minutes"),
        "details": list(BREAK_STATE.get("details") or []),
        "error": BREAK_STATE.get("error"),
    }


@router.post("/system/taking-a-break")
async def start_taking_a_break(payload: TakingABreakRequest, request: Request) -> dict[str, Any]:
    """Warn players, back up, copy the world offsite, then power the host off.

    The host stays on if the local backup or the offsite copy fails.
    Postgres is left running until the host halt stops the stack.
    """
    if payload.warning_minutes < 0 or payload.warning_minutes > 60:
        raise HTTPException(status_code=400, detail="warning_minutes must be between 0 and 60")
    if not helper_installed():
        raise HTTPException(
            status_code=503,
            detail="Taking a break is not installed on this host. Run sudo ./scripts/install-taking-a-break.sh",
        )
    phase = str(BREAK_STATE.get("phase") or "idle")
    if phase not in {"idle", "error"} or _shutdown_in_progress():
        raise HTTPException(status_code=409, detail="A shutdown is already in progress.")

    _asyncio.create_task(
        run_taking_a_break(
            warning_minutes=payload.warning_minutes,
            docker_service=request.app.state.docker_service,
            backup_service=request.app.state.backup_service,
            announce_service=request.app.state.announce_service,
            discord_service=getattr(request.app.state, "discord_service", None),
        ),
        name="taking-a-break",
    )
    return {
        "status": "started",
        "warning_minutes": payload.warning_minutes,
        "message": "Taking a break is running. Poll GET /system/taking-a-break.",
    }


MapName = Literal["survival_1", "overmap", "deep_desert_1", "arrakeen", "harko_village", "extra_38"]
# The peer label is a known map name, "unresolved" when the warning references
# an identity the sampler has not seen, or "" when the alert has no peer.
MapAlert = tuple[MapName, Literal["ping", "slow", "missing", "stalled", "fatal"], str, int]


class MapSample(BaseModel):
    at: int
    wait: float
    hz: float | None
    p95: float | None
    peak: float | None
    temp: float | None
    throttle: int | None
    udp: int
    events: list[tuple[str, str, int]]
    alerts: list[MapAlert] | None = None


class PeerCheck(BaseModel):
    maps: list[MapName] = Field(max_length=6)
    start: int
    status: Literal["verified", "late_verified", "pending", "unverified"]
    outcome: Literal["sustained", "incomplete", "late", "relapsed", "unverified"] | None


class PeerFleet(BaseModel):
    at: int
    full: bool
    pending: int
    checks: list[PeerCheck] = Field(max_length=6)


class PeerPresence(BaseModel):
    connected: int
    active: int
    deleted: int
    unresolved: int


class PeerObservation(BaseModel):
    at: int
    routes: list[tuple[MapName, MapName, int, float]] = Field(max_length=30)
    watch: list[tuple[MapName, MapName]] = Field(max_length=30)
    fleet: PeerFleet | None
    presence: PeerPresence | None


def peer_observation() -> PeerObservation | None:
    try:
        with Path("/workspace/data/peer-observer.json").open("rb") as stream:
            report = PeerObservation.model_validate_json(stream.read(32768), strict=True)
        now = time.time()
        if not 0 <= now - report.at <= 35:
            return None
        if report.fleet and not 0 <= now - report.fleet.at <= 65:
            report.fleet = None
        return report
    except (OSError, ValueError):
        return None


Partition = Annotated[int, Field(ge=1, le=41)]


class SocketTrend(BaseModel):
    partition: Partition
    queue: int | None
    drops: int | None
    state: Literal["unknown", "growing", "draining", "queued", "clear"]


class TravelEvent(BaseModel):
    at: int
    partition: Partition
    event: Literal["departure", "join", "failure", "request", "queued", "cleared", "ready"]


class QueueAge(BaseModel):
    partition: Partition
    since: int


class RecoveryRecord(BaseModel):
    partition: Partition
    start: int
    source: Literal["unknown", "preventive", "crash"]
    status: Literal["verified", "late_verified", "pending", "unverified"]
    seconds: int | None
    outcome: Literal["sustained", "incomplete", "late", "relapsed", "unverified"] | None


class ExpiryNotice(BaseModel):
    days: int
    level: Literal["expired", "urgent", "soon", "ok"]


class OperationsSnapshot(BaseModel):
    at: int
    audit_at: int
    udp: list[SocketTrend] = Field(max_length=41)
    events: list[TravelEvent] = Field(max_length=120)
    history: list[RecoveryRecord] = Field(max_length=64)
    queues: list[QueueAge] = Field(max_length=41)
    token: ExpiryNotice | None


def operations_snapshot() -> OperationsSnapshot | None:
    try:
        with Path("/workspace/data/operations-observer.json").open("rb") as stream:
            report = OperationsSnapshot.model_validate_json(stream.read(65536), strict=True)
        now = time.time()
        if 0 <= now - report.at <= 35 and 0 <= now - report.audit_at <= 65:
            return report
    except (OSError, ValueError):
        pass
    return None


@router.get("/system/map-performance")
def map_performance() -> dict[str, object]:
    from pydantic import TypeAdapter

    path = Path("/workspace/data/map-performance.json")
    try:
        with path.open("rb") as stream:
            rows = TypeAdapter(list[MapSample]).validate_json(stream.read(512 * 1024))[-360:]
    except FileNotFoundError:
        rows = []
    except (ValueError, OSError) as exc:
        raise HTTPException(503, "Map readings unavailable") from exc
    return {"samples": rows, "stale": bool(rows and not 0 <= time.time() - rows[-1].at <= 35),
            "peers": peer_observation(), "operations": operations_snapshot()}
