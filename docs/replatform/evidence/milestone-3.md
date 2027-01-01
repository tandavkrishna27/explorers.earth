# Milestone 3 evidence: backup and restore drill (local fixture)

The first executed restore of this schema. Everything below was observed, not inferred
from exit status. The committed receipt is [`recovery-receipt.json`](recovery-receipt.json);
it is the drill receipt `.github/workflows/explorers.yml` reads at its recovery-evidence gate.

| Field | Value |
|---|---|
| `scenarioIds` | ticket 8.5 backup/restore drill; ticket 8.4 recovery-receipt join |
| `sourceCommit` | `5f21884b23eee5ded201abdaa63edd64235c3462`, clean tree (`git status --short` empty) |
| `artifactDigest` | `not deployed`. The manifest's `imageDigest` is a stand-in the fixture derives as `sha256(local-recovery-fixture:<commit>)`, because a local rehearsal has no image |
| `environment` | `local-fixture`: Windows 11, Docker Desktop 29.8.2 (server), Node 24.14.0, `postgres:15-alpine` |
| `fixture` | `scripts/platform-recovery-fixture.ts up`: PG15 container labelled as compose project `explorers-recovery-source`, service `postgres`; migrated to `0056_explorers_app_enrichment_jobs` by the real runner as superuser `explorers_migrator`; runtime login `explorers_runtime` provisioned by the real provisioner; 2 accounts signed in through `/me` with real Better Auth sessions; 7 entity categories with one published public recommendation each (movies, apps and products through the repository write path); guides public but empty; 2 media objects (1 public attachment, 1 private upload). Throwaway age identity generated with the pinned image's `age-keygen` |
| `commandOrSteps` | `npm run platform:recovery-fixture -- up`; `EXPLORERS_BACKUP_ROOT=<fixture root> npm run platform:backup -- --environment local --reason manual --candidate-digest <stand-in> --candidate-commit 5f21884b…`; then three times: `npm run platform:restore-drill -- --manifest <dest>/local/backups/20261018T174345Z-manual-6d07127a/manifest.json --identity <fixture>/keys/identity.age --receipt %TEMP%/platform-restore-drill-evidence-<n>-<hex> --keep-archive` |
| `actualResult` | **Pass, 3 of 3.** See below |
| `traceOrScreenshot` | Receipt (run 1) SHA-256 `9dc5ce12a56e28bcd06249dfab566d85e30bed607dfbdb723d01a8a6c4385da8`; encrypted archive SHA-256 `b64fe85c55e060aa96251adfb7bd50361af94f84ac7f88061d45b75942875d38` (783,224 bytes, not committed: it holds the fixture's secrets and dump, encrypted) |
| `defects` | Three found and fixed in this PR, all invisible without a real restore: (1) **deparse drift** - three varchar `CHECK` constraints from migrations 0011 and 0015 deparse differently after dump/restore, so `inspectMusicDatabase` throws `schema drift after 0056_…` and the application refuses to boot on any restored database; (2) `provision_music_runtime_login` is `SECURITY DEFINER`, so the restore's migrator stand-in needs the production migrator's attributes; (3) the runtime attestation requires the database to be owned by the migrator. All three were pre-existing at the source commit's base (`19eefc63`) |
| `skippedReason` | Not run: a production backup from real S3 (the drill's download path for `environment: prod` is unexercised - there is no host or production S3 access yet); the host-loss rebuild (needs a scratch host). See the PR's "Needs host access" list |
| `operatorAndTime` | Claude Code session (agent), 2026-10-18 17:43-17:46 UTC |

## Observed result

Backup: 1,935 ms wall-clock (the script itself logged `seconds: 2`), 118 tables, 2 media objects, archive 783,224 bytes, `age-encryption.org/v1` header present.

Drill, three consecutive runs against the same backup:

| Run | Recovery ms (sum of phases) | Wall-clock ms (incl. `tsx` start and teardown) |
|---|---|---|
| 1 (committed) | 6,218 | 8,285 |
| 2 | 6,168 | 8,185 |
| 3 | 6,210 | 8,193 |

Run 1 phases (ms): download 1, decrypt 576, acquire-target 2,040, bootstrap-roles 7, pg-restore 921, repair-known-drift 9, attest-schema 243, attest-runtime-role 312, boot 1,746, probe 320, media 43.

Proofs in every run:

- Journal: 56 rows, head `0056_explorers_app_enrichment_jobs`; the migration checksum and the live schema fingerprint equal the manifest's, after the deparse repair.
- Every one of the 118 tables' row counts equals the count read inside the dump's own snapshot.
- The restricted-role attestation (`verifyMusicRuntimeDatabaseConnection`) passed against the restored database as the runtime login.
- The canonical app booted as the runtime login with the restored `production.env`'s auth configuration; `/health/live` 200, `/health/ready` 200, anonymous `/me` 401.
- **A restored session authenticated**: the newest unexpired `auth_session` token, signed with the restored `EXPLORERS_AUTH_SECRET`, got `/me` 200.
- Every public category answered 200 for the restored public profile; published recommendation counts places 1, movies 1, books 1, games 1, guides 0, apps 1, products 1, people 1.
- Media: 2 of 2 objects hash to their recorded `content_sha256`; the public attachment resolved through the gated route with identical bytes; the private upload answered 404 there.
- Cleanup: the drill database dropped and the owned container removed and verified gone (`docker ps -a` shows no leftover); the decrypted plaintext work directory deleted.

## What the number means, and does not

6.2 s is the recovery time **of this fixture** (two accounts, a 783 KB archive). It is dominated by fixed costs - starting a PostgreSQL container (2.0 s) and booting the application (1.7 s) - not by data. A production restore adds download time and a `pg_restore` that grows with the database. The number to carry is the method: rerun the drill against the newest production backup and read its receipt.

## First production drill (2026-10-21)

The first drill of a real production backup, which closes the "production backup from real S3" gap listed above.

- Backup: the first manual production backup, taken on the host with `platform-backup.mjs --environment prod --reason manual` (run `808c707e`, 120 tables, 0 media objects, archive 787,336 bytes, 6 s). The nightly cron is installed.
- Drill: `npm run platform:restore-drill -- --manifest <manifest.json> --identity <owner's age identity> --receipt %TEMP%/platform-restore-drill-<letters>`, on the owner's machine, from a clean checkout of `main` at `fbd13009`, with the owner's own read credentials for `prod/backups/`.
- Result: **passed**, `recoveryMilliseconds` 7263 (download 1.3 s, decrypt 0.6 s, PostgreSQL start 2.0 s, `pg_restore` 1.0 s, boot 1.6 s).
- Proofs: journal 62 rows, head `0062_explorers_handle_holds`; every table's row count matched; restricted-role attestation passed; the app booted on the restored database; cleanup dropped the database and removed the container. The database had no accounts yet, so the identity and media proofs were vacuous (0 users, 0 objects).
- Receipt: `recovery-receipt.json`, SHA-256 `c6ff966caa51b7a0249d7af94296b6693bd038b0db21bcb867aa2b2409d23a7a`.
- Windows note: two earlier attempts failed before any restore, at starting the temporary PostgreSQL container. The likely cause is the drill's random host port landing in one of this machine's many Windows-reserved TCP port ranges (`netsh interface ipv4 show excludedportrange protocol=tcp`). That is a harness issue on Windows, not a backup issue; the clean-tree run above passed.

## Production drill at 0063 (2026-10-22)

- Backup: the deploy's own pre-deploy backup (run `2a6a56cb`, reason `pre-deploy`), migration head `0063_explorers_open_library_books`.
- Drill: `npm run platform:restore-drill` on the owner's machine from a clean checkout of `main` at `e14ac5fc`.
- Result: **passed**, `recoveryMilliseconds` 9902. Journal 63 rows, head 0063; every row count matched; restricted-role attestation passed; the app booted on the restored database. This time the proofs carry real data: 1 account with an authenticated restored session, and 23 media objects whose hashes all matched, with the gated route resolving.
- Receipt: `recovery-receipt.json`, SHA-256 `7faae0189d16f4f3653bacae0d383cc18bf7f71bdc28a10a3550dd17ede2a9bc`.
- Why it was needed: the deploy of `e14ac5fc` was refused with `DRILL_MARKER_MISMATCH` because the database had moved to 0063 (from #176) while the committed receipt was at 0062. Any deploy that follows a migration needs a fresh drill at the new head.

## Production drill at 0064 (2026-10-23)

- Backup: the nightly scheduled backup (run `ee261650`, reason `scheduled`, completed 2026-10-23T02:22Z), migration head `0064_explorers_game_details`, source commit `8063651c`.
- Drill: `npm run platform:restore-drill` on the owner's machine from a clean checkout of `8063651c`, the commit that produced the backup.
- Result: **passed**, `recoveryMilliseconds` 12830. Journal 64 rows, head 0064; every row count matched; restricted-role attestation passed; the app booted on the restored database. 1 account with an authenticated restored session; 107 media objects whose hashes all matched, 33 through the gated route.
- Receipt: `recovery-receipt.json`, SHA-256 `e412ae2f257f12dbb40526a84da4f4b99055b157119db902a6418ee22861f62f`.
- Why it was needed: dashboard-phase deploy checkpoint A (Wave 0, migrations 0065-0066). The gate compares the receipt's marker with the pre-deploy backup's marker, so the drill must be at the live head (0064), not the new one.
- Known issue: the same drill run from `main` at `0eebdd4c` fails four times at runtime-role attestation, because Wave 0 (PR #198) changed the expected runtime privileges and the drill attests a 0064 restore against the 0066 expectations. Drilling from the backup's own commit avoids it; the drill tool needs a fix to attest against the restored marker's expectations. Fixed by PR #201.

## Production drill at 0066 (2026-10-23)

- Backup: a manual backup taken for this drill (run `eb15b160`, reason `manual`, 2026-10-23T12:09Z), migration head `0066_explorers_list_redirects_and_delete`.
- Drill: `npm run platform:restore-drill` on the owner's machine from a clean checkout of `main` at `86a72fc2`. It passed on the first attempt, which also confirms the PR #201 fix: drilling from current `main` works again.
- Result: **passed**, `recoveryMilliseconds` 17338. Journal 66 rows, head 0066; every row count matched; restricted-role attestation passed; the app booted on the restored database. 1 account with an authenticated restored session; 100 media objects whose hashes all matched, 33 through the gated route.
- Receipt: `recovery-receipt.json`, SHA-256 `9d2843f5cd6641c5ee49a6491e7f3de371926266741fb4c55bd77e5fd9c248cb`.
- Why it was needed: dashboard-phase deploy checkpoint B (Wave 1). Wave 1 adds no migrations, so the live head stays 0066.

## Production drill at 0068 (2026-10-23)

- Backup: the refused hotfix deploy's own pre-deploy backup (run `c412d8a6`, reason `pre-deploy`, 2026-10-23T19:59Z), migration head `0068_explorers_category_data_shape`.
- Why the head was 0068: the Wave 1 deploy was approved after S2 (PR #210, migrations 0067-0068) had merged, and the live database reached 0068 then. The layout-hotfix deploy that followed was refused with `DRILL_MARKER_MISMATCH` because the committed receipt was still at 0066.
- Drill: `npm run platform:restore-drill` on the owner's machine from a clean checkout of `main` at `ed71ecaa`. Passed on the first attempt.
- Result: **passed**, `recoveryMilliseconds` 12446; 86 media objects whose hashes all matched, 33 through the gated route; restricted-role attestation passed; the app booted on the restored database.
- Receipt: `recovery-receipt.json`, SHA-256 `17f3ebecb480ae1dfea70d4f62e7a88910643263bb8d4b1c8f15fcf4d5aa8681`.

## Production drill at 0071 (2026-10-27)

- Backup: the refused UAT-fix deploy's own pre-deploy backup (run `c1eee66e`, reason `pre-deploy`, 2026-10-27T06:59Z), migration head `0071_explorers_samples`.
- Why it was needed: the dashboard-phase deploy took the live database to 0071 while the committed receipt was still at 0068, so the next deploy (run 40463262140) was refused with `DRILL_MARKER_MISMATCH`.
- Drill: `npm run platform:restore-drill` on the owner's machine from a clean checkout of `main` at `3dbf9e15`. Passed on the first attempt.
- Result: **passed**, `recoveryMilliseconds` 12145. Journal 71 rows, head 0071; every row count matched; 1 account with an authenticated restored session; 98 media objects whose hashes all matched, 33 through the gated route.
- Receipt: `recovery-receipt.json`, SHA-256 `5a643d4a7fa37b1f130218174aced390a55df1cea1b3b13526c7d6f630641e40`.

## Production restore rehearsal for Super Admin (2026-12-19)

- Restored the latest complete scheduled production backup, recorded at migration `0071_explorers_samples`, into disposable local PostgreSQL.
- Rehearsed commit `f8b33262`. The drill verified the source journal and row counts, migrated forward through `0110_super_admin_inbox_operations`, and verified the private schema, restricted database roles and quarantine.
- The drill passed and removed the disposable database and container. The generated receipt is committed unchanged. Neither the backup archive nor its manifest is in the repository.
- Recovery receipt SHA-256 d17519ffcbebcf81ac4a1bd5103bdc67e5c69ecab2c9a750efad187f3893407d.

## Production restore after Super Admin route reservation (2026-12-20)

- Restored the complete 02:17 UTC scheduled production backup into disposable PostgreSQL. Both the source and the restored schema were at `0110_super_admin_inbox_operations`.
- Verified the public journal and row counts, the private restore and quarantine checks, and the restricted database roles. The drill removed the temporary database and container.
- The drill checkout at `671c896c` had the same source tree as the reserved production release `9fe93e00`.
- Recovery receipt SHA-256 835d557288d88ee62c5c2d510ad869af55229845cf3cac9517b1585c856e698b.

## Production restore rehearsal for profile corrections

- Restored the December 21 02:25 UTC scheduled production backup into disposable PostgreSQL and migrated it from 0110_super_admin_inbox_operations to 0111_super_admin_profile_corrections.
- Verified the source journal and row counts, recovery key ring, target private schema, restricted roles and quarantine. The drill removed the temporary database and container.
- Candidate source commit f6aee10de8230246e52fab5ed62015bb02d24f2c. Recovery receipt SHA-256 68505176c0fdd70ce370b42fd2d839fe9a49eade51bd1df645cf3ef9f1229a0d.

## Cloudflare R2 production restore rehearsal (2026-12-30)

- Restored the R2 pre-deploy backup from GitHub Actions run 52686939014 into disposable PostgreSQL at 0111_super_admin_profile_corrections.
- Verified all 134 media hashes and resolved 54 objects through the gated route. The backup had no unexpired session to exercise session continuity.
- The drill passed and removed the disposable database and container. The receipt is included unchanged.
- Candidate source commit d177c647743eb253722411ba175690b1b44c48b9. Recovery receipt SHA-256 3c72044d0a0077ada857ea4b52e1c45a7e42d323eb7c8500f0675cad811ea650.

## Production restore rehearsal for Instagram claiming and hosted seeding

- Restored the R2 pre-deploy backup from Actions run 52906053441 at 0111_super_admin_profile_corrections and migrated the disposable database through 0117_hosted_seed_profile_pilot.
- Verified the private recovery keys, restricted roles, and media hashes. The disposable database and container were removed.
- Candidate source commit e967c14bc0f78117ab4345894d69c8366fb18768. Recovery receipt SHA-256 8f1e5fa1f3c7fe6779c1e1b6e59e8d845acccfcf4b4613a19b46c2d469afcc9f.
