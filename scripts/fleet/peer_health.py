"""Keep delayed routes visible between infrequent server log flushes."""
WINDOW = 600


def retain(previous, now):
    return {path: seen for path, seen in previous.items() if 0 <= now - seen < WINDOW}


def notice(paths, short, extra, expected, resolved):
    if not paths:
        return ''
    suffix = ' despite full link counts' if resolved and expected and not short and not extra else ''
    return 'Unanswered peer ping ≥90s observed in last 10 min' + suffix
