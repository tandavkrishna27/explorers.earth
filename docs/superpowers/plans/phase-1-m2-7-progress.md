# M2.7 · Local deletion safeguards, first checkpoint

## Evidence

- The application runtime role could run the 0071 terminal function one minute before the 30-day recovery boundary. Migration 0079 retains the existing cleanup order and checks the deadline under lock. The test exercises denial, rollback, execution after the deadline, a second invocation and preservation of unrelated recommendations.
- A synthetic thumbnail key belonging to a different account exposed a second issue. The worker started deleting the first file before validating the full set. It now checks every key before the first storage call. Original objects must match the media and account ID. The fixture verifies zero deletes and successful lease recovery after correction. Individual original file cleanup and retries also check key ownership.
- A single-list test exercises the existing target cascade with a pending invitation. Deletion and replay remove the target, invitation and queued invite jobs. The old token no longer previews the draft. The other account remains active.
- Windows regression passed 7,195 with 29 skipped and two Linux-specific deployment files excluded. 108 release checks passed after fixing the marker history. The broader disposable PostgreSQL run had 344 passes and the deliberately failing foreign-key-path fixture. After the fix all 96 targeted lifecycle, recommendation and media checks passed, then five sharing checks passed. Counts overlap.

## Still required before M2.7 acceptance

Add durable scope receipts and full dependency checks before destructive work, publisher-only retirement without login loss, claim cleanup and cross-scope preservation. Test rollback at every checkpoint and restore with delivery replay and storage version reconciliation. Repeat the complete database, UI, browser, build and deployment suites. Rehearse on a separately approved sanitized restore with outbound integrations isolated, compare parity and obtain signed evidence before advancing. No release or production data changes.
