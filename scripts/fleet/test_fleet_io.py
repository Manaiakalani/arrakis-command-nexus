import hashlib
import io
import shutil
import json
from pathlib import Path
import subprocess
import tarfile
import tempfile
import time
import unittest

from recovery import archive_host, dashboard_status, unpack_verified


class FleetIO(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()

    def test_allowlist(self):
        source = self.root / "unit"
        source.write_text("example")
        config = self.root / "list.json"
        dest = self.root / "host.tgz"
        archive_host(config, dest)
        self.assertFalse(dest.exists())
        config.write_text(json.dumps([str(source)]))
        archive_host(config, dest)
        with tarfile.open(dest) as data:
            self.assertEqual(data.getnames(), [source.relative_to("/").as_posix()])
            self.assertEqual(data.extractfile(data.getmembers()[0]).read(), b"example")

    def test_fail_closed(self):
        unit = self.root / "unit"
        unit.write_text("example")
        link = self.root / "link"
        link.symlink_to(unit)
        for n, entries in enumerate([[link], [self.root / "gone"], [unit, unit], [self.root], ["../x"]]):
            cfg = self.root / "list"
            cfg.write_text(json.dumps(list(map(str, entries))))
            with self.assertRaises((ValueError, OSError)):
                archive_host(cfg, self.root / str(n))

    def test_status(self):
        def inventory(scope):
            return [self.root / (scope + "-" + stamp)]

        stamp = time.strftime("%Y%m%dT%H%M%SZ", time.gmtime())
        for scope in ("db", "daily", "weekly"):
            folder = inventory(scope)[0]
            folder.mkdir()
            (folder / "SHA256SUMS").write_text("a" * 64 + "  host.tgz\n")
            (folder / "host.tgz").write_bytes(b"archive")
        (self.root / "restore.ok").touch()
        (self.root / "host-files.json").touch()
        local, restore, warnings = dashboard_status(self.root, inventory, time.time())
        self.assertFalse(warnings)
        self.assertNotIn("Remote", restore)
        self.assertIn("daily/weekly", local)
        (self.root / "remote.json").touch()
        self.assertTrue(dashboard_status(self.root, inventory, time.time())[2])
        for scope in ("daily", "weekly"):
            (self.root / (scope + ".sent")).write_text(inventory(scope)[0].name + ".gpg 200 " + "a"*64)
        (self.root / "remote.ok").touch()
        _, restore, warnings = dashboard_status(self.root, inventory, time.time())
        self.assertFalse(warnings)
        self.assertIn("Remote DB unknown", restore)
        (inventory("daily")[0] / "host.tgz").unlink()
        self.assertTrue(dashboard_status(self.root, inventory, time.time())[2])
        self.assertIn("Remote verification overdue or invalid",
                      dashboard_status(self.root, inventory, time.time() + 29*3600)[2])

    def test_remote_contents(self):
        for i, extra in enumerate(["", "../outside", "unexpected", "duplicate", "bad hash", "symlink"]):
            pack = self.root / "pack"
            dest = self.root / str(i)
            files = {n: b"x" for n in ("world.dump", "config.tgz", "dashboard.db", "fleet.cron", "host.tgz")}
            files["SHA256SUMS"] = "".join(hashlib.sha256(b"x").hexdigest()+"  "+n+"\n" for n in files).encode()
            if extra == "bad hash":
                files["world.dump"] = b"y"
            with tarfile.open(pack, "w") as out:
                for n, data in files.items():
                    entry = tarfile.TarInfo(dest.name + "/" + n)
                    entry.size = len(data)
                    out.addfile(entry, io.BytesIO(data))
                if extra and extra != "bad hash":
                    entry = tarfile.TarInfo(dest.name + "/" + ("world.dump" if extra == "duplicate" else extra))
                    if extra == "symlink":
                        entry.type = tarfile.SYMTYPE
                        entry.linkname = "../outside"
                    out.addfile(entry)
            if not extra:
                unpack_verified(pack, dest, "daily")
                self.assertEqual((dest / "world.dump").read_bytes(), b"x")
            else:
                with self.assertRaises(ValueError):
                    unpack_verified(pack, dest, "daily")
            self.assertFalse((self.root / "outside").exists())

    def test_optional_signal_handler(self):
        script = (Path(__file__).resolve().parents[1] / "survival-pre-start.sh").read_text()
        part = script.split("# Begin managed graceful sleep.")[1].split("\n", 1)[1].split("# End managed")[0]
        part = part.replace("/workspace/config/graceful-sleep-2207598", str(self.root))
        part = "trap cleanup TERM\n" + part + "trap -p TERM\n"
        for i in range(1, 42):
            def selected(*args):
                result = subprocess.check_output(["bash", "-c", part, "test", f"-PartitionIndex={i}", *args])
                return b"_sleep_term" in result
            self.assertFalse(selected())
            (self.root / str(i)).touch()
            self.assertEqual(selected(), i not in {1, 2, 3, 4, 8, 38})
            self.assertFalse(selected("-PartitionIndex=7"))

    @unittest.skipUnless(shutil.which("gpg"), "GnuPG required")
    def test_remote_drill(self):
        import os
        import secrets
        import sqlite3
        import sys
        from types import SimpleNamespace
        from unittest.mock import Mock, patch
        from verify_remote import verify

        name = "daily-20260101T000000Z"
        folder = self.root / name
        folder.mkdir()
        db = sqlite3.connect(folder / "dashboard.db")
        db.execute("create table example (id integer)")
        db.close()
        for file in ("world.dump", "config.tgz", "fleet.cron"):
            (folder / file).write_bytes(b"test")
        def digest(path):
            return hashlib.sha256(path.read_bytes()).hexdigest()
        manifest = "".join(digest(p) + "  " + p.name + "\n" for p in folder.iterdir())
        (folder / "SHA256SUMS").write_text(manifest)
        pack = self.root / "pack.tar"
        with tarfile.open(pack, "w") as out:
            out.add(folder, arcname=name)
        key = self.root / "secret"
        key.write_text(secrets.token_hex(32))
        gpg = ["gpg", "--batch", "--pinentry-mode", "loopback", "--passphrase-file", str(key)]
        restore = Mock()
        fake = SimpleNamespace(check_mount=Mock(), digest=digest, ops=self.root, root=self.root,
                               require_owner=Mock(), restore_test=restore)
        with patch.dict(os.environ, GNUPGHOME=str(self.root)), patch.dict(
                sys.modules, backup=fake, remote=SimpleNamespace(gpg=gpg)), patch(
                "shutil.disk_usage", return_value=SimpleNamespace(free=100*1024**3)):
            encrypted = subprocess.check_output(gpg + ["--output", "-", "--symmetric", str(pack)])
            receipt = f"{name}.gpg {len(encrypted)} {hashlib.sha256(encrypted).hexdigest()}"
            (self.root / "daily.sent").write_text(receipt)
            for invalid in (encrypted[:-1], encrypted+b"x", bytes(len(encrypted))):
                with self.assertRaises(ValueError):
                    verify("daily", io.BytesIO(invalid))
            restore.assert_not_called()
            verify("daily", io.BytesIO(encrypted))
            restore.assert_called_once()
            self.assertTrue(restore.call_args.kwargs["remote"])
            self.assertFalse(list(self.root.glob(".verify-*")))
