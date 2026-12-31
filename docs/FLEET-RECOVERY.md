# Managed fleet disaster recovery

## Choose what to protect

Use the backup directory configured by [fleet setup](ON-DEMAND.md). Treat every local archive as sensitive. Keep the recovery key, trusted SSH host information and secure copies of the receiver receipts in independent protected storage. Verify access from a replacement host. The encrypted archive cannot recover its own key.

| Scope | Contents | Local retention |
| --- | --- | --- |
| db | PostgreSQL dump | 24 sets |
| daily | Database, dashboard SQLite, fleet configuration, scripts, saves, generated schedule and optional host files | 30 sets |
| weekly | Daily contents plus Steam distribution and Docker image inventory | 8 sets |
| pre | Same coverage as weekly, before maintenance | 5 sets |

Optional encrypted replication sends daily and weekly sets. The database-only and pre-update sets stay local. An image inventory does not contain image layers. Keep the matching distribution and dashboard build sources available.

To include host customizations, create a private `.fleet/ops/host-files.json` as the operator. Supply an array of absolute paths to existing files. For example, on a host using the optional guard:

```json
[
  "/usr/local/sbin/dune-self-guard",
  "/etc/systemd/system/dune-self-guard.service",
  "/etc/dune-self-guard.env"
]
```

Add your receive-buffer sysctl file and any separate observer modules if installed. Keep the list itself with your recovery instructions. Never include the recovery key. Use up to 64 nonempty regular files of at most 1 MiB each. Symlinks, duplicate paths and missing entries fail the backup. Without a list, host collection stays disabled.

Run `./dune fleet backup daily` and `./dune fleet backup weekly`. Check for `host.tgz` in both manifests. The Maps dashboard reports the age of each backup, host coverage, replication and separate local and remote database restore times. A remote checksum check does not test decryption.

## Test a remote restore

Use the trusted backup operator account to retrieve the encrypted object corresponding to the latest daily or weekly receipt. The restricted replication account only accepts writes and checks. Do not broaden its permissions. Transfer ciphertext to a private scratch location and keep the key on the trusted restore host. Run from the managed project as its owner with matching images available.

```bash
python3 -B scripts/fleet/verify_remote.py daily < "$ENCRYPTED_DAILY"
python3 -B scripts/fleet/verify_remote.py weekly < "$ENCRYPTED_WEEKLY"
```

The command requires the configured remote settings, recovery key and current sender receipt. It takes the backup lock, verifies the ciphertext, decrypts in private scratch space, checks the manifest and SQLite integrity, and restores PostgreSQL in a temporary network-disabled container. It records success separately from the scheduled local restore. Allow three times the encrypted file size plus 25 GiB free. A rotated receipt requires retrieving the new matching object. Remove your input copy after verification. This drill does not start game servers.

## Rebuild and cut over

1. Fence the failed host before enabling a replacement identity. Preserve the original sets. Select matching images and database versions. Verify encrypted checksums against trusted receipts and require successful authenticated decryption.
2. Inspect paths and types before extracting to an empty private staging directory. Reject traversal, escaping links and devices. Verify every inner checksum. Inspect host files separately and review paths, addresses, ownership and permissions before installing them. Never extract an archive directly over the running host.
3. Restore the project configuration, saves and dashboard database while the stack is stopped. Review volume paths, device identity, generated overlays, firewall, broker configuration and cron. Reinstall the guard and receive settings if used. Provision deployment-specific secrets independently where necessary.
4. Restore the world into an empty matching PostgreSQL database with the game owner using `pg_restore --no-owner --no-acl --exit-on-error`. Skip first-install seeding. Verify 41 partitions, expected player-state counts, valid indexes and SQLite integrity. Investigate stale runtime registrations before admitting players. Preserve character and inventory records.
5. Test first with isolated networks, fresh volumes, no published ports, no production identity, no external notifications and automation disabled. Verify the brokers, game services, dashboard, all core links and sleeping listeners. Exercise a wake and graceful sleep. Check for lingering peers after shutdown.
6. Verify Director registration, login, travel and return with an authorized test identity and licensed client before admitting players. Check schedules and new backup receipts. If a cutover fails, fence the replacement first and reconcile new saves before restoring service on the old host. Never downgrade a migrated database in place.
