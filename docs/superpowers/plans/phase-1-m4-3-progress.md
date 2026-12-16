# M4.3 · Free participation and the last seat

## Scope

Migrations 0089 and 0090 allocate one pool per cohort or independently joinable session. The canonical app requires explicit participation, hosting, catalog and access rehearsal options. Public enrollment stays off. Pools default to view only with invitations off. For a registration pause use admissions_paused on the affected pool so existing participants can still read meeting information and withdraw.

HTTP commands derive identity from the session. Owner decisions use scoped roster IDs and observed revisions. A verified invitation can promote a request without granting content access. Attendance, receipt, invitation consumption and notifications commit together. Only confirmed rows consume capacity. A removed or declined login needs a new invitation. Terminal history prevents deleting the pool through schedule editing.

## Review and evidence

- Competing HTTP clients and a PostgreSQL lock barrier exercised both winners for join versus approval and invitation versus approval. The loser got 409 FULL without a grant or access to logistics. Concurrent retries for one login consumed one seat.
- Independent review found expired pending invitations blocking edits, skipped attendance emails and the need for a distinct admissions pause. Regression cases reproduced the failures. Corrected the invitation clock check, recipient checks, current-action matching for bell and mail, and pause semantics.
- Disposable PostgreSQL passed 159 tests in 11 suites. The attendance rerun passed 13 including one additional offering cleanup test. The fixture relaxes the hidden Experiences category constraint only in its disposable database. Delivery uses a test sender.
- Windows-compatible backend passed 7,259 tests with 29 skipped. The Linux-only music-deploy-executable and explorers-production-env suites were excluded. API build and app TypeScript passed. The tunes TypeScript check still reports 137 legacy client errors.
- Chromium regressions passed E05 hosting locations, A04 restricted list QR rotation and A05 individual list invitations. Plan checker passed. No public participant UI, live delivery or manual UAT was exercised.

## Next

M4.4 covers rescheduling, limits, cancellation and preserving participants. Keep enrollment disabled until the private Timeline, participant invitation UI and release checks in M4.5–M4.6 are complete. No production changes.
