"""Opt-in Linux single-host fleet provisioning. No automatic profile migrations."""
import argparse
import ipaddress
import json
import os
import re
import shlex
import shutil
import subprocess as sp
import sys
import tempfile
from pathlib import Path

from settings import POLAR_TAG, CATALOG, CORE, DASH, GAME, HERE, PROJECT, STATE, require_owner, owned

OPTIONAL = [r['service'] for r in CATALOG if r['id'] not in CORE]
FILES = ['docker-compose.yml', '.fleet/maps.yml', '.fleet/host.yml', 'docker-compose.dashboard.yml']
TAG = '2205802-0-shipping'


def ensure(condition, message):
    if not condition:
        raise SystemExit(message)


def atomic(path, data):
    with tempfile.NamedTemporaryFile('w', dir=path.parent, delete=False) as f:
        f.write(data)
    os.replace(f.name, path)


def render():
    standard = (GAME / 'docker-compose.standard.yml').read_text()
    hostnet = (GAME / 'docker-compose.hostnet-all.yml').read_text()
    marker = '  testing_195:\n'
    maps, example = standard.split(marker)
    hosts, network = hostnet.split(marker)
    example = example.replace('["station195"]', '["on-demand"]')
    network = network.replace('["station195"]', '["on-demand"]')
    for row in CATALOG:
        i, name, svc, port = (row[k] for k in ('id', 'name', 'service', 'port'))
        if i in CORE and i != 38:
            continue
        if i < 10:
            header = '  ' + svc + ':\n'
            ensure(header in maps, 'missing story service')
            maps = maps.replace(header, header + '    profiles: ["on-demand"]\n')
            continue
        item = (marker + example).replace('testing_195', svc)
        item = item.replace('PartitionIndex=22', 'PartitionIndex=' + str(i))
        item = item.replace('7786', str(port)).replace('7897', str(port + 111))
        item = item.replace('10.80.0.22', '10.80.0.' + str(100 + i))
        item = item.replace('CB_Ecolab_Bronze_Green_195', name)
        item = re.sub('ServerDefaultMap=.*', 'ServerDefaultMap=' + row['path'] + '.' + name, item)
        item = re.sub(r'    (mem_limit|memswap_limit): .*', r'    \1: 12g', item)
        overlay = (marker + network).replace('testing_195', svc)
        if i in CORE:
            profile = '    profiles: ["on-demand"]\n'
            item = item.replace(profile, '')
            overlay = overlay.replace(profile, '')
        maps += '\n' + item
        hosts += '\n' + overlay
    hosts += """
  db-init:
    environment:
      DUNE_MANAGED_FLEET: "41"
  dashboard-api:
    environment:
      DUNE_FLEET_DIR: /workspace/data
      UPDATE_AUTO_UPDATE: "false"
"""
    hosts += f'    group_add: ["{os.getgid()}"]\n'
    return maps, hosts


def validate(env):
    cmd = ['docker', 'compose']
    for f in FILES:
        cmd += ['-f', f]
    def model(extra):
        output = sp.check_output(cmd + extra + ['config', '--format', 'json'], cwd=GAME, env=env)
        return json.loads(output)['services']
    normal = model([])
    all_services = model(['--profile', 'on-demand'])
    ensure(len(OPTIONAL) == 41 - len(CORE) and len(CATALOG) == 41, 'invalid map count')
    ensure(len({r['port'] for r in CATALOG}) == 41, 'duplicate ports')
    for row in CATALOG:
        name = row['service']
        service = all_services[name]
        args = service['command']
        expected = row['id'] in CORE
        ensure((name in normal) == expected, 'wrong startup profile for ' + name)
        ensure(service['environment']['PARTITION_MAP_NAME'] == row['name'] and
               service['network_mode'] == 'host' and not service.get('ports') and
               service['environment']['POD_IP'] == env['HOST_LAN_IP'] and
               '-PartitionIndex=' + str(row['id']) in args and
               '-Port=' + str(row['port']) in args and
               '-IGWPort=' + str(row['port'] + 111) in args, 'wrong map configuration for ' + name)
    ensure(normal['db-init']['environment']['DUNE_MANAGED_FLEET'] == '41' and
           normal['dashboard-api']['environment']['DUNE_FLEET_DIR'] == '/workspace/data',
           'missing database or dashboard integration')
    print(f'Compose verified {len(CORE)} core, {len(OPTIONAL)} optional, 82 UDP ports')


def prepare(args):
    ensure(os.getuid() != 0 and os.getgid() != 0, 'Run as a non-root Docker operator with a private primary group')
    ensure(sys.platform == 'linux' and sys.version_info >= (3, 11), 'Requires Linux and Python 3.11+')
    ensure(not (DASH / 'fleet-status.json').exists(), 'Existing fleet. Use fleet audit.')
    ensure(not os.getenv('COMPOSE_PROFILES'), 'Clear COMPOSE_PROFILES before preparing the fleet')
    ensure(os.getenv('DEPLOYMENT_PROFILE') == 'standard', 'Initialize a standard installation first')
    ensure(os.getenv('DUNE_IMAGE_TAG') in (TAG, POLAR_TAG), 'Validate the fleet catalog against this build first')
    ensure(os.getenv('COMPOSE_PROJECT_NAME', PROJECT) == PROJECT, 'Use the default Compose project')
    ip = ipaddress.IPv4Address(args.host_ip)
    ensure(not (ip.is_unspecified or ip.is_multicast or ip.is_loopback), 'Provide the LAN address')
    backup = Path(args.backup_dir).expanduser().resolve()
    ensure(not backup.is_relative_to(GAME) and backup != GAME.parent, 'Use an external backup directory')
    backup.mkdir(parents=True, exist_ok=True, mode=0o700)
    ensure(backup.stat().st_uid == os.getuid() and not (backup.stat().st_mode & 0o077),
           'Backup directory must be private and owned by this user')
    envfile = GAME / '.env'
    original = envfile.read_text()
    ensure(not (STATE/'installed.json').exists(), 'Already prepared. Use fleet check.')
    for path in (STATE, STATE/'manager', STATE/'ops', STATE/'recovery'):
        path.mkdir(mode=0o700, exist_ok=True)
    maps, hosts = render()
    atomic(STATE/'maps.yml', maps)
    atomic(STATE/'host.yml', hosts)
    values = dict(HOST_LAN_IP=str(ip), DUNE_MANAGED_FLEET='41', COMPOSE_FILE=':'.join(FILES),
                  DUNE_HOSTNET_OVERLAY='.fleet/host.yml',
                  PARTITION_PORT_MAP=json.dumps({str(r['port']):r['name'] for r in CATALOG
                                                  if r['id'] in CORE}, separators=(',', ':')))
    validate({**os.environ, **values})
    lines = [line for line in original.splitlines() if
             re.sub(r'^\s*export\s+', '', line).partition('=')[0].strip() not in values]
    lines.extend(f"{k}='{v}'" for k, v in values.items())
    for row in CATALOG:
        (GAME / 'data/server-saved' / row['service']).mkdir(parents=True, exist_ok=True)
    if not DASH.exists():
        DASH.mkdir(mode=0o770)
        DASH.chmod(0o2770)
    ensure(not DASH.is_symlink() and os.access(DASH, os.W_OK),
           'Dashboard state must be writable by the host manager')
    atomic(STATE/'before.env', original)
    atomic(STATE/'installed.json', json.dumps(dict(polar_core=38 in CORE, backup=str(backup), device=backup.stat().st_dev,
          steam=os.getenv('DUNE_STEAM_SERVER_DIR', './steam'))))
    atomic(envfile, '\n'.join(lines) + '\n')
    print('Prepared only. Review configuration before starting any services.')


def schedule():
    command = shlex.quote(str(GAME / 'dune'))
    ensure(not any(x in str(GAME) for x in '\n\r%'), 'Unsupported path in crontab')
    jobs = [('*/1 * * * *', job) for job in ('manager','health','guard','recovery')]
    jobs += [('5 */2 * * *','backup db'),('20 4 * * *','backup daily'),
             ('35 4 * * 0','backup weekly'),('12 6 * * *','catalog')]
    if (STATE/'ops/remote.json').is_file():
        jobs.append(('30 5 * * *','replicate'))
    return '\n'.join(f'{spec} umask 077 && {command} fleet {job} >> ' +
                     shlex.quote(str(STATE/'ops'/(job.split()[0]+'.log'))) + ' 2>&1'
                     for spec,job in jobs)


def cron(enable):
    begin, end = '# BEGIN DUNE MANAGED FLEET', '# END DUNE MANAGED FLEET'
    read = sp.run(['crontab','-l'], capture_output=True, text=True, env={**os.environ,'LC_ALL':'C'})
    ensure(not read.returncode or 'no crontab for' in read.stderr, 'Cannot read scheduled jobs')
    prior = read.stdout
    if begin in prior:
        ensure(prior.count(begin) == prior.count(end) == 1 and str(GAME / 'dune') in prior.split(begin)[1].split(end)[0],
               'A different fleet owns the schedule')
        left, right = prior.split(begin, 1)
        prior = left + right.split(end, 1)[1].removeprefix('\n')
    elif not enable:
        return
    if enable:
        ensure(not re.search(r'(ondemand/manager|map_recovery|scripts/fleet/manager)\.py', prior),
               'Review existing automation before enabling another manager')
        prior = prior.rstrip('\n') + '\n' + begin + '\n' + schedule() + '\n' + end + '\n'
    sp.run(['crontab','-'], input=prior, text=True, check=True)


def activate():
    require_owner()
    ensure(os.environ.get('DUNE_MANAGED_FLEET') == '41', 'Managed profile not selected')
    validate(os.environ)
    ensure(os.access(DASH, os.W_OK), 'Host manager needs write access to dashboard-data')
    ensure(shutil.which('crontab'), 'User cron is required')
    import manager as m
    maps = {r['id']:r['name'] for r in CATALOG}
    rows = m.farm(maps)
    ensure(set(rows) == set(maps) and {i for i,v in rows.items() if v[0]} == CORE and
           not any(v[3] for v in rows.values()), 'Wait for five ready core maps and zero users')
    ensure(m.broker(maps)[2] == set(maps), 'Travel listeners are incomplete')
    sp.run(['docker','compose','--profile','on-demand','up','--no-build','--no-start',
            '--no-recreate','--no-deps',*OPTIONAL], cwd=GAME,check=True)
    ensure(all(x[0] in ('created','exited') for x in m.containers().values()),'Optional map already active')
    ensure(all(owned(n) for n in m.NAMES.values()), 'Map owner mismatch')
    cron(True)
    (STATE/'manager/disabled').unlink(missing_ok=True)
    print('Fleet jobs scheduled. Allow one minute before running fleet audit.')


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest='action', required=True)
    for name in ('prepare', 'validate-args'):
        p = sub.add_parser(name)
        p.add_argument('--host-ip', required=True, type=ipaddress.IPv4Address)
        p.add_argument('--backup-dir', required=True)
    jobs = dict(manager=['manager'],health=['health'],catalog=['audit_catalog'],
                audit=['guard','--audit'],guard=['guard','--apply'],
                recovery=['map_recovery','--apply'],replicate=['remote'])
    for name in (*jobs, 'check','activate','deactivate','schedule'):
        sub.add_parser(name)
    sub.add_parser('maintenance').add_argument('command', nargs=argparse.REMAINDER)
    sub.add_parser('backup').add_argument('scope', choices=['db','daily','weekly','pre'])
    args = parser.parse_args()
    if args.action in ('prepare', 'validate-args'):
        ensure(not args.host_ip.is_unspecified and not args.host_ip.is_multicast and not args.host_ip.is_loopback,
               'Provide the LAN address')
        ensure(Path(args.backup_dir).expanduser().is_absolute(), 'Use an absolute backup path')
        if args.action == 'prepare':
            prepare(args)
    elif args.action == 'maintenance':
        from maintenance import run
        require_owner()
        raise SystemExit(run(STATE, args.command[1:] if args.command[:1] == ['--'] else args.command))
    elif args.action == 'check':
        validate(os.environ)
    elif args.action == 'activate':
        activate()
    elif args.action == 'deactivate':
        (STATE/'manager/disabled').touch()
        cron(False)
    elif args.action == 'schedule':
        print(schedule())
    else:
        require_owner()
        if (STATE/'manager/disabled').exists() and args.action in ('guard','recovery','manager'):
            return
        job = ['backup',getattr(args,'scope',None)] if args.action == 'backup' else jobs[args.action]
        os.execv(sys.executable, [sys.executable, '-B', str(HERE/(job[0]+'.py')), *job[1:]])


if __name__ == '__main__':
    main()
