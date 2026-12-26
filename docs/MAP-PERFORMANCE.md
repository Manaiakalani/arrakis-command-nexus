# Map performance

## Inter-server settings

The shipping server 2201293 reads the inter-server socket settings from Dreamworld. The player driver still reads Engine. An isolated Overmap boot with a disposable database requested 1 MiB receive and send buffers under Engine and 16 MiB receive / 4 MiB send under Dreamworld. Linux reported 32 MiB and 8 MiB respectively for the listening sockets. Outgoing clients can still report a 500000 rate and 1 MiB buffers. A server receive setting does not measure outgoing throughput.

After a rolling deployment, inspect the socket queue lines immediately preceding the IGW listener startup. Count missed pings, queue overflows and disconnects for at least two ten-minute periods. A longer timeout alone can mask a dead peer. Check travel and peer responses with real clients. Never publish raw launch lines or state messages.

## Optional Linux host integration

The example units target a standard-lean host with four host-network maps, a 155H with 22 logical CPUs and an existing CPU pinning service. They are excluded from automatic installation. Confirm topology, user, project path, IGW ports and network mode first. The repository's generic CPU detection remains available for other hosts.

* Install scripts/map_performance.py as root-owned /usr/local/lib/dune-map-performance.py. Replace @OWNER@ in scripts/dune-performance.service with the host project owner and group. Install the resulting unit under /etc/systemd/system. The collector requires ss, tcpdump and timeout. Its output directory dashboard-data must be group writable and mapped into the API at /workspace/data. Enable dune-performance.service after daemon-reload. Disable it and remove map-performance.json to stop sampling.
* Without root, `scripts/dune-performance-container.sh` builds and runs the same sampler in a host-networked container with `NET_RAW`, `SYS_PTRACE` and `DAC_READ_SEARCH` (mounted read-only project, writable `dashboard-data`, `/sys` read-only). It uses `DUNE_PROJECT_DIR` (default `~/dune-server-docker`), `DUNE_PERF_IMAGE` and `DUNE_PERF_CONTAINER`.
* The sampler uses Linux scheduler counters for the Survival process, host UDP errors and package thermal counters. It collects timestamps and port numbers from local inter-map traffic on the loopback device. Sends within 5 ms count as one burst. The default first destination port is 7888, overridable via SURVIVAL_IGW_PORT. Up to 360 ten-second windows are retained. A restart clears history. File rotation, capture boundaries and buffered logs can shift or omit events. Missing traffic is reported as unavailable. Packet cadence is a proxy and cannot establish player RTT, exact frame duration or garbage collection duration.
* System → Performance shows this history. For a player test, record movement, vehicle travel and map transfers across several five-minute cleanup cycles. Compare with CPU wait, throttle counts and the time of each long gap. WAN, LAN and router-reflected routes need independent client timings. Do not replace a public advertisement with a private IP for a mixed audience.
* scripts/host-lean/reconcile.sh is installed as /usr/local/sbin/dune-lean alongside the corresponding service and timer under /etc/systemd/system. The timer checks affinity every 30 seconds without restarting maps or brokers. During the first 210 seconds of Survival startup it limits the host Intel P-state maximum to 80% if previously at 100%. It restores its own limit afterward. The existing cpu-performance unit runs idle.sh via ExecStartPost from /usr/local/sbin/dune-lean-idle to allow background cores to downclock. To revert, disable the timer, restore any outstanding limit indicated by /run/dune-lean-boost, remove the ExecStartPost drop-in and reapply the original CPU policy.
* Raw vendor logs remain sensitive. Restrict Logs directories to the server account and exclude them from shared archives. Dashboard redaction cannot change Docker logs or previously copied output.

## Live warnings on standard-lean and six-core fleets

System → Performance shows the most recent sampler state. By default the collector monitors the six-core 2207598 host-network layout: the configured Survival port plus offsets 0 (Survival, `survival_1`), 1 (Overmap, `overmap`), 2 (Deep Desert, `deep_desert_1`), 3 (Arrakeen, `arrakeen`), 4 (Harko Village, `harko_village`) and 41 (Polar Cap, `extra_38`). Map names are the `data/server-saved` log directory names so events, identities and alerts line up. Maps that have neither a listener nor a log directory on the host are ignored, so the same collector also works on four-map hosts. Override the offsets with `DUNE_MAP_PORTS="0:survival_1,1:overmap,3:arrakeen,4:harko_village"` when needed. Process correlation IDs stay in memory and are read from every globbed map log — not only the active event maps — and are mapped to local map names. Repeated unanswered pings show the last duration reported by the game once it reaches 90 seconds; a ping naming a peer whose correlation ID has not been seen is reported with the peer label `unresolved` instead of being dropped. The warning expires after 75 seconds without a new entry, or when the matching session changes. A self connection can also report a warning.

A missing listener or unchanged main-thread CPU counter for 30 seconds produces a separate alert. Fatal shutdown messages stay visible until the process identity changes. CPU activity alone cannot prove game progress. Check director readiness and current logs before intervention. No alerts automatically restart a server. Stale samples suppress current alerts. The collector checks new log data every ten seconds and may miss a warning during log rotation or heavy output. Run the sampler tests from the repository root with `python3 -m unittest scripts.test_map_performance`.

Three consecutive ten-second samples below 12 return bursts per second flag a slower connection. The source is the initiating map and the destination is the responding listener. Each window needs at least eight seconds of observed traffic. Silence or a changed port can reset the rate warning. A ping warning for the same connection takes precedence. These thresholds reflect the observed 20 Hz social hubs on this host. A temporary dip can recover on its own.

### Return sizes and travel diagnostics

The latest local sample includes up to 128 entries in `return_bytes`. Each entry contains the initiating map, the responding map, datagram count and mean estimated IPv4 size in bytes. This uses the UDP length from the existing header-only observation plus 28 bytes for standard headers. Older history rows omit these fields. The data stays in the sampler file.

The experimental `size_watch` list flags a route after a 38–40 byte baseline followed by two consecutive 65–69 byte means. One mixed transition sample is allowed. Each window requires at least 100 packets. An identity change resets the corresponding history. Validate against engine ping warnings and actual travel. These ranges came from idle observations and may not generalize to active travel. The diagnostic never authorizes a restart.

### Optional observation-only panel for six core maps

The separate observer runs on a Linux host with the six default core offsets above, the existing host-network sampler container, a local fleet audit and the shipping game database. It uses the operator's existing Docker access. It makes no changes to the game, queues, recovery controls or notification settings. It runs a second header-only capture. The main sampler continues to own map-performance.json.

From the project root, set FLEET_AUDIT to the path of the guard's fleet-audit.json. Run once to verify the integration, then omit --once for continuous collection. Use a private operator-owned directory for the lock. Run a single instance.

```sh
python3 -B scripts/peer_observer.py --once --audit "$FLEET_AUDIT" --output dashboard-data/peer-observer.json
flock -n "$HOME/.peer-observer.lock" python3 -B scripts/peer_observer.py --audit "$FLEET_AUDIT" --output dashboard-data/peer-observer.json
```

For automatic startup, run the second command from the project root with a supervisor or a per-minute user cron entry and absolute paths. To stop, remove the scheduled entry and create dashboard-data/peer-observer.disabled. The loop exits after the current sample. Remove the marker to resume. The optional files peer-observer.json and peer-observer.history.json can be removed once stopped. The history contains the most recent 360 route samples in this run. Keep dashboard-data private.

System → Performance shows route direction, packet count, mean IPv4 length, sustained shifts and the latest available recovery checks. The observer expires after 35 seconds and the fleet check after 65 seconds. The display requires fresh main sampler data. A missing sample can mean a changing process, a short capture or a quiet path. A verified link count or a normal packet size does not verify an authenticated transfer.

The connected count uses live farm rows in active_server_ids. The active character count uses the player_state view. Deleted characters can retain an Online flag in encrypted_player_state after a replacement. The panel reports these records separately and the dashboard player list excludes deleted characters. The guard still considers unresolved records. Never edit player data or override a restart hold based on these counts. During travel compare pending requests, source departure and destination joins independently. A new login timestamp alone does not establish a successful transfer.

### Fleet operations

For a managed Linux installation, run the additional observer as the project owner. It does not need Docker access. It reads the local socket table, fleet audit, map and manager logs, recovery journal and hosting token expiry. Its only output is the atomic dashboard-data/operations-observer.json file. Use one instance per deployment.

```sh
flock -n "$PWD/.fleet/ops/operations.lock" python3 -B scripts/operations_observer.py \
  --project "$PWD" --state "$PWD/.fleet" --audit "$PWD/.fleet/ops/fleet-audit.json"
```

A supervisor or per-minute cron job can run this command with absolute paths. For a nonstandard layout set --state to the directory containing recovery and pass --manager to locate the manager event log. To stop, disable the job and create dashboard-data/operations-observer.disabled. Remove the marker before resuming. Keep the snapshot to preserve history.

- Receive queues show bytes and the change in dropped packets over roughly ten seconds per ready IPv4 listener. Replacement, ambiguity, missing counters or long sample gaps reset the comparison. A nonempty queue can be normal.
- The timeline retains 120 observations of demand, pending queues, readiness, departures, joins and failures. Pending age starts at first observation. Queue clearance can mean cancellation. Short transitions between polls can be missed. No identifiers are saved and events are not matched to specific players.
- The latest 64 core recovery checks survive observer restarts. They show time to link verification, any available ten-minute result and a cause when a watchdog event was seen near the restart. Unknown causes include manual restarts. Monitoring gaps can leave checks incomplete.
- A single local notice changes at 30 and 7 days and at expiry. It reads only the reported expiration from the standard token file or local FLS_SECRET value. This is an unverified scheduling hint. Opaque or malformed values show unavailable. It never tests, renews or sends the token.
- The panel requires data no older than 35 seconds and an audit no older than 65 seconds. The observer never initiates a restart or modifies player state.
