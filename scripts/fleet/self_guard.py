"""Keep each named Dune container from sending UDP to its own local IGW socket."""
import json, os, re, ipaddress, subprocess as sp, time, sys
from pathlib import Path
from tempfile import NamedTemporaryFile
names = ['survival_1', 'overmap', 'deep_desert_1', 'arrakeen', 'harko_village', 'extra_38']
ports = (*range(7888, 7893), 7929)
status = Path('/run/dune-core-inodes.json')
stats = Path('/run/dune-self-guard.json')

def publish(path, data):
    with NamedTemporaryFile('w', dir='/run', delete=False) as f:
        json.dump(data, f)
        os.fchmod(f.fileno(), 420)
    os.replace(f.name, path)

def lookup():
    result = {}
    for (idx, name) in enumerate(names):
        title = 'dune-awakening-' + name + '-1'
        r = sp.run(['/usr/bin/docker', 'inspect', '-f', '{{.Name}} {{.Id}} {{.HostConfig.NetworkMode}} {{index .Config.Labels "com.docker.compose.project"}} {{index .Config.Labels "com.docker.compose.service"}}', title], text=True, capture_output=True, timeout=4)
        match = re.fullmatch('/' + title + ' ([0-9a-f]{64}) host dune-awakening ' + name, r.stdout.strip())
        if match:
            result[ports[idx]] = match[1]
    return result

def state(ids):
    result = {}
    for (p, c) in ids.items():
        path = 'system.slice/docker-' + c + '.scope'
        try:
            result[p] = (path, (Path('/sys/fs/cgroup') / path).stat().st_ino)
        except FileNotFoundError:
            pass
    return result

def nft(*args, data=None):
    return sp.check_output(['/usr/sbin/nft', *args], input=data, text=True, timeout=6)

def setup(p, v):
    return f'add table ip dune_up_{p}\ndelete table ip dune_up_{p}\nadd table ip dune_up_{p}\nadd chain ip dune_up_{p} out {{ type filter hook output priority -11; policy accept; }}\nflush chain ip dune_up_{p} out\nadd rule ip dune_up_{p} out oifname "lo" ip daddr {address} udp dport {p} socket cgroupv2 level 2 "{v[0]}" counter drop\n'

def verify(p):
    text = nft('-n', 'list', 'chain', 'ip', 'dune_up_' + str(p), 'out')
    if not all((k in text for k in ['oifname "lo"', address, 'udp dport ' + str(p), 'cgroupv2', 'drop', 'policy accept'])):
        raise ValueError('rule verification failed')
    return int(re.search('counter packets ([0-9]+)', text)[1])

def main():
    if os.getuid() != 0:
        raise SystemExit('Requires root')
    global address
    address = str(ipaddress.IPv4Address(os.environ['DUNE_GUARD_IP']))
    if sys.argv[1:] not in ([], ['test'], ['check']):
        raise SystemExit('Expected check or test')
    if sys.argv[1:]:
        current = state(lookup())
        if set(current) != set(ports):
            raise SystemExit('Missing a core container')
        nft('-c', '-f', '-', data=''.join((setup(p, v) for (p, v) in current.items())))
        if sys.argv[1] == 'check':
            return
        for p in ports:
            verify(p)
        print('Existing rules and dry run verified')
        return
    ids = {}
    last = {}
    refresh = verify_at = 0
    while True:
        now = time.monotonic()
        if now >= refresh:
            try:
                ids = lookup()
            except sp.TimeoutExpired:
                pass
            refresh = now + (10 if len(state(ids)) == len(ports) else 1)
        current = state(ids)
        if current != last or now >= verify_at:
            passed = {}
            counts = {}
            for (p, v) in current.items():
                try:
                    if last.get(p) != v:
                        nft('-f', '-', data=setup(p, v))
                    counts[p] = verify(p)
                    passed[p] = v
                except (sp.SubprocessError, ValueError, AttributeError):
                    print('Retrying port', p, flush=True)
            last = passed
            publish(status, {p: v[1] for (p, v) in passed.items()})
            publish(stats, dict(at=int(time.time()), verified=sorted(passed), drops=counts))
            verify_at = now + 10
        time.sleep(0.25)
if __name__ == '__main__':
    main()
