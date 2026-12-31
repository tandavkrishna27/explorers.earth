# Release and recovery runbook

**There is no image rollback below the migration floor, and migrations are forward-only.** Once production's database has applied a migration, an image that bundles an older chain is refused (`deploy/host/explorers-deploy.sh` stage: "refusing an older image"), and there are no down-migrations. Recovery is therefore always forward: restore a backup, let the migration gate apply the chain forward, then ship a fix. The pre-deploy backup the deploy takes before anything migrates is what makes a bad migration survivable.

Mechanism: [`tunes/deployment/platform-backup.mjs`](../../tunes/deployment/platform-backup.mjs) (host), [`scripts/platform-restore-drill.ts`](../../scripts/platform-restore-drill.ts) (owner's machine), [`scripts/platform-recovery-gate.ts`](../../scripts/platform-recovery-gate.ts) (deploy gate), contract [`tunes/shared/platformRecoveryContract.ts`](../../tunes/shared/platformRecoveryContract.ts). Design and findings: [the plan](../superpowers/plans/2026-10-18-backup-restore-recovery.md). Evidence: [milestone 3](evidence/milestone-3.md).

## Which operation

| Incident | Do this | Not this |
|---|---|---|
| Bad application code, schema unchanged | **Redeploy the previous commit** through `explorers.yml` with its digest. Allowed only if its bundled migration head is not older than the database's | Restoring data |
| Bad migration | **Forward fix**: a new migration that repairs the schema. Restore only if the migration corrupted data | An older image (refused) or a down-migration (none exist) |
| Data loss or corruption | **Data restore** (below), then forward-fix whatever caused it | Editing rows by hand on production |
| Host loss | **Rebuild** (below) | Re-running a first deploy over an empty database - that is "start fresh", and it discards everything |

## What a backup holds

One run writes, under `s3://<media bucket>/prod/backups/<UTC start>-<reason>-<run8>/`:

- `archive.tar.age` - encrypted to the owner's public age key. Members: `database/dump.pgc` (custom-format `pg_dump` **with owners and ACLs**), `database/globals.sql` (roles, no password hashes), `host/configuration.tar` (`/opt/explorers/production.env`, `production.compose.yml`, the two database secret files, with mode and numeric owner), `media/inventory.jsonl` (every `ready` media object: key, size, SHA-256).
- `media/<account>/<id>` - a server-side copy of every inventoried object's bytes.
- `manifest.json` - unencrypted; no secrets. Row counts for every table and the media inventory were read inside the same snapshot `pg_dump` used, so they describe exactly the dump.
- `prod/backups/LATEST.json` points at the newest manifest. On the host, `/opt/explorers/backup-last-success.json` records the last success and `/opt/explorers/backup-failures/` records failed runs (`complete: false`, never a restore candidate).

The application cannot read, write or delete any of it: `assertObjectKey` admits only `<env>/<uuid>/<uuid>`, and backup keys have more segments.

Schedule: daily at 02:17 UTC (`tunes/deployment/platform-backup.cron`, `--prune`), and before every deploy. Retention: scheduled 14 days, pre-deploy 30 days, one per month for 12 months, the newest always kept. A prune the credential is not allowed to perform is reported as the named gate `BACKUP_DELETE_PERMISSION_UNAVAILABLE` and never fails the backup.

## Private operations data from 0072 onward

The host installs `admin-schema.mjs` alongside `platform-backup.mjs`. The original public journal and public counts stay unchanged. The `privateSchema` section uses `ops/v1`, the reviewed private catalog SHA-256 and qualified counts from the dump snapshot. At 0074 it covers 18 tables. Keep counts, role names and hashes inside the recovery system. No payloads or key material belong in a manifest or receipt.

Use an operator-controlled file outside the checkout, the host configuration and the backup for admin recovery keys. Set `EXPLORERS_ADMIN_RECOVERY_KEYS_FILE` to its absolute path **on the drill machine**. Use a regular file owned by the operator, private to that user (0400 or 0600 on Unix). Its JSON object has three fields.

| Field | Value |
|---|---|
| `environment` | `production` for a `prod` archive, `test` for a `local` archive |
| `encryption` | Object keyed by positive decimal key version, each value a distinct 32-byte AES key encoded in 64 lowercase hex digits |
| `pins` | Separate map of HMAC keys in the same format, indexed by `admin_grants.pin_key_version` |

Retain the historical versions needed by each retained backup. A blank install needs no keys. The drill authenticates every encrypted value, including preview payloads and verifiers, before discarding expired authority. Missing, swapped or invalid keys block admission. Never copy the key file into the restored database, image or receipt.

The [recovery reader](../../scripts/platform-private-recovery.ts) expects AES-256-GCM. Each value starts with a four-byte big-endian unsigned key version, a unique 12-byte nonce and a 16-byte tag, followed by ciphertext. Authenticate UTF-8 `ops/v1:<environment>:<table>.<column>:<row UUID>:<decimal version>` without the schema prefix on the table. Use the primary key, including `ticket_id` for contacts. Check the founder email pin using HMAC-SHA256 over UTF-8 `ops/v1:<environment>:verified_email:` followed by the exact decrypted address bytes. Confirm this format with the writer and rehearse rotation before any real private data is accepted.

## The monthly drill (owner's machine)

The deploy gate refuses a drill receipt older than **30 days** (`DRILL_FRESHNESS_MS`), or one proven at a different migration head than the database being deployed over. Put a monthly reminder in your calendar; when the gate says `DRILL_STALE` or `DRILL_MARKER_MISMATCH`, this is the fix.

1. Have Docker Desktop running and `docker pull postgres:15-alpine` done.
2. Download the newest production `manifest.json` (from `prod/backups/LATEST.json`) to a folder of your choice.
3. Run, with your own AWS credentials in the environment (`AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION`) and `EXPLORERS_BACKUP_S3_BUCKET` set to the media bucket:

   ```bash
   npm run platform:restore-drill -- --manifest <manifest.json> --identity <your age identity file> --receipt <TEMP>/platform-restore-drill-<8+ letters> --keep-archive
   ```

   The receipt directory must not exist yet and must sit directly in the system temp directory. `--keep-archive` leaves an off-provider copy of the encrypted backup next to the receipt.
4. A passing drill exits 0 and writes `receipt.json` with `result: "passed"`. Copy it to `docs/replatform/evidence/recovery-receipt.json`, update `docs/replatform/evidence/milestone-3.md` with the run, and merge it.

For R2, read `prod/backups/LATEST.json` from the dedicated backup bucket. Set
`EXPLORERS_BACKUP_S3_BUCKET` to that bucket, `EXPLORERS_BACKUP_S3_ENDPOINT` to
the R2 account HTTPS origin, and `AWS_REGION` to `auto`. The existing
`AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` input names carry the operator's
read-only R2 credentials. An archive taken during the storage cutover can still
contain the previous live storage configuration. The download uses the operator's
configured endpoint.

To rehearse without production, `npm run platform:recovery-fixture -- up` builds a production-shaped local source and prints the exact backup and drill commands; `-- down` removes it.

For a candidate at 0074, drill the **current** backup marker through the new migrations before deploying. The receipt retains the source marker and adds the resulting private marker, fingerprint, environment, key verification, role checks and quarantine outcomes. Older receipts remain readable. A fresh production proof is required for this path. After upgrading, drill a backup at the new marker before the next release. Keep rollback claims blocked until that restore and a second compatible release are proven. Never relabel a local receipt or hand-edit production evidence.

A drill that fails still writes a receipt (`result: "failed"`, with the phases it completed and the reason). Treat a failed drill as an incident: the backups are not proven restorable.

## Quarantine before a database swap

Stop all API processes, admin services and workers. Keep restored data inaccessible to clients throughout these steps. Validate the exact archive in the disposable drill and check the restored catalog and all pre-quarantine counts against the manifest. Preserve the grant history, audit, suspensions and visibility holds. Reconcile founder grants against current operator records so an old backup cannot undo a revocation. A production keyring and a local test database are separate scopes.

On a copy containing `ops`, use the same [quarantine SQL](../../scripts/platform-restore-quarantine.sql) as the drill. Run in psql as the owner of the isolated `explorers_restored` database with the file path resolved from the reviewed checkout. This transaction revokes admin sessions, deletes pending Google attempts and expires unsubmitted previews. The creator session restore policy is unchanged.

```sql
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL explorers.restore_environment = 'production';
\i scripts/platform-restore-quarantine.sql
COMMIT;
SELECT
  (SELECT count(*) FROM ops.admin_sessions WHERE revoked_at IS NULL) AS active_admin_sessions,
  (SELECT count(*) FROM ops.auth_attempts) AS attempts,
  (SELECT count(*) FROM ops.actions WHERE receipt_state IN ('previewed','pending')) AS open_decisions,
  (SELECT count(*) FROM ops.job_runs WHERE state='running') AS interrupted_jobs;
```

**Stop if any result is nonzero.** Keep pending payloads and original request keys intact. The owning service must check each authoritative receipt and settle the original operation. Verify job ownership and effects before resolving an interrupted run. A missing receipt never authorizes another dispatch. Repeat the checks after reconciliation. Keep access closed if a key, grant, decision or job is uncertain.

Use the migration gate as the actual database owner to provision the public login and private capabilities before verifying both access matrices. Require `music_runtime` with INHERIT, the four `app_enrichment_*` roles with NOINHERIT and, from 0072, `ops_reader`, `ops_command`, `ops_support` and `ops_retention` with NOINHERIT. All nine are NOLOGIN without superuser, database creation, role creation, replication or RLS bypass privileges. Only the operator may separately assign an INHERIT login named `<ops role>_login` to its one capability without admin option. Never execute the globals file or automatically restore private logins. Confirm the private default function EXECUTE revocation and repeat the permission checks before admitting traffic.

## Data restore on production

Use the newest backup taken **before** the damage. Every step runs on the host as root unless stated.

1. **Record the deployed image before stopping writes.** Use the digest and commit the last successful deployment recorded in `/opt/explorers/image.env`. Stop the API and any other writers. Leave PostgreSQL running.
2. **Back up the damaged state while writes remain stopped.** Run steps 1 and 2 together in Bash. The two identity flags let the backup proceed with the API offline. Confirm the backup succeeded before continuing.

   ```bash
   set -euo pipefail
   image_env=/opt/explorers/image.env
   EXPLORERS_API_DIGEST="$(sed -n 's/^EXPLORERS_API_DIGEST=//p' "$image_env")"
   EXPLORERS_API_COMMIT="$(sed -n 's/^EXPLORERS_API_COMMIT=//p' "$image_env")"
   [[ "$EXPLORERS_API_DIGEST" =~ ^sha256:[a-f0-9]{64}$ ]]
   [[ "$EXPLORERS_API_COMMIT" =~ ^[a-f0-9]{40}$ ]]
   docker compose -f /opt/explorers/production.compose.yml \
     --env-file /opt/explorers/production.env --env-file "$image_env" stop api
   node /opt/explorers/platform-backup.mjs --environment prod --reason manual \
     --candidate-digest "$EXPLORERS_API_DIGEST" --candidate-commit "$EXPLORERS_API_COMMIT"
   ```

3. **Decrypt on the owner's machine, never on the host** - the host does not hold the private key. Download the archive, verify its SHA-256 against `manifest.json`, then decrypt with the pinned image the backup used:
   `docker run --rm --network none -v <dir>:/work -v <identity>:/identity/key.age:ro explorers-backup-age:1.2.1-r0-alpine3.20 --decrypt --identity /identity/key.age --output /work/archive.tar /work/archive.tar.age`
   (the drill builds that image the first time it runs). Copy only `database/dump.pgc` to the host, over SSH, into a root-only directory.
4. **Restore into a new database, not over the live one.** In the postgres container, as the migrator: `CREATE DATABASE explorers_restored OWNER <DB_MIGRATOR_USER>`, then `pg_restore --exit-on-error --single-transaction --dbname explorers_restored <dump>`. Roles already exist on the production cluster; on a fresh cluster see host loss.
5. **Repair the known deparse drift** before anything inspects the schema: re-declare the three constraints listed in `RESTORE_DEPARSE_REPAIRS` (`scripts/platform-restore-drill.ts`) exactly as written there. Without this the application refuses to boot with `schema drift after <id>`.
6. **Complete [quarantine](#quarantine-before-a-database-swap)** before swapping. With services still stopped, rename the damaged database aside and the restored one to `DB_NAME` (`ALTER DATABASE … RENAME TO …`, no connections open). Run the migration gate through the current head and check the resulting roles before starting services.
7. **Start with maintenance paused.** Add `EXPLORERS_MAINTENANCE_PAUSED=RESTORE_IN_PROGRESS` to the api environment and start it. While it is set, **account deletions and media sweeps do not run** - both delete object-storage bytes, and against a database older than the bucket they would destroy media the restore needs. Account deletion is a legal obligation: keep the window short.
8. **Verify**: `/health/ready` 200, sign in, open a profile with media. Then if media objects are missing from the live prefix, copy them back from the backup's `media/` prefix to their original `prod/<account>/<id>` keys (the inventory lists them).
9. **Unpause**: remove `EXPLORERS_MAINTENANCE_PAUSED` and restart the api. Any other value of that variable is a startup failure by design.
10. Ship the forward fix.

## Host loss

Gated on GitHub access only for the deploy credentials (`EXPLORERS_DEPLOY_*` secrets); the backup itself needs nothing from GitHub.

1. A new host with Docker, Docker Compose v2, nginx, curl and Node 24.
2. Restore `host/configuration.tar` from the newest backup to `/` on the new host (it holds `/opt/explorers/production.env`, `production.compose.yml` and the secret files with their modes and numeric owners). Check `root:root 0600` on each.
3. Run `docker compose … up -d postgres` and wait for health. Create the allowlisted roles from `planRoleBootstrap` for the archived marker before restoring. Restore into `explorers_restored`, follow steps 3–6 above and complete quarantine before enabling any service.
4. Run the normal deploy (`explorers.yml`): its pre-deploy backup and gate run against the restored database, and its migration gate re-provisions the runtime login password from the secret file.
5. Install the cron fragment and verify the next scheduled backup.

## Named gates and known limits

- Real S3 semantics (versioning, IAM denials) are not rehearsed locally; the local drill proves restore fidelity against a filesystem store. The production drill in step 3 above is the S3 rehearsal.
- `BACKUP_DELETE_PERMISSION_UNAVAILABLE`: the credential cannot prune; backups accumulate until it can.
- No point-in-time recovery: the recovery point is the newest backup (daily, plus one before each deploy).
- The recovery-time number in the evidence is for a tiny fixture; the drill against a real backup is the number that counts.
