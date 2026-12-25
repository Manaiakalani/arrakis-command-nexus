# AGENTS.md — Arrakis Command Nexus

## Stack
- Self-hosted Dune Awakening dedicated server via Docker Compose (PostgreSQL, RabbitMQ, Funcom battlegroup services, game shards) managed by the `./dune` CLI.
- Dashboard backend: FastAPI + uvicorn, SQLAlchemy async, SQLite dashboard DB, Python 3.15 slim image (`dashboard/backend`).
- Dashboard frontend: Next.js 16 + React 19 + TypeScript 6 + Tailwind 4 (`dashboard/frontend`, Node 26 in CI/image).

## Commands
Backend (`dashboard/backend`):
- Install: `pip install -r requirements.txt`.
- Check: `python -m py_compile main.py`, `python -m unittest discover -s tests`, `pip-audit -r requirements.txt`.

Frontend (`dashboard/frontend`):
- Install: `npm ci`.
- Typecheck: `npm run typecheck` (`tsc --noEmit`).
- Lint: `npm run lint` (`eslint .`; `lint:fix` exists).
- Build: `npm run build` (runs typecheck then `next build`).
- Dev/start: `npm run dev`, `npm run start`.
- E2E: `npm run test` (`playwright test`; `test:headed`, `test:visual` also exist).

Root / CI invariants:
- `bash scripts/assert-net-rate-flags.sh`
- `bash scripts/sanitize-check.sh` (use `--staged` before commits; `--history` for past commits)
- `bash -n scripts/setup.sh`, `python3 scripts/test_fleet_ops.py`, and fleet tests under `scripts/fleet` (see `.github/workflows/ci.yml`).
- `npm audit --omit=dev --audit-level=high --prefix dashboard/frontend`.

## Deploy / operate
- Server stack: `./dune init` (writes `.env`), `./dune start|stop|restart|status|logs`, `./dune update` (refresh Funcom images), `./dune self-update`, `./dune backup|restore`, `./dune preflight|doctor`.
- `make` mirrors common flows (`start` runs preflight then compose up -d; `build-dashboard`; `smoke`).
- Dashboard defaults to `127.0.0.1:18080` (`DUNE_ADMIN_HOST_PORT`). Compose overlays select profiles: `basic`, `standard-lean`, `standard`, `full` (and hostnet/cpupin variants).
- No hosted deployment target; deployment is self-hosted Docker Compose on the operator's host.

## Architecture / pitfalls
- CI guards auth wiring: `src/proxy.ts` (Next 16 proxy, not `middleware.ts`) and `src/app/api/events/stream/route.ts` must validate sessions via `auth/session-check` and fail closed; `src/lib/server-api.ts` must forward the session cookie. Do not regress these checks.
- Backend image runs from `/app` with repo mounted read-only at `/workspace/compose` (version read from `/workspace/compose/VERSION`); path-depth bugs pass CI's source checkout but fail in the image. Do not register blanket `LookupError`/`KeyError` exception handlers.
- Roles: `DUNE_ADMIN_TOKEN` is a machine/operator credential; dashboard sign-in roles come from the DB, never request headers. Clearing `admin_users` in `dashboard-data` DB falls back to token-only mode.
- `next.config.js` must only allow `unsafe-eval` in development and must not set static HSTS (applied in `proxy.ts` for HTTPS only).
- Add changes under `## [Unreleased]` in `CHANGELOG.md`.

## Env / secrets
- Configure via `.env` (written by `./dune init`, documented in `docs/CONFIGURATION.md` and `.env.example`). `secrets/` is gitignored.
- `DUNE_DASHBOARD_SECURE_COOKIES=false` for plain HTTP on 127.0.0.1; set `true` behind TLS. `TRUSTED_PROXY_CIDRS` controls `X-Forwarded-For` trust.
- Never commit `.env*` (except `.env.example`), `secrets/`, keys/certs, `*.dump`, `.sanitize-patterns.local`, `restore-*.sh`.

## Generated / ignored
- `dashboard/frontend/{node_modules,.next,out,test-results,playwright-report,e2e-results}`, `*.tsbuildinfo`, `__pycache__`, `dashboard/backend/*.db`, `/backups/`, `data/`, `volumes/`, `steam/`, `docker-compose.cpupin.yml`, `.fleet/`.
