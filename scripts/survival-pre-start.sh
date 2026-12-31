#!/bin/bash
set -euo pipefail

MAP_NAME="${PARTITION_MAP_NAME:-Survival_1}"
DB_NAME="${POSTGRES_DB_NAME:-dune_sb_1_4_0_0}"
export PGPASSWORD="${POSTGRES_DUNE_PASSWORD:-change-me-dune-db}"

# MAP_NAME is interpolated into SQL below; validate it as a strict identifier.
if [[ ! "$MAP_NAME" =~ ^[A-Za-z0-9_-]+$ ]]; then
  echo "[pre-start] ERROR: Invalid MAP_NAME '$MAP_NAME'"
  exit 1
fi

# Copy the repo-mounted engine AND game config into the per-map Saved/UserSettings
# tree before the game starts, then apply the per-partition display name override.
# The engine binary reads UserSettings from Saved/UserSettings/ (root) and from
# Saved/<MapName>/UserSettings/ (map-specific subdirectory); we write both so the
# settings are applied regardless of which path the binary uses.
#
# run.sh only symlinks Saved/UserSettings → Engine config path. We also need
# the Game config path so UE5 finds UserGame.ini (e.g. MapFpsSettings overrides).
SAVED_ROOT="/home/dune/server/DuneSandbox/Saved"
WORKSPACE_USERENGINE="/workspace/config/UserEngine.ini"
WORKSPACE_USERGAME="/workspace/config/UserGame.ini"

# Symlink UserSettings into the UE5 Game config path (DuneSandbox project).
# run.sh already handles Engine; this handles Game config (UserGame.ini).
GAME_CONFIG_DIR="/home/dune/.config/Epic/Unreal Engine/DuneSandbox"
mkdir -p "$GAME_CONFIG_DIR"
ln -sfn "$SAVED_ROOT/UserSettings" "$GAME_CONFIG_DIR/Config"
echo "[pre-start] Linked UserSettings → Game config path"
# Per-partition display name overrides DUNE_SERVER_DISPLAY_NAME and WORLD_NAME
DISPLAY_NAME="${PARTITION_DISPLAY_NAME:-${DUNE_SERVER_DISPLAY_NAME:-${WORLD_NAME:-}}}"
write_usersettings_ini() {
  local dir="$1"
  mkdir -p "$dir"
  local target="$dir/UserEngine.ini"
  local source="$WORKSPACE_USERENGINE"

  if [ -f "$source" ]; then
    cp "$source" "$target"
  else
    : > "$target"
  fi

  # Also copy UserGame.ini (MapFpsSettings, gameplay overrides) if it exists.
  local game_source="$WORKSPACE_USERGAME"
  local game_target="$dir/UserGame.ini"
  if [ -f "$game_source" ]; then
    cp "$game_source" "$game_target"
    echo "[pre-start] Copied UserGame.ini to $game_target"
  fi

  if [ -n "$DISPLAY_NAME" ]; then
    python3 - "$target" "$DISPLAY_NAME" <<'PY'
import pathlib
import re
import sys

target_path, display_name = sys.argv[1:]
path = pathlib.Path(target_path)
lines = path.read_text(encoding="utf-8").splitlines()
replaced = False
for index, line in enumerate(lines):
    if re.match(r"^\s*Bgd\.ServerDisplayName\s*=", line):
        lines[index] = f"Bgd.ServerDisplayName={display_name}"
        replaced = True
        break
if not replaced:
    if not lines or lines[-1] != "":
        lines.append("")
    if "[ConsoleVariables]" not in lines:
        lines.extend(["[ConsoleVariables]"])
    lines.append(f"Bgd.ServerDisplayName={display_name}")
path.write_text("\n".join(lines) + "\n", encoding="utf-8")
PY
  fi

  echo "[pre-start] Applied engine config to $target"
  if [ -n "$DISPLAY_NAME" ]; then
    echo "[pre-start] Wrote Bgd.ServerDisplayName='$DISPLAY_NAME' to $target"
  fi
}
# Root-level UserSettings (read by some map binaries)
write_usersettings_ini "$SAVED_ROOT/UserSettings"
# Map-specific subdirectory (UE5 per-map SavedDir — Overmap uses Saved/Overmap/, etc.)
write_usersettings_ini "$SAVED_ROOT/$MAP_NAME/UserSettings"

# Directly patch DefaultGame.ini MapFpsSettings for reliable FPS override.
# The UserGame.ini +/- array syntax may not take effect in all UE5 server
# builds; patching the base config before the binary starts is guaranteed.
# DefaultGame.ini lives in the container image (not a volume) so the patch
# is ephemeral per container lifecycle — this script re-applies it on every
# boot, keeping the repo config the single source of truth.
DEFAULT_GAME_INI="/home/dune/server/DuneSandbox/Config/DefaultGame.ini"
if [ -f "$DEFAULT_GAME_INI" ]; then
  # Survival (HaggaBasin): 20 → 30 FPS
  sed -i 's/m_Map=(Name="HaggaBasin"), m_MaxFps=20/m_Map=(Name="HaggaBasin"), m_MaxFps=30/' "$DEFAULT_GAME_INI"
  # Hubs: 10 → 20 FPS
  sed -i 's/m_Map=(Name="HarkoVillage"), m_MaxFps=10/m_Map=(Name="HarkoVillage"), m_MaxFps=20/' "$DEFAULT_GAME_INI"
  sed -i 's/m_Map=(Name="Arrakeen"), m_MaxFps=10/m_Map=(Name="Arrakeen"), m_MaxFps=20/' "$DEFAULT_GAME_INI"
  sed -i 's/m_Map=(Name="Arakkeen"), m_MaxFps=10/m_Map=(Name="Arakkeen"), m_MaxFps=20/' "$DEFAULT_GAME_INI"
  echo "[pre-start] Patched DefaultGame.ini: survival FPS 20→30, hubs 10→20"
  # Sand decay off. UserGame.ini is copied above; these DefaultGame.ini patches
  # are the same belt-and-suspenders used for FPS so a binary that ignores
  # User* overrides still cannot eat player bases. Unanchored replaces (like
  # the FPS lines above) because Funcom ships this file with CRLF.
  sed -i 's/m_bMitigateAllSandstormDamage=False/m_bMitigateAllSandstormDamage=True/' "$DEFAULT_GAME_INI"
  sed -i 's/m_SandBuildupMultiplier=1.0/m_SandBuildupMultiplier=0.0/' "$DEFAULT_GAME_INI"
  sed -i 's/m_SandBuildUpPlaceablesShelteredTargetValue=0.300000/m_SandBuildUpPlaceablesShelteredTargetValue=0.000000/' "$DEFAULT_GAME_INI"
  sed -i 's/m_SandBuildUpPlaceablesUnShelteredTargetValue=0.700000/m_SandBuildUpPlaceablesUnShelteredTargetValue=0.000000/' "$DEFAULT_GAME_INI"
  sed -i 's/m_SmallSandStormDamageConfig=(Player=5.000000,Building=5.000000,Placeable=5.000000,Vehicle=5.000000)/m_SmallSandStormDamageConfig=(Player=5.000000,Building=0.000000,Placeable=0.000000,Vehicle=5.000000)/' "$DEFAULT_GAME_INI"
  sed -i 's/m_LargeSandStormDamageConfig=(Player=7.000000,Building=7.000000,Placeable=7.000000,Vehicle=7.000000)/m_LargeSandStormDamageConfig=(Player=7.000000,Building=0.000000,Placeable=0.000000,Vehicle=7.000000)/' "$DEFAULT_GAME_INI"
  echo "[pre-start] Patched DefaultGame.ini: sandstorm building/placeable damage off, sand buildup multiplier 0"
fi

# Wait for the target game port to be released by the previous container instance
# before launching. This avoids the container-recreation bind race we hit with
# host networking / UDP when the old server socket is still closing.
PORT_AVAILABILITY_WAIT_SECONDS="${PORT_AVAILABILITY_WAIT_SECONDS:-30}"
wait_for_game_port() {
  local port="${1:-}"
  local timeout_seconds="${2:-30}"
  if [[ -z "$port" || ! "$port" =~ ^[0-9]+$ ]]; then
    echo "[pre-start] WARNING: GAME_PORT unset/invalid ('$port'); skipping port-availability wait."
    return 0
  fi

  local deadline=$(( $(date +%s) + timeout_seconds ))
  echo "[pre-start] Waiting up to ${timeout_seconds}s for UDP port ${port} to be released before launching..."
  while true; do
    if ! ss -H -lun 2>/dev/null | awk -v port=":${port}" '$4 ~ port { found=1 } END { exit found ? 0 : 1 }'; then
      echo "[pre-start] Port ${port} is available; launching game server."
      return 0
    fi

    if [ "$(date +%s)" -ge "$deadline" ]; then
      echo "[pre-start] ERROR: UDP port ${port} was not released within ${timeout_seconds}s."
      exit 1
    fi

    sleep 1
  done
}
wait_for_game_port "${GAME_PORT:-}" "$PORT_AVAILABILITY_WAIT_SECONDS"

# Crash-cooldown: if the server crashed recently, wait before restarting
# to avoid CPU/memory thrashing from rapid restart loops.
CRASH_MARKER="/tmp/.dune_server_crash_marker"
COOLDOWN_SECONDS="${RESTART_COOLDOWN_SECONDS:-60}"
if [ -f "$CRASH_MARKER" ]; then
  last_crash=$(cat "$CRASH_MARKER" 2>/dev/null || echo 0)
  now=$(date +%s)
  elapsed=$(( now - last_crash ))
  if [ "$elapsed" -lt "$COOLDOWN_SECONDS" ]; then
    wait_time=$(( COOLDOWN_SECONDS - elapsed ))
    echo "[pre-start] Crash-cooldown: waiting ${wait_time}s before restart (last crash ${elapsed}s ago)..."
    sleep "$wait_time"
  fi
fi
date +%s > "$CRASH_MARKER"

# Clear stale farm_state entries before restarting.
# world_partition records are managed by partition_repair.py which updates the
# server_id as soon as the new server_id appears in farm_state (~3 seconds).
# The patched load_world_partition() fallback path now also accepts Overmap
# partitions (map='Overmap' OR map=in_map_name), so even if partition_repair
# hasn't run yet, the game can claim the unassigned Overmap partition directly.
# Clear stale farm_state entries for THIS server instance only.
#
# CRITICAL: do NOT delete by map. Several deployments run multiple servers on the
# SAME map (for example the full profile shards the Deep Desert across several
# DeepDesert_1 instances on different partitions), so a map-scoped delete would
# wipe the live rows of those sibling servers, break their partition routing, and
# cause client connection failures (CF4 / "Pending Connection Failure"). Each
# server instance owns the farm_state row keyed by its own game_port, so scope
# the cleanup by this instance's unique game port instead: that removes only this
# instance's stale registration and never touches another server's live row.
# world_partition is left intact: the existing record (with the old server_id) is
# re-claimed by the new server via the fallback path in load_world_partition().
if [[ "${GAME_PORT:-}" =~ ^[0-9]+$ ]]; then
  echo "[pre-start] Clearing stale farm_state for game_port=$GAME_PORT (map='$MAP_NAME')..."
  psql -v ON_ERROR_STOP=1 -h postgres -p 5432 -U dune -d "$DB_NAME" -c \
    "DELETE FROM dune.farm_state WHERE game_port = $GAME_PORT;" 2>/dev/null || echo "[pre-start] Note: farm_state table may not exist yet (first boot). Continuing."
else
  echo "[pre-start] WARNING: GAME_PORT unset/invalid ('${GAME_PORT:-}'); skipping farm_state cleanup to avoid wiping the other map's live registration."
fi

# --- Reset-seed protection (PRE-GAME) ---------------------------------------
# The game server hides/deletes player buildings when the world reset seed it
# reads at boot differs from the seed the buildings were created under, showing
# "A storm has reset the map". The server rewrites these seeds to its default
# (2) during runtime, so we must force them back to WORLD_RESET_SEED *before*
# the game reads them at startup. Setting them here (before run.sh) closes the
# race window where the old post-start loop fixed the seed only AFTER the
# storm-reset check had already run -- the root cause of bases being "wiped
# again" after restarts. We enforce every seed table (partition, map, farm),
# not just this server's partition row, because Hagga Basin bases are evaluated
# against all three.
RESET_SEED="${WORLD_RESET_SEED:-}"
enforce_reset_seed() {
  local phase="$1"
  [ -z "$RESET_SEED" ] && return 0
  psql -h postgres -p 5432 -U dune -d "$DB_NAME" -v ON_ERROR_STOP=0 >/dev/null 2>&1 <<SQL || true
UPDATE dune.world_partition_reset_seed SET world_reset_seed = $RESET_SEED WHERE world_reset_seed <> $RESET_SEED;
UPDATE dune.world_map_reset_seed       SET world_reset_seed = $RESET_SEED WHERE world_reset_seed <> $RESET_SEED;
UPDATE dune.world_farm_reset_seed      SET world_reset_seed = $RESET_SEED WHERE world_reset_seed <> $RESET_SEED;
SQL
  echo "[pre-start] Enforced world reset seed=$RESET_SEED across partition/map/farm tables ($phase)"
}
if [ -n "$RESET_SEED" ]; then
  enforce_reset_seed "pre-game"
fi

# Start the game server. Tee output to a FIFO so a background scanner
# can detect the server_id from stdout ("Server <ID> should be ready")
# and then wait for that ID to appear in farm_state (FK requirement)
# before inserting the world_partition row (fallback in case partition_repair
# hasn't already assigned one).
# --- Port availability wait (prevents bind failure after container recreate) ---
# With network_mode:host, the old game process may still hold the UDP port
# for a few seconds after container stop. Wait for it to clear.
# Uses /proc/net/udp as fallback when ss is not available in the container.
port_is_in_use() {
  local port="$1" port_hex
  if command -v ss >/dev/null 2>&1; then
    ss -H -lun "sport = :$port" 2>/dev/null | grep -q . && return 0
    return 1
  fi
  port_hex="$(printf "%04X" "$port")"
  for procfile in /proc/net/udp /proc/net/udp6; do
    [ -r "$procfile" ] || continue
    grep -qi ":${port_hex} " "$procfile" 2>/dev/null && return 0
  done
  return 1
}
if [[ "${GAME_PORT:-}" =~ ^[0-9]+$ ]]; then
  PORT_WAIT_MAX="${PORT_AVAILABILITY_WAIT_SECONDS:-30}"
  PORT_WAITED=0
  while port_is_in_use "$GAME_PORT"; do
    if [ $PORT_WAITED -ge $PORT_WAIT_MAX ]; then
      echo "[pre-start] WARNING: port $GAME_PORT still in use after ${PORT_WAIT_MAX}s, proceeding anyway"
      break
    fi
    echo "[pre-start] Port $GAME_PORT still in use, waiting... (${PORT_WAITED}s/${PORT_WAIT_MAX}s)"
    sleep 2
    PORT_WAITED=$((PORT_WAITED + 2))
  done
  [ $PORT_WAITED -gt 0 ] && echo "[pre-start] Port $GAME_PORT is free after ${PORT_WAITED}s"
fi

echo "[pre-start] Starting game server for map='$MAP_NAME'..."

FIFO_DIR="$(mktemp -d /tmp/.game_fifo.XXXXXX)"
FIFO="${FIFO_DIR}/pipe"
mkfifo "$FIFO"
SCANNER_PID=""
GAME_PID=""
GAME_PGID=""

cleanup() {
  local exit_code=$?
  trap - EXIT INT TERM

  # Send SIGTERM to the game server process group and give it time to gracefully
  # shut down before docker's stop_grace_period expires and SIGKILLs us.
  # UE5 dedicated servers handle SIGTERM by calling FEngineLoop::Exit() which
  # closes RMQ channels cleanly (eliminating the "client unexpectedly closed
  # TCP connection" bursts in game-rmq logs) and flushes pending DB writes.
  # Note: this does NOT deregister the server from Funcom Live Services - the
  # game binary contains no deregister/unregister API call (verified via
  # `strings` on DuneSandboxServer-Linux-Shipping). FLS browser entries clear
  # only by TTL expiration (12-24h), regardless of how cleanly we shut down.
  local waited=0
  local grace_max="${SHUTDOWN_GRACE_SECONDS:-60}"
  if [ -n "${GAME_PGID:-}" ]; then
    kill -TERM -- "-${GAME_PGID}" 2>/dev/null || true
    while [ $waited -lt "$grace_max" ] && [ -n "${GAME_PID:-}" ] && kill -0 "${GAME_PID}" 2>/dev/null; do
      sleep 1
      waited=$((waited + 1))
    done
    if [ -n "${GAME_PID:-}" ] && kill -0 "${GAME_PID}" 2>/dev/null; then
      echo "[pre-start] Game server did not exit within ${grace_max}s, sending SIGKILL"
      kill -KILL -- "-${GAME_PGID}" 2>/dev/null || true
    else
      echo "[pre-start] Game server exited gracefully after ${waited}s"
    fi
  elif [ -n "${GAME_PID:-}" ]; then
    kill -TERM "$GAME_PID" 2>/dev/null || true
  fi

  if [ -n "${SCANNER_PID:-}" ]; then
    kill "$SCANNER_PID" 2>/dev/null || true
  fi

  rm -rf "${FIFO_DIR:-}"
  exit "$exit_code"
}
trap cleanup EXIT INT TERM

# Begin managed graceful sleep. Forward TERM inside the map container.
_sleep_partition=
for _sleep_arg in "$@"; do
    case "$_sleep_arg" in
        -PartitionIndex=*)
            if [[ -n "$_sleep_partition" ]]; then
                _sleep_partition=ambiguous
                break
            fi
            _sleep_partition="${_sleep_arg#*=}" ;;
    esac
done
_sleep_term() {
    trap '' TERM INT
    local rc=0
    if [[ -n "$GAME_PID" ]] && python3 -IB - "$_sleep_partition" <<'SLEEP_PY'
import os
from pathlib import Path
import select
import signal
import sys

flag = ('-PartitionIndex=' + sys.argv[1]).encode()
matches = []
for proc in Path('/proc').glob('[0-9]*'):
    try:
        if (proc / 'comm').read_text().strip() != 'DuneSandboxServ':
            continue
        args = (proc / 'cmdline').read_bytes().split(b'\0')
        if args[0].split(b'/')[-1] != b'DuneSandboxServer-Linux-Shipping' or flag not in args:
            continue
        if len(list((proc / 'task').iterdir())) < 2:
            continue
        fd = os.pidfd_open(int(proc.name))
        if (proc / 'cmdline').read_bytes().split(b'\0') == args:
            matches.append(fd)
    except (FileNotFoundError, ProcessLookupError):
        continue
if len(matches) != 1:
    sys.exit(2)
poll = select.poll()
poll.register(matches[0], select.POLLIN)
signal.pidfd_send_signal(matches[0], signal.SIGTERM)
print('[sleep] direct TERM sent', flush=True)
if not poll.poll(52000):
    sys.exit(3)
print('[sleep] game exited', flush=True)
SLEEP_PY
    then
        GAME_PGID=""
        GAME_PID=""
    else
        rc=$?
        # Reserve time for the original cleanup within Docker’s 90-second limit.
        if [[ "$rc" == 3 ]]; then SHUTDOWN_GRACE_SECONDS=25; fi
        echo "[sleep] standard cleanup fallback" >&2
    fi
    exit 143
}
case "$_sleep_partition" in
    5|6|7|9|10|11|12|13|14|15|16|17|18|19|20|21|22|23|24|25|26|27|28|29|30|31|32|33|34|35|36|37|39|40|41) if [[ -f "/workspace/config/graceful-sleep-2207598/$_sleep_partition" ]]; then
        trap _sleep_term TERM
    fi ;;
esac
# End managed graceful sleep.

# Background scanner: detect server_id, wait for farm_state FK, assign partition
(
  ASSIGNED=0
  while IFS= read -r line; do
    if [ "$ASSIGNED" -eq 0 ]; then
      SID=$(printf '%s\n' "$line" | grep -oP 'Server \K[A-Za-z0-9_+/=-]{10,30}(?= should be ready)' || true)
      if [ -n "$SID" ]; then
        echo "[pre-start] Detected server_id=$SID, waiting for farm_state registration..."
        # Poll until this server_id appears in farm_state (FK target)
        for i in $(seq 1 30); do
          EXISTS=$(psql -v ON_ERROR_STOP=1 -h postgres -p 5432 -U dune -d "$DB_NAME" -t -A -c \
            "SELECT 1 FROM dune.farm_state WHERE server_id = '$SID' LIMIT 1;")
          if [ "$EXISTS" = "1" ]; then
          echo "[pre-start] farm_state registered (${i}s), claiming partition for map='$MAP_NAME'..."
            PART_DEF='{"box": {"max_x": 1, "max_y": 1, "min_x": 0, "min_y": 0}, "type": "box2d_array"}'
          # Try to claim an existing unassigned partition first (UPDATE).
          # This avoids the determine_partition_label_trigger UNIQUE conflict
          # that occurs when a labelled row (e.g. Overmap/Overland) already
          # exists and we attempt a second INSERT for the same map type.
          CLAIMED=$(psql -h postgres -p 5432 -U dune -d "$DB_NAME" -t -A \
            -c "UPDATE dune.world_partition SET server_id = '$SID'
                WHERE partition_id = (
                  SELECT partition_id FROM dune.world_partition
                  WHERE map = '$MAP_NAME'
                    AND (server_id IS NULL
                         OR server_id NOT IN (SELECT server_id FROM dune.active_server_ids))
                  ORDER BY partition_id LIMIT 1
                  FOR UPDATE SKIP LOCKED
                ) RETURNING partition_id;" 2>/dev/null || echo "")
          if [ -n "$CLAIMED" ]; then
            echo "[pre-start] Claimed existing partition_id=$CLAIMED for $SID"
          else
            # No existing partition for this map (first boot) — insert a new one.
            psql -h postgres -p 5432 -U dune -d "$DB_NAME" \
              -c "INSERT INTO dune.world_partition (server_id, map, partition_definition, dimension_index)
                  VALUES ('$SID', '$MAP_NAME', CAST('$PART_DEF' AS jsonb), 0)
                  ON CONFLICT DO NOTHING;" 2>/dev/null || true
            echo "[pre-start] Inserted new partition for $SID (first boot)"
          fi
          ASSIGNED=1
          break
          fi
          sleep 1
        done
        if [ "$ASSIGNED" -eq 0 ]; then
          echo "[pre-start] WARNING: farm_state registration timed out for $SID"
        fi

        # Backstop: re-enforce the world reset seed after the game server
        # initializes. The server rewrites these seeds to its default (2) during
        # late initialization (after farm becomes READY), which can land AFTER
        # our pre-game enforcement. We monitor for ~10 minutes and re-enforce
        # across all seed tables whenever drift is detected, so the seed reliably
        # holds at WORLD_RESET_SEED through and beyond the storm-reset check.
        # This (plus the pre-game enforcement) prevents bases being "wiped again".
        if [ -n "$RESET_SEED" ]; then
          (
            for attempt in $(seq 1 30); do
              sleep 20
              DRIFT=$(psql -h postgres -p 5432 -U dune -d "$DB_NAME" -t -A -c \
                "SELECT
                   (SELECT count(*) FROM dune.world_partition_reset_seed WHERE world_reset_seed <> $RESET_SEED)
                 + (SELECT count(*) FROM dune.world_map_reset_seed       WHERE world_reset_seed <> $RESET_SEED)
                 + (SELECT count(*) FROM dune.world_farm_reset_seed      WHERE world_reset_seed <> $RESET_SEED);" 2>/dev/null || echo "")
              if [ -n "$DRIFT" ] && [ "$DRIFT" != "0" ]; then
                enforce_reset_seed "backstop attempt $attempt, drift=$DRIFT"
              fi
            done
          ) &
        fi
      fi
    fi
  done < "$FIFO"
) &
SCANNER_PID=$!

# Funcom run.sh joins "$@" then evals via `su dune -c`. Unquoted spaces in
# -FarmRegion=North America / DatacenterId / DisplayName become extra argv and
# UE5 treats "America" as the map URL (Failed to enter Survival_1 / Overmap,
# then SIGSEGV). Quote only args that contain spaces so -MultiHome=$POD_IP is
# still substituted by run.sh.
# BEGIN optional core keepalive
if [[ -f /workspace/config/enable-core-keepalive-2205802 || -f /workspace/config/enable-core-keepalive-2207598 ]]; then
  _pilot_game=
  _pilot_igw=
  _pilot_override=0
  for _pilot_arg in "$@"; do
    case "$_pilot_arg" in
      -Port=*) _pilot_game="${_pilot_arg#*=}" ;;
      -IGWPort=*) _pilot_igw="${_pilot_arg#*=}" ;;
      *KeepAliveTime=*) _pilot_override=1 ;;
    esac
  done
  case "$_pilot_game/$_pilot_igw/$_pilot_override" in
    7777/7888/0|7778/7889/0|7779/7890/0|7780/7891/0|7781/7892/0|7818/7929/0)
      if [[ "$_pilot_game" != 7818 || -f /workspace/config/enable-core-keepalive-2207598 ]]; then
        set -- "$@" '-ini:Dreamworld:[/Script/InfiniteGameWorlds.IgwNetDriver]:KeepAliveTime=0.025'
      fi
      ;;
  esac
  unset _pilot_game _pilot_igw _pilot_override _pilot_arg
fi
# END optional core keepalive
quoted_args=()
for _arg in "$@"; do
  if [[ "$_arg" == *" "* ]]; then
    quoted_args+=("$(printf '%q' "$_arg")")
  else
    quoted_args+=("$_arg")
  fi
done
# Locally enabled only after verification against this exact server build.
if [[ -f /workspace/config/enable-character-layout-2205802 ]]; then
  python3 /workspace/scripts/character-layout-2205802.py
fi
/home/dune/run.sh "${quoted_args[@]}" 2>&1 | tee "$FIFO" &
GAME_PID=$!
GAME_PGID="$(ps -o pgid= -p "$GAME_PID" | tr -d '[:space:]')"

# Wait for game to exit
if wait "$GAME_PID"; then
  EXIT_CODE=0
else
  EXIT_CODE=$?
fi
exit "$EXIT_CODE"
