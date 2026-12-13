"""Linux host sampler for the host-network lean deployment. No packet payloads or log text are saved."""

import json
import os
import re
import statistics
import subprocess
import tempfile
import time
from collections import deque
from pathlib import Path

OUTPUT = Path("dashboard-data/map-performance.json")
LOGS = Path("data/server-saved")
EVENTS = {
    "cleanup": "RemoveUnreachableObjects(",
    "timeouts": "LogNet: Warning: sbP34$ UNetConnection::Tick: Connection TIMED OUT",
    "overflow": "Overflowed control channel message queue",
    "missed": "has not responded ping",
    "joins": "Join succeeded:",
}


def counters():
    udp = [
        line.split()[1:]
        for line in Path("/proc/net/snmp").read_text().splitlines()
        if line.startswith("Udp:")
    ]
    stats = dict(zip(udp[0], map(int, udp[1])))
    thermal = Path(
        "/sys/devices/system/cpu/cpu0/thermal_throttle/package_throttle_count"
    )
    return stats["InErrors"], int(thermal.read_text()) if thermal.exists() else None


def sample(pid, source, target, files, offsets):
    def wait():
        return int(Path(f"/proc/{pid}/schedstat").read_text().split()[1])

    before = counters()
    start, delay = time.monotonic(), wait()
    # Only timestamps of local map sends. No capture file or decoded payload.
    result = subprocess.run(
        [
            "timeout",
            "10",
            "tcpdump",
            "-p",
            "-i",
            "lo",
            "-nn",
            "-q",
            "-tt",
            "-l",
            "-s",
            "64",
            f"udp src port {source} and dst portrange {target}-{target + 15}",
        ],
        capture_output=True,
        text=True,
        timeout=14,
    )
    if result.returncode != 124:
        raise RuntimeError("cadence capture unavailable")
    elapsed = time.monotonic() - start
    times = []
    for line in result.stdout.splitlines():
        if " IP " in line:
            timestamp = float(line.split()[0])
            if not times or timestamp - times[-1] >= 0.005:
                times.append(timestamp)
    gaps = [(b - a) * 1000 for a, b in zip(times, times[1:]) if b > a]
    after = counters()
    row = dict(
        at=int(time.time()),
        wait=round((wait() - delay) / 1e6 / elapsed, 2),
        udp=after[0] - before[0],
        throttle=None if before[1] is None else after[1] - before[1],
        hz=round(len(gaps) / (times[-1] - times[0]), 1) if gaps else None,
        p95=round(statistics.quantiles(gaps, n=100, method="inclusive")[94], 2)
        if len(gaps) > 1
        else None,
        peak=round(max(gaps), 2) if gaps else None,
        temp=None,
        events=[],
    )
    for sensor in Path("/sys/class/thermal").glob("thermal_zone*"):
        if (sensor / "type").read_text().strip() == "x86_pkg_temp":
            row["temp"] = round(int((sensor / "temp").read_text()) / 1000, 1)
    for f in files:
        with f.open("rb") as stream:
            stat = os.fstat(stream.fileno())
            inode, pos = offsets.get(f, (stat.st_ino, stat.st_size))
            stream.seek(
                max(
                    pos if inode == stat.st_ino and pos <= stat.st_size else 0,
                    stat.st_size - 262144,
                )
            )
            data = stream.read()
            offsets[f] = stat.st_ino, stream.tell()
        for key, needle in EVENTS.items():
            count = data.count(needle.encode())
            if count:
                row["events"].append([f.parents[1].name, key, count])
    return row


def main():
    history = deque(maxlen=360)
    offsets = {}
    while True:
        try:
            sockets = subprocess.check_output(["ss", "-unap"], text=True)
            ports = {
                int(port): int(pid)
                for port, pid in re.findall(
                    r":(\d+)\s+\S+\s+users:\(\(\"DuneSandboxServ\",pid=(\d+)", sockets
                )
            }
            target = int(os.getenv("SURVIVAL_IGW_PORT", "7888"))
            pid = ports[target]
            source = next(
                port for port, owner in ports.items() if owner == pid and port >= 32768
            )
            files = list(LOGS.glob("*/Logs/DuneSandbox_PIDX-*.log"))
            history.append(
                sample(
                    pid,
                    source,
                    target,
                    [f for f in files if "backup" not in f.name and not f.is_symlink()],
                    offsets,
                )
            )
            with tempfile.NamedTemporaryFile(
                mode="w", dir=OUTPUT.parent, delete=False
            ) as stream:
                json.dump(list(history), stream)
                os.fchmod(stream.fileno(), 0o644)
            os.replace(stream.name, OUTPUT)
        except (
            OSError,
            ValueError,
            KeyError,
            StopIteration,
            RuntimeError,
            subprocess.SubprocessError,
        ) as error:
            print("Map sampler unavailable:", type(error).__name__, flush=True)
            time.sleep(10)


if __name__ == "__main__":
    main()
