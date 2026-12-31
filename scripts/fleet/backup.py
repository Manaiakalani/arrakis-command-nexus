"""Private HDD backups with independent retention and restore checks."""
import datetime as dt, fcntl, hashlib, json, os, re, shutil, sqlite3, subprocess as sp, sys, tempfile, time
from pathlib import Path
os.umask(0o077)
from settings import GAME as game, PG as pg, STATE, options, require_owner
ops = STATE / 'ops'
root = Path(options()['backup'])
keep = {'db': 24, 'daily': 30, 'weekly': 8, 'pre': 5}

def cmd(*a, **kw):
    return sp.run(a, check=True, **kw)

def digest(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()

def inventory(scope):
    return sorted((p for p in root.glob(scope + '-*') if re.fullmatch(scope + '-\\d{8}T\\d{6}Z', p.name) and p.is_dir() and (not p.is_symlink()) and (p / 'SHA256SUMS').is_file()))

def check_mount():
    if not root.is_dir() or root.is_symlink() or root.stat().st_uid != os.getuid() or root.stat().st_mode & 0o077 or (root.stat().st_dev != options()['device']):
        raise RuntimeError('Private backup storage unavailable or changed')

def backup(scope):
    check_mount()
    if scope not in keep:
        raise ValueError(scope)
    if shutil.disk_usage(root).free < 25 * 1024 ** 3:
        raise RuntimeError('low backup space')
    name = scope + '-' + dt.datetime.now(dt.timezone.utc).strftime('%Y%m%dT%H%M%SZ')
    with tempfile.TemporaryDirectory(prefix='.writing-', dir=root) as tmp:
        d = Path(tmp)
        dump = d / 'world.dump'
        with dump.open('wb') as f:
            cmd('docker', 'exec', pg, 'sh', '-c', 'pg_dump -Fc -U "$POSTGRES_USER" dune_sb_1_4_0_0', stdout=f)
        with dump.open('rb') as f:
            cmd('docker', 'exec', '-i', pg, 'pg_restore', '-f', '/dev/null', stdin=f)
        if scope != 'db':
            from recovery import archive_host
            archive_host(ops / 'host-files.json', d / 'host.tgz')
            with sqlite3.connect('file:' + str(game / 'dashboard-data/dashboard.db') + '?mode=ro', uri=True) as src, sqlite3.connect(d / 'dashboard.db') as dst:
                src.backup(dst)
                if dst.execute('pragma quick_check').fetchone()[0] != 'ok':
                    raise RuntimeError('dashboard integrity')
            from install import schedule
            (d / 'fleet.cron').write_text(schedule() + '\n')
            files = ['.env', 'config', 'secrets', 'scripts', 'dashboard', 'VERSION', 'dune', 'data/server-saved', '.fleet/installed.json', '.fleet/maps.yml', '.fleet/host.yml'] + [p.name for p in game.glob('docker-compose*.yml')]
            files += ['dashboard-data/' + p.name for p in (game / 'dashboard-data').glob('*.json')]
            specs = ['--exclude=__pycache__', '--exclude=node_modules', '--exclude=.next', '--exclude=Logs', '--exclude=Crashes', '--exclude=*.dmp', '--exclude=*.log', '--exclude=*.lock']
            cmd('tar', *specs, '-czf', d / 'config.tgz', '-C', game, *files)
            cmd('tar', '-tzf', d / 'config.tgz', stdout=sp.DEVNULL)
        if scope in ('weekly', 'pre'):
            steam = (game / options()['steam']).resolve()
            if not steam.is_dir() or game.is_relative_to(steam) or root.is_relative_to(steam):
                raise RuntimeError('Invalid Steam installation path')
            cmd('tar', '-cf', d / 'steam.tar', '-C', steam, '.')
            cmd('tar', '-tf', d / 'steam.tar', stdout=sp.DEVNULL)
            with (d / 'images.txt').open('wb') as f:
                cmd('docker', 'image', 'ls', '--digests', '--no-trunc', stdout=f)
        manifest = ''.join((digest(p) + '  ' + p.name + '\n' for p in sorted(d.iterdir())))
        (d / 'SHA256SUMS').write_text(manifest)
        cmd('sha256sum', '--check', '--quiet', 'SHA256SUMS', cwd=d)
        d.rename(root / name)
    for p in inventory(scope)[:-keep[scope]]:
        shutil.rmtree(p)
    print('verified', name, flush=True)
    return root / name

def restore_test(p, *, remote=False):
    check_mount()
    cmd('sha256sum', '--check', '--quiet', 'SHA256SUMS', cwd=p)
    image = sp.check_output(['docker', 'inspect', '-f', '{{.Image}}', pg], text=True).strip()
    c = sp.check_output(['docker', 'run', '-d', '--network', 'none', '--cpus', '1', '--memory', '1536m', '--tmpfs', '/var/lib/postgresql/data:rw,size=1024m', '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', image], text=True).strip()
    try:
        for _ in range(60):
            if sp.run(['docker', 'exec', c, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres'], stdout=sp.DEVNULL).returncode == 0:
                break
            time.sleep(1)
        else:
            raise RuntimeError('isolated PostgreSQL unavailable')
        with (p / 'world.dump').open('rb') as f:
            cmd('docker', 'exec', '-i', c, 'pg_restore', '-U', 'postgres', '--no-acl', '--no-owner', '--exit-on-error', '-d', 'postgres', stdin=f)
        count = sp.check_output(['docker', 'exec', c, 'psql', '-U', 'postgres', '-Atc', 'select count(*) from dune.world_partition;select count(*) from dune.encrypted_player_state'], text=True).splitlines()
        if len(count) != 2 or int(count[0]) != 41:
            raise RuntimeError('unexpected restore counts')
        print('isolated restore verified', *count, flush=True)
        (ops / ('remote-drill.ok' if remote else 'restore.ok')).write_text(p.name)
    finally:
        cmd('docker', 'rm', '-fv', c, stdout=sp.DEVNULL)
if __name__ == '__main__':
    require_owner()
    with (ops / 'backup.lock').open('w') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        for scope in sys.argv[1:]:
            try:
                p = backup(scope)
                if scope in ('weekly', 'pre'):
                    restore_test(p)
                (ops / (scope + '.failed')).unlink(missing_ok=True)
            except Exception as e:
                (ops / (scope + '.failed')).write_text(type(e).__name__)
                raise
