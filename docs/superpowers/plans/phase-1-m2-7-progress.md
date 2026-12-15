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

## Still required before M2.7 acceptance

Complete missing browser and manual UAT coverage, Linux deployment checks and rollback evidence. Rehearse on a separately approved sanitized restore with outbound integrations isolated. Compare source and restored data, reconcile access, mail suppression and delivery receipts, storage versions and session revocations before resuming workers. Obtain signed parity evidence before advancing to M3. No production changes. UAT-006 legal wording remains deferred.
