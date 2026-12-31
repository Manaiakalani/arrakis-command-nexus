"""Verify a retrieved ciphertext against the latest local receipt and restore in isolation."""
import argparse
import fcntl
import os
from pathlib import Path
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile

from recovery import unpack_verified


def verify(scope, stream):
    from backup import check_mount, digest, ops, require_owner, restore_test, root
    from remote import gpg

    require_owner()
    with (ops / "backup.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        check_mount()
        receipt = (ops / (scope + ".sent")).read_text().strip()
        match = re.fullmatch(r"(" + scope + r"-\d{8}T\d{6}Z)\.gpg (\d{1,11}) ([0-9a-f]{64})", receipt)
        if not match:
            raise ValueError("invalid receipt")
        name, size, checksum = match.groups()
        size = int(size)
        if not 0 < size < 20 * 1024**3 or shutil.disk_usage(root).free < size * 3 + 25 * 1024**3:
            raise ValueError("invalid size or insufficient scratch space")
        with tempfile.TemporaryDirectory(prefix=".verify-", dir=root) as tmp:
            work = Path(tmp)
            enc, pack, folder = work / "copy.gpg", work / "copy.tar", work / name
            with enc.open("xb") as out:
                remaining = size
                while remaining:
                    chunk = stream.read(min(remaining, 1024**2))
                    if not chunk:
                        raise ValueError("short input")
                    out.write(chunk)
                    remaining -= len(chunk)
            if stream.read(1) or digest(enc) != checksum:
                raise ValueError("ciphertext mismatch")
            subprocess.run(gpg + ["--output", pack, "--decrypt", enc], check=True)
            unpack_verified(pack, folder, scope)
            uri = (folder / "dashboard.db").as_uri() + "?mode=ro&immutable=1"
            db = sqlite3.connect(uri, uri=True)
            try:
                if (db.execute("PRAGMA integrity_check").fetchall() != [("ok",)]
                        or db.execute("PRAGMA foreign_key_check").fetchone() is not None):
                    raise ValueError("dashboard integrity failure")
            finally:
                db.close()
            restore_test(folder, remote=True)


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("scope", choices=["daily", "weekly"])
    verify(parser.parse_args().scope, sys.stdin.buffer)
