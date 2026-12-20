"""Pure observations for the fleet audit. No recovery or travel side effects."""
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
    waits = signal.get('transport', {}).get('max_wait_s', {})
    if 1 not in changed:
        for peer in sorted(core - {1} - set(changed)):
            key = str(peer)
            last = old.get('warnings', {}).get(key)
            if last and 0 <= now - last['time'] < 600:
                warnings[key] = last
            elif (waits.get(key, 0) >= WAIT and not signal.get('fatal')
                  and not signal.get('overflow') and not signal.get('quad1076')):
                warnings[key] = dict(time=now, seconds=waits[key])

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
    return dict(time=now, starts=current, warnings=warnings, verification=check, full=full)


def notices(state, now):
    if not 0 <= now - state.get('time', 0) <= 90:
        return {'Fleet advisory data stale'}
    out = set()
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
    return alerts, network
