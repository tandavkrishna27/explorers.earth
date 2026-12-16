# M2.7 · Local deletion safeguards, local verification

## Evidence

- The application runtime role could run the 0071 terminal function one minute before the 30-day recovery boundary. Migration 0079 retains the existing cleanup order and checks the deadline under lock. The test exercises denial, rollback, execution after the deadline, a second invocation and preservation of unrelated recommendations.
- A synthetic thumbnail key belonging to a different account exposed a second issue. The worker started deleting the first file before validating the full set. It now checks every key before the first storage call. Original objects must match the media and account ID. The fixture verifies zero deletes and successful lease recovery after correction. Individual original file cleanup and retries also check key ownership.
- A single-list test exercises the existing target cascade with a pending invitation. Deletion and replay remove the target, invitation and queued invite jobs. The old token no longer previews the draft. The other account remains active.
- Windows regression passed 7,195 with 29 skipped and two Linux-specific deployment files excluded. 108 release checks passed after fixing the marker history. The broader disposable PostgreSQL run had 344 passes and the deliberately failing foreign-key-path fixture. After the fix all 96 targeted lifecycle, recommendation and media checks passed, then five sharing checks passed. Counts overlap.

## Scoped retirement and recovery checkpoint

- Migration 0080 separates publisher retirement from full login deletion. The operator requests retirement against a single owner binding. During the 30-day grace period the account is recovery-only. Recovery cancels pending work until finalization begins. Completion preserves the login and independent private activity. Linked Music accounts are excluded from publisher-only retirement. Existing claim conflict rules still apply to prior bindings.
- Under gate 44024 the worker checks scope, owner history, dependencies and deferred constraints before deleting storage objects. A durable preparation timestamp and pending media state support retries. Tests cover blocked references before the first delete, scope mismatch, recovery, cleanup of claims and queued work, and preservation of unrelated accounts.
- The restore helper requires paused workers and external mail receipts. Missing or duplicate evidence aborts reconciliation. Uncertain delivery and exhausted retries stay closed. The helper never resumes workers or obtains independent evidence itself.

## Local verification

- Final disposable PostgreSQL run passed 264 tests across 18 files and cleaned up. Windows server regression passed 7,195 with 29 skipped, excluding two Linux deployment files. Phase 1 UI passed 74 and contract checks passed 194. Suites overlap.
- API and frontend builds passed with frontend chunk warnings. Type checking still reports 137 client diagnostics matching the baseline locations and codes.
- Chromium A01–A09 passed 13 variants with synthetic identity and isolated data before the final backend review corrections. The full M2 stage command failed its inventory check. G02 cross-account revocation, G05 profile edits and stale previews, G06 live Google accounts and G09 physical phone sharing and QR remain unregistered or unverified.

## Follow-up verification on cd3289f6 and the browser test changes

- Linux passed all 564 checks across 15 files in a disposable Node 24.22.1 container using the committed source. The first run missed auth-runtime dependencies. Installing both lockfiles resolved the three import failures. This exercises the deployment engine with fixtures only.
- Chromium passed A03, A04, A05, A06, G02 and G05 individually with cleanup confirmed for all six.
- G02 checks anonymous and second-account reads before acceptance, while viewer access is active and after revocation. It checks owner-only reads and writes remain blocked, compares the original collection after rejected edits and verifies that replaying the invitation cannot restore access.
- G05 publishes Books and Apps, updates the owner's name, appearance and category order through the account API, hides Books and then restores the original settings. It compares owner and guest responses and reloads the public page. The hidden deep link returns a neutral 404 before client navigation to the profile. Apps stays accessible. Physical gestures and editor usability still require manual UAT.
- The updated inventory runner passed 35 tests. The full M2 stage stops before executing any cases and now identifies G06 and G09. Isolated automation uses disposable identity and storage. Keep manual UAT results separate from automated evidence.

## Local recovery rehearsal · 15 December 2026

Two fresh local encrypted backups restored successfully after the fixes. The final drill dc309261798248128e80984d52b21897 took 22.071 seconds on a tiny synthetic fixture. This does not establish a production recovery time. The local receipt SHA-256 was 4D26E88E926CEC92E8C2DE632D81BE5D620A9A133F82428EA5BE6A813CEBCD16. This is an unsigned local result.

- Migration journal through 0080, 80 entries, 141 table counts matched. Three logins, three sessions and two publisher accounts restored. One login-only and one publisher session authenticated against the restored app.
- Both media hashes matched. One of two objects resolved anonymously. Seven categories contained published recommendations. Guides had zero records, so populated Guide parity remains unproven.
- Fixed outdated implicit provisioning, omitted delivery capability and a publisher-only session probe. All 108 recovery contract checks passed. Removed the disposable source, local archive and temporary identity after verification.
- Use the [recovery runbook](../../replatform/release-and-recovery.md) for the backup and restore commands. For a fresh synthetic rehearsal use the local fixture only, including its temporary backup root, identity and candidate values.

### Sanitized rehearsal handoff

1. Record the approved sanitized snapshot reference, capture time, matching sanitized media inventory, candidate and compatible fallback image digests, isolation owner and reviewer. Use a separate disposable environment with no live credentials, no external delivery and no access to production storage. Keep identity material outside source control and chat. If no sanitized snapshot exists, arrange a controlled export with the data owner first.
2. Verify the encrypted manifest, schema head, roles and independently captured source counts. Use consistent replacement IDs, synthetic sessions and inert recipient data. Include populated Guides, multiple owners, hidden categories, grants, invites, retired records, pending jobs and public and private media.
3. Confirm workers and maintenance are paused and egress is blocked before boot. Restore to a fresh database. Compare ordered IDs, owner counts, category projections, guest visibility and denied writes. Rehearse pause, resume, interrupted backfill and compatible fallback with writes disabled. Never roll the migration journal back.
4. Reconcile delivery outcomes against an independent sanitized ledger, suppressions, access revocations, session versions and object versions. Stop on missing evidence, mismatched counts, unauthorized access, duplicate delivery or orphaned media. The local drill alone does not perform these checks.
5. Record run ID, hashes, versions, observed deltas, rollback results and cleanup. Require signed review before any production rollout, backfill or activation. Keep workers disabled and discard the rehearsal environment after evidence collection.

## Development and release decision · 16 December 2026

Local M3 implementation and tests can proceed with synthetic data in disposable environments. M2.7 remains open for release. The checks below block deployment of Phase 1 and any production backfill, feature activation or mirror writes. Keep G06 and G09 in the mandatory acceptance inventory. Record each outstanding result against the release candidate before sign-off.

The manual [backup health workflow](../../../.github/workflows/explorers-backup-health.yml) is a metadata check. It cannot establish restore parity or replace the release rehearsal.

## Remaining acceptance work

1. G06 requires approved Google test identities on a designated test deployment. Use a clean browser session for a new viewer and a returning publisher. Check the callback returns to the initiating page, private routes deny access after logout and switching accounts never restores the previous profile's permissions.
2. G09 requires a phone and disposable public and link-only URLs. Compare pasted text and the decoded downloaded QR with the intended URL locally. Open the link in a separate recipient context, cancel native sharing without sending, revoke and verify the previous QR no longer opens content. Never attach live tokens, cookies or QR payloads to the evidence.
3. Record build ID, browser, device, timestamps, expected and actual outcomes, cleanup and reviewer sign-off. Register missing variants with real evidence before rerunning the M2 stage.
4. Rehearse rollback and deployment on a separately approved sanitized restore with outbound integrations isolated. Compare source and restored data, reconcile access, mail suppression and delivery receipts, storage versions and session revocations before resuming workers. Obtain signed parity evidence before release. No production changes. UAT-006 legal wording remains deferred.
