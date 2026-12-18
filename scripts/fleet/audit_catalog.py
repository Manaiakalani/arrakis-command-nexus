"""Compare the installed full preset, level filenames and runtime registrations."""
import re, subprocess, json
from guard import m, names, ops, snapshot, save

def check():
    (d, _, _) = snapshot()
    sql = r"""SELECT DISTINCT m[1] FROM pg_proc p JOIN pg_namespace n ON p.pronamespace=n.oid,
      LATERAL regexp_matches(prosrc,'add_partition_unique\(''([^'']+)''','g') m
      WHERE proname='initialize_partitions_full_battlegroup' AND n.nspname='dune'"""
    preset = set(m.run('exec', 'dune-awakening-postgres-1', 'sh', '-c', 'exec psql -XAt -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d dune_sb_1_4_0_0 -c "$1"', 'sh', sql).splitlines())
    if not preset:
        raise ValueError('no preset')
    content = subprocess.check_output(['docker', 'exec', names[1], 'sh', '-c', 'cat /home/dune/server/DuneSandbox/Content/Paks/*.utoc'], timeout=60)
    assets = set((x.decode() for x in re.findall(b'([A-Za-z0-9_]+)\\.umap\\x00', content)))
    current = {row['map'] for row in d['maps'].values()}
    result = {'time': d['time'], 'fullPreset': len(preset), 'configured': len(current), 'absentFromDeployment': sorted(preset - current), 'missingLevelNames': sorted(preset - assets), 'customMaps': sorted(current - preset), 'runtimeIssues': d['issues'], 'maps': d['maps']}
    save(ops / 'catalog.json', result)
    print({k: v for (k, v) in result.items() if k != 'maps'})
if __name__ == '__main__':
    m.require_owner()
    check()
