"""Extend a compatible standard world within the bootstrap transaction."""
import json
from pathlib import Path


def extend(cur, definition):
    catalog = json.loads(Path(__file__).with_name('catalog.json').read_text())
    expected = {item['id']: item['name'] for item in catalog}
    if set(expected) != set(range(1, 42)) or len(set(expected.values())) != 41:
        raise ValueError('invalid map catalog')
    cur.execute('LOCK TABLE world_partition IN SHARE ROW EXCLUSIVE MODE NOWAIT')
    cur.execute('SELECT partition_id,map,dimension_index,blocked FROM world_partition')
    rows = cur.fetchall()
    if any(expected.get(i) != name or dimension != 0 or blocked is not False
           for i, name, dimension, blocked in rows):
        raise ValueError('existing world differs from the fleet template')
    missing = set(expected) - {row[0] for row in rows}
    if not missing:
        return
    cur.execute('SELECT EXISTS(SELECT FROM farm_state WHERE alive)')
    if cur.fetchone()[0]:
        raise ValueError('stop game maps before extending the world')
    for i in sorted(missing):
        cur.execute('INSERT INTO world_partition (partition_id,map,partition_definition,dimension_index,blocked) '
                    'VALUES (%s,%s,%s::jsonb,0,false)', (i, expected[i], definition))
    cur.execute("SELECT setval('world_partition_partition_id_seq', "
                "GREATEST((SELECT last_value FROM world_partition_partition_id_seq),41))")
