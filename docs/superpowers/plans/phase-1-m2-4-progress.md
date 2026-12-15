# M2.4 · Transactional notifications

Local implementation and independent review complete against a4a72854. External delivery qualification remains open. No production changes or real emails.

## What changed

- Migration `0076_phase1_delivery` extends the 0073 events and deliveries. Enqueue requires a pending command in the same transaction. Retries preserve the action identity, separate dates retain their own events, and rollback leaves no work. Visibility changes currently record an event with an empty recipient list to avoid self-alerts.
- In the access rehearsal, `GET /api/explorers/v1/viewer/notifications` pages the caller's visible entries (20 by default, maximum 50). `POST /api/explorers/v1/viewer/notifications/:id/read` preserves the first read time. Both check current access. Dashboard rendering belongs to M4.
- A separate worker pool claims five jobs by default (database maximum 25) with skip-locked rows and commits before I/O. A 60-second lease and restore epoch fence stale acknowledgements. The job UUID is the stable provider key. The sender must honor the 15-second abort signal. Transient failures back off with a five-attempt cap. Ambiguous sends without provider deduplication require reconciliation. Email delivery cannot guarantee exactly once.
- Before sending, recheck account, Google identity, verified address, access and suppression. For invitations also check generation, expiry and sealed address/token digests. Only invitation messages carry a token in a URL fragment. Track oldest job age, retries, suppressions, failures and uncertain outcomes.

## Deployment and recovery gates

1. Delivery starts paused. Apply 0076 before provisioning the dedicated login with only the `phase1_delivery` role. Its dispatch permission is limited to the protected function. Configure `EXPLORERS_DELIVERY_DATABASE_USER` and `EXPLORERS_DELIVERY_DATABASE_PASSWORD_FILE` before running the credentialed gate. Keep credentials separate from application data access.
2. During recovery stop senders, set `EXPLORERS_MAINTENANCE_PAUSED=RESTORE_IN_PROGRESS` and run the migration gate as owner. It persists the pause and rotates the epoch. Do not rely on starting a web process without delivery credentials. A restart cannot resume dispatch.
3. Reconcile provider receipts, expired leases, uncertain sends, suppressions, current rights and invitation state offline. Quarantine unresolved work. Only after approval may the owner resume in one transaction by setting paused to false and rotating the epoch again. Keep rollout gated independently.
4. Qualify an authorized provider sandbox including idempotency, timeouts, bounce handling and suppression before enabling dispatch, invitations or date-sensitive participation. M2.5 will provide invitation issuance and acceptance.

## Evidence and limitations

- Isolated PostgreSQL 15 regression run passed 109 tests in eight suites. After review, delivery, bell and viewer passed 27 tests including overlapping coverage. Review fixes covered address normalization, identity withdrawal on retry, unpublished content, invitation timing, extra role grants, lost acknowledgement, restore and shutdown during delivery.
- The initial authorization matrix mismatch was corrected by assigning the dedicated notification policy and regenerating contracts. The focused rerun passed 129 tests. Final Windows server run passed 7,178 with 29 skipped. Linux deployment suites `music-deploy-executable` and `explorers-production-env` were excluded.
- Chromium A03 list access review and revocation passed. Bell coverage is API-level. A local sink and simulated failures and bounces exercised delivery. No approved external sandbox was available.
- Scoped TypeScript and API/migration-gate bundles passed. Full typecheck remains red with 137 existing client diagnostics matching M2.3 by location and code. No new diagnostics by that comparison.
