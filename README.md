<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/logo.svg" />
    <img src="docs/assets/logo-light.svg" alt="Arrakis Command Nexus logo" width="96" />
  </picture>
  <h1>Arrakis Command Nexus</h1>
  <p><strong>Run your own Dune Awakening server, with a dashboard to match.</strong></p>
  <p>
    <a href="https://github.com/Manaiakalani/arrakis-command-nexus/releases"><img src="https://img.shields.io/github/v/release/Manaiakalani/arrakis-command-nexus" alt="Latest release" /></a>
    <a href="https://github.com/Manaiakalani/arrakis-command-nexus/actions/workflows/ci.yml"><img src="https://github.com/Manaiakalani/arrakis-command-nexus/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
    <a href="LICENSE"><img src="https://img.shields.io/github/license/Manaiakalani/arrakis-command-nexus" alt="License: MIT" /></a>
  </p>
  <p>
    <a href="#quick-start">Quick start</a> &middot;
    <a href="#key-features">Features</a> &middot;
    <a href="#architecture">Architecture</a> &middot;
    <a href="#documentation">Documentation</a> &middot;
    <a href="#common-cli-commands">CLI commands</a> &middot;
    <a href="#contributing">Contributing</a> &middot;
    <a href="llms.txt">llms.txt</a>
  </p>
  <img src="docs/assets/hero.png" alt="Arrakis Command Nexus screenshot" width="800" />
</div>

Self-host a Dune Awakening dedicated server with Docker Compose and a companion operations dashboard.

```bash
steamcmd +login anonymous +app_update 4754530 validate +quit
git clone https://github.com/Manaiakalani/arrakis-command-nexus.git
cd arrakis-command-nexus
./dune init
./dune start
```

This project packages PostgreSQL, RabbitMQ, battlegroup services, helper scripts, and a browser-based control plane so you can launch a private or community server without manually wiring every dependency. In the in-game server browser, self-hosted worlds appear under the **Experimental** tab. See [Quick Start](./docs/QUICKSTART.md) for the full Linux and WSL2 walkthrough.

## Dashboard Preview

<p align="center">
  <img src="docs/screenshots/map-orchestration.png" alt="Map Orchestration" width="49%">
  <img src="docs/screenshots/system-telemetry.png" alt="System Telemetry" width="49%">
</p>

## Why This Project?

Funcom's official self-hosting flow involves several services, credentials, and map processes. This repository turns that into a repeatable Docker Compose deployment with:

- **One-command setup and startup** through the `dune` CLI
- **Automatic database bootstrap and partition repair** for smoother restarts
- **Companion dashboard** for admins who want more than raw container logs
- **Profile-based scaling** for basic, standard, and full battlegroups
- **Backup, restore, and update workflows** built around self-hosted operations

## Key Features

### Docker Compose Server Management
- **Docker Compose-first deployment** for the complete Dune Awakening self-hosted stack
- **Profile-based battlegroups** for basic, standard, and full server layouts
- **`dune` CLI tooling** for setup, startup, shutdown, updates, backups, restores, and diagnostics
- **Map management** to start, stop, restart, and back up individual map shards
- **Automatic crash recovery** with health checks, watchdog logic, and partition repair
- **WSL2 support** for Windows hosts running Docker Desktop with Linux containers

### Arrakis Command Nexus Dashboard
- **Companion web dashboard** for browser-based administration and visibility
- **Mobile-friendly** with WCAG-compliant tap targets, responsive layout, iOS safe-area support, and a slide-in nav drawer for phones
- **Player tracking** with online roster, session timers, and kick controls
- **Player connection history** with recent join/leave events, exports, and a dedicated Players history tab
- **Map management views** with shard status, uptime, telemetry, and orchestration shortcuts
- **Live log streaming** with search, filtering, and download support
- **Hagga Basin map management tools** including player map overlays, heatmaps, and click-to-teleport (works for offline characters)
- **Game tweaks** for sandworm behavior, NPC difficulty, mining rates, loot drops, day/night cycle, crafting costs, and hydration
- **Configuration editing** with dropdown selections, drift detection, and human-readable labels
- **Item spawn catalog** generated from the live `dune.items` snapshot (329 verified templates on the reference world), covering weapons, armor sets, stillsuits, vehicle parts and kits, ammo, fuel, consumables, crafting components, resources, schematics, emotes, cosmetics and quest items. Default quantities stay within observed stack sizes, oversized requests are split safely, and unverified template IDs are rejected unless explicitly overridden
- **Backup and restore workflows** with scheduled backups, retention policies, and recovery operations
- **Scheduled announcements** for recurring or one-time in-game messages
- **Scheduled server restarts** with automatic pre-restart warnings and backup-before-restart
- **Audit trail** for tracking all admin actions, player logins/logouts, config changes, and grants
- **Discord webhooks** with 7 event channels: server-start/stop/crash, player-join/leave, update-available, and `system` (covering scheduled restarts, backup completion/failure, watchdog resource alerts, and admin actions like grants/teleports/kicks/bans)
- **Public status page** for shareable read-only server health
- **Toast notifications** for real-time feedback across all dashboard pages
- **Light and dark mode** with warm sandy light theme and deep dark theme
- **In-game announcements, moderation controls, economy monitoring, and character tools** for live operations

### Security and Operations

<details>
<summary><strong>Show security and operations features</strong></summary>

- **Local-only admin defaults** unless you intentionally expose the dashboard
- **Interactive sign-in** with per-account passwords, optional authenticator-app MFA, session timeouts and an IP allowlist  -  see [Dashboard sign-in](#dashboard-sign-in) below
- **Three roles**  -  viewer (read only), editor (configuration, announcements, players, characters) and operator (service lifecycle, updates, backups, credentials, user management)
- **Token-based authentication** for scripts, health checks and server-side rendering
- **Secret file support** for sensitive credentials and tokens
- **Container allowlisting and response redaction** for safer automation
- **Scheduled backups** with configurable retention windows
- **Inventory conflict detection** (`bash scripts/inventory-conflicts.sh [--repair]`)  -  finds duplicate `(inventory_id, position_index)` rows in `dune.items` (the silicon-style ghost bug) and relocates duplicates to free slots. Safe to run on a live server.
- **Repo sanitization check** (`bash scripts/sanitize-check.sh`) blocks accidental commits of private keys, provider tokens (GitHub, AWS, Google, Slack, npm, OpenAI), JWTs, real Discord webhook URLs, connection strings with inline passwords, and your battlegroup's unique name. Run with `--staged` as a pre-commit hook, or `--history` to audit every past commit. Deployment-specific values  -  your hostname, SSH user, public IP  -  belong in an untracked `.sanitize-patterns.local` (one extended-regex per line): this repository is public, so a pattern committed here to catch your hostname would publish that hostname.
- **Security posture audit** (`bash scripts/security-audit.sh`) checks the deployment rather than the repo  -  leaked tokens in source, whether `.env` is tracked, dashboard/PostgreSQL/RabbitMQ bind addresses, and Docker socket permissions.
- **Automated dependency updates** via [`.github/dependabot.yml`](./.github/dependabot.yml), covering npm, pip, GitHub Actions, and the pinned Docker base images. CI additionally gates every PR on `pip-audit` and `npm audit --audit-level=high`.
- **No-hardcoded-host configuration**  -  SSH host hints in the dashboard are driven by `DUNE_SSH_USER`, `DUNE_SSH_HOST`, `DUNE_SERVER_DIR` env vars (placeholders by default), so a fresh public clone never leaks the operator's hostname or username.

</details>

### Dashboard sign-in

A fresh install runs in **token-only mode**: the dashboard attaches `DUNE_ADMIN_TOKEN` for you, and anyone who can reach the page has full operator access. That is fine on a private LAN, and upgrading never changes it, so an upgrade cannot lock you out of your own server.

To turn on real sign-in, open the dashboard and go to `/login`. The first visit offers a one-time setup form; creating that first account switches the whole dashboard over:

- Browsers must present a session cookie. Roles are read from the database, never from a request header.
- The `Settings > Security` controls (session timeout, require MFA, IP allowlist) start being enforced.
- `DUNE_ADMIN_READ_AUTH=false` is ignored, since honouring it would silently undo the login requirement.
- `DUNE_ADMIN_TOKEN` keeps working for `smoke-test.sh`, `shutdown-host.sh`, `update.sh` and server-side rendering. Treat it as a machine credential: anything holding it is an operator.

Two settings are worth knowing about:

| Variable | Why it matters |
| --- | --- |
| `DUNE_DASHBOARD_SECURE_COOKIES` | Leave `false` for the default plain-HTTP deployment on `127.0.0.1` - a `Secure` cookie would never be sent and sign-in would silently fail. Set `true` when you terminate TLS in front of the dashboard. |
| `TRUSTED_PROXY_CIDRS` | Client IPs come from `X-Forwarded-For`. With the default private ranges, anything that can reach the dashboard can also choose its own value, so treat the IP allowlist as a convenience rather than a boundary until you narrow this to a reverse proxy that *overwrites* the header. |

**Locked out?** Stop the stack and clear the accounts to fall back to token-only mode:

```bash
sqlite3 data/dashboard.db "DELETE FROM admin_users;"
```

## Taking a break

Use this when the world should sit still for days or weeks. On the System page, **Back up and power off** warns anyone online, stops the game, writes a local backup while Postgres is still up, then asks the host to copy that save offsite and power off. The machine stays on if either copy fails. Docker volumes are not deleted, `SURVIVAL_RESET_SEED` is not changed, and the game is not updated.

Install the helper once, as root, with the path to your own offsite script:

```bash
sudo DUNE_OFFSITE_BACKUP=/usr/local/sbin/dune-offsite-backup.sh ./scripts/install-taking-a-break.sh
```

`DUNE_OFFSITE_BACKUP` must be an executable absolute path. The script should copy the world while Postgres is still running and exit 0 only when that copy succeeded. The installer writes the path into the systemd unit on that host. It is not stored in this repository.

| Variable | Default | Purpose |
| --- | --- | --- |
| `DUNE_BREAK_UNIT` | `dune-taking-a-break` | systemd unit name |
| `DUNE_BREAK_RUN` | `/run/dune-taking-a-break` | tmpfs directory for the in-flight request |

Turning the machine on later starts the same world when `dune-stack.service` is enabled (`sudo ./dune install-service`). Moving the hardware still uses `./dune shutdown-host --confirm`, which stops the stack and leaves the host running for you to power off.

## Deployment Profiles

| Profile | Best for | Typical maps | Recommended RAM |
| --- | --- | --- | --- |
| `basic` | Small private groups | Overmap + Survival | ~20 GB |
| `standard-lean` | Smaller private servers | Survival, Overmap, Arrakeen and Harko Village | 16 GiB minimum |
| `standard` | Most community servers | 9 maps: adds Deep Desert, social hubs, and story shards | ~30-40 GB |
| `full` | Large always-on communities | Expanded Survival, Deep Desert, and story capacity | ~40 GB+ |

See [docs/PROFILES.md](./docs/PROFILES.md) for the exact shard layouts.

### Optional 41-map fleet

Fresh Linux fleets on build 2207598 keep Polar Cap online with the other five core maps and wake 35 destinations on demand. Build 2205802 keeps its five-core, 36-on-demand layout. Existing fleets retain their saved layout. The opt-in installer connects the Maps dashboard, automated backups, monitoring and guarded recovery. Allow 15 eligible idle minutes for automatic sleep. Read the [fleet installation and rollback guide](docs/ON-DEMAND.md) before using a fresh checkout.

```bash
./dune init --on-demand --host-ip "$LAN_ADDRESS" --backup-dir "$PRIVATE_BACKUP_DIR"
```

See the [six-map host guard](docs/ON-DEMAND.md#six-map-host-guard) and the [optional core keepalive pilot](docs/ON-DEMAND.md#core-keepalive-pilot) for idle peer loss, staged startup and rollback.

For an existing installation, `./dune init --check-fleet 41` reads the manager snapshot without changing settings. The [isolated validation script](scripts/fleet/verify-clean.sh) checks a clean installation using cached database images and synthetic inputs.

## Configuration

Everything is configured through environment variables in `.env`, written by
`./dune init` and documented in full in
[docs/CONFIGURATION.md](./docs/CONFIGURATION.md) (see also
[`.env.example`](./.env.example)). The ones you will touch most often:

| Variable | Default | Purpose |
| --- | --- | --- |
| `WORLD_NAME` / `WORLD_UNIQUE_NAME` | — | In-game server name and unique instance ID |
| `DEPLOYMENT_PROFILE` | `basic` | Battlegroup layout: `basic`, `standard-lean`, `standard`, or `full` |
| `DUNE_ADMIN_HOST_PORT` | `18080` | Host port for the dashboard |
| `DUNE_ADMIN_TOKEN` | placeholder set by `./dune init` | Machine credential for scripts, health checks, and server-side rendering |
| `DUNE_ADMIN_BIND_ADDRESS` | `127.0.0.1` | Dashboard bind address; keep local unless exposing intentionally |
| `DUNE_DASHBOARD_SECURE_COOKIES` | `false` | Set `true` when TLS terminates in front of the dashboard |
| `DUNE_SSH_USER` / `DUNE_SSH_HOST` / `DUNE_SERVER_DIR` | empty | Host hints shown in the dashboard; never hardcoded in the repo |
| `DISCORD_WEBHOOK_URL` | unset | Discord webhook URL for server/player/update notifications (see `DISCORD_NOTIFY_*` toggles) |

## Prerequisites

| Requirement | Details |
| --- | --- |
| **OS** | Linux or Windows 10/11 with WSL2 |
| **Docker** | Docker Engine or Docker Desktop with Docker Compose v2 |
| **CPU** | AVX2 support required |
| **RAM** | 20-40+ GB depending on deployment profile |
| **Storage** | 50+ GB for images, saves, database, and backups |
| **Network** | Public IP, DNS, or router port forwarding for external players |

## Quick Start

```bash
# 1. Download Funcom's dedicated server files (anonymous login works, no game ownership needed)
steamcmd +login anonymous +app_update 4754530 validate +quit

# 2. Clone and configure
git clone https://github.com/Manaiakalani/arrakis-command-nexus.git
cd arrakis-command-nexus
./dune init

# 3. Start the battlegroup
./dune start
```

On Windows, download the Linux package from `cmd` instead of the `steamcmd` line above:

```bat
scripts\download-dedicated-server.bat
```

That batch file passes `+@sSteamCmdForcePlatformType linux`. Without it, Windows SteamCMD fetches Funcom's Hyper-V edition (a `.vhdx` and a launcher) instead of the Docker tarballs. Copy the folder to Linux or WSL2, then run `./dune` there. Day-to-day server commands do not run from PowerShell.

Typical dashboard endpoints after setup:

- `http://your-server-ip:18080`
- `https://dashboard.your-domain.com`

See [Quick Start](./docs/QUICKSTART.md) for the full Linux and WSL2 walkthrough.

> ⚠️ **Read the [Common Gotchas](./docs/TROUBLESHOOTING.md#common-gotchas-recommended-settings) section before going live.** Funcom's sample `director.ini` ships with a few defaults (most notably `AllowGroupTravel=false`) that produce surprising behaviour on a self-hosted setup  -  e.g. parties dissolving on every reconnect.

## Architecture

```mermaid
flowchart TB
    subgraph dashboard["Arrakis Command Nexus"]
        FE["Next.js Frontend\n:18080"]
        API["FastAPI Dashboard API"]
    end

    FE --> API

    subgraph infra["Infrastructure"]
        PG["PostgreSQL\nworld state"]
        RMQ_G["RabbitMQ\ngame bus"]
        RMQ_A["RabbitMQ\nadmin bus"]
        DSP["Docker Socket\nProxy"]
        SHIM["RMQ Auth Shim"]
        DBINIT["DB Init\n(one-shot)"]
    end

    API --> PG
    API --> RMQ_A
    API --> DSP
    SHIM --> PG
    DBINIT --> PG

    subgraph battlegroup["Battlegroup Services"]
        GW["Gateway"]
        DIR["Director"]
        TR["Text Router"]
        PR["Partition Repair"]
    end

    GW --> PG
    GW --> RMQ_G
    DIR --> RMQ_A
    TR --> RMQ_G

    subgraph shards["Game Shards"]
        OV["Overmap"]
        SV["Survival"]
    end

    DSP -.->|orchestrate| shards
    shards --> PG
    shards --> RMQ_G
```

## Tech Stack

| Layer | Technology |
| --- | --- |
| Server orchestration | Docker Compose profiles, `dune` Bash CLI |
| Game services | PostgreSQL, RabbitMQ, Funcom battlegroup/map containers |
| Dashboard frontend | Next.js 16, React 19 |
| Dashboard API | Python 3, FastAPI, Uvicorn, SQLAlchemy (asyncpg/aiosqlite) |
| Operations | systemd units, scheduled backups, Discord webhooks, watchdog/health checks |
| Testing | `unittest`, Playwright, ESLint, `pip-audit`, `npm audit` |

## Documentation

<details>
<summary><strong>Show all 16 guides</strong></summary>

| Guide | Description |
| --- | --- |
| [Quick Start](./docs/QUICKSTART.md) | First deployment on Linux or WSL2 |
| [Configuration](./docs/CONFIGURATION.md) | Environment variables, dashboard settings, and config files |
| [Config Keys](./docs/CONFIG_KEYS.md) | Reference for gameplay, engine, and director tuning keys |
| [Design System](./docs/DESIGN.md) | Dashboard design tokens, components, and patterns |
| [Profiles](./docs/PROFILES.md) | Compare basic, standard, and full battlegroups |
| [Map Management](./docs/MAP_MANAGEMENT.md) | Per-map RAM/port reference and start/stop commands |
| [Networking](./docs/NETWORKING.md) | Ports, firewall planning, and NAT hairpin guidance |
| [Troubleshooting](./docs/TROUBLESHOOTING.md) | Common startup, networking, dashboard, and WSL2 issues |
| [Operations](./docs/OPERATIONS.md) | Day-to-day dashboard operations, announcements, backups, and restores |
| [Monitoring](./docs/MONITORING.md) | Watchdog alerts, resource thresholds, and crash forensics |
| [Deployment Notes](./docs/DEPLOYMENT_NOTES.md) | Intel hybrid CPUs, host networking caveats, RAM pressure, and systemd |
| [VM Deployment](./vm/README.md) | Run as a standalone VM (Hyper-V, VirtualBox, Proxmox) |
| [Deep Desert Knobs](./docs/DEEP_DESERT_KNOBS.md) | Focused Deep Desert tuning reference |
| [Resource Respawn Knobs](./docs/RESOURCE_RESPAWN_KNOBS.md) | Resource pacing and respawn-related settings |
| [Security Policy](./SECURITY.md) | Hardening checklist and responsible disclosure |
| [Cloudflare Tunnel](./docs/CLOUDFLARE_TUNNEL.md) | Expose the dashboard over the internet without port forwarding |

</details>

## Common CLI Commands

```bash
./dune init        # Interactive setup wizard
./dune start       # Start the full stack
./dune stop        # Stop services
./dune restart     # Restart services
./dune status      # Show container health
./dune dashboard   # Print (and open) the companion dashboard URL
./dune logs        # Tail service logs
./dune backup      # Create a backup snapshot
./dune restore     # Restore from a backup snapshot
./dune update      # Refresh server images
./dune preflight   # Run pre-start validation
./dune doctor      # Diagnose the host environment
```

### Host Optimization

<details>
<summary><strong>Show host tuning commands and tips</strong></summary>

On a multi-map host, in-game rubberbanding is almost always a host-networking or scheduling problem rather than a game bug.

```bash
# Apply Linux kernel tuning (sysctl, THP, Docker daemon)
sudo ./scripts/host-tuning.sh

# Add swap for low-memory hosts
sudo ./scripts/host-tuning.sh --swap 8

# Pin player-facing map servers to dedicated CPU cores (anti-rubberband)
sudo ./scripts/cpu-pin.sh --install

# Optional: generate a host-specific compose overlay (do not commit it)
./scripts/generate-cpupin.sh

# Collect diagnostic snapshot for support
./scripts/collect-snapshot.sh
```

**Key Optimizations for Server Admins:**

- **CPU Performance Mode**: For consistent tick rates, set your CPU frequency governor to `performance`. You can also limit C-states (e.g., `intel_idle.max_cstate=1` in GRUB) to prevent the kernel from parking cores during brief idle periods, which causes micro-stutters when waking up.
- **Intel Hybrid CPU (P-core/E-core)**: If you use a 12th-16th gen Intel or Ultra series CPU, game threads might be scheduled onto E-cores, cratering performance. `./scripts/cpu-pin.sh` auto-detects topology and prefers P-cores; `./scripts/generate-cpupin.sh` can write a machine-local `docker-compose.cpupin.yml`.
- **NIC Tuning**: For high player counts, increase your Network Interface Card ring buffers (`ethtool -G eth0 rx 4096 tx 4096`). Enabling busy polling (`sysctl net.core.busy_poll=50`) and checking GRO/GSO settings can also reduce UDP packet drop.
- **Scheduled Restart Port Wait**: If you use host networking (`DUNE_HOSTNET_OVERLAY=docker-compose.hostnet-lean.yml`), set `PORT_AVAILABILITY_WAIT_SECONDS=30` in your `.env`. Host networking can suffer from port binding races on restart; this delay ensures the old process fully releases the UDP port before the new one binds.

To start the stack automatically on boot, run `sudo ./dune install-service`.
[`scripts/dune-stack.service`](./scripts/dune-stack.service) remains a manual
template for packagers.

</details>

## Who Is This For?

- Players who want a private Dune Awakening Docker server at home
- Communities running a persistent self-hosted battlegroup
- Admins who want a Docker Compose workflow plus a polished dashboard
- Operators who need backups, Discord alerts, player visibility, and public status sharing

## Resources

- [Funcom Self-Hosting Docs](https://duneawakening.com/self-hosted-servers/) - Official self-hosting reference

## Contributing

### Local setup

```bash
git clone https://github.com/Manaiakalani/arrakis-command-nexus.git
cd arrakis-command-nexus

# Backend
cd dashboard/backend
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt

# Frontend
cd ../frontend
npm ci
```

### Running tests

<details>
<summary><strong>Show the test commands</strong></summary>

These are the same checks CI runs (the workflow also builds both Docker images and runs Playwright against a read-only fixture):

```bash
# Frontend: typecheck, production build, lint
cd dashboard/frontend
npx tsc --noEmit
npm run build
npx eslint .

# Backend: compile check and unit tests
cd ../backend
python -m py_compile main.py
python -m unittest discover -s tests

# Dependency vulnerability gates
pip-audit -r requirements.txt
npm audit --omit=dev --audit-level=high --prefix ../frontend

# Secret scan (add --history to audit past commits)
cd ../.. && bash scripts/sanitize-check.sh

# Net-rate flags (Igw MaxClientRate=0 + player 100000; CI also runs this)
bash scripts/assert-net-rate-flags.sh

# Playwright e2e (requires a running dashboard)
cd dashboard/frontend && npx playwright test
```

</details>

### Pull request checklist

1. Fork the repo and branch from `main` (`feature/your-change` or `fix/your-fix`).
2. Run `./dune doctor` to verify your local environment.
3. Confirm `npm run build`, `python -m py_compile main.py`, and `python -m unittest discover -s tests` pass.
4. Run `bash scripts/sanitize-check.sh --staged` so no credential or internal hostname rides along, and `bash scripts/assert-net-rate-flags.sh` so S2S/player rate flags were not dropped.
5. Add a changelog entry under `## [Unreleased]` in `CHANGELOG.md`.
6. Open a PR with a clear summary of what changed and why.

## License

This project is licensed under the MIT License. See [LICENSE](./LICENSE) for details.

Not affiliated with or endorsed by Funcom. Dune Awakening is a game by
[Funcom](https://www.funcom.com); see the
[official self-hosting docs](https://duneawakening.com/self-hosted-servers/) for
the supported path.
