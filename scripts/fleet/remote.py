from pathlib import Path
import os, tempfile, subprocess as sp, fcntl, hashlib, time
from backup import ops, check_mount, digest
from backup import root
import json, re
keys = Path.home() / '.config/dune-fleet'
target = json.loads((ops / 'remote.json').read_text())['destination']
if not re.fullmatch('[a-zA-Z0-9_][\\w.-]*@[a-zA-Z0-9][\\w.-]*', target):
    raise ValueError('invalid SSH destination')
os.umask(0o077)
ssh = ['ssh', '-oBatchMode=yes', '-oIdentitiesOnly=yes', '-oStrictHostKeyChecking=yes', '-oConnectTimeout=10', '-oServerAliveInterval=30', '-oUserKnownHostsFile=' + str(keys / 'known_hosts'), '-oClearAllForwardings=yes', '-i', str(keys / 'backup_ed25519'), target]
gpg = ['gpg', '--batch', '--pinentry-mode', 'loopback', '--passphrase-file', str(keys / 'recovery.key')]

def send(scope):
    p = sorted(root.glob(scope + '-20*T*Z'))[-1]
    if time.time() - p.stat().st_mtime > (28 if scope == 'daily' else 192) * 3600:
        raise RuntimeError('old backup')
    state = ops / (scope + '.sent')
    if state.exists() and state.read_text().split()[0] == p.name + '.gpg':
        verify('check', state.read_text(), sp.DEVNULL)
        return
    sp.run(['sha256sum', '--check', '--quiet', 'SHA256SUMS'], cwd=p, check=True)
    with tempfile.TemporaryDirectory(dir=root) as tmp:
        pack = Path(tmp) / 'pack.tar'
        enc = Path(tmp) / (p.name + '.gpg')
        sp.run(['tar', 'cf', pack, '-C', root, p.name], check=True)
        sp.run(gpg + ['--symmetric', '--cipher-algo', 'AES256', '--compress-algo', 'none', '-o', enc, pack], check=True)
        with sp.Popen(gpg + ['--decrypt', enc], stdout=sp.PIPE) as proc:
            restored = hashlib.file_digest(proc.stdout, 'sha256').hexdigest()
            if proc.wait() or restored != digest(pack):
                raise RuntimeError('decrypt failed')
        meta = f'{enc.name} {enc.stat().st_size} {digest(enc)}'
        with enc.open('rb') as f:
            verify('put', meta, f)
        state.write_text(meta)
        print('Verified', enc.name, flush=True)

def verify(verb, meta, src):
    if sp.check_output(ssh + [verb + ' ' + meta], stdin=src, timeout=3600).strip() != b'verified':
        raise RuntimeError('receiver')
if __name__ == '__main__':
    with (ops / 'backup.lock').open('w') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        try:
            check_mount()
            for scope in ('daily', 'weekly'):
                send(scope)
            (ops / 'remote.ok').touch()
            (ops / 'remote.failed').unlink(missing_ok=True)
        except Exception:
            (ops / 'remote.failed').touch()
            raise
