"""Narrow compatibility fix for the 2205802 Linux server only.

The missing FCharacterLayoutComponent diagnostic terminates the map. Return
a null layout on a miss and skip the associated rendering-state update at
the observed login call site. Both changes are mandatory. Never carry these
bytes forward to another build. Remove once upstream handles missing layouts.
"""
import hashlib
import os
from pathlib import Path
import shutil
import tempfile

SERVER = Path("/home/dune/server/DuneSandbox/Binaries/Linux/DuneSandboxServer-Linux-Shipping")
ORIGINAL = "3cc91334ae557970a3439ab7b5741736283a9aedf5cabcc11e782e89e515dda7"
FIXED = "a99f36e816d35cede632901662c0589b3b3a50bf2dba49944edf0ac6ec9b87dd"
# Miss: clear the result and use the existing return. Reuse the remainder
# of the old fatal diagnostic for the non-null path's original call.
# The login caller checks the result first. Both paths resume at cleanup.
CHANGES = (
    (0xBFB0B40, "488b5730488d3d2125190b488d35ce24970931db31c0e855f40c04",
     "31dbeb17488d78204889dee870876001e9b6c55301cccccccccccc"),
    (0xD4ED0FF, "488d78204889dee8b5c10c00", "4885c07407e93b3aacfe9090"),
)


def digest(path):
    h = hashlib.sha256()
    with path.open('rb') as f:
        for block in iter(lambda: f.read(1024 * 1024), b''):
            h.update(block)
    return h.hexdigest()


def apply(path):
    current = digest(path)
    if current == FIXED:
        return "already active"
    if current != ORIGINAL:
        return "unsupported build, unchanged"
    if path.is_symlink() or not path.is_file():
        raise RuntimeError("Unexpected server path")
    st = path.stat()
    with tempfile.TemporaryDirectory(dir=path.parent) as tmp:
        candidate = Path(tmp) / 'candidate'
        shutil.copyfile(path, candidate)
        with candidate.open('r+b') as f:
            for offset, before, after in CHANGES:
                f.seek(offset)
                if len(before) != len(after) or f.read(len(before)//2) != bytes.fromhex(before):
                    raise RuntimeError("Unexpected original layout")
                f.seek(offset)
                f.write(bytes.fromhex(after))
            f.flush()
            os.fsync(f.fileno())
        if digest(candidate) != FIXED:
            raise RuntimeError("Layout verification failed")
        os.chown(candidate, st.st_uid, st.st_gid)
        candidate.chmod(st.st_mode & 0o777)
        os.replace(candidate, path)
    return "installed"


if __name__ == '__main__':
    print('[pre-start] Character layout 2205802:', apply(SERVER), flush=True)
