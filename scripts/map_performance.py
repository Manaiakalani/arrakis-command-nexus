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


# Host-network core maps, relative to SURVIVAL_IGW_PORT. Names must match the
# map's log directory under data/server-saved so events, identities and alerts
# line up. The default matches the six-core 2207598 fleet (Survival, Overmap,
# Deep Desert, Arrakeen, Harko Village and Polar Cap, whose server-saved
# directories are deep_desert_1 and extra_38). Override with
# DUNE_MAP_PORTS="0:survival_1,1:overmap,..." on a four-map host.
MAPS = {
    0: "survival_1",
    1: "overmap",
    2: "deep_desert_1",
    3: "arrakeen",
    4: "harko_village",
    41: "extra_38",
}


def configured_maps():
    raw = os.getenv("DUNE_MAP_PORTS", "").strip()
    if not raw:
        return dict(MAPS)
    result = {}
    for entry in raw.split(","):
        if ":" not in entry:
            continue
        offset, name = entry.split(":", 1)
        try:
            result[int(offset.strip())] = name.strip()
        except ValueError:
            continue
    return result or dict(MAPS)
PING = re.compile(rb"LogIGWPingPong: Warning: Server (\S+) has not responded ping for (\d+)")
IDENTITY = re.compile(rb"Process Correlation Id \(PCID\): (\S+)")


def cadence(lines, ports, target, source, maps=None, *, sizes=None):
    """Use local port ownership to associate listener sends with the initiating map."""
    maps = maps or MAPS
    listeners = {target + offset: name for offset, name in maps.items()}
    owners = {ports[p]: name for p, name in listeners.items() if p in ports}
    times = []
    bursts = {}
    for line in lines:
        fields = line.split()
        if len(fields) < 5 or fields[1] != "IP":
            continue
        try:
            timestamp = float(fields[0])
            src = int(fields[2].rsplit(".", 1)[1])
            dst = int(fields[4].rstrip(":").rsplit(".", 1)[1])
        except (IndexError, ValueError):
            continue
        if src == source and target <= dst <= target + max(maps):
            series = times
        elif src in listeners and dst >= 32768 and ports.get(dst) in owners:
            pair = (owners[ports[dst]], listeners[src])
            series = bursts.setdefault(pair, [])
            # Estimated IPv4 bytes assuming a standard 20-byte IP header.
            # Count original datagrams before coalescing cadence bursts.
            if (sizes is not None and len(fields) == 8 and fields[5:7] == ["UDP,", "length"]
                    and fields[7].isdigit() and int(fields[7]) <= 65507 and pair[0] != pair[1]):
                counts = sizes.setdefault(pair, [0, 0])
                counts[0] += 1
                counts[1] += 28 + int(fields[7])
        else:
            continue
        if not series or timestamp - series[-1] >= 0.005:
            series.append(timestamp)
    rates = {
        pair: (len(series) - 1) / (series[-1] - series[0])
        for pair, series in bursts.items()
        if series[-1] - series[0] >= 8
    }
    return times, rates


class MapHealth:
    def __init__(self):
        self.work = {}
        self.shifts = {}
        self.slow = {}
        self.rates = {}
        self.peers = {}
        self.fatal = set()
        self.identities = {}

    def size_watch(self, rows, now):
        """Observation only. Require a baseline and two consecutive shifted samples."""
        previous, self.shifts = self.shifts, {}
        watch = []
        for src, dst, count, mean in rows:
            pair = src, dst
            if count < 100 or src == dst:
                continue
            if 38 <= mean <= 40:
                self.shifts[pair] = now, 0
            elif 40 < mean < 65 and pair in previous:
                last, streak = previous[pair]
                if 5 <= now - last <= 16 and streak == 0:
                    self.shifts[pair] = now, -1  # one mixed transition window
            elif 65 <= mean <= 69 and pair in previous:
                last, streak = previous[pair]
                if 5 <= now - last <= 16:
                    self.shifts[pair] = now, max(0, streak) + 1
                    if streak >= 1:
                        watch.append(pair)
        return watch

    def record_rates(self, rates):
        self.slow = {
            pair: self.slow.get(pair, 0) + 1
            for pair, rate in rates.items() if rate < 12
        }
        self.rates = rates

    def observe(self, name, identity, data, now):
        if self.identities.get(name) != identity:
            self.identities[name] = identity
            self.shifts = {p: v for p, v in self.shifts.items() if name not in p}
            self.slow = {p: v for p, v in self.slow.items() if name not in p}
            self.fatal.discard(name)
            self.peers.pop(name, None)
        if b"LogCore: Error: appError called: Fatal error:" in data or b"Executing StaticShutdownAfterError" in data:
            self.fatal.add(name)
        for peer, seconds in PING.findall(data):
            self.peers.setdefault(name, {})[peer] = (now, int(seconds))

    def alerts(self, readings, now):
        alerts = []
        names = {key: name for name, key in self.identities.items() if key}
        for name, (pid, cpu) in readings.items():
            previous = self.work.get(name)
            if not previous or previous[:2] != (pid, cpu):
                self.work[name] = (pid, cpu, now)
            idle = int(now - self.work[name][2])
            if name in self.fatal:
                alerts.append((name, "fatal", "", 0))
            elif idle >= 30 and not pid:
                alerts.append((name, "missing", "", idle))
            elif idle >= 30 and cpu is not None:
                alerts.append((name, "stalled", "", idle))
            for peer, (seen, age) in self.peers.get(name, {}).items():
                if now - seen <= 75 and age >= 90:
                    alerts.append((name, "ping", names.get(peer, "unresolved"), age))
        warned = {(src, dst) for src, _, dst, _ in alerts}
        for pair, windows in self.slow.items():
            if windows >= 3 and pair not in warned:
                alerts.append((pair[0], "slow", pair[1], round(self.rates[pair])))
        return alerts


def progress(ports, target, maps=None):
    maps = maps or MAPS
    result = {}
    for offset, name in maps.items():
        pid = ports.get(target + offset)
        try:
            cpu = int(Path(f"/proc/{pid}/schedstat").read_text().split()[0]) if pid else None
        except (OSError, ValueError, IndexError):
            cpu = None
        result[name] = (pid, cpu)
    return result


def sample(pid, source, target, files, offsets, health, ports, maps=None):
    maps = maps or MAPS
    def wait():
        return int(Path(f"/proc/{pid}/schedstat").read_text().split()[1]) if pid else 0

    before = counters()
    start, delay = time.monotonic(), wait()
    # Only timestamps of local map sends. No capture file or decoded payload.
    listener_ports = " or ".join(f"udp src port {target + offset}" for offset in maps)
    capture_filter = f"({listener_ports})"
    if source:
        max_offset = max(maps) if maps else 4
        capture_filter += f" or (udp src port {source} and dst portrange {target}-{target + max_offset})"
    result = subprocess.run(
        [
            "timeout", "10", "tcpdump", "-p", "-i", "lo", "-nn", "-q",
            "-tt", "-l", "-s", "42", capture_filter,
        ],
        capture_output=True,
        text=True,
        timeout=14,
    )
    if result.returncode != 124 or re.search(r"^[1-9]\d* packets dropped", result.stderr, re.M):
        raise RuntimeError("cadence capture unavailable")
    elapsed = time.monotonic() - start
    sizes = {}
    times, rates = cadence(result.stdout.splitlines(), ports, target, source, maps, sizes=sizes)
    health.record_rates(rates)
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
        # Comparison evidence only. No packet contents, identifiers or ports.
        return_bytes=[(a, b, n, round(total / n, 1)) for (a, b), (n, total) in sorted(sizes.items())
                      if (a, b) in rates and n >= 30][:128],
    )
    for sensor in Path("/sys/class/thermal").glob("thermal_zone*"):
        if (sensor / "type").read_text().strip() == "x86_pkg_temp":
            row["temp"] = round(int((sensor / "temp").read_text()) / 1000, 1)
    active = set(maps.values())
    for f in files:
        name = f.parents[1].name
        with f.open("rb") as stream:
            stat = os.fstat(stream.fileno())
            identity = IDENTITY.search(stream.read(4096))
            if name not in active:
                # Register identities from every log so ping peers resolve even
                # when the map is outside the active event set. Events and tail
                # reads stay limited to active maps.
                if identity:
                    health.observe(name, identity[1], b"", row["at"])
                continue
            inode, pos = offsets.get(f, (stat.st_ino, stat.st_size))
            stream.seek(
                max(
                    pos if inode == stat.st_ino and pos <= stat.st_size else 0,
                    stat.st_size - 262144,
                )
            )
            data = stream.read()
            offsets[f] = stat.st_ino, stream.tell()
        if identity:
            health.observe(name, identity[1], data, row["at"])
        for key, needle in EVENTS.items():
            count = data.count(needle.encode())
            if count:
                row["events"].append([name, key, count])
    row["size_watch"] = health.size_watch(row["return_bytes"], row["at"])
    return row


def main():
    history = deque(maxlen=360)
    health = MapHealth()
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
            maps = configured_maps()
            pid = ports.get(target)
            source = next(
                (port for port, owner in ports.items() if owner == pid and port >= 32768), None
            )
            files = list(LOGS.glob("*/Logs/DuneSandbox_PIDX-*.log"))
            log_names = {f.parents[1].name for f in files}
            # Only monitor maps that are actually present on this host (listener
            # running or log directory exists), so a four-map host does not alert
            # on six-core offsets.
            active_maps = {
                offset: name for offset, name in maps.items()
                if (target + offset) in ports or name in log_names
            } or maps
            history.append(
                sample(
                    pid,
                    source,
                    target,
                    [f for f in files if "backup" not in f.name and not f.is_symlink()],
                    offsets,
                    health,
                    ports,
                    active_maps,
                )
            )
            # Keep only the latest state alongside the bounded event history.
            if len(history) > 1:
                history[-2].pop("alerts", None)
                history[-2].pop("return_bytes", None)
                history[-2].pop("size_watch", None)
            history[-1]["alerts"] = health.alerts(progress(ports, target, active_maps), history[-1]["at"])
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
