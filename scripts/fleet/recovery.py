"""Optional host configuration archives and non-sensitive fleet status."""
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import stat
import tarfile


def archive_host(config, dest):
    """Publish only an explicit list of small regular files. Fail on partial coverage."""
    if not os.path.lexists(config):
        return
    if config.is_symlink() or not config.is_file():
        raise ValueError("invalid host inventory")
    entries = json.loads(config.read_text())
    if not isinstance(entries, list) or not 1 <= len(entries) <= 64:
        raise ValueError("expected a list of host files")
    files = {}
    with tarfile.open(dest, "x:gz", dereference=True) as out:
        for entry in entries:
            path = Path(entry)
            if not path.is_absolute() or path.resolve(strict=True) != path or path in files:
                raise ValueError("invalid or duplicate host path")
            info = path.lstat()
            if not stat.S_ISREG(info.st_mode) or not 0 < info.st_size <= 1024**2:
                raise ValueError("expected a small regular file")
            name = path.relative_to("/").as_posix()
            files[path] = name
            out.add(path, arcname=name, recursive=False)
    with tarfile.open(dest, "r:gz") as archive:
        if archive.getnames() != list(files.values()):
            raise ValueError("host inventory mismatch")
        for path, name in files.items():
            entry = archive.getmember(name)
            info = path.lstat()
            if (not entry.isfile() or (entry.uid, entry.gid, entry.mode) !=
                    (info.st_uid, info.st_gid, stat.S_IMODE(info.st_mode))
                    or archive.extractfile(entry).read() != path.read_bytes()):
                raise ValueError("host verification failed")


def dashboard_status(ops, inventory, now):
    warnings = set()

    def age(path, hours, label):
        if path is None or path.is_symlink() or not path.is_file():
            if hours:
                warnings.add(label + " missing")
            return "unknown"
        seconds = int(now - path.stat().st_mtime)
        if seconds < -60 or (hours and seconds > hours * 3600):
            warnings.add(label + " overdue or invalid")
        if seconds < -60:
            return "unknown"
        minutes = max(0, seconds // 60)
        if minutes < 60:
            return f"{minutes}m ago"
        return f"{minutes // 60}h {minutes % 60:02}m ago"

    latest = {}
    local = []
    coverage = []
    for scope, limit in (("db", 3), ("daily", 27), ("weekly", 174)):
        sets = inventory(scope)
        newest = sets[-1] if sets else None
        latest[scope] = newest
        sums = newest / "SHA256SUMS" if newest else None
        local.append(scope.upper() + " " + age(sums, limit, scope + " backup"))
        if scope != "db" and newest and (newest / "host.tgz").is_file():
            if re.search(r"^[a-f0-9]{64}  host\.tgz$", sums.read_text(), re.M):
                coverage.append(scope)
    if os.path.lexists(ops / "host-files.json"):
        local.append("Host files " + ("/".join(coverage) or "pending"))
        if len(coverage) < 2:
            warnings.add("Host files pending in daily or weekly backup")
    restore = "Local DB " + age(ops / "restore.ok", 192, "Restore test")
    if (ops / "remote.json").exists():
        verified = age(ops / "remote.ok", 28, "Remote verification")
        if (ops / "remote.failed").exists():
            verified = "failed, last success " + verified
        local.append("Remote check " + verified)
        matches = []
        for scope, limit in (("daily", 52), ("weekly", 198)):
            receipt = ops / (scope + ".sent")
            text = receipt.read_text().strip() if receipt.is_file() else ""
            m = re.fullmatch(scope + r"-(\d{8}T\d{6}Z)\.gpg \d{1,11} [0-9a-f]{64}", text)
            try:
                stamp = dt.datetime.strptime(m[1], "%Y%m%dT%H%M%SZ") if m else None
            except ValueError:
                stamp = None
            if not stamp or not 0 <= now - stamp.replace(tzinfo=dt.timezone.utc).timestamp() <= limit * 3600:
                warnings.add("Missing or stale remote " + scope)
            elif latest[scope] and text.split()[0] == latest[scope].name + ".gpg":
                matches.append(scope)
        local.append("Latest replicated " + ("/".join(matches) or "pending"))
        restore += " · Remote DB " + age(ops / "remote-drill.ok", None, "Remote restore")
    return " · ".join(local), restore, warnings


def unpack_verified(pack, dest, scope):
    """Accept only the flat files produced by the fleet backup job."""
    required = {"config.tgz", "dashboard.db", "fleet.cron", "world.dump", "SHA256SUMS"}
    if scope == "weekly":
        required.update(("steam.tar", "images.txt"))
    allowed = required | {"host.tgz"}
    dest.mkdir(mode=0o700)
    seen = set()
    with tarfile.open(pack, "r:") as archive:
        for item in archive:
            if item.isdir() and item.name == dest.name:
                continue
            name = Path(item.name).name
            if (not item.isfile() or name not in allowed or name in seen
                    or item.name != dest.name + "/" + name):
                raise ValueError("unexpected archive entry")
            seen.add(name)
            with (dest / name).open("xb") as out:
                shutil.copyfileobj(archive.extractfile(item), out)
    if not required <= seen:
        raise ValueError("missing backup file")
    sums = dest / "SHA256SUMS"
    expected = set()
    for name in seen - {"SHA256SUMS"}:
        with (dest / name).open("rb") as f:
            expected.add(hashlib.file_digest(f, "sha256").hexdigest() + "  " + name)
    if sorted(sums.read_text().splitlines()) != sorted(expected):
        raise ValueError("backup manifest mismatch")
