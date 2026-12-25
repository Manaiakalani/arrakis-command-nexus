"""Pure observations for the fleet audit. No recovery or travel side effects."""
import datetime as dt

WAIT = 1800
VERIFY_SECONDS = 300


def full_mesh(data, core):
    if data['issues'] or not core:
        return False
    active = {i for i, row in data['maps'].items() if row['state'] != 'sleeping'}
    if not core <= active:
        return False
    for i in active:
        row = data['maps'][i]
        signal = data['signals'].get(i)
        if (not row['listener'] or row['state'] != 'ready' or signal is None
                or signal.get('fatal') or signal.get('overflow')
                or signal.get('index') or signal.get('quad1076')
                or row['incoming'] != len(active)-1 or row['outgoing'] != len(active)-1):
            return False
    return True


def monitor(data, starts, old, core):
    """Use process start timestamps, including watchdog and manual restarts."""
    now = data['time']
    prior = old.get('starts', {})
    current = {str(i): starts[i] for i in core}
    changed = sorted(i for i in core if str(i) in prior and prior[str(i)] != starts[i])
    contiguous = 0 < now - old.get('time', 0) <= 90
    warnings = {}
    signal = data['signals'].get(1, {})
    window = signal.get('peer_window', signal.get('transport', {}))
    waits = window.get('max_wait_s', {})
    if 1 not in changed:
        for peer in sorted(core - {1} - set(changed)):
            key = str(peer)
            last = old.get('warnings', {}).get(key)
            if 'routes' not in signal and last and 0 <= now - last['time'] < 600:
                warnings[key] = last
            elif (waits.get(key, 0) >= WAIT and not signal.get('fatal')
                  and not signal.get('overflow') and not signal.get('quad1076')):
                stamp = window.get('wait_times', {}).get(key, now)
                if not 0 <= now - stamp < 600:
                    continue
                if 'peer_window' in signal:
                    try:
                        boot = max(dt.datetime.fromisoformat(starts[i].replace('Z', '+00:00')).timestamp()
                                   for i in (1, peer))
                    except (KeyError, ValueError, TypeError, AttributeError):
                        continue
                    if stamp < boot:
                        continue
                warnings[key] = dict(time=stamp, seconds=waits[key])

    check = dict(old.get('verification', {}))
    if changed:
        check = dict(start=now, maps=changed, status='pending', streak=0)
    full = full_mesh(data, core)
    if check.get('status') in ('pending', 'unverified'):
        elapsed = now - check['start']
        prior_streak = check['streak'] if contiguous else 0
        check['streak'] = prior_streak + 1 if full and elapsed >= 0 else 0
        if check['streak'] >= 2:
            late = elapsed > VERIFY_SECONDS or check.get('missed', False)
            check.update(status='late_verified' if late else 'verified', end=now, missed=late)
        elif elapsed < 0 or elapsed >= VERIFY_SECONDS:
            check.update(status='unverified', missed=True)
    stalled = {}
    for i in core:
        routes = data['signals'].get(i, {}).get('routes', {})
        slow = sorted(int(k) for k, r in routes.items()
                      if k.isdigit() and int(k) in core - {i} and r['samples'] >= 3
                      and r['seconds'] >= 1500 and 0 <= now-r['at'] <= 60)
        if len(slow) >= 3:
            stalled[str(i)] = slow
    if check:
        active = {i for i, row in data['maps'].items() if row['state'] != 'sleeping'}
        expected = len(active) - 1
        def healthy(i):
            row = data['maps'].get(i, {})
            signal = data['signals'].get(i)
            return (core <= active and i in active and row.get('listener')
                    and row.get('state') == 'ready' and signal is not None
                    and not any(signal.get(k) for k in ('fatal', 'overflow', 'index', 'quad1076'))
                    and row.get('incoming') == row.get('outgoing') == expected)
        # Local evidence is separate from the conservative fleet verdict.
        check['target_links_ok'] = all(healthy(i) for i in check['maps'])
        check['affected'] = sorted(i for i in active | core if not healthy(i))
        targets = set(check['maps'])
        delayed = []
        for i in sorted(core):
            for k, r in data['signals'].get(i, {}).get('routes', {}).items():
                if (k.isdigit() and int(k) in core and (i in targets or int(k) in targets)
                        and check['start'] <= r['at'] <= now and now-r['at'] <= 60
                        and r['seconds'] >= 90):
                    delayed.append(f'{i}→{k}')
        observed = all(data['signals'].get(i, {}).get('native_ok') for i in core)
        check['delayed_routes'] = delayed
        check['peer_activity'] = 'delayed' if delayed else ('quiet' if observed else 'unknown')
        if 0 <= now - check['start'] <= 600:
            if delayed:
                check.setdefault('relapse', now)
            if not observed and any('native_ok' in v for v in data['signals'].values()):
                check['sample_gap'] = True
        elapsed = now - check['start']
        if not changed and elapsed <= 690 and (not contiguous or elapsed < 0):
            check['sample_gap'] = True
        if check.get('end') and 0 <= elapsed <= 600 and not full:
            check.setdefault('relapse', now)
        if 600 <= elapsed <= 690 and 'ten_minute' not in check:
            if check.get('sample_gap'):
                outcome = 'incomplete'
            elif check.get('relapse'):
                outcome = 'relapsed'
            elif check['status'] == 'verified' and full:
                outcome = 'sustained'
            else:
                outcome = 'late' if full and check.get('end') else 'unverified'
            check['ten_minute'] = outcome
            check['ten_minute_affected'] = check['affected']
        elif elapsed > 690 and 'ten_minute' not in check:
            check['ten_minute'] = 'incomplete'
    return dict(time=now, starts=current, warnings=warnings, verification=check, full=full, outbound=stalled)


def notices(state, now):
    if not 0 <= now - state.get('time', 0) <= 90:
        return {'Fleet advisory data stale'}
    out = set()
    for reporter, targets in state.get('outbound', {}).items():
        out.add(f"Partition {reporter} waiting 25+ minutes on peers " + ', '.join(map(str, targets)))
    check = state.get('verification', {})
    if check.get('delayed_routes'):
        out.add('Peer delays after restart ' + ', '.join(check['delayed_routes']))
    for peer, warning in state.get('warnings', {}).items():
        if 0 <= now - warning['time'] < 600:
            out.add(f'Hagga travel risk toward partition {peer}, peer wait reached 30 minutes')
    check = state.get('verification', {})
    if check.get('status') == 'unverified':
        out.add('Core link counts unverified five minutes after restart')
    return out


def display(state, now, network):
    """Add local dashboard text after external notification handling."""
    alerts = notices(state, now)
    check = state.get('verification', {})
    if check and 0 <= now - state['time'] <= 90:
        label = {'verified': 'verified', 'late_verified': 'verified late',
                 'pending': 'checking', 'unverified': 'unverified'}[check['status']]
        maps = ', '.join(map(str, check['maps']))
        network += f' · Last restart ({maps}), link counts {label}'
        network += f' · Restarted partition(s) {maps} peer warnings ' + check.get('peer_activity', 'unknown')
        if not state.get('full', False) and check.get('affected'):
            affected = ', '.join(map(str, check['affected']))
            network += f' · Current link issues ({affected})'
            if check.get('target_links_ok'):
                network += ' · Restarted map links healthy'
        if check.get('ten_minute'):
            network += ' · First 10 min ' + check['ten_minute']
    return alerts, network
