# On-demand fleet for Linux

The optional profile targets the Linux server builds 2205802-0-shipping and 2207598-0-shipping, Docker Compose v2 with host networking and reset-tag support, Python 3.11+, a running user cron service, a private backup volume and the default dune-awakening project name. The default installer remains unchanged for ordinary profiles. Use a dedicated non-root Docker operator account with its own primary group. Access to Docker grants broad host privileges.

## Fleet selection

Fresh installs use the image tag loaded from the matching server package. Build 2205802 uses five core maps and 36 on demand. Build 2207598 adds Polar Cap (partition 38) as a sixth core map, leaving 35 on demand. The Director can report a missing server ID every minute while this dimension sleeps. Keeping it awake cleared those errors after registration in one deployment. Allow roughly 4 GiB more steady memory and extra startup headroom. Retain the same 41 port pairs.

The installer records the topology. Older installations without a saved choice retain five cores on upgrade. Avoid editing the flag independently of the generated overlays and manager. Use a fresh staging install and a tested backup for a topology change. Run `bash scripts/fleet/verify-clean.sh 2207598` on a disposable Linux Docker host with the matching database images cached. Set `FLEET_REGISTRY` to the local image prefix including the trailing slash if needed.

## Fresh installation

1. Obtain the matching Steam dedicated server package and complete the [base prerequisites](../README.md#prerequisites). Keep the Steam path absolute. Set the real LAN address and a private absolute backup directory outside the checkout. Use a host without a competing project, manager, cron deployment or port bindings. Reserve enough RAM for all core maps plus concurrent cold starts. The tested production layout has 64 GiB.
2. From a fresh checkout run the following, replacing both environment values with your own. The wizard loads the images, prepares the managed standard profile and initializes the database. Missing or different builds need a new review. The optional character-layout patch has its own [build-specific instructions](CHARACTER-LAYOUT.md) and stays off by default.

```bash
./dune init --on-demand --host-ip "$LAN_ADDRESS" --backup-dir "$PRIVATE_BACKUP_DIR"
./dune fleet check
./dune fleet schedule
```

3. Check the public address, authentication, TLS, dashboard access and firewall policy before admission. The game ports for this layout are UDP 7777–7810 and 7816–7822. Corresponding IGW ports are UDP 7888–7921 and 7927–7933. Review conflicts with other services. Setup makes no router changes. Keep RabbitMQ metrics private.
4. Start the core stack. Wait for all configured core maps and the dashboard to report ready. Activate with zero players and no other manager. Activation creates only missing optional containers, with no start, no recreation and no dependency restarts. It installs a marked block in the operator's crontab, preserving unrelated jobs. Allow one minute for initial snapshots.

```bash
./dune start
./dune fleet activate
./dune fleet audit
./dune init --check-fleet 41
./dune fleet catalog
```

5. Take initial backups and test one cold start at a time before opening admission. Use the dashboard to wake and drain an empty optional map. Verify actual client travel and return, then verify the empty timer. Never run an unrestricted Compose startup with the on-demand profile enabled.

## Existing worlds and rollback

Use a separate staging checkout and a restored database with no public admission. Preserve the running server, original environment, database and saves. Do not install this over a manually managed fleet. On a compatible offline standard checkout with the correct images, use `./dune fleet prepare --host-ip "$LAN_ADDRESS" --backup-dir "$PRIVATE_BACKUP_DIR"` instead of first-time setup. This writes the local overlays and environment only. The next database bootstrap extends compatible dimension-zero rows transactionally. It refuses conflicting assignments, blocked partitions and partial expansion with live farm servers. Do not force a different template through that check.

The generated .fleet directory includes private operational data and the pre-change environment. Keep it out of Git. To retire automation, run `./dune fleet deactivate`. This removes this checkout's marked jobs and requests manager shutdown. Wait for in-flight work to finish. This does not stop running containers, revert schema or remove saves. Prevent new logins and take a final backup before any coordinated switchover. Restore the matching database, saved state, build and configuration together. Do not overwrite newer player progress with a stale copy.

## Graceful sleep on build 2207598

The default stop path is unchanged. On Linux with private container PID namespaces, opt in one sleeping partition at a time. For example, enable Station 89 before its next start with the following commands.

```bash
mkdir -p config/graceful-sleep-2207598
touch config/graceful-sleep-2207598/19
```

Use an empty marker named after each desired partition ID from the [catalog](../scripts/fleet/catalog.json). The six core IDs (1, 2, 3, 4, 8 and 38) are excluded. Keep these markers out of version control and remove them before switching builds. Roll back by removing the relevant marker before the next launch. No container recreation is required when the project directory is bind-mounted.

The manager retains its idle and travel gates. Docker stop still controls restart policy. The wrapper forwards TERM to one matching game process using a Linux PID file descriptor and waits up to 52 seconds before standard cleanup. Manual stops also use this handler. Look for both `[sleep] direct TERM sent` and `[sleep] game exited`. Investigate fallback messages. Verify the remaining peers return to the expected count in both directions, then watch for late pings to the retired port and travel failures before enabling another group. An offline cycle cannot validate player travel.

## Backups and monitoring

See [fleet recovery](FLEET-RECOVERY.md) for host file selection, encrypted restore drills and replacement-host checks.

Use `./dune fleet backup db`, `./dune fleet backup daily`, `./dune fleet backup weekly` or `./dune fleet backup pre`. Local backups contain secrets and must stay private. Database dumps run every two hours with 24 retained. Daily snapshots keep 30, weekly archives keep eight and manual pre-update snapshots keep five. Times follow the cron host's timezone. The weekly and pre-update jobs include the configured Steam directory and exercise an isolated PostgreSQL restore. They require free space for the package and temporary restore. The service refuses changed backup devices. Revalidate storage after moving or remounting the backup target. Restore checks cover data integrity and partition counts. They do not start a public world.

The dashboard reports backup health, queue visibility, resource pressure and peer warnings. Logs and the bounded incident history live under .fleet/ops. The fatal crash helper rechecks the same container and log signature before a rate-limited restart. Preventive recovery only considers Hagga and Deep Desert. It requires repeated index loss after a reliable-channel overflow or sustained unready status, no online sessions, no pending travel, sleeping optional maps and ready peers. A missed ping alone never authorizes a restart. Touch .fleet/ops/guard.pause to pause prevention. Fatal recovery remains independent.

Discord requires both a private, enabled dashboard system webhook and the local .fleet/ops/discord.enabled marker. No credentials ship with this profile. For optional encrypted replication, use an operator-owned mode-0700 ~/.config/dune-fleet directory with a separate backup_ed25519 key, pinned known_hosts file and a high-entropy recovery.key passphrase file. Keep an independent offline copy of the recovery key. On a separate host use a dedicated account with an SSH key restricted by source, the restrict option and a forced command running scripts/fleet/receive.py. The receiver stores encrypted files under its home directory and prunes old copies after 14 days. It does not allow downloads. Use normal administrator access to recover a copy. Configure .fleet/ops/remote.json with one destination field containing the SSH account and host before activation. Take daily and weekly backups, run `./dune fleet replicate`, verify a restore and review the resulting schedule. GnuPG and SSH are required for replication only.

Unattended game upgrades are blocked. Take a pre-update snapshot and test each release separately before changing the build gate. Recheck the catalog, port pairs, schema, player compatibility, core readiness, guards and an optional map before promotion.

## Reproduce the isolated checks

Run `scripts/fleet/verify-clean.sh` as a non-root Docker user on a Linux test host with the matching PostgreSQL and database utility images already cached. This uses a temporary archive of the committed revision, example settings and an isolated network namespace. It validates Compose, the default bootstrap, two managed bootstraps, the manager's live schema query, an isolated backup restore, synthetic travel and restart safeguards, and a UDP loopback experiment. Activation and cron writes are mocked. No production credentials, external interfaces or game ports are used. Real gameplay, authenticated admission and off-machine key provisioning require separate testing.

The UDP test sends bursts of 512 messages. It independently varies reader pauses and delayed replies. On the validation host both 4 MiB and 16 MiB handled the test burst without loss. Holding replies for 120 milliseconds still delayed every reply with either buffer. This control demonstrates two different failure modes. It does not reproduce the game engine or establish a fix for its peer timeouts.

In the tested build 2205802 deployment, Survival, Overmap, Arrakeen, Harko Village and Deep Desert run continuously. The 36 optional containers use the on-demand Compose profile. An operator can wake a map, hold it for an hour or request sleep while everyone is offline. Automatic sleep follows 15 continuous eligible idle minutes. Pending travel, unresolved sessions and protected saves can delay shutdown. The dashboard excludes managed maps from bulk operations.

## Read-only setup check

Run from the project root with Python 3 and access to the manager snapshot.

```bash
./dune init --check-fleet 41
```

The command checks the requested total, unique partition and map identities, a snapshot under 30 seconds old, core readiness and managed travel listeners. Omit the number to accept other fleet sizes. A current snapshot cannot prove outside connectivity or character travel. Check the live database, queue consumers and actual client travel separately.

The host default is dashboard-data. If the host uses another directory, supply its path as DUNE_FLEET_DIR. The API container needs its own DUNE_FLEET_DIR pointing to the shared writable data mount, typically /workspace/data. The manager publishes fleet-status.json and fleet-health.json there and consumes fleet-request-{wake,hold,drain}-{partition} markers. Restrict write access to those processes. A missing or stale manager snapshot blocks managed controls.

First-time setup stops if it finds an existing fleet snapshot. If you are migrating, preserve the originals and use a separate staging directory. Avoid starting an entire optional profile. Create missing optional containers stopped, verify the manager and start only the required core services. Test each new destination separately. For the three most recent additions, verify both UDP paths and match the configured addresses before changing a firewall.

| Partition | Level | Game UDP | IGW UDP |
| --- | --- | ---: | ---: |
| 39 | CB_Overland_S_05 | 7820 | 7931 |
| 40 | DLC_Story_LostHarvest | 7821 | 7932 |
| 41 | SH_FallenLight | 7822 | 7933 |

## Investigating delayed peer replies

Run one service at a time. The parser emits aggregate JSON and discards raw log lines. The standalone report groups unknown identities together.

```bash
set -o pipefail
docker compose logs --no-color --since 30m survival_1 2>&1 | python3 scripts/peer_report.py
```

Use the same interval for each source. Compare missed acknowledgement counts, reported gaps, unanswered ping ages, stray replies, connection refusals and reliable channel overflows. The proximity count uses game timestamps within one second on the same source. It cannot identify which connection generated an acknowledgement gap or prove causation. A stray reply means the game did not match it to an outstanding request.

Check farm readiness and partition ownership, UDP receive counters and socket lifetimes alongside the report. Host-networked peers may use loopback even if the destination is the host LAN address. Do not change WAN forwarding based on internal ping warnings. Avoid restarting a map or disabling heartbeats solely because a ping is late. Capture repeated index loss and fatal errors separately. For a controlled comparison use an isolated copy with matching binaries and no public admission. Change one variable at a time, preserve the original timeout and rate settings for rollback, and test with normal travel as well as idle periods.

The health report counts self-ping warnings separately and lists delayed paths as reporting partition → peer partition. A path remains visible for ten minutes after a warning of at least 90 seconds. Unknown peers could not be matched to current ownership. With N ready maps, each can have N minus one distinct remote peers. A lower inbound or outbound count triggers an alert. Higher counts are reported separately because they may include self-connections or stale links. Counts alone cannot establish which peers are reachable. These diagnostics never trigger a restart.

A self-connection overflow warning requires matching non-placeholder remote and local IDs on a reliable queue overflow line. Counts represent log lines, so a single channel closure can produce multiple entries. Match the affected process's outbound UDP socket to its incoming connection records before attributing a failure to a self-connection. Do not block the host address or IGW port range. Legitimate neighboring maps may share that address.

### Investigating unexpected self-connections

In one Linux host-network deployment on build 2205802, five ready partitions shared one host. A newly restarted map had four incoming and four outgoing connections. Each other map reported five in each direction. All four had accepted connections from their own outbound UDP sockets. After another map rejoined, the restarted map also accepted a connection from itself and delayed replies returned.

One affected map logged a control-channel overflow at `NumOutRec 2047` with matching local and remote IDs. It disconnected and accepted its own connection again within a second. Readiness briefly recovered before a segmentation fault. The trace did not establish what caused the crash. Socket drop counters did not increase during the incident.

To investigate on an isolated test farm:

1. Record the ready partitions and both connection counts. Use the current process lifetime for each log sample.
2. Match each process's outbound UDP socket inode to its local port, then compare that port and address with incoming connection records. Confirm both endpoints belong to the same process before classifying a connection as local. Recheck after restarts because ports can be reused.
3. Compare an idle interval with a single map joining and leaving. Watch for changes in reported farm size, self-connections, delayed replies, reliable-channel overflows and readiness. Repeat on the candidate server build and verify player travel and saves.
4. Share only aggregate counts, relative timing and the server build. Keep raw logs, addresses, server and player identifiers, and environment files private.

A restart can temporarily clear symptoms. Neither a higher connection count nor a delayed ping alone warrants restarting a map.

### Vehicle warnings before crashes

For fatal events seen by the fleet guard, inspect the partition's `vehicle_context` in `partition-history.jsonl`. The guard reads ten extra seconds of timestamped container logs only after detecting a fatal signature. It records the time of the first fatal line, preceding vehicle hit warning count, ornithopter subset and milliseconds since the latest warning. A warning interleaved with the fatal line gets a separate flag. Null context means the lookup failed. A missing field can also mean an older sample or no fatal event. Counts describe log messages, not unique collisions. Timing is based on Docker receipt time, which can include buffering.

Compare a normal session on foot with use of a different vehicle before attributing a crash to a specific saved vehicle. Never infer causation from proximity alone. This diagnostic does not store raw identifiers or change recovery decisions.

### Detecting stale map readiness

For every running core map the audit also checks the last 250 log lines since the current container start. Paired fatal signatures override the Director's ready flag in the fleet audit. A log read failure is a separate warning. For Hagga and Deep Desert only, the guard can retry one confirmed crash between watchdog runs only when there are no online sessions, pending trips, wake requests or unrelated audit issues. It rechecks the snapshot, container identity and ownership under the shared recovery lock. The watchdog still enforces its unchanged-log check and restart limits. Its independent minute schedule remains active.

The per-interval fields `audio_world_mismatch`, `character_layout_warnings` and `joins` count matching log messages. Compare neighboring intervals when a crash falls near a polling boundary. These counters alone never authorize a restart.

### Hagga travel warning and recovery verification

The fleet guard records an advisory in `.fleet/ops/fleet-audit.json`. The health job reads it for local dashboard warnings only. These observations have no role in restart selection, cooldowns or travel routing.

A Hagga wait of at least 1,800 seconds for a known remote core peer raises a warning for ten minutes. It records the triggering peer numbers and suppresses repeat notices during that window. Warnings are tracked independently by peer. Restarting either endpoint resets that route's warning. A sample with a fatal error or an overflow does not start a prediction. Treat the notice as a reason to check the route. Its expiration alone cannot confirm recovery.

A change to a core container start timestamp begins verification. The first observation establishes a baseline. The guard requires two consecutive clean observations within five minutes of detecting the change. All active maps must be ready, listening and have exactly one incoming and one outgoing connection per other active map. The audit must be free of issues, partition index errors, fatal signals and channel overflows. A gap over 90 seconds resets the streak. A further restart starts a new check. The last outcome appears in `advisory.verification` and the rolling partition history. A missed deadline leaves an unverified outcome and raises a warning until two clean readings establish late recovery. The result covers link counts only. Travel warnings remain independent.

Connection counts cannot prove that travel succeeds or that all endpoints are distinct. Inspect peer warnings as well. The advisory never locks a route or requests a restart.

## Core keepalive pilot

The pilot is disabled by default. On Linux build 2205802, an empty file named `config/enable-core-keepalive-2205802` opts the five standard game/IGW port pairs into a 25 ms IGW keepalive at next process start. For a fresh six-core fleet on 2207598 use only `config/enable-core-keepalive-2207598`. This includes Polar Cap on 7818/7929. Markers are operator-selected. The launcher preserves an existing keepalive override. Optional maps and client networking stay unchanged. Remove the marker before upgrading or changing port assignments.

In a four-hour idle comparison, 25 ms and 33 ms held all links. The default lost links and 40 ms had a fatal partition error. The 25 ms setting also passed a separate two-hour trial. It roughly doubled early inter-map traffic. No player transfers were tested. This is experimental.

Back up and restore-test the world first. During an empty maintenance window, pause admission and verify fresh occupancy and travel data. Coordinate recovery automation. Stop all configured core maps gracefully. Create the marker and start the existing Hagga and Deep Desert containers first. Wait 150 seconds, start Overmap, then Arrakeen and Harko at ten-second intervals. Start Polar Cap last on six-core fleets. Staggering eliminated observed startup drops in the trial. Preserve container identities when using per-container network rules.

Check each new boot for the keepalive argument without exposing other arguments. Verify listeners, readiness, one link each way per other ready map and no rising UDP drops at five and ten minutes. The dashboard now distinguishes a recovered target from other affected maps and tracks the first ten minutes for relapse. Monitoring cannot confirm successful travel. Reopen for a controlled round trip through Overmap and monitor for delayed failures.

To revert, drain the farm again, remove the marker and repeat the staged restart. Confirm the pilot flag is absent and all maps recover. No database migration is required.

## Six-map host guard

Optional for the standard six-core host-network layout on Linux with systemd, Docker systemd cgroups v2 and nftables. This root service reads Docker metadata. Review the files before installation. Reserve nftables tables named dune_up_7888 through dune_up_7892 and dune_up_7929 exclusively for it. Each output rule matches one container cgroup sending to its own local IGW destination on loopback. It does not repair missed remote acknowledgements.

With all six maps running and empty, set LAN_ADDRESS to the host IPv4 address used by the game. Check the address and ensure the service and table names are unused. The preflight validates all six containers and dry-runs the rules.

```bash
sudo install -o root -g root -m 0755 scripts/fleet/self_guard.py /usr/local/sbin/dune-self-guard
sudo env DUNE_GUARD_IP="$LAN_ADDRESS" /usr/bin/python3 -I -B /usr/local/sbin/dune-self-guard check
```

Continue only after a successful preflight.

```bash
printf 'DUNE_GUARD_IP=%s\n' "$LAN_ADDRESS" | sudo tee /etc/dune-self-guard.env >/dev/null
sudo install -o root -g root -m 0644 scripts/fleet/dune-self-guard.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now dune-self-guard
sudo env DUNE_GUARD_IP="$LAN_ADDRESS" /usr/bin/python3 -I -B /usr/local/sbin/dune-self-guard test
```

Check the timestamp and six verified ports in `/run/dune-self-guard.json` after starts and reboots. To roll back, disable and stop the unit, then delete only its six dedicated tables with `sudo nft delete table ip dune_up_PORT`, substituting each port. Stopping the watcher alone leaves rules in place.

## Interpreting delayed replies

A full peer count can coexist with long unanswered pings. The dashboard retains delayed paths for ten minutes to cover gaps between log batches. A historical warning can persist after recovery. Confirm fresh timestamps, current peer identities, queue processing and application readiness before allowing travel. The warning alone never restarts a map. Check occupancy and travel again before every manual recovery. Recheck the remaining paths after each affected endpoint recovers. A controlled player round trip is still necessary to validate travel.

### Peer event timestamps

The guard and dashboard use UTC timestamps embedded in the game log for ping, stray pong and missed-ACK messages. They merge the last 2 MiB of the current map log with Docker output. Duplicate records can differ by a millisecond between sinks. The dashboard window covers the prior ten minutes, including during quiet periods. Old batches cannot make a warning current again. The audit keeps per-interval counts and a separate Hagga lookback for buffered reports. Warnings from before an endpoint's current boot cannot create a new long-wait advisory.

Check the clock statistics in the local health JSON for Docker lag in seconds, late batches, incomplete timestamp evidence and missing native logs. Rotation, very busy logs or a delayed write can leave gaps. An empty window does not prove delivery. A quiet map avoids the ten-minute inactivity warning only with recent manager and audit data, matching ready state and peer counts, and at least two fresh Director reports for the active owner. The monitor discards message bodies. Keep the host clock synchronized and game log timestamps in UTC.

These changes affect observations only. The existing crash checks, restart limits and offline gates remain in force. Test with both supported fleet layouts before rollout.

### Peer warning freshness and recovery

The dashboard separates the latest native warning (valid for 60 seconds) from the maximum wait over ten minutes. A stale maximum, an unresolved identity and a Docker-only record cannot authorize ping-based recovery. A growing route requires at least three distinct increasing native observations approximately 30 seconds apart. The wait must rise in step with elapsed time. A reset or a gap breaks the streak.

The existing two-reporter, 30-minute threshold and persistence window still apply. After the recovery safety delay, the guard reopens the native logs for qualifying reporters. At least two must still show a growing wait to the target spanning at least 295 seconds, with a latest sample no older than 40 seconds and a wait of at least 2,090 seconds. Missing evidence fails closed. Independent missing-link, crash and occupancy safeguards remain in effect.

Three growing waits of at least 25 minutes from one core map to distinct core peers produce a local advisory only. This does not authorize restarting the reporter. After a restart the dashboard reports link counts and warning activity separately. Quiet means no recent qualifying delay in the available logs. It does not prove successful travel. Delays involving a restarted map affect the ten-minute assessment even when all link counts remain full.

When another core restarts, overlapping checks keep independent deadlines for previously restarted maps. Fleet warnings also cover routes outside the latest restart. Link counts alone cannot establish successful travel.

A change between missing links, growing waits and combined evidence resets the preventive timer. The final queue check requires zero depth for all listener queues and every observed delivery queue. Delivery queues may be absent even when a core is ready. A stale observation or new wake request during bookkeeping cancels recovery and conservatively retains the cooldown.

### Coordinating updates with recovery

Managed deployments reject generic CLI and dashboard updates. This includes older deployments identified by dashboard-data/fleet-status.json. For a separately reviewed foreground maintenance command, run `./dune fleet maintenance -- /absolute/path/to/reviewed-command` from the installed project. The wrapper holds the same exclusive file lock as preventive and crash recovery. It exits immediately when the lock is busy and propagates the command exit status. For a custom fleet state location, use `python3 -B scripts/fleet/maintenance.py --state /path/to/state -- /absolute/path/to/reviewed-command` with the existing parent of recovery/lock.

This wrapper coordinates cooperating processes only. It does not check occupancy, suspend on-demand starts, install releases or make arbitrary commands safe. Verify offline status, pending travel, backups and the release plan independently. Do not run detached jobs inside the wrapper. A competing recovery is deferred until a subsequent scheduled check.

### Automatic restart occupancy checks

The crash watchdog and preventive recovery job use the same read-only restart check. A deleted character may keep an online flag after character replacement. The guard excludes that flag only when the record is at least 15 minutes old, the creation and removal timestamps align, exactly one offline active successor exists on the account, all three actors are detached and there is no remaining server assignment, travel return, reconnect or avatar activity for that character. The original records and the on-demand manager's saved-location holds are preserved.

The fleet audit reports raw_online, online and restart_status. A nonzero value, including the unknown sentinel -1, prevents restart. A clear observation is only one prerequisite. The guard requires two minutes of continuous clear observations, the latest no more than 35 seconds old, then checks again before restart. It looks for active characters, farm connections, transfer actors, five minutes of recent login, movement or travel evidence, reconnect grace, wake requests and queue depth including unacknowledged deliveries. Missing telemetry or contradictory counts prevent recovery. Log rotation, an incomplete audit after startup or an unavailable manager can delay recovery.

On a potential restart, both paths recheck broker queues, manager counts, active map logs and wake requests after the occupancy query. The follow-up broker and map checks must finish within one second. The guard re-reads the observation history before proceeding. A missing or empty active log, duplicate listener readings, newly stale data or fresh activity blocks the restart. These additional reads run only during restart eligibility checks.

This is a point-in-time check. It cannot atomically exclude an incoming connection between the final observation and Docker accepting a restart. It does not lock out new players, authorize manual restarts, change the game's own behavior or alter the manager's rules for sleeping maps. Never clear a held session by editing the player database.
