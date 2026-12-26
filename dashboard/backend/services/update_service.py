"""Service for checking and managing Dune Awakening server updates."""

import asyncio
import json
import logging
import os
import re
import subprocess
from datetime import datetime
from pathlib import Path, PurePosixPath
from typing import Any, Optional
from urllib.parse import urlparse

logger = logging.getLogger(__name__)

_FUNCOM_REGISTRY_HOST = "registry.funcom.com"
_FUNCOM_REGISTRY_SCHEMES = frozenset({"http", "https"})


def _funcom_registry_short_tag(full_tag: str) -> str | None:
    """Return the compose short name if full_tag is from registry.funcom.com.

    Docker image refs are parsed as URLs so the registry hostname is compared
    exactly. A substring match would also accept a host that merely contains
    ``registry.funcom.com/`` somewhere in the ref.
    """
    raw = (full_tag or "").strip()
    if not raw:
        return None
    parsed = urlparse(raw if "://" in raw else f"https://{raw}")
    if parsed.scheme not in _FUNCOM_REGISTRY_SCHEMES:
        return None
    if parsed.hostname != _FUNCOM_REGISTRY_HOST:
        return None
    path = parsed.path.lstrip("/")
    if not path:
        return None
    return path


def _is_newer_build(latest: Optional[str], baseline: Optional[str]) -> bool:
    """Return True only when Steam's build is strictly newer than the baseline.

    Steam depot build IDs are monotonically increasing integers, so a plain
    inequality would also report "update available" when Steam reports an older
    build (a depot rollback, or a transient parse producing a stale value).
    Fall back to inequality only when either value is non-numeric.
    """
    if not latest:
        return False
    if not baseline:
        return True
    if latest.isdigit() and baseline.isdigit():
        return int(latest) > int(baseline)
    logger.warning(
        "Cannot compare non-numeric Steam build IDs (latest=%r, baseline=%r); "
        "reporting no update rather than risking a spurious auto-update.",
        latest,
        baseline,
    )
    return False


class UpdateService:
    """Manages server update checking and execution."""

    def __init__(self):
        self.steam_app_id = os.getenv("STEAM_APP_ID", "4754530")
        self.current_tag = os.getenv("DUNE_IMAGE_TAG", "unknown")
        self.steam_dir = os.getenv("DUNE_STEAM_SERVER_DIR", "")
        self.check_interval = int(os.getenv("UPDATE_CHECK_INTERVAL_HOURS", "6"))
        self.auto_update_enabled = os.getenv("UPDATE_AUTO_UPDATE", "false").lower() == "true"
        
        # Persistence file for update history
        self.state_file = Path("/workspace/data/update_check_state.json")
        self.state_file.parent.mkdir(parents=True, exist_ok=True)
        
        self._last_check: Optional[datetime] = None
        self._latest_steam_build: Optional[str] = None
        self._baseline_steam_build: Optional[str] = None  # what we consider "installed"
        self._update_available = False
        self._update_lock = asyncio.Lock()
        self._discord_service: Any = None  # Set by UpdateScheduler on startup

        # Load persisted state
        self._load_state()

    def _load_state(self):
        """Load last check state from disk."""
        if self.state_file.exists():
            try:
                data = json.loads(self.state_file.read_text())
                if data.get("last_check"):
                    self._last_check = datetime.fromisoformat(data["last_check"])
                self._latest_steam_build = data.get("latest_steam_build") or data.get("last_available_build")
                self._baseline_steam_build = data.get("baseline_steam_build") or data.get("last_installed_build")
                self._update_available = data.get("update_available", False)
                saved_auto_update = data.get("auto_update_enabled")
                if isinstance(saved_auto_update, bool):
                    self.auto_update_enabled = saved_auto_update
            except Exception as e:
                logger.warning(f"Failed to load update state: {e}")

    def _docker_environment(self) -> dict[str, str]:
        """Return a subprocess environment that uses the configured Docker endpoint."""
        env = os.environ.copy()
        docker_host = os.getenv("DOCKER_HOST") or os.getenv("DUNE_DOCKER_BASE_URL")
        if docker_host:
            env["DOCKER_HOST"] = docker_host
        return env

    def _steamcmd_environment(self) -> dict[str, str]:
        """Return a subprocess environment tailored for SteamCMD auth caching.
        
        Uses /workspace/data/steam-home so tokens persist across container recreations
        (the /workspace/data volume is already mounted by docker-compose).
        """
        env = self._docker_environment()
        steam_home = os.getenv("STEAM_HOME") or "/workspace/data/steam-home"
        env["HOME"] = steam_home
        config_dir = Path(steam_home) / "Steam" / "config"
        config_dir.mkdir(parents=True, exist_ok=True)
        return env

    # ── Steam account credential management ──────────────────────────

    async def _load_steam_account_settings(self) -> dict[str, Any]:
        """Load Steam account settings from env vars or the dashboard settings DB.
        
        Env vars take precedence but only when BOTH username and password are set.
        """
        username = (os.getenv("STEAM_USERNAME") or "").strip()
        password = (os.getenv("STEAM_PASSWORD") or "").strip()

        # Only use env vars when both are provided
        if not (username and password):
            if username or password:
                logger.warning("Partial Steam env config: set BOTH STEAM_USERNAME and STEAM_PASSWORD (falling back to DB)")
            username, password = "", ""
            try:
                from db.database import SessionLocal
                from db.models import DashboardSetting
                async with SessionLocal() as session:
                    row = await session.get(DashboardSetting, "steam_account")
                    if row and isinstance(row.value, dict):
                        username = str(row.value.get("username", "") or "").strip()
                        password = str(row.value.get("password", "") or "").strip()
            except Exception as e:
                logger.warning("Failed to load steam account settings: %s", e)

        if username and password:
            return {"username": username, "has_password": True, "auth_type": "account", "_password": password}
        return {"username": "", "has_password": False, "auth_type": "anonymous", "_password": ""}

    async def get_steam_account_settings(self) -> dict[str, Any]:
        """Return sanitized Steam account info (never expose password)."""
        data = await self._load_steam_account_settings()
        return {
            "username": data.get("username", ""),
            "has_password": data.get("has_password", False),
            "auth_type": data.get("auth_type", "anonymous"),
        }

    async def set_steam_account_settings(self, username: str, password: str) -> dict[str, Any]:
        """Persist Steam account credentials."""
        from db.database import SessionLocal
        from db.models import DashboardSetting
        from datetime import timezone

        username = (username or "").strip()
        password = (password or "").strip()

        async with SessionLocal() as session:
            row = await session.get(DashboardSetting, "steam_account")
            payload = {"username": username, "password": password}
            if row:
                row.value = payload
                row.updated_at = datetime.now(timezone.utc)
            else:
                row = DashboardSetting(key="steam_account", value=payload, updated_at=datetime.now(timezone.utc))
                session.add(row)
            await session.commit()

        await self._log_audit("steam_account_updated", {"username": username})
        return await self.get_steam_account_settings()

    async def clear_steam_account_settings(self) -> dict[str, Any]:
        """Clear stored credentials, revert to anonymous login."""
        from db.database import SessionLocal
        from db.models import DashboardSetting

        async with SessionLocal() as session:
            row = await session.get(DashboardSetting, "steam_account")
            if row:
                await session.delete(row)
                await session.commit()

        await self._log_audit("steam_account_cleared", {})
        return {"username": "", "has_password": False, "auth_type": "anonymous"}

    async def test_steam_login(self, steam_guard_code: str = "") -> dict[str, Any]:
        """Test the configured Steam credentials by running steamcmd +login +quit."""
        settings = await self._load_steam_account_settings()
        if settings.get("auth_type") != "account":
            return {"success": True, "message": "Using anonymous login (no account configured)", "auth_type": "anonymous"}

        steamcmd_bin = self._find_steamcmd()
        if not steamcmd_bin:
            return {"success": False, "message": "steamcmd not found", "auth_type": "account", "error": "steamcmd binary not found"}

        login_args = self._build_login_args(settings, steam_guard_code=steam_guard_code)
        logger.info("Testing Steam login for account: %s", settings.get("username"))

        proc = await asyncio.create_subprocess_exec(
            steamcmd_bin,
            "+@sSteamCmdForcePlatformType", "linux",
            *login_args,
            "+quit",
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            env=self._steamcmd_environment(),
        )
        try:
            stdout_bytes, stderr_bytes = await asyncio.wait_for(proc.communicate(), timeout=120)
        except asyncio.TimeoutError:
            proc.kill()
            await proc.wait()
            return {"success": False, "message": "Login timed out (may need Steam Guard code)", "auth_type": "account", "error": "timeout"}

        stdout_text = stdout_bytes.decode("utf-8", errors="replace") if stdout_bytes else ""
        # Strip ANSI escape codes from steamcmd output (SGR, cursor, erase, etc.)
        stdout_text = re.sub(r'\x1b\[[0-9;?]*[ -/]*[@-~]', '', stdout_text)
        if proc.returncode != 0 or self._is_auth_failure(stdout_text):
            detail = self._extract_steamcmd_error(stdout_text)
            return {"success": False, "message": f"Login failed: {detail[:150]}", "auth_type": "account", "error": detail[:200]}

        return {"success": True, "message": "Steam login successful", "auth_type": "account"}

    def _build_login_args(self, settings: dict[str, Any], steam_guard_code: str = "") -> list[str]:
        """Build steamcmd login args from settings."""
        username = str(settings.get("username", "") or "").strip()
        password = str(settings.get("_password", "") or "").strip()
        if username and password:
            args = ["+login", username, password]
            if steam_guard_code.strip():
                args.append(steam_guard_code.strip())
            return args
        return ["+login", "anonymous"]

    @staticmethod
    def _is_auth_failure(output: str) -> bool:
        """Detect authentication-specific failures in steamcmd output."""
        lower = output.lower()
        markers = ("invalid password", "login failure", "steam guard", "two-factor",
                   "account login denied", "login denied", "not logged in")
        return any(m in lower for m in markers)

    @staticmethod
    def _extract_steamcmd_error(output: str) -> str:
        """Extract the meaningful error line from steamcmd output.
        
        SteamCMD buries errors mid-output (e.g. 'ERROR (Invalid Password)')
        while the last line is often just 'Unloading Steam API...OK'.
        """
        if not output:
            return "unknown error"
        lines = [l.strip() for l in output.strip().splitlines() if l.strip()]
        # Known-harmless warnings to skip
        skip_patterns = ("setlocale", "unloading", "loading steam api",
                         "redirecting stderr", "logging directory")
        # Look for lines containing error keywords
        for line in reversed(lines):
            lower = line.lower()
            if any(k in lower for k in ("error", "failed", "denied", "invalid", "state is 0x")):
                if not any(s in lower for s in skip_patterns):
                    return line
        # Fallback: last non-trivial line (skip Unloading/OK lines)
        for line in reversed(lines):
            lower = line.lower()
            if not any(s in lower for s in skip_patterns) and lower != "ok":
                return line
        return lines[-1] if lines else "unknown error"

    def _load_dotenv_values(self, env_file: Path) -> dict[str, str]:
        """Parse a simple KEY=VALUE dotenv file."""
        values: dict[str, str] = {}
        if not env_file.exists():
            return values
        for line in env_file.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            values[key.strip()] = value.strip().strip('"').strip("'")
        return values

    def set_auto_update_enabled(self, enabled: bool) -> None:
        """Toggle auto-update and persist it, so the choice survives a restart."""
        previous = self.auto_update_enabled
        self.auto_update_enabled = enabled
        os.environ["UPDATE_AUTO_UPDATE"] = "true" if enabled else "false"
        if not self._persist_state():
            self.auto_update_enabled = previous
            os.environ["UPDATE_AUTO_UPDATE"] = "true" if previous else "false"
            raise OSError("Failed to persist the auto-update setting to disk")

    def _persist_state(self) -> bool:
        """Persist check state to disk."""
        try:
            data = {
                "last_check": self._last_check.isoformat() if self._last_check else None,
                "latest_steam_build": self._latest_steam_build,
                "baseline_steam_build": self._baseline_steam_build,
                "update_available": self._update_available,
                "auto_update_enabled": self.auto_update_enabled,
            }
            self.state_file.write_text(json.dumps(data, indent=2))
            return True
        except Exception as e:
            logger.error(f"Failed to persist update state: {e}")
            return False

    async def check_for_updates(self) -> dict[str, Any]:
        """
        Check Steam for available updates without downloading.
        Compares Steam's latest build ID against our saved baseline (the build ID
        that was current when we last marked the server as up-to-date).
        """
        logger.info(f"Checking for updates to Steam App {self.steam_app_id}")

        try:
            # Get latest build ID from Steam (numeric depot build ID, e.g. "23243500")
            latest_build = await self._get_latest_build_id()
            if not latest_build:
                await self._log_audit("update_check_failed", {
                    "error": "Failed to retrieve build information from Steam"
                })
                return {
                    "success": False,
                    "error": "Failed to retrieve build information from Steam",
                    "last_check": self._last_check.isoformat() if self._last_check else None,
                }

            self._last_check = datetime.now()
            self._latest_steam_build = latest_build

            # Reconcile baseline with appmanifest. If the appmanifest shows a
            # newer build than our persisted baseline (e.g. after an OOM during
            # image loading), adopt the appmanifest value as the true baseline.
            installed = await self._get_installed_build_id()
            if not self._baseline_steam_build:
                if installed and installed.isdigit():
                    self._baseline_steam_build = installed
                    logger.info(
                        "Bootstrap baseline from appmanifest: installed=%s, latest=%s",
                        installed, latest_build,
                    )
                else:
                    self._baseline_steam_build = latest_build
                    logger.warning(
                        "No installed build readable from appmanifest – falling "
                        "back to latest Steam build %s as baseline. If the host "
                        "actually has an older build installed, run /api/updates/check "
                        "again after fixing DUNE_STEAM_SERVER_DIR.",
                        latest_build,
                    )
            elif installed and installed.isdigit():
                baseline_int = int(self._baseline_steam_build) if self._baseline_steam_build.isdigit() else 0
                if int(installed) > baseline_int:
                    logger.info(
                        "Appmanifest build %s is newer than persisted baseline %s — adopting",
                        installed, self._baseline_steam_build,
                    )
                    self._baseline_steam_build = installed

            # An update is available only when Steam has a newer build than our baseline
            self._update_available = _is_newer_build(latest_build, self._baseline_steam_build)

            self._persist_state()

            await self._log_audit("update_check_completed", {
                "baseline_build": self._baseline_steam_build,
                "latest_build": latest_build,
                "update_available": self._update_available,
            })

            return {
                "success": True,
                "current_build": self._baseline_steam_build,
                "latest_build": latest_build,
                "update_available": self._update_available,
                "current_tag": self.current_tag,
                "last_check": self._last_check.isoformat(),
                "steam_app_id": self.steam_app_id,
            }

        except Exception as e:
            logger.error(f"Error checking for updates: {e}", exc_info=True)
            await self._log_audit("update_check_failed", {"error": str(e)})
            return {
                "success": False,
                "error": str(e),
                "last_check": self._last_check.isoformat() if self._last_check else None,
            }

    async def mark_as_current(self) -> dict[str, Any]:
        """
        Mark the current Steam build as the installed baseline, clearing any pending
        update notification.  Call this after successfully running './dune update'.
        """
        if not self._latest_steam_build:
            # Do a fresh check first so we have a real build ID to store
            result = await self.check_for_updates()
            if not result.get("success"):
                return result

        self._baseline_steam_build = self._latest_steam_build
        self._update_available = False
        self._persist_state()

        logger.info(f"Baseline updated to Steam build {self._baseline_steam_build}")
        await self._log_audit("update_marked_current", {
            "baseline_build": self._baseline_steam_build,
        })
        return {
            "success": True,
            "baseline_build": self._baseline_steam_build,
            "message": "Server marked as up-to-date",
        }

    async def _log_audit(self, action: str, details: dict[str, Any]):
        """Log update-related actions to audit trail."""
        try:
            from db.database import SessionLocal
            from db.models import AuditLog
            
            async with SessionLocal() as session:
                entry = AuditLog(
                    action=action,
                    performed_by="UpdateService",
                    details=details,
                )
                session.add(entry)
                await session.commit()
        except Exception as e:
            logger.warning(f"Failed to log audit entry: {e}")

    async def _notify_update_result(
        self,
        success: bool,
        new_tag: str = "",
        restarted: list | None = None,
        errors: dict | None = None,
        error: str = "",
    ):
        """Send a Discord notification about the update result."""
        if not self._discord_service:
            return
        try:
            if success:
                svc_list = ", ".join(restarted) if restarted else "none"
                await self._discord_service.enqueue(
                    event_type="update_available",
                    message=(
                        f"✅ **Server Update Applied**\n\n"
                        f"• Image tag: `{new_tag}`\n"
                        f"• Restarted: {svc_list}\n\n"
                        f"Servers are back online."
                    ),
                    title="✅ Update Complete",
                )
            else:
                detail = error or (str(errors) if errors else "Unknown error")
                await self._discord_service.enqueue(
                    event_type="update_available",
                    message=(
                        f"❌ **Server Update Failed**\n\n"
                        f"• Error: {detail[:300]}\n\n"
                        f"Check the dashboard for details."
                    ),
                    title="❌ Update Failed",
                )
        except Exception as e:
            logger.warning("Failed to send update Discord notification: %s", e)

    async def _get_latest_build_id(self) -> Optional[str]:
        """Query Steam for the latest public build ID using host's steamcmd."""
        try:
            # Use the check-steam-build.sh script on the host
            script_path = "/workspace/scripts/check-steam-build.sh"
            
            result = await asyncio.create_subprocess_exec(
                "bash", script_path, self.steam_app_id,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
            stdout, stderr = await result.communicate()
            
            if result.returncode != 0:
                error_msg = stderr.decode().strip()
                logger.error(f"Steam build check failed: {error_msg}")
                return None
            
            build_id = stdout.decode().strip()
            
            if build_id and not build_id.startswith("ERROR"):
                logger.info(f"Found latest build ID: {build_id}")
                return build_id
            
            logger.warning(f"Could not determine build ID: {build_id}")
            return None
            
        except FileNotFoundError:
            logger.error("check-steam-build.sh script not found")
            return None
        except Exception as e:
            logger.error(f"Error querying Steam: {e}", exc_info=True)
            return None

    async def _get_installed_build_id(self) -> Optional[str]:
        """
        Get the currently installed build ID.
        Checks appmanifest file if available, otherwise returns current tag.
        """
        if not self.steam_dir:
            # Fall back to DUNE_IMAGE_TAG as a proxy
            return self.current_tag
        
        try:
            # Look for appmanifest file
            steam_path = Path(self.steam_dir)
            manifest_file = steam_path / f"steamapps/appmanifest_{self.steam_app_id}.acf"
            
            if manifest_file.exists():
                content = manifest_file.read_text()
                match = re.search(r'"buildid"\s+"(\d+)"', content)
                if match:
                    return match.group(1)
            
            # Fall back to current tag
            return self.current_tag
            
        except Exception as e:
            logger.warning(f"Error reading installed build ID: {e}")
            return self.current_tag


    async def trigger_update(self) -> dict[str, Any]:
        """
        Trigger a server update:
          1. Download the latest server files via steamcmd.
          2. Load the new Docker image tarballs.
          3. Update DUNE_IMAGE_TAG in .env.
          4. Restart game server containers.
          5. Mark the new Steam build as the installed baseline.
        """
        if self._update_lock.locked():
            return {"success": False, "error": "An update is already in progress"}

        async with self._update_lock:
            if (os.getenv("DUNE_FLEET_DIR") or os.getenv("DUNE_MANAGED_FLEET")
                    or (self.state_file.parent / "fleet-status.json").exists()
                    or Path("/workspace/compose/.fleet/installed.json").exists()):
                return {"success": False, "error": "Managed fleets require a reviewed host update."}
            return await self._do_trigger_update()

    async def _do_trigger_update(self) -> dict[str, Any]:
        """Internal update logic (runs under _update_lock)."""
        steam_dir = self.steam_dir or "/workspace/steam"
        steam_app_id = self.steam_app_id
        env_file = Path("/workspace/.env")

        try:
            logger.info("Auto-update: downloading server files via steamcmd (app_id=%s, dir=%s)", steam_app_id, steam_dir)

            # Ensure target directory exists
            Path(steam_dir).mkdir(parents=True, exist_ok=True)

            # Run steamcmd to download new server files
            steamcmd_bin = self._find_steamcmd()
            if not steamcmd_bin:
                return {"success": False, "error": "steamcmd not found in container"}

            # Use configured Steam account or fall back to anonymous
            settings = await self._load_steam_account_settings()
            login_args = self._build_login_args(settings)
            auth_type = settings.get("auth_type", "anonymous")
            if auth_type == "account":
                logger.info("Using dedicated Steam account: %s", settings.get("username"))
            else:
                logger.info("Using anonymous Steam login")

            proc = await asyncio.create_subprocess_exec(
                steamcmd_bin,
                "+@sSteamCmdForcePlatformType", "linux",
                "+force_install_dir", steam_dir,
                *login_args,
                "+app_update", steam_app_id, "validate",
                "+quit",
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
                env=self._steamcmd_environment(),
            )
            try:
                stdout_bytes, stderr_bytes = await asyncio.wait_for(proc.communicate(), timeout=1800)
            except asyncio.TimeoutError:
                proc.kill()
                await proc.wait()
                return {"success": False, "error": "steamcmd timed out (30 min limit)"}

            stdout_text = stdout_bytes.decode("utf-8", errors="replace") if stdout_bytes else ""
            # Strip ANSI escape codes from steamcmd output (SGR, cursor, erase, etc.)
            stdout_text = re.sub(r'\x1b\[[0-9;?]*[ -/]*[@-~]', '', stdout_text)
            if proc.returncode != 0:
                err = stderr_bytes.decode("utf-8", errors="replace") if stderr_bytes else ""
                detail = self._extract_steamcmd_error(stdout_text) or err[:200] or "unknown"
                if self._is_auth_failure(stdout_text):
                    logger.error("steamcmd auth failed for %s: %s", settings.get("username", "anonymous"), detail)
                    return {
                        "success": False,
                        "error": f"Steam authentication failed: {detail[:200]}",
                        "hint": "Auth token may have expired. Go to Steam Account settings and click 'Test connection' with your Steam Guard code to re-cache the token.",
                    }
                logger.error("steamcmd failed (rc=%d): %s | stderr: %s", proc.returncode, detail, err[:500])
                return {"success": False, "error": f"steamcmd failed (rc={proc.returncode}): {detail[:200]}"}
            logger.info("steamcmd completed successfully")

            # Find Docker image tarballs
            import glob as _glob
            tarballs = sorted(
                _glob.glob(f"{steam_dir}/**/*.tar", recursive=True)
                + _glob.glob(f"{steam_dir}/**/*.tar.gz", recursive=True)
            )
            if not tarballs:
                return {"success": False, "error": f"No Docker image tarballs found under {steam_dir} after steamcmd update"}

            # Load images via `docker load` CLI to avoid reading large tarballs into memory
            loaded_tags: list[str] = []
            for tarball in tarballs:
                logger.info("Loading Docker image: %s", tarball)
                try:
                    load_proc = await asyncio.create_subprocess_exec(
                        "docker", "load", "-i", tarball,
                        stdout=asyncio.subprocess.PIPE,
                        stderr=asyncio.subprocess.PIPE,
                        env=self._docker_environment(),
                    )
                    load_out, load_err = await asyncio.wait_for(load_proc.communicate(), timeout=600)
                    out_text = load_out.decode("utf-8", errors="replace") if load_out else ""
                    if load_proc.returncode != 0:
                        err_text = load_err.decode("utf-8", errors="replace") if load_err else "unknown"
                        logger.warning("Failed to load %s (rc=%d): %s", tarball, load_proc.returncode, err_text[:200])
                        continue
                    # Parse "Loaded image: <tag>" lines
                    for line in out_text.splitlines():
                        if "Loaded image:" in line:
                            tag = line.split("Loaded image:", 1)[1].strip()
                            loaded_tags.append(tag)
                            logger.info("Loaded image tags: %s", [tag])
                except asyncio.TimeoutError:
                    load_proc.kill()
                    await load_proc.wait()
                    logger.warning("docker load timed out for %s — killed", tarball)
                except Exception as exc:
                    logger.warning("Failed to load %s: %s", tarball, exc)

            # Abort if no images were loaded (all failed/timed out)
            if not loaded_tags:
                return {"success": False, "error": f"All Docker image loads failed ({len(tarballs)} tarball(s) attempted)"}

            # Retag registry-prefixed images to match docker-compose short names
            # Steam packages use "registry.funcom.com/funcom/self-hosting/..." but
            # compose references "funcom/self-hosting/..."
            for full_tag in list(loaded_tags):
                short_tag = _funcom_registry_short_tag(full_tag)
                if short_tag and short_tag != full_tag:
                    retag_proc = await asyncio.create_subprocess_exec(
                        "docker", "tag", full_tag, short_tag,
                        stdout=asyncio.subprocess.PIPE,
                        stderr=asyncio.subprocess.PIPE,
                        env=self._docker_environment(),
                    )
                    await retag_proc.communicate()
                    if retag_proc.returncode == 0:
                        loaded_tags.append(short_tag)
                        logger.info("Retagged %s -> %s", full_tag, short_tag)

            # Determine new image tag (prefer seabass-server / dune images)
            new_tag = ""
            for ref in loaded_tags:
                if "seabass-server" in ref or "dune" in ref.lower():
                    new_tag = ref.split(":")[-1]
                    break
            if not new_tag and loaded_tags:
                new_tag = loaded_tags[-1].split(":")[-1]

            # Read old_tag from .env directly — self.current_tag may be stale
            # if .env was modified since dashboard startup
            old_tag = self.current_tag
            if env_file.exists():
                dotenv = self._load_dotenv_values(env_file)
                old_tag = dotenv.get("DUNE_IMAGE_TAG", old_tag)

            if new_tag:
                # Update DUNE_IMAGE_TAG in .env via the centralized writer
                from services.env_file import write_env_var
                await asyncio.to_thread(write_env_var, "DUNE_IMAGE_TAG", new_tag)
                logger.info("Updated DUNE_IMAGE_TAG=%s in .env", new_tag)

                self.current_tag = new_tag

            # Recreate ALL services that use DUNE_IMAGE_TAG via docker compose.
            # A simple container restart does NOT pick up a new image tag —
            # we must use `docker compose up -d --force-recreate` to pull the
            # updated tag from .env and recreate with the new image.
            restarted = []
            errors = {}
            try:
                restarted, errors = await self._compose_recreate_tagged_services()
            except Exception as exc:
                logger.warning("Container recreate phase failed: %s", exc)
                errors["_compose"] = str(exc)

            # Verify all tagged services are running the expected image
            verify_result = {"ok": False, "mismatch": False, "inconclusive": True, "mismatched": [], "error": "not run"}
            try:
                verify_result = await self._verify_image_tags(new_tag, restarted)
            except Exception as exc:
                verify_result = {"ok": False, "mismatch": False, "inconclusive": True, "mismatched": [], "error": str(exc)}
                logger.warning("Post-update verification error: %s", exc)

            # Mark as current or rollback based on recreate + verification outcome
            rolled_back = False
            if verify_result["ok"] and not errors:
                if self._latest_steam_build:
                    self._baseline_steam_build = self._latest_steam_build
                self._update_available = False
                self._last_check = datetime.now()
                self._persist_state()
                logger.info("Update verified: all services running tag %s", new_tag)
            elif not errors and verify_result["inconclusive"]:
                # Compose succeeded but verification couldn't determine tag status
                if self._latest_steam_build:
                    self._baseline_steam_build = self._latest_steam_build
                self._update_available = False
                self._last_check = datetime.now()
                self._persist_state()
                logger.warning("Update applied but verification inconclusive: %s", verify_result.get("error"))
            else:
                # Either compose errors or verification found real mismatches
                if not errors and verify_result["mismatch"]:
                    errors["_verification"] = f"Image tag mismatch: {verify_result['mismatched']}"
                logger.error(
                    "Update failed — NOT marking as current. Errors: %s", errors
                )
                # Rollback .env and containers to old tag
                if old_tag and old_tag != "unknown" and old_tag != new_tag:
                    rolled_back = True
                    logger.warning("Rolling back DUNE_IMAGE_TAG to %s", old_tag)
                    try:
                        from services.env_file import write_env_var
                        await asyncio.to_thread(write_env_var, "DUNE_IMAGE_TAG", old_tag)
                        self.current_tag = old_tag
                        _, rollback_errors = await self._compose_recreate_tagged_services()
                        if rollback_errors:
                            errors["_rollback"] = rollback_errors
                            logger.error("Rollback to %s failed: %s", old_tag, rollback_errors)
                        else:
                            logger.info("Rollback to %s completed", old_tag)
                    except Exception as rb_exc:
                        errors["_rollback"] = str(rb_exc)
                        logger.error("Rollback failed: %s", rb_exc)

            await self._log_audit("update_triggered", {
                "new_tag": new_tag,
                "loaded_tags": loaded_tags,
                "restarted": restarted,
                "errors": errors,
                "steam_dir": steam_dir,
            })

            # Send Discord notification for manual updates
            await self._notify_update_result(
                success=not bool(errors),
                new_tag=new_tag,
                restarted=restarted,
                errors=errors,
            )

            return {
                "success": not bool(errors),
                "new_tag": new_tag,
                "loaded_tags": loaded_tags,
                "restarted": restarted,
                "errors": errors,
                "verified": verify_result["ok"],
                "verification_inconclusive": verify_result.get("inconclusive", False),
            }

        except asyncio.TimeoutError:
            await self._notify_update_result(success=False, error="Update timed out (30 minute limit)")
            return {"success": False, "error": "Update timed out (30 minute limit exceeded)"}
        except Exception as exc:
            logger.error("trigger_update failed: %s", exc, exc_info=True)
            await self._log_audit("update_trigger_failed", {"error": str(exc)})
            await self._notify_update_result(success=False, error=str(exc))
            return {"success": False, "error": str(exc)}

    def _find_steamcmd(self) -> str | None:
        """Find the steamcmd binary in common locations."""
        import shutil
        candidates = [
            "/home/app/steamcmd/steamcmd.sh",
            "/usr/local/bin/steamcmd",
            "/usr/games/steamcmd",
        ]
        for path in candidates:
            if Path(path).exists():
                return path
        found = shutil.which("steamcmd")
        return found

    _PROFILE_OVERLAYS = ("basic", "standard", "standard-lean", "full")

    def _active_compose_profile(self, dotenv_values: dict[str, str]) -> str | None:
        profile = (
            os.getenv("DEPLOYMENT_PROFILE")
            or os.getenv("DUNE_COMPOSE_OVERLAY")
            or dotenv_values.get("DEPLOYMENT_PROFILE")
            or dotenv_values.get("DUNE_COMPOSE_OVERLAY")
            or ""
        ).strip()
        return profile or None

    def _compose_overlay_path(self, compose_dir: Path, value: str) -> Path:
        path = Path(value)
        return path if path.is_absolute() else compose_dir / value

    def _resolve_compose_files(self, compose_dir: Path, env_file: Path) -> tuple[list[Path], list[str]]:
        """Resolve the compose files that represent the active deployment.

        ``COMPOSE_FILE``, when set, is treated as an exact list and must already
        include every overlay the live stack uses. A partial list plus
        ``--remove-orphans`` can drop host networking or the dashboard. When
        ``COMPOSE_FILE`` is unset, the list matches ``dune``
        (``scripts/lib/common.sh`` ``compose_file_paths``).
        """
        compose_file_env = os.getenv("COMPOSE_FILE", "").strip()
        compose_files: list[Path] = []
        errors: list[str] = []
        dotenv_values = self._load_dotenv_values(env_file)

        if not compose_file_env and dotenv_values.get("COMPOSE_FILE"):
            compose_file_env = dotenv_values.get("COMPOSE_FILE", "").strip()

        hostnet = (os.getenv("DUNE_HOSTNET_OVERLAY") or dotenv_values.get("DUNE_HOSTNET_OVERLAY", "")).strip()
        profile = self._active_compose_profile(dotenv_values)
        dashboard = compose_dir / "docker-compose.dashboard.yml"

        if compose_file_env:
            logger.info("Resolving compose files from COMPOSE_FILE=%s", compose_file_env)
            for cf in compose_file_env.split(":"):
                cf = cf.strip()
                if not cf:
                    continue
                compose_files.append(self._compose_overlay_path(compose_dir, cf))
        else:
            fallback_profile = profile or "basic"
            logger.warning(
                "COMPOSE_FILE is not set; falling back to DEPLOYMENT_PROFILE/DUNE_COMPOSE_OVERLAY=%s",
                fallback_profile,
            )
            compose_files.extend([
                compose_dir / "docker-compose.yml",
                compose_dir / f"docker-compose.{fallback_profile}.yml",
            ])
            if hostnet:
                compose_files.append(self._compose_overlay_path(compose_dir, hostnet))
            if dashboard.is_file():
                compose_files.append(dashboard)

        # Keep first occurrence only while preserving compose override order.
        deduped: list[Path] = []
        seen: set[str] = set()
        for path in compose_files:
            key = str(path)
            if key not in seen:
                deduped.append(path)
                seen.add(key)

        names = {path.name for path in deduped}

        if compose_file_env:
            if dashboard.is_file() and dashboard.name not in names:
                errors.append(
                    "COMPOSE_FILE is incomplete: missing docker-compose.dashboard.yml. "
                    "Refusing recreate so --remove-orphans cannot drop the dashboard."
                )
            if hostnet:
                hostnet_name = Path(hostnet).name
                if hostnet_name not in names:
                    errors.append(
                        f"COMPOSE_FILE is incomplete: missing {hostnet_name} "
                        "(DUNE_HOSTNET_OVERLAY is set). Refusing recreate so host "
                        "networking is not dropped."
                    )
            if profile:
                expected = f"docker-compose.{profile}.yml"
                if (compose_dir / expected).is_file() and expected not in names:
                    errors.append(
                        f"COMPOSE_FILE is incomplete: missing {expected} for "
                        f"DEPLOYMENT_PROFILE={profile}."
                    )
                for other in self._PROFILE_OVERLAYS:
                    if other == profile:
                        continue
                    other_name = f"docker-compose.{other}.yml"
                    if other_name in names:
                        errors.append(
                            f"COMPOSE_FILE includes {other_name} but "
                            f"DEPLOYMENT_PROFILE={profile}. Refusing recreate so "
                            "the wrong map overlay is not applied."
                        )

        for path in deduped:
            if not path.exists():
                errors.append(f"Compose file not found: {path}")
            elif not path.is_file():
                errors.append(f"Compose path is not a file: {path}")

        logger.info("Resolved compose files for update recreate: %s", [str(p) for p in deduped])
        return deduped, errors

    async def _discover_host_project_dir(self, docker_bin: str) -> tuple[str | None, str | None]:
        """Resolve the host-side Compose project directory from dashboard metadata."""
        compose_project = os.getenv("DUNE_COMPOSE_PROJECT", "dune-awakening")
        configured = os.getenv("DUNE_HOST_PROJECT_DIR", "").strip()
        if configured:
            if not PurePosixPath(configured).is_absolute():
                return None, "DUNE_HOST_PROJECT_DIR must be an absolute host path"
            return configured, None

        try:
            find_proc = await asyncio.create_subprocess_exec(
                docker_bin,
                "ps",
                "--filter", f"label=com.docker.compose.project={compose_project}",
                "--filter", "label=com.docker.compose.service=dashboard-api",
                "--format", "{{.ID}}",
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
                env=self._docker_environment(),
            )
            stdout_bytes, stderr_bytes = await asyncio.wait_for(find_proc.communicate(), timeout=30)
            if find_proc.returncode != 0:
                detail = stderr_bytes.decode(errors="replace").strip() if stderr_bytes else "unknown error"
                return None, f"Could not find dashboard container (rc={find_proc.returncode}): {detail[:300]}"

            container_ids = stdout_bytes.decode(errors="replace").split()
            if not container_ids:
                return None, "Could not find the running dashboard-api Compose container"

            inspect_proc = await asyncio.create_subprocess_exec(
                docker_bin,
                "inspect",
                "--format", '{{ index .Config.Labels "com.docker.compose.project.working_dir" }}',
                container_ids[0],
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
                env=self._docker_environment(),
            )
            stdout_bytes, stderr_bytes = await asyncio.wait_for(inspect_proc.communicate(), timeout=30)
            if inspect_proc.returncode != 0:
                detail = stderr_bytes.decode(errors="replace").strip() if stderr_bytes else "unknown error"
                return None, f"Could not inspect dashboard Compose metadata (rc={inspect_proc.returncode}): {detail[:300]}"

            resolved = stdout_bytes.decode(errors="replace").strip()
            if not resolved or not PurePosixPath(resolved).is_absolute():
                return None, f"Dashboard Compose working directory is not an absolute host path: {resolved!r}"
            return resolved, None
        except asyncio.TimeoutError:
            return None, "Timed out while discovering the host Compose project directory"
        except Exception as exc:
            return None, f"Could not discover the host Compose project directory: {exc}"

    @staticmethod
    def _image_uses_tag(image: str, expected_tag: str) -> bool:
        """Return whether a resolved image reference uses the exact expected tag."""
        return bool(expected_tag and ":" in image and image.rsplit(":", 1)[1] == expected_tag)

    @staticmethod
    def _compose_failure_detail(output: str, limit: int = 1200) -> str:
        """Keep the actionable end of Compose output instead of recreation progress."""
        lines = [line.strip() for line in output.splitlines() if line.strip()]
        error_markers = (
            "error",
            "failed",
            "invalid",
            "not a directory",
            "permission denied",
            "address already in use",
            "dependency",
            "unhealthy",
        )
        actionable = [line for line in lines if any(marker in line.lower() for marker in error_markers)]
        detail = "\n".join(actionable[-8:] if actionable else lines[-12:])
        return detail[-limit:] if detail else "no output"

    async def _discover_tagged_services(
        self,
        base_compose_cmd: list[str],
        expected_tag: str,
        proc_env: dict[str, str] | None = None,
    ) -> tuple[list[str], str | None]:
        """Discover services whose image contains funcom self-hosting images.

        Uses ``docker compose config`` to inspect the resolved config and
        returns only Funcom service names using the exact DUNE_IMAGE_TAG.
        Fixed-tag prerequisites such as PostgreSQL and the dashboard are excluded.
        """
        cmd = list(base_compose_cmd) + ["config", "--format", "json"]
        try:
            proc = await asyncio.create_subprocess_exec(
                *cmd,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
                env=proc_env if proc_env is not None else self._docker_environment(),
            )
            stdout_bytes, stderr_bytes = await asyncio.wait_for(proc.communicate(), timeout=30)
            if proc.returncode != 0:
                err = stderr_bytes.decode(errors="replace") if stderr_bytes else "unknown"
                return [], f"docker compose config failed (rc={proc.returncode}): {err[:200]}"

            config = json.loads(stdout_bytes.decode(errors="replace"))
            services = config.get("services", {})
            tagged = []
            for name, svc in services.items():
                image = svc.get("image", "")
                if "funcom/self-hosting/" in image and self._image_uses_tag(image, expected_tag):
                    tagged.append(name)

            if not tagged:
                return [], f"No Funcom services found using DUNE_IMAGE_TAG={expected_tag}"

            return sorted(tagged), None
        except json.JSONDecodeError as exc:
            return [], f"Failed to parse compose config JSON: {exc}"
        except asyncio.TimeoutError:
            return [], "docker compose config timed out (30s)"
        except Exception as exc:
            return [], str(exc)

    async def _compose_recreate_tagged_services(self) -> tuple[list[str], dict[str, str]]:
        """Recreate compose services that use DUNE_IMAGE_TAG (funcom images).

        Scopes recreate to only funcom-tagged services so the dashboard
        container (which is executing this update) is never killed mid-flight.
        Uses ``--force-recreate`` to pick up new image tags and
        ``--remove-orphans`` to clean up stopped profiles.
        """
        import shutil

        compose_dir = Path("/workspace/compose")
        env_file = Path("/workspace/.env")
        docker_bin = shutil.which("docker")

        if not docker_bin:
            return [], {"_compose": "docker binary not found"}

        compose_files, compose_errors = self._resolve_compose_files(compose_dir, env_file)
        if not compose_files:
            return [], {"_compose": "No compose files found"}
        if compose_errors:
            error = "; ".join(compose_errors)
            logger.error("Compose recreate pre-flight failed: %s", error)
            return [], {"_compose_preflight": error}
        if not env_file.exists():
            error = f"Compose env file not found: {env_file}"
            logger.error("Compose recreate pre-flight failed: %s", error)
            return [], {"_compose_preflight": error}

        project_dir, project_dir_error = await self._discover_host_project_dir(docker_bin)
        if project_dir_error or project_dir is None:
            error = project_dir_error or "Host Compose project directory was not found"
            logger.error("Compose recreate pre-flight failed: %s", error)
            return [], {"_compose_preflight": error}

        # Build base compose command
        base_cmd = [docker_bin, "compose", "--project-directory", str(project_dir)]
        for f in compose_files:
            base_cmd.extend(["-f", str(f)])
        base_cmd.extend(["--env-file", str(env_file)])

        # Environment variables override --env-file values in Compose. The API
        # container retains its startup tag, so explicitly pass the newly loaded
        # tag to both config discovery and the recreate command.
        proc_env = self._docker_environment()
        proc_env["DUNE_IMAGE_TAG"] = self.current_tag
        proc_env["COMPOSE_FILE"] = ":".join(str(p) for p in compose_files)

        # Discover which services use funcom images to avoid recreating dashboard
        tagged_services, discover_error = await self._discover_tagged_services(
            base_cmd,
            self.current_tag,
            proc_env,
        )
        if discover_error:
            logger.error("Compose recreate pre-flight failed: %s", discover_error)
            return [], {"_compose_preflight": discover_error}

        logger.info("Funcom-tagged services to recreate: %s", tagged_services)
        cmd = list(base_cmd) + ["up", "-d", "--force-recreate", "--remove-orphans"]
        cmd.extend(tagged_services)

        logger.info("Compose recreate host project directory: %s", str(project_dir))
        logger.info("Compose recreate env file: %s", str(env_file))
        logger.info("Compose recreate files: %s", [str(p) for p in compose_files])
        logger.info("Compose recreate: %s", " ".join(cmd))
        try:
            proc = await asyncio.create_subprocess_exec(
                *cmd,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.STDOUT,
                env=proc_env,
            )
            stdout_bytes, _ = await asyncio.wait_for(proc.communicate(), timeout=300)
            output = stdout_bytes.decode(errors="replace").strip() if stdout_bytes else ""

            if proc.returncode != 0:
                detail = self._compose_failure_detail(output)
                logger.error("Compose recreate failed (rc=%d): %s", proc.returncode, detail)
                return [], {"_compose": f"rc={proc.returncode}: {detail}"}

            logger.info("Compose recreate succeeded: %s", output[:500])

            # Stop any disabled services that got recreated
            disabled_raw = os.environ.get("DUNE_DISABLED_SERVICES", "")
            if not disabled_raw and env_file.exists():
                dotenv = self._load_dotenv_values(env_file)
                disabled_raw = dotenv.get("DUNE_DISABLED_SERVICES", "")
            disabled_set = {s.strip() for s in disabled_raw.split(",") if s.strip()}
            if disabled_set:
                stop_svcs = [s for s in disabled_set if not tagged_services or s in tagged_services]
                if stop_svcs:
                    stop_cmd = list(base_cmd) + ["stop"] + stop_svcs
                    logger.info("Stopping disabled services post-recreate: %s", stop_svcs)
                    try:
                        stop_proc = await asyncio.create_subprocess_exec(
                            *stop_cmd,
                            stdout=asyncio.subprocess.PIPE,
                            stderr=asyncio.subprocess.STDOUT,
                            env=proc_env,
                        )
                        await asyncio.wait_for(stop_proc.communicate(), timeout=30)
                    except Exception as exc:
                        logger.warning("Failed to stop disabled services: %s", exc)

            return tagged_services, {}
        except asyncio.TimeoutError:
            return [], {"_compose": "docker compose up timed out (300s)"}
        except Exception as exc:
            return [], {"_compose": str(exc)}

    async def _verify_image_tags(
        self,
        expected_tag: str,
        expected_services: list[str],
    ) -> dict[str, Any]:
        """Verify every recreated Compose service uses the expected image tag.

        Returns a structured result distinguishing real mismatches from
        inconclusive Docker CLI failures:
            ok: all funcom containers match expected_tag
            mismatch: at least one container has a different tag
            inconclusive: verification could not complete (CLI error, etc.)
            mismatched: list of "name=image" strings for containers with wrong tags
            error: error message if inconclusive
        """
        import shutil

        empty_result = {"ok": False, "mismatch": False, "inconclusive": True, "mismatched": [], "error": ""}

        if not expected_tag:
            logger.warning("Cannot verify image tags: expected_tag is empty")
            return {**empty_result, "error": "expected_tag is empty"}
        if not expected_services:
            logger.warning("Cannot verify image tags: expected service list is empty")
            return {**empty_result, "error": "expected service list is empty"}

        docker_bin = shutil.which("docker")
        if not docker_bin:
            return {**empty_result, "error": "docker binary not found"}

        try:
            compose_project = os.getenv("DUNE_COMPOSE_PROJECT", "dune-awakening")
            proc = await asyncio.create_subprocess_exec(
                docker_bin,
                "ps",
                "-a",
                "--filter", f"label=com.docker.compose.project={compose_project}",
                "--format", '{{.Label "com.docker.compose.service"}}|{{.Image}}',
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
                env=self._docker_environment(),
            )
            stdout_bytes, _ = await asyncio.wait_for(proc.communicate(), timeout=30)

            if proc.returncode != 0:
                return {**empty_result, "error": f"docker ps failed (rc={proc.returncode})"}

            output = stdout_bytes.decode(errors="replace") if stdout_bytes else ""

            mismatched = []
            images_by_service: dict[str, str] = {}
            for line in output.strip().splitlines():
                parts = line.split("|", 1)
                if len(parts) != 2:
                    continue
                service, image = parts
                images_by_service[service] = image

            for service in expected_services:
                image = images_by_service.get(service)
                if image is None:
                    mismatched.append(f"{service}=missing")
                elif not self._image_uses_tag(image, expected_tag):
                    mismatched.append(f"{service}={image}")

            if mismatched:
                logger.error(
                    "Image tag mismatch after update! Expected %s, found: %s",
                    expected_tag, mismatched,
                )
                return {"ok": False, "mismatch": True, "inconclusive": False, "mismatched": mismatched, "error": None}

            logger.info(
                "All %d recreated services verified on tag %s",
                len(expected_services),
                expected_tag,
            )
            return {"ok": True, "mismatch": False, "inconclusive": False, "mismatched": [], "error": None}
        except asyncio.TimeoutError:
            return {**empty_result, "error": "docker ps timed out (30s)"}
        except Exception as exc:
            logger.warning("Image tag verification failed: %s", exc)
            return {**empty_result, "error": str(exc)}

    def get_status(self) -> dict[str, Any]:
        """Get current update status from memory."""
        return {
            "current_tag": self.current_tag,
            "current_build": self._baseline_steam_build,
            "latest_build": self._latest_steam_build,
            "update_available": self._update_available,
            "last_check": self._last_check.isoformat() if self._last_check else None,
            "auto_update_enabled": self.auto_update_enabled,
            "check_interval_hours": self.check_interval,
            "steam_app_id": self.steam_app_id,
        }


# Global singleton
_update_service: Optional[UpdateService] = None


def get_update_service() -> UpdateService:
    """Get or create the global UpdateService instance."""
    global _update_service
    if _update_service is None:
        _update_service = UpdateService()
    return _update_service
