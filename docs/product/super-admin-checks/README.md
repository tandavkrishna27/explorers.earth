# Super Admin database review

**14 December 2026 · Offline design validation**

Start the founder-only read pilot. Live ownership changes wait for the Identity contract, including how the username and Instagram claim journey handles existing and automatically created accounts. Read [section 36 of the PRD](../super-admin-v1-prd.md#36-start-the-founder-pilot) and [architecture B8–B11](../super-admin-v1-architecture.md#b8-migration-and-launch-review).

## Reproduce

Run inside this directory. The package is independent of the main app. Node 24.14.0, @dbml/core 13.1.1 and @electric-sql/pglite 0.6.3 were used for this review.

```sh
npm install --ignore-scripts --no-audit --no-fund
npm test
```

Both scripts load [the proposed model](../super-admin-v1-schema.dbml) into temporary, in-memory databases and close them after testing. They require no application credentials, production connection or database migration. Pass a DBML file path as the first argument to either script for a different revision. Use trusted local input only. Dependencies must be available before running offline.

## Results from this revision

| Variant | Tables | Foreign keys | Explicit checks | Passing cases |
|---|---:|---:|---:|---:|
| V1 | 18 | 31 | 122 | 91 |
| Full design | 22 | 39 | 151 | 91 |

The v1 test removes the four outreach tables and their foreign keys. The full test exercises the same rules with those tables present. Outreach commands remain blocked in both. These are logical exports. Production migrations must explicitly omit deferred dispatch permissions, jobs and dependencies.

| Cases per variant | What is exercised |
|---|---|
| 20 login changes | Allowed pair transitions, incorrect users, expired proof, replay and mismatched receipts |
| 17 publication changes | Private drafting, review, withdrawal, republication, changed source and removal |
| 5 ticket contexts | Public profile assistance keeps the submitted publication and account together |
| 15 independent claim outcomes | No founder action or ticket required for a valid external completion. Reject draft, withdrawn, stale, conflicting and repeated outcomes. Keep the claimant’s history scope. |
| 12 founder access cases | Single grant per deployment, session limits and exact session, grant version, preview and target for confirmation |
| 8 verification cases | Evidence locator required at issue, erasure, invalidation and a fresh decision |
| 9 moderation cases | Exact applied action, resource type, resource ID and selected restriction. Restoring one leaves another in force. |
| 5 audit and outreach cases | Founder attribution, one applied receipt per decision and disabled outreach |

The case counts include successful and rejected statements. A separate assertion checks that erasure and invalidation succeeded. The scripts do not exercise a live authentication provider.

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
