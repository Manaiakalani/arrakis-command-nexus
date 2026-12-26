import json, time, re, subprocess as sp, pathlib, sys, datetime, fcntl
from settings import STATE, require_owner, owned
root = STATE / 'recovery'

import manager as m
import restart_safety

def cmd(*a):
    return sp.check_output(['docker', *a], stderr=sp.STDOUT, timeout=40, text=True, errors='replace').strip()

def failed(log):
    lines = log.splitlines()
    return any((re.search('Signal 11 caught\\.\\s*$', s) and any(('Malloc Size=' in x or 'Failed to find symbol file' in x for x in lines[i + 1:i + 6])) or (re.search('^Unhandled Exception: SIGSEGV: invalid attempt to (read|write) memory at address 0x[0-9a-fA-F]+$', s) and any(('Fatal error' in x for x in lines[i + 1:i + 6]))) for (i, s) in enumerate(lines)))

def event(name, msg):
    with (root / 'events.log').open('a') as f:
        print(datetime.datetime.now(datetime.timezone.utc).isoformat(), name, msg, file=f)

def check(name):
    fmt = '{{.Id}} {{.State.StartedAt}} {{.State.Status}}'
    info = cmd('inspect', '-f', fmt, name)
    (cid, start, status) = info.split()
    if status != 'running':
        return
    log = cmd('logs', '--tail', '250', '--since', start, cid)
    if not failed(log):
        return
    path = root / (name + '.json')
    now = time.time()
    times = [t for t in json.loads(path.read_text()) if now - t < 3600] if path.exists() else []
    if times and (now - times[-1] < 300 or len(times) >= 2):
        if not (root / (name + '.hold')).exists():
            event(name, 'rate limited')
            (root / (name + '.hold')).touch()
        return
    if '--apply' not in sys.argv:
        print(name, 'would restart')
        return
    if not restart_safety.allowed(m, root.parent / 'ops'):
        return
    time.sleep(3)
    if cmd('inspect', '-f', fmt, name) != info or cmd('logs', '--tail', '250', '--since', start, cid) != log:
        return
    if not restart_safety.allowed(m, root.parent / 'ops'):
        return
    (root / (name + '.hold')).unlink(missing_ok=True)
    path.write_text(json.dumps(times + [now]))
    event(name, 'confirmed crash, restarting')
    if not restart_safety.allowed(m, root.parent / 'ops'):
        event(name, 'crash recovery cancelled: occupancy or travel')
        return
    cmd('restart', '-t', '15', cid)
    event(name, 'restart returned')
if __name__ == '__main__':
    require_owner()
    lock = (root / 'lock').open('w')
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        sys.exit()
    for n in cmd('ps', '--format', '{{.Names}}').splitlines():
        if re.fullmatch('dune-awakening-(?:survival_1|deep_desert_1|overmap|arrakeen|harko_village|proces_verbal|testing_[a-z0-9_]+|extra_[0-9]+)-1', n):
            try:
                if owned(n):
                    check(n)
            except Exception as e:
                event(n, type(e).__name__)
