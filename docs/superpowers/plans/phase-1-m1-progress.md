# Explorers.earth · M1 implementation and review

**15 December 2026 · Local engineering candidate · Release blocked**

The M1 branch starts at M0 commit `7509fac5`. The tested application commit is `5d6cd0f17b133677568848486a44ebd2a0168f81` on `codex/phase1-m1`. The original checkout remains separate. No customer data, deployed services, hosting settings or external accounts were changed.

## What changed

| Step | Behavior and boundary |
|---|---|
| M1.1 · [0072](../../../tunes/migrations/0072_phase1_commands.sql) | Reserve requests by login, operation, scope and key. Only the reserving transaction can finish its receipt. The runtime can read and reserve, with no direct update or deletion. A bounded owner command can remove expired response references while retaining replay protection. |
| M1.2 · [Command execution](../../../tunes/server/application/phase1/command.ts) | Require a valid session and strict input. Preserve the existing upload limits. Acquire locks in a fixed order, then recheck the session and resource rights before returning any replay. A changed payload conflicts. A lost response can be retried without a second effect. A lock timeout returns a retryable error. Deadlocks and serialization conflicts allow at most three attempts. |
| M1.3 · [0073](../../../tunes/migrations/0073_phase1_access.sql) | Add typed content references, private default policies, links, invitations, grants, claim proofs, published profile editions, binding history and event delivery storage. A catalog item alone confers no public visibility. Existing content is not backfilled. The application runtime has no grants to the new access tables. |
| Deployment | The [deployment settings](../../operations/explorers-github-configuration.md#phase-1-and-recovery-controls) supply and validate six disabled controls, a 2–50 connection pool limit with default 10, and an explicit maintenance mode. In production, missing or invalid controls fail before the API listens. No live command routes, delivery worker, dispatch, discovery, automatic claims or invitations are enabled. |
| Browser compatibility | Previous Places URLs resolve to the current collection and its correct map. A finished read with no accessible list no longer offers an empty editor. The [M1 workflow](../../../.github/workflows/phase1.yml) runs independently of the M0 policy failure. |

## Findings resolved in review

- Two old test fixtures created multiple owners. They now prove that this is rejected, then perform a handoff on test data and recheck role scope and revocation. Migration 0073 halts on duplicate or unbound owners. Resolve the underlying records explicitly before retrying. An administrator must establish the correct owner independently of profile text.
- Commands now follow the existing account maintenance catalog order and check database time after a blocked session read. Retrying a command after revocation returns no prior result.
- Claim approval requires a matching authority on a published edition and a consumed proof for that claim. A later withdrawal keeps the approval history. Deferred foreign keys permit either COPY order. The fixture restore rechecks constraints before restoring the expected trigger state.
- Unexpected role grants and disabled guards fail runtime verification. Five targeted grant tests failed before that check was added and passed afterwards. Invitation resends use distinct delivery generations. Removing a target clears its invitations and grants while retaining the opaque event subject.
- The owner-only [retirement command](../../replatform/release-and-recovery.md#retire-expired-phase-1-command-results) processes up to 1,000 results in one run and stops during recovery. The 720-hour expiry is provisional. Results become ineligible at expiry. Physical removal of result references and revisions requires a manual run. Replay markers can persist for the lifetime of an anonymized login. Approve the retention period, cleanup schedule and erasure policy before enabling live commands.
- A second reader reviewed the fixes through `752d9f24`. A separate deployment and test review covered the final configuration change. No live privileges were granted.

## Evidence

Results below are separate checks and may overlap. Browser and database proofs used local synthetic data. Ignored logs are under `.tmp/` and redacted browser reports under `.artifacts/phase1/` in this worktree. Node was 24.22.1.

| Check | Evidence |
|---|---|
| PostgreSQL 15 | All 220 checks in 13 suites passed at `5d6cd0f1`, including upgrades, runtime permissions, command races, access, sign-in, visibility, existing writes, Guides and Games. The guarded runner confirmed committed source and cleanup. |
| Browser G01 | Standalone Chromium run `8d81750a6749c6b481f3a04eea8082e7` at `5d6cd0f1` passed 12/12 with zero retries and cleanup verified. The tests cover nine current examples and eight previous URLs plus unknown, held, private and protected routes across guest, other user and owner. A previous concurrent run `3daaf018ab190b2aec4f1f46e68d5415` timed out preparing a fixture, after which two setups were refused. Both runs cleaned up. The standalone rerun used unchanged timeouts and assertions. |
| M0 regression | At `752d9f24`, `bc6643db2dd28108f9769528b5e4382e` ran all 19 variants for 16 findings. 18 passed. The only failure, UAT-006, is the intentionally open policy wording. The assertions remain mandatory. |
| Frontend | 5,574 unit tests in 537 files and 16 integration tests passed. Build passed with bundle size warnings. Frontend source is unchanged since that run. |
| Backend | 7,166 passed, 29 skipped in the final broad run. Two OS-sensitive suites were run separately on Linux. All 80 production environment cases passed at `5d6cd0f1`, and the 83 deploy engine cases passed at `752d9f24` with the same engine and tests. The initial broad Windows run exposed stale release metadata and Windows file mode and symlink differences. The regenerated OCI fixtures and inventory passed the focused reruns. |
| Deployment and startup | 477 checks in 14 Linux suites passed, including all 80 environment cases. The Git checkout passed 123 checks in 9 suites including migration blobs and the runtime inventory. Git Bash was required on Windows. The Linux archive had no Git history, so the migration blob test was run in the checkout. |
| Static checks | Strict checks passed on the new server and runner modules and browser evidence files. The broader `tunes` check still has 137 errors matching the M0 files, positions and diagnostic codes in the unchanged legacy `tunes/client` tree. The plan and Docker context checks passed. |

The G01 browser evidence SHA-256 is `be20006871d742886773defbb7cfd039696f3e6f4f5fa964900e1b2ece1673b3`. The M0 report SHA-256 is `294a07f26bec4ede7fbef5a2b8c30d7109906db0b3337b33f5ebdb9d15e31e26`. Both used local Vite proxy routes and isolated PostgreSQL with synthetic accounts. The earlier M0 run preceded the final environment wiring. No user-facing behavior changed between those two commits.

### Image and upgrade rehearsal

The local image `ee-m1-verify:cbe0ab4157d3c8` was built from an archive of `5d6cd0f1` with the production Dockerfile. Local image ID `sha256:884a9937fb7186d5959733f3ee3c83a310eab4fa8874b6e343173731906a6c5e`. All 73 SQL files matched. The production module smoke test passed. An isolated PostgreSQL 15.19 instance rejected the stale marker. The compiled migration gate produced verified attestations on first run and repeat. Runtime readiness passed at `0073_phase1_access` with schema checksum `8bede8ee7b268308aec342804936f90743cbe5e035810d6f3ec897bd112df7be`. The gate rejected an extra grant and recovered after it was removed. The compiled maintenance command rejected missing approval, an incorrect role, pause and missing or malformed production settings. The owner retired one expired response, then zero on repeat. The marker remained. See `.tmp/m1-gate-cbe0ab4157d3c8/gate-result.txt`.

A separate populated rehearsal at `752d9f24` used the same migration bytes with 10,000 synthetic users, publishers, memberships and matching bindings. A conflicting lock forced a timeout at 5.17 seconds with the original 72 journal entries intact, no new index, target table or attestation. A retry completed in 454 ms. The lock took 0.084 ms and the two index builds took 2.11 ms and 5.20 ms. All 10,000 bindings survived. This is one warm local sample. See `.tmp/m1-gate-cf4134efecbf2a/populated-result.txt`. The temporary databases and networks were removed.

## Before enabling anything

1. Preserve the [M0 release holds](phase-1-m0-progress.md). Qualify the real deployed revision and journal, protected 9 current URLs and 8 old links, actual proxy, backup, restore, fallback image, physical devices and manual UAT. Resolve the policy copy last with the owner's approved wording. The local images have no registry release attestation.
2. During the production dependency installation npm reported five high-severity findings. Review the dependency paths and actual runtime image with the release owner before rollout. This installation summary is separate from image qualification. No dependency versions were changed.
3. Rehearse upgrades, compatibility and rollback at representative scale. Verify replica and operator pool headroom. Keep release controls disabled until the M2.7 access, migration and rollback checks pass. Regenerate existing deployment environment files before using this candidate. Complete the delivery worker configuration when that process exists in M2.4.
4. Carry the M7.1 measurement plan forward. Record operation, category, status, release, duration and coarse region precision with bounded dimensions. Track lock waits, retries, pool pressure, queue depth, oldest pending delivery, purge lag, CPU and memory. Exclude raw search terms, user or target IDs, tokens, coordinates and personal data. A permission mismatch or seat inconsistency must stop rollout. A two-replica load and fault qualification is still required.
5. The next local step is **M2.1**. A private Google sign-in should restore the requested action. Only an explicit publishing action should create a publisher. Start with stale-tab, cancelled sign-in, pending claim and account recovery tests. Keep schedule and browser-local time-zone display in the later journeys.

## Local reproduction

Use a clean candidate checkout with locked packages, local Docker, PostgreSQL 15 and Playwright Chromium. Run the database and browser suites sequentially. The M0 command returns a failure until the policy issue is resolved.

```powershell
node scripts/generate-music-fixture-dockerignore.mjs --check
npm.cmd --prefix tunes test -- server/test/phase1/ server/test/phase1-runner.test.ts server/test/migrations/music-migration-contract.test.ts server/test/contracts/canonical-maintenance-pause.test.ts
npm.cmd --prefix tunes run test:phase1:sql -- server/test/phase1/ server/test/migrations/music-migration.integration.test.ts server/test/music-runtime-role.integration.test.ts server/test/migrations/s3-guides-links-samples.integration.test.ts server/test/explorers-authorization.integration.test.ts server/test/explorers-owner-content.integration.test.ts server/test/explorers/publicVisibility.integration.test.ts server/test/phase1-existing-writes.integration.test.ts server/test/explorers/guides.integration.test.ts server/test/explorers/games.integration.test.ts server/test/explorers-auth.integration.test.ts
npm.cmd --prefix tunes run test:phase1:e2e -- --stage M1
npm.cmd --prefix tunes run test:phase1:e2e -- --stage M0
```
