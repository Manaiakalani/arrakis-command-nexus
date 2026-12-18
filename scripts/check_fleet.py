"""Read-only preflight for an existing on-demand dashboard bridge."""
import json
import sys
import time
from pathlib import Path


def check(data, now, expected=None):
    if not 0 <= now - data['updated'] < 30:
        raise ValueError('manager snapshot expired')
    rows = list(data['maps'].values())
    ids = {r['partition'] for r in rows}
    names = {r['map'] for r in rows}
    if expected is not None and len(rows) != expected:
        raise ValueError('unexpected fleet size')
    if len(rows) != len(names) or len(rows) != len(ids):
        raise ValueError('duplicate partitions or levels')
    core = [r for r in rows if r['managed'] is False]
    managed = [r for r in rows if r['managed'] is True]
    if not core or not managed or len(rows) != len(core) + len(managed):
        raise ValueError('invalid core or managed inventory')
    if any(r['state'] != 'ready' for r in core):
        raise ValueError('core map unready')
    if any(r.get('queue') is not True for r in managed):
        raise ValueError('missing travel listeners')
    return len(rows), len(core), len(managed), sum(r['state'] == 'sleeping' for r in managed)


if __name__ == '__main__':
    try:
        inventory = json.loads((Path(sys.argv[1]) / 'fleet-status.json').read_text())
        result = check(inventory, time.time(), int(sys.argv[2]) if len(sys.argv) > 2 else None)
    except (OSError, KeyError, ValueError, IndexError, TypeError, AttributeError):
        sys.exit('Fleet preflight failed. Check snapshot freshness, map identities, core readiness and listeners.')
    print('%d maps, %d core ready, %d managed listeners, %d sleeping' % result)
