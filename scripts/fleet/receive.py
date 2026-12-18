import sys, os, re, datetime, hashlib, shutil, tempfile
from pathlib import Path
os.umask(0o077)
root = Path.home() / 'dune-recovery'
root.mkdir(mode=0o700, exist_ok=True)
cmd = os.environ.get('SSH_ORIGINAL_COMMAND', '')
m = re.fullmatch('(put|check) ((?:daily|weekly)-\\d{8}T\\d{6}Z\\.gpg) (\\d{1,11}) ([a-f0-9]{64})', cmd)
if not m:
    sys.exit(1)
(verb, name, size, digest) = m.groups()
size = int(size)
target = root / name
if verb == 'put':
    if target.exists() or not 0 < size < 20 * 1024 ** 3 or shutil.disk_usage(root).free < size + 50 * 1024 ** 3:
        sys.exit(2)
    with tempfile.NamedTemporaryFile(dir=root) as f:
        left = size
        while left:
            data = sys.stdin.buffer.read(min(left, 1024 ** 2))
            if not data:
                sys.exit(3)
            f.write(data)
            left -= len(data)
        f.flush()
        os.fsync(f.fileno())
        f.seek(0)
        if hashlib.file_digest(f, 'sha256').hexdigest() != digest:
            sys.exit(4)
        os.link(f.name, target)
with target.open('rb') as f:
    if target.stat().st_size != size or hashlib.file_digest(f, 'sha256').hexdigest() != digest:
        sys.exit(5)
print('verified')
if verb == 'put':
    for p in sorted(root.glob(name.split('-')[0] + '-*.gpg'))[:-1]:
        if re.fullmatch('(daily|weekly)-\\d{8}T\\d{6}Z\\.gpg', p.name) and p.stat().st_mtime < target.stat().st_mtime - 14 * 86400:
            p.unlink()
