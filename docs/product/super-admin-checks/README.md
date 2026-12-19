# Super Admin database review

**15 December 2026 · Offline model and migration validation**

Keep the founder-only read pilot disabled until the release gates pass. Live ownership changes wait for the Identity contract, including how the username and Instagram claim journey handles existing and automatically created accounts. Read [section 36 of the PRD](../super-admin-v1-prd.md#36-start-the-founder-pilot) and [architecture B8–B11](../super-admin-v1-architecture.md#b8-migration-and-launch-review).

## Reproduce

Run inside this directory. The package is independent of the main app. Node 24.22.1, @dbml/core 13.1.1 and @electric-sql/pglite 0.6.3 were used for this review.

```sh
npm install --ignore-scripts --no-audit --no-fund --package-lock=false
npm test
```

Both scripts use temporary, in-memory PGlite databases and close them after testing. They need only local dependencies and the checked-in files. Pass a trusted local DBML file as the first argument to either script to compare a candidate model.

## Results from this revision

| Variant | Tables | Foreign keys | Explicit checks | Passing cases |
|---|---:|---:|---:|---:|
| Launch model | 18 | 36 | 146 | 156 |
| Migrations 0072–0074 | 18 | 36 | 146 | 198 |
| Full design | 22 | 44 | 179 | 156 |

[Launch selection](launch-model.cjs) removes the four deferred outreach tables, related foreign keys and unused approval fields. Both designs reject outreach commands. [Schema checks](schema-check.cjs) install the reviewed SQL independently and compare its columns, defaults, keys, checks and indexes against the launch export. They verify the empty grant store and the absence of PUBLIC execution grants on private routines.

| Cases per variant | What is exercised |
|---|---|
| 20 login changes | Pair transitions, incorrect users, expired proof, replay and mismatched receipts |
| 17 publication changes | Private drafting, review, withdrawal, republication, changed source and removal |
| 5 ticket contexts | The submitted publication and account stay together |
| 15 independent claim outcomes | External completion without a founder action or ticket, stale and conflicting outcomes, claimant history |
| 12 founder access cases | Grant limits, session clocks and exact grant, preview and target checks |
| 26 intent cases | Distinct sign-in, inspection and action attempts, generation, digest, encrypted payload and pending account conflicts |
| 15 support cases | Submission intent replay, visible sequence, internal notes, acknowledgement bounds, scoped keys and preservation fields |
| 8 recovery cases | Explicit results, verified login and account scopes and namespaced event references |
| 8 verification cases | Evidence, erasure, invalidation and new decisions |
| 9 moderation cases | Exact applied action, resource, selected restriction and independent overlapping holds |
| 8 hold reviews | Keyed audit receipt, exact version and stale release refusal |
| 8 lifecycle cases | Matched predecessor and operation reference at cancellation |
| 5 audit and outreach cases | Founder attribution, one applied receipt and disabled outreach |
| 42 additional SQL cases | Session rotation, expiry and revocation, frozen intents, single use, crossed pending transfer users, ticket grouping and preservation, stale reviews and reconciliation after session erasure |

Counts include successful statements and expected rejections. The SQL checks use synthetic encrypted values and digest bytes. The application must authenticate ciphertext and verify the versioned digest against the normalized request. Identity must enforce its own reservation across public and private transfers. Public schema changes, provider verification, concurrent PostgreSQL 15 sessions, effective role permissions and restore checks belong to the integration suites.

## Transaction boundaries

- Insert actions as previews. A successful action check consumes its exact attempt. In the same transaction defer the attempt foreign keys, rotate the session token and generation, bind the approved preview to that generation using the attempt ID and updated verification time, then delete spent and invalidated attempts. Confirm separately. Keep pending payloads for reconciliation and clear them on resolution.
- Insert the versioned preservation event before changing the matching ticket in the same transaction. Redaction locks the ticket and checks the current preservation state. Replies advance only the requester-visible sequence. Internal notes never advance it.
- A `hold_reviewed` audit insert renews the exact active hold atomically. A stale version or a prior release rejects that event. A restore command identifies the selected hold and the version it reviewed.
- The launch SQL creates no founder or public-domain data. Migration 0072 revokes default PUBLIC execution for this migrator’s future routines across schemas. Existing grants stay intact. Every private routine explicitly revokes PUBLIC execution in its creation transaction.

## Query exercise

The scale test creates 12,000 tickets, 12,000 account events, 12,000 audit events and 11,680 daily aggregates. It analyzes the data and prints the [PostgreSQL execution plans](https://www.postgresql.org/docs/current/using-explain.html). Ordered 25-row pages must combine to the same first 50 rows as one query, including timestamp ties. The daily report checks each total.

| Read | Observed index path on the fixture |
|---|---|
| Urgent new tickets | Status, priority, due date and ID |
| One account’s timeline | Account scope, time and ID in reverse order |
| Latest audit decisions | Time and ID in reverse order with environment filtering |
| 90 days of category totals | Metric, definition version and day, followed by aggregation |

The tests assert results. The optimizer may choose different plans. No production capacity, response time, throughput or safe connection limit was inferred.

## Before enabling features

1. **Foundation** — Recheck the current release branch and handle inventory. Rehearse migrations, a clean restore and refusal of unauthorized reads. Keep login and account provisioning independent of admin lookup.
2. **Permissions** — Test with actual runtime roles, including denied direct modification of founder grants and audit rows. Enforce [authorization on every request](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html). Use a transaction to commit decisions and audit results together. Test failure after each write.
3. **Claims** — Use two simultaneous transactions for one self-service claim and one founder intervention. Exactly one assignment succeeds. A changed edition, prior claim, hold, recovery lock or stale proof must block the competing decision. Repeat callbacks must return the original outcome. A support ticket alone can never establish ownership.
4. **Scale** — Compare baseline app performance with mixed admin searches, multiple filters, ticket queues, merged activity and global analytics. Include a long-running cleanup job. Measure app latency, admin latency, rows scanned, pool wait, lock wait and write overhead. Tune indexes from those measurements.
5. **Retention** — Reopen a ticket before expiry. Erase only eligible payloads. Preserve required references and active restrictions through restore. Test account-only deletion with another account, a login and shared assets.
