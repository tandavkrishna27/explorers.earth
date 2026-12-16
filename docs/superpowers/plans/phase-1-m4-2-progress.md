# M4.2 · Private dates and logistics

Local changes based on 904f5dae, migration 0088. No live database, push or deployment.

## Decisions and review

- Dates later leaves the offering unscheduled. A real schedule needs explicit wall times, IANA zone and a chosen offset for repeated times. Inclusive calendar days drive the shift preview. Host review displays event time first and a browser-local conversion when available.
- A cohort has one intake cutoff. Drop-ins have a cutoff per session. Recurrence text is descriptive and generates no sessions. The schedule stores these cutoffs for M4.3 to consume. Participation and public views are still disabled.
- Each date has its own target and revision. PATCH preserves omitted IDs and private fields. Explicit null clears instructions. Saving unchanged sessions preserves their revision. The editor supports adding up to 100 sessions, with removal of unsaved rows only. Cancelling committed dates belongs to later work.
- The API checks current ownership. Meeting, pickup and joining instructions use versioned AES-GCM encryption bound to the run and session identity. Only the disposable observer supplies keys today. Supply durable versioned keys before enabling outside rehearsal. No participant access until M4.3 introduces confirmed attendance and exact-target checks.
- Review caught excessive preview requests, omitted private fields being lost, needless child revisions, stale instructors and empty drop-ins. The fixes batch up to 202 time points, preserve partial edits, recheck credit eligibility and enforce schedule constraints in PostgreSQL. The API supports accepted instructor IDs. A dedicated instructor picker remains for collaboration work.
- The pinned Node runtime lacks Temporal. The API uses the locked polyfill. Date-only Trips, invitation expiry, public profiles, notifications and Timeline consume the shared clock in later milestones.

## Evidence

Initial failures included missing schema and service, route contracts, editor and clock, preview batching, browser time conversion and partial logistics updates. Migration chain and image fixture regressions were corrected before the final run.

- Final Windows-compatible backend suite passed 7,255 with 29 skipped. Linux-only music-deploy-executable and explorers-production-env excluded.
- Frontend passed 5,711 tests. App TypeScript and API build passed. The tunes TypeScript project still reports 137 legacy client diagnostics.
- Disposable PostgreSQL passed 86 tests across run access, offerings and schema. Includes key rotation, invalid ciphertext, cross-owner denial, cutoff scope, venue/instructor validation and outline limits in both edit directions.
- Five Chromium journeys passed across E03, E04, E05 and E07. Includes two surf venues, a calendar shift with preserved session ID, time gaps and repeated hours. Frontend tests cover the same Bali instant in India and Los Angeles. Plan checker passed.
- Manual UAT, translation resources and release checks remain open. Next is M4.3 seat allocation.
