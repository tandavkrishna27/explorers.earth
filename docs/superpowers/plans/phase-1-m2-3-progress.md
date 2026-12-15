# M2.3 media access review

Local implementation on codex/phase1-m2-3, based on 60a8bd84. The production rollout remains disabled. No migration or live storage change.

## Contract

* The rehearsal app accepts a collection cover upload with X-Media-Target (the collection target UUID), X-Expected-Revision (policy revision), the usual media headers, trusted origin and current Google session. Without rehearsal enabled, scope headers are rejected. The policy must be in enforce mode. The publisher owns the original. The editor receives no general account access.
* Check current authority before reservation and inside the ready transaction. Replace the cover and advance the collection revision in that transaction. Competing changes require reloading the current revision. Recheck a lost acknowledgement against the exact committed attachment. On uncertain storage state, fail closed and preserve cleanup metadata.
* An authenticated scoped read uses ?targetId= on the content URL for a cover or Guide section photo. The current attachment must match before and after object storage. No fallback to another list. Public URLs still work while at least one independent public use survives. Private bytes use private, no-store. Claim evidence has no public read path.
* Maintenance and direct retries skip a publisher with an active upload. Storage runs outside content transactions. Existing attachment reference checks still guard removal.
* Profile and background crops display the 5 MB limit and validate the output before submitting. Cancelling discards late results.

## Evidence

Local working copy, pinned Node 24.22.1, synthetic media and isolated PostgreSQL 15. The initial run reproduced three scoped access failures. The initial UI test failed on the missing limit.

| Check | Result |
| --- | --- |
| PostgreSQL | Final run passed 129 tests across eight suites, including nine M2.3 cases. Cleanup confirmed. An earlier run overlapped a cleanup refactor and used an invalid movie checksum fixture. Repeated all eight after corrections. |
| Frontend | 5,643 passed in 541 files. TypeScript project build passed. |
| Server | Windows run passed 7,173 with three failures and 29 skips. Corrected the response mock compatibility, checksum fixture and private range header expectation. All 40 tests in the four focused suites passed on rerun. Two Linux deployment suites excluded. |
| Browser | Chromium A03 passed. The fixture confirmed cleanup. |
| Types | Scoped server check passed. Full Tunes check still reports 137 client diagnostics identical to the M2.2 log. |

## Remaining qualification

M3 G07 must cover the real editor UI, interrupted uploads, limits, reordering, and replacement. Repeat with approved staging storage before release. Additional attachment purposes and anonymous link proofs have no scoped endpoint in this increment. Keep the existing owner and public APIs for their supported uses. Rehearsal can be disabled without undoing already committed cover edits. M2.4 handles delivery of committed changes. UAT-006 remains deferred for approved legal text.
