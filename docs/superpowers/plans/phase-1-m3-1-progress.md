# M3.1 · Experiences storage and compatibility

Local checkpoint, 16 December 2026. The compatibility change in ddcb03d1 precedes schema 0081. Keep the public and owner category contracts at eight until activation. The Guide item type named experience remains independent.

## Rollout

1. Verify backup and restore evidence before any live rollout. Rehearse compatibility readers and writers first, then migration 0081, then start matching application processes. The new account writer needs 0081. Check the schema floor in deployment and smoke checks.
2. New accounts, approved claims and both recovery paths fill missing settings in the account transaction. The migration permits private drafts. The database blocks publication and category pinning. Generic access previews reject hidden Experiences even for owners.
3. For a separately approved maintenance run, use the internal backfillCategories helper with the owner pool and a null initial cursor. Save next only after success. Continue until null, then recheck from the beginning for zero inserts. A failed batch rolls back. Preserve the original eight rows, pins, visibility and order. Inspect partial accounts separately and stop on any discrepancy. No production batch was run.
4. Keep navigation, samples, public discovery and sharing disabled for Experiences. Before activation verify the expanded client contract, visibility controls, taxonomy, pinning and legacy tab conflicts. Services remain deferred. M3.2 covers recommendation authorship and list membership.

## Local evidence

- Windows server suite passed 7,200 tests with 29 skipped. Two Linux deployment suites were excluded.
- PostgreSQL passed 230 checks in the broad run. After recovery and access changes, 96 checks passed in five focused suites, including lifecycle counters, access, category upgrades, recommendations and claims. Runs overlap.
- Public profile, settings and Phase 1 UI selection passed 876 tests. Chromium passed G05 profile visibility and A08 claim and reauthentication. Both disposable environments reported cleanup.
- The plan checker passed. The full TypeScript check still reports 137 diagnostics under tunes/client. No server diagnostics were reported.

G06 and G09 manual acceptance, Linux deployment verification, approved restore and rollback rehearsal, and deferred UAT-006 wording remain release work. No push or deployment performed.
