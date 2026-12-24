#!/usr/bin/env bash
# Test the checked-in revision with cached images only. No application ports, live
# mounts, service restarts, user cron changes or login tokens.
set -euo pipefail
umask 077
repo=$(cd "$(dirname "$0")/../.." && pwd)
lab=$(mktemp -d)
cleanup() {
  if [[ -s "$lab/pg.cid" ]]; then
    docker rm -fv "$(cat "$lab/pg.cid")" >/dev/null
  fi
  rm -rf -- "$lab"
}
trap cleanup EXIT
mkdir "$lab/clean"
git -C "$repo" archive HEAD | tar -xf - -C "$lab/clean"
cd "$lab/clean"
build=${1:-2205802}
case "$build" in 2205802|2207598) ;; *) exit 2 ;; esac
sed -E "s/^DUNE_IMAGE_TAG=.*/DUNE_IMAGE_TAG=${build}-0-shipping/;s/^DEPLOYMENT_PROFILE=.*/DEPLOYMENT_PROFILE=standard/" .env.example > .env
./dune fleet prepare --host-ip 192.0.2.30 --backup-dir "$lab/backups"
./dune fleet check
./dune fleet schedule > "$lab/jobs"
test "$(wc -l < "$lab/jobs")" -eq 8
mkdir -p secrets data/server-saved
docker run -d --pull=never --network none --memory 1400m --cpus 1 \
  --tmpfs /var/lib/postgresql/data:rw,size=950m --cidfile "$lab/pg.cid" \
  -e POSTGRES_USER=dune -e POSTGRES_DB=dune -e POSTGRES_HOST_AUTH_METHOD=trust \
  "${FLEET_REGISTRY:-}funcom/self-hosting/igw-postgres:17.4-alpine-fc-13" >/dev/null
pg=$(cat "$lab/pg.cid")
for attempt in {1..45}; do
  docker exec "$pg" pg_isready -h 127.0.0.1 -U dune -d dune >/dev/null 2>&1 && break
  sleep 1
done
docker exec "$pg" pg_isready -h 127.0.0.1 -U dune -d dune
db_utils=${FLEET_REGISTRY:-}funcom/self-hosting/seabass-server-db-utils:${build}-0-shipping
for mode in 0 41 41; do
  docker run --rm --pull=never --network "container:$pg" --memory 768m --cpus 1 \
    -v "$PWD/scripts:/workspace/scripts:ro" -e DB_HOST=127.0.0.1 -e PYTHONPATH=/root/PSQL \
    -e "DUNE_MANAGED_FLEET=$mode" --entrypoint python3 "$db_utils" /workspace/scripts/bootstrap_db.py
done
cd scripts/fleet
python3 -B test_manager.py
python3 -B -m unittest test_guard test_recovery test_install
python3 -B - "$pg" <<'PY'
import pathlib, sqlite3, subprocess, sys
import backup
import manager as m

pg = sys.argv[1]
assert subprocess.check_output(['docker','inspect','-f','{{.HostConfig.NetworkMode}}',pg],text=True).strip() == 'none'
def isolated(*args):
    assert args[:2] == ('exec', 'dune-awakening-postgres-1')
    return subprocess.check_output(['docker','exec',pg,*args[2:]],text=True).strip()
m.run = isolated
rows = m.farm({r['id']:r['name'] for r in m.CATALOG})
assert len(rows)==41 and not any(row[0] for row in rows.values())
with sqlite3.connect(m.DASH/'dashboard.db') as db:
    db.execute('create table fixture(id integer)')
backup.pg = pg
backup.restore_test(backup.backup('daily'))
PY
docker run --rm -i --pull=never --network none --cpus .5 --memory 128m --read-only \
  --cap-drop ALL --security-opt no-new-privileges --entrypoint python3 "$db_utils" -B - < udp_lab.py
