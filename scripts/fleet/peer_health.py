"""Keep delayed routes visible between infrequent server log flushes."""
WINDOW = 600
SUSTAINED = 1800  # unanswered-ping seconds that indicate a wedged live peer
HOLDOFF = 300     # the condition must persist this long before alarming


def retain(previous, now):
    return {path: seen for path, seen in previous.items() if 0 <= now - seen < WINDOW}


def notice(paths, short, extra, expected, resolved):
    if not paths:
        return ''
    suffix = ' despite full link counts' if resolved and expected and not short and not extra else ''
    return 'Unanswered peer ping ≥90s observed in last 10 min' + suffix


def sustained(waits, live, prior, now):
    """Alarm on live-peer ping waits that persist between samples.

    Full link counts no longer hide these: a wedged responder can keep its
    sockets while ignoring pings for hours. Keep the text stable so
    notification diffs fire once per incident, not on every growing wait."""
    current, out = {}, set()
    for local, peers in waits.items():
        for peer, wait in peers.items():
            if peer not in live or peer == str(local) or wait < SUSTAINED:
                continue
            key = f'{local}->{peer}'
            current[key] = prior.get(key, now)
            if now - current[key] >= HOLDOFF:
                out.add(f'Partition {peer} has not answered pings from partition {local}'
                        f' for over {SUSTAINED // 60} minutes')
    return out, current
