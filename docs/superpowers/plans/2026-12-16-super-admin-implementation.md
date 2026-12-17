# Explorers Super Admin · post-UAT implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver the founder's December 16 changes in individually reversible increments, while keeping the public product available and ownership changes disabled.

**Architecture:** The private React entry calls the founder API. PostgreSQL holds canonical domain data, narrow admin commands and audit receipts. Background processing handles reporting, delivery and agent work outside the public request path.

**Tech Stack:** Node 24.22.1, npm lockfiles, React/Vite, TypeScript, Express, PostgreSQL 15, pg, Socket.IO, Vitest, Playwright and disposable Docker fixtures.

**Spec:** [PRD](../../product/super-admin-v1-prd.md) · [Original plan](2026-12-14-super-admin-v1.md) · [Original test matrix](2026-12-14-super-admin-v1-tests.md) · [UAT evidence](2026-12-15-super-admin-uat.md) · [Analytics](2026-12-16-super-admin-analytics.md) · [Chat](2026-12-16-support-chat.md) · [Prototype](2026-12-16-support-chat.html) · [Seeding foundation](2026-12-15-super-admin-seeding.md) · [Seeding UAT](2026-12-16-super-admin-seeding-uat.md) · [Identity inventory](../../architecture/account-access-inventory.md).

## Founder decisions and delivery order

This is the execution index for the next iteration. December 16 decisions below replace conflicting older UI requirements. Retain previous security, privacy, test and rollback obligations. The founder reviewed a synthetic build. No production, authentication or overall acceptance sign-off is implied.

| Order | Deliverable | Dependency and exit |
|---|---|---|
| A | Full-height navigation, clear health, exact audit links | Start A1. Recheck the reported responsive bug on the existing build first. |
| B | Account, user and content navigation | After A1. Read-only assistance can ship without ownership writes. |
| C | Founder content operations and undo | After B. Before turning on writes, prove restoration and legacy hold safety. |
| D | Growth, nine analytics reports, account metrics and maps | Specify events immediately alongside A. Start aggregation independently. Require isolation before use. |
| E | One support chat per user with several tickets | Start storage design alongside B. Separate founder, requester and delivery releases. |
| F | Seed inventory, suggestions, agent setup and publication | Queue UX can follow A1. Durable account handoff requires approved Identity behavior. |
| G | Security, ownership and account-only lifecycle | Inventory and simulation now. Real changes wait for Identity, safe cleanup and independent qualification. |
| Q | Combined acceptance and staged rollout | Run applicable gates per increment. One joint walkthrough on the integrated candidate. |

The primary session owns routing, migration order, contract reconciliation and final acceptance evidence. Give each worker one task and its dependencies. A second reviewer checks the diff against its negative tests. Do not run concurrent writers against shared contracts, migration heads, the built dashboard or the same database fixture. Merge the tested increment before a dependent task starts. A blocked release must not delay unrelated development.

## Global Constraints

- Reviewed baseline `9ffaefee` on isolated `codex/super-admin-visibility`. Do not infer remote parity from this checkout. Verify the integration target, Identity changes and available migration number before integration.
- Maintain /super-admin on the main origin with separate founder Google client, verified subject, grant, session, CSRF and server checks. No signup, role based on email alone or creator session fallback. Keep credential replacement in the existing audited operator procedure. No production access from tests.
- The dashboard is ahead of deployed functionality. [Configuration](../../../tunes/server/admin/config.ts) limits decisions to loopback test and seeding to test. [Pilot host](../../../tunes/server/test/uat/pilotHost.ts) injects seed routes. Keep those gates. New release adapters require separate permission and role proof. Never promote a pilot credential, identity simulator, test cookie or fixture SQL function.
- No live transfers or claims until the separate username/Instagram plan is approved. Never infer ownership from an email, public handle, support message, URL or empty membership. No silent merging, automatic blank account on claim, permanent user deletion, owner-confirmation requirement for founder deletion or static PIN.
- Music is retired in product UI. Preserve shared migration and deployment contracts named Music and keep Socket.IO available. Exclude Music from current category choices. Support Places, Guides, Movies & Shows, Books, Games, Apps & Tools, Products and People.
- No general admin access for MCP. Agent schedules and research stay external. Founder approves each publication including updates. Automated validation and free username alternatives are allowed. No automatic publication policy, outreach, bulk onboarding, staff invitations or personal messaging in this release.
- Private inspection remains purpose-bound, temporary and audited. Protect results, thumbnails, histories, caches and browser back navigation after inspection ends or access changes. Never use a visible UI control as authority.

## Review Focus

1. An already authenticated claimant owns another profile and a second browser changes the target during review. Preserve both accounts and reject stale authority (G2, F4).
2. A recommendation belongs to two lists and its slug, pins or media change before undo. No partial overwrite or orphan cleanup (C1–C3).
3. A user who has already read a message reconnects after an edit and a private note. Only the public correction arrives (E1–E4).
4. Missing days, anonymous visits and seeded inventory make a growth chart look healthier than reality. Report unknown coverage and keep denominators distinct (D1–D4).
5. A delayed deletion worker races cancellation after a database restore. Stale jobs cannot touch a login, shared file or new schedule (G3–G4, Q2).

## File map and integration rules

Paths in tasks use these roots. A leading + marks a proposed file. New interfaces are proposed contracts. Use existing validators and types when equivalent.

| Prefix | Directory | Responsibility |
|---|---|---|
| UI | explorers-earth/src/admin | Private shell, detail screens and browser state |
| WEB | explorers-earth/src | Requester experience |
| API | tunes/server/admin | Founder routes, authenticated reads and commands |
| SRV | tunes/server | Domain services, repositories and authorization |
| SH | tunes/shared/admin | Validated shared contracts |
| DB | tunes/migrations | Append-only changes |
| TEST | tunes/server/test | Vitest and UAT fixtures |
| ROOT | . | Cross-application tests and deployment |

**For each route** update SH/capabilities.ts, API/workspace.ts, API/config.ts and UI/routes.tsx where relevant. Scope new operations separately and default off. Verify path and method rejection, stale session, wrong origin, missing capability and direct-object access. Restrict public requester routes to SRV/routes/support.ts and its requester role. Never expose private DTOs there.

**For each schema change** allocate the next free migration number when serial integration starts. Names below are suffixes, not reserved numbers. The reviewed head is `0087_super_admin_content_actions`. Recheck allocation before using 0088 or any later number. Never edit applied migrations. Run `git grep -l 0087_super_admin_content_actions` with the actual head substituted after each migration. Review every consumer, preserving historical expectations. Update tunes/shared/music-migration-contract.ts, tunes/deployment/admin-schema.mjs, fixtures/db/music-runtime-table-manifest.json, docs/architecture/music-documentation-contract.json, affected compose pins, rehearsal and smoke contracts together. Verify the generated PostgreSQL 15 fingerprint independently. Narrow grants in SRV/db/adminRoles.ts and SRV/db/music-runtime-role.ts. Deny direct runtime table writes. Rehearse fresh, upgrade, restore, reprovision, duplicate and rollback-reader paths. Backfill in bounded restartable batches, compare totals and orphan counts before switching reads. Revoke new commands on rollback without discarding history. Run the DB gates below.

**For each mutation** domain validation and server-authorized scope precede a durable request key. Bind actor, target, proposed payload and relevant versions. A matching retry returns its existing outcome. Reject key reuse with changed payload. Keep business effect and receipt together. Use the original decision preview, fresh verification, confirmation and reconciliation protocol for privileged changes. Chat replies use authenticated support commands. Audit actor, action, time, reason, target, outcome and protected revision reference. Keep sensitive values out of logs.

## Execution checklist

Task IDs below belong to the December 16 plan. Prefix them with the date when referencing work from older F, G or Q plans. A migration and its contract updates belong to the same increment. Within each workstream follow numeric order, except that Q1 is reusable as soon as reporting starts. B3 requires B2. New D4 data layers require B2 and D1, while layout and controls for existing measures can proceed independently. E2 requires A1 and E1. Synthetic F4 can start with F1/F2 and fixture-only authority, independently of external MCP. Live F4 requires the original H4 gates including approved Identity, staffed Help, public reader parity and qualified cleanup. G3 can start after the H2a guard, S3 and S5, before live H2b. H2b and G4 require qualified H6 owner-path cleanup. Leave dependent checks blocked in Q2 until their gates pass.

Each task is one review and commit boundary. The assertion is the required behavior to encode in the named test using its fixtures. A red run must fail on the behavior, not configuration. Reuse the exact command for green, run the related regression gates and stage only reviewed task files and required contracts.

### A · Navigation and operational clarity

**December 16 implementation review**

- A1 used reduced viewport sizes and double pixel density. Native browser zoom still needs manual verification.
- A2 preserves the time of a stale service observation while marking current health unknown. A missing report alone cannot establish whether the operator configured monitoring.
- A3 resolves older public item events on demand by exact ID and type through the existing authorized content query. Private or missing targets stay unavailable. Test sessions with Audit and Seeding can open the latest founder edition reviews from Audit, then view the exact historical approval, change request or publication. The Seeding run history opens exact retained client/run tuples, including older runs. Global Audit run events and ambiguous withdrawal evidence remain open.
- B1 reused the existing record and history APIs. The original reader already passed the two-membership assertion. The pilot fixture failed until the additional membership was added. The UI shows session count only. Individual session metadata remains outside the reader. Review any extension with Identity before exposing more. Ownership writes remain off.
- Automated checks passed for 171 frontend tests, 493 server and contract tests, 21 browser tests and 9 PostgreSQL integration tests including the eight-scenario walkthrough. The frontend type check passed and the backend baseline reported 137 existing diagnostics. Founder acceptance and deployment remain separate.

#### A1 · Fix the navigation shell

**Files** `UI/Shell.tsx` · `UI/admin.css`

- [x] In `ROOT/explorers-earth/e2e/admin/dashboard.pw.ts`, add “Reopen after resizing”. Assert `expect(await rail.boundingBox()).toMatchObject({y:0})`.
- [x] Run `npm --prefix explorers-earth run test:admin:e2e` and verify the expected failure.
- [x] Navigation({close,count}) stays shared. Put branding and toggle at the top of the full-height desktop rail. Offset header and main by the same width. Replace the reversed compact rules at 768–1039px with explicit expanded/collapsed state. Persist only desktop preference. At 767px and below use an independent dismissible drawer. Verify toggle twice, rotation, route changes, Escape, focus return, keyboard skip, icon labels, zoom and no clipping at 390/767/768/1039/1040/1440px.
- [x] Repeat the command and require green with the new case executed.
- [x] Review the scoped diff and commit with `git commit -m "A1 Fix the navigation shell"`.

#### A2 · Explain health and partial history

**Files** `UI/metrics/Operations.tsx` · `UI/Common.tsx` · `UI/accounts/Activity.tsx` · `+UI/metrics/HealthHelp.tsx`

- [x] In `UI/metrics/M6.test.tsx`, add “No observation is unknown”. Assert `expect(screen.getByText(/No recent report/)).toBeVisible()`.
- [x] Run `npm --prefix explorers-earth run test:unit -- src/admin/metrics/M6.test.tsx` and verify the expected failure.
- [x] describeHealth(key:string,state:HealthState) returns {label, meaning, nextStep}. Keep Today. Name affected jobs and last observations. Explain every check on focus, tap and hover. Distinguish unconfigured, stale, failed, healthy and unavailable media. Explain 30-day grace, overdue by 60 minutes and 25 displayed rows. For partial activity show earliest available record if known, no claim of completeness or Retry unless fetch failed. Extend R1.test.tsx for the River Club case.
- [x] Repeat the command and require green with the new case executed.
- [x] Review the scoped diff and commit with `git commit -m "A2 Explain health and partial history"`.

#### A3 · Link historical evidence to exact records

**Files** `UI/Audit.tsx` · `API/audit.ts` · `+UI/auditTarget.ts`

- [x] In `UI/__tests__/R4.test.tsx`, add “Missing target never opens another record”. Assert `expect(auditHref(removed, grants)).toBeNull()`.
- [x] Run `npm --prefix explorers-earth run test:unit -- src/admin/__tests__/R4.test.tsx` and verify the expected failure.
- [ ] Export AuditRow from UI/Audit.tsx. auditHref(event:AuditRow,grants:readonly string[]):string|null maps a validated target kind plus retained stable ID to the account, user, item, ticket, seed edition, run or settings section. Extend the event DTO where target context is absent. Never guess from display names or follow a stored URL. Reauthorize on landing. Preserve filters, pagination and scroll. Test deleted, masked, renamed, unauthorized and unsupported targets. Wire destinations introduced by E and F in those tasks and use a disabled reason until then. Read retained founder Seeding review events with both Audit and Seeding authorization. An edition link requires the verified client, draft and revision tuple and an exact historical reader. A run link requires the verified client and run tuple with an exact read independent of the latest-run limit. Test superseded editions, repeated run IDs under different clients, older runs and unavailable targets. Keep unrestricted client event metadata out of Audit.
- [x] Repeat the command and require green with the new case executed.
- [x] Review the scoped diff and commit with `git commit -m "A3 Link historical evidence to exact records"`.

### B · Users, accounts and content browsing

#### B1 · Clarify login access and managed accounts

**Files** `UI/accounts/User.tsx` · `UI/ManageLogin.tsx` · `UI/accounts/Directory.tsx` · `SH/records.ts` · `API/lookup.ts` · `TEST/uat/pilotData.ts`

- [x] In `TEST/admin/R1.integration.test.ts`, add “One login with two memberships”. Assert `expect(new Set(user.accounts.map(a=>a.id))).toEqual(new Set([river,second]))`.
- [ ] Run `npm --prefix tunes run test:admin-db -- server/test/admin/R1.integration.test.ts` and verify the expected failure.
- [ ] Extend GET /users/:id with provider, verification, active session count and available sign-in evidence. Render full email, copyable auth_user.id, count and all managed accounts with ID, photo, username, type and status. Remove View content. Show former links separately. Add Access & Security with review from either side, restricted session details and ticket links. Keep writes off. Use synthetic zero, one and two membership pairs with only one initial binding per login per 0022. Update UI/__tests__/H1.test.tsx and fixture totals.
- [x] Repeat the command and require green with the new case executed.
- [x] Review the scoped diff and commit with `git commit -m "B1 Clarify login access and managed accounts"`.

#### B2 · Organize the account by category

B2 and B3 share migration 0085 because the account projection and both browse views depend on the same visibility rules. Category totals count each allowed content record once. List recommendations use the existing content query with a parent filter so large lists can page and each inspected row follows the existing audit path. Closing inspection clears the account content memory.

Global Content binds signed page links to the session, inspection, filters and sort. Equal sort values fall back to item ID and kind. Detail requests use the item ID, owner, type and revision. The account Analytics tab follows D4.

**Files** `UI/accounts/Account.tsx` · `UI/accounts/Links.tsx` · `UI/Content.tsx` · `UI/ProfileEditor.tsx` · `API/lookup.ts` · `SH/records.ts` · `DB/0085_super_admin_content_browsing.sql`

- [x] In `UI/__tests__/R1.test.tsx`, add “All eight categories with scoped counts”. Assert `expect(screen.getAllByRole('link',{name:/Browse category/})).toHaveLength(8)`.
- [x] Run `npm --prefix explorers-earth run test:unit -- src/admin/__tests__/R1.test.tsx` and verify the expected failure.
- [x] Extend GET /accounts/:id with categoryCounts keyed by category for permitted rows only. Fetch private counts through the inspection scope. Lead Account content with counts, nested lists, standalone recommendations and Guides under Guides. No double counting across lists. Keep title, visibility, update date, per-item URL and QR. Distinguish item and account restrictions. End inspection clears all scoped data. Keep profile fields, username, Personal/Creator/Business, verification, manager, messages and activity easy to find. Add Analytics via D4.
- [x] Repeat the command and require green with the new case executed.
- [x] Review the scoped diff and record B2 and B3 together with their shared migration.

#### B3 · Make content search and detail predictable

**Files** `UI/Content.tsx` · `UI/accounts/ItemDetail.tsx` · `UI/ui.ts` · `API/records/inputs.ts` · `SH/records.ts` · `DB/0085_super_admin_content_browsing.sql`

- [x] In `TEST/admin/R1.integration.test.ts`, add “Stable paging across equal dates”. Assert `expect(new Set([...first,...second].map(r=>r.id)).size).toBe(first.length+second.length)`.
- [x] Run `npm --prefix tunes run test:admin-db -- server/test/admin/R1.integration.test.ts` and verify the expected failure.
- [x] POST /content/query extends ContentFilter with direction asc or desc, existing sort keys and category/type. Bind cursor to scope, sort and direction with stable kind and ID tie breakers. Show category, item count with units, owner, publication, guest visibility and updated date. Sort applicable headers with indicators. POST /content/detail opens the exact ID and revision, showing content before diagnostics. Returning preserves filters, scroll and selection. Verify all eight categories and private denial. Keep aggregate statistics in Analytics.
- [x] Repeat the command and require green with the new case executed.
- [x] Review the scoped diff and record B2 and B3 together with their shared migration.

Initial implementation was verified with 179 frontend tests, 493 server and contract tests, 21 Playwright tests, and 13 PostgreSQL tests including all eight automated founder walkthrough scenarios. The selected release checks include a signed 0084 to 0085 upgrade. Founder acceptance remains a separate manual review.

### C · Content changes and reversal

#### C1 · Capture reversible changes before allowing writes

The transaction-local capture now handles recommendations, lists and guides. It records parent positions, pins, linked collection revisions, redirects, guide sections and media references. The encrypted envelope binds the snapshot to its revision record ID. PostgreSQL tests cover a recommendation shared by two lists, rollback before archive, and a private guide with a linked list.

Migration 0086 adds the private encrypted store, bounded expiry cleanup, automatic erasure when an account reaches its permanent deletion state, and checks that keep referenced media out of normal cleanup. It grants no content-history writer to application roles. The 0087 pilot already writes these snapshots atomically for list and guide edit/archive. Recommendation mutation, shared graph restore and production qualification remain open. The founder approved a 30-day undo window. Set the expiry from the database time of the original capture and keep it fixed on retries. Permanent deletion must erase the account’s snapshots and media references even when the undo window is still open. The existing pilot uses the gated private content-history commands. There is no public writer or production undo capability.

**Files** `SRV/repositories/explorersRecommendationRepository.ts` · `+API/contentHistory.ts` · `DB/0086_super_admin_content_history.sql`

- [x] In `TEST/explorers-recommendations.integration.test.ts`, add “Archive shared recommendation with two parents”. Assert `expect(snapshot.parents.map(p=>p.position)).toEqual([2,5])`.
- [x] Run `npm --prefix tunes run test:admin-db -- server/test/explorers-recommendations.integration.test.ts` and verify the expected failure.
- [ ] captureRevision(tx:PoolClient,target:ContentTarget):Promise<ContentRevision> locks the account and affected graph in deterministic order. Store encrypted before-state, parent positions, pins, slugs, redirects, guide structure, media references, visibility, versions, actor and retention metadata in ops.content_revisions. Protect restorable media from garbage collection until expiry. Define and approve retention before activation. Exercise failure rollback and targeted erasure. Existing archive removes links and pins.
- [x] Repeat the command and require green with the new case executed.
- [ ] Review the scoped diff and commit with `git commit -m "C1 Capture reversible changes before allowing writes"`.

PostgreSQL verified migration from the prior head, runtime role isolation, the active and expired media cases, and erasure from an account tombstone. Normal media deletion and both movie retirement paths respect active holds. The lifecycle worker still requires the account-only deletion redesign before enabling founder deletion.

#### C2 · Add founder content commands

The content command pilot connects list and guide title and description edits and archive to the private snapshot store. It uses a confirmed, versioned decision and commits the snapshot, retained media, mutation and audit receipt in one transaction. The command role receives permission to execute the scoped routine, and direct snapshot table privileges remain denied. 0088 adds confirmed publication changes for the eligible list and guide pilot. Recommendation commands, creation, broader publication changes and production rollout have separate gates. The pilot requires a fresh founder session and an exact public list or guide for edit and archive. It rejects archives that would discard existing pin state. Successful retries return the original receipt.

**Files** `API/decisions.ts` · `UI/DecisionReview.tsx` · `UI/accounts/ItemDetail.tsx` · `+SH/contentDecision.ts` · `+API/contentCommands.ts` · `+DB/admin_content_commands.sql`

- [ ] In `TEST/admin/decisions.integration.test.ts`, add “Cannot commit a stale preview”. Assert `expect(staleCommit.status).toBe(409)`.
- [ ] Run `npm --prefix tunes run test:admin-db -- server/test/admin/decisions.integration.test.ts` and verify the expected failure.
- [ ] Extend POST /actions/preview and /actions/commit with discriminated create, edit, publish, unpublish and archive actions for list, guide and recommendation. Bind account, item or creation scope, category, revision, dependents and reason. Use narrow commands and existing validation without impersonation. Capture C1 in the same transaction. Confirm target and affected items. Respect separate private visibility and existing holds. Unpublish returns to draft without preventing future creator publication. Delete is recoverable archive. Reconcile retries via GET /actions/:requestKey. Test each kind, category constraints, duplicate requests and public URL/cache effects.
- [ ] Repeat the command and require green with the new case executed.
- [ ] Review the scoped diff and commit with `git commit -m "C2 Add founder content commands"`.

#### C3 · Implement undo and retire routine hide controls

The list and guide pilot records the post-change graph and allows one successful reversal per action. Undo checks the current graph, expiry, media references and availability, and the original URL before applying. Archived items can reopen from their Audit event. The built dashboard rehearsal covers edit, archive, undo, repeat requests and conflicts from a creator edit, a reused public URL, or missing original media metadata. The guide command and built-browser tests confirm that publication, guide sections and links are preserved after undo. A linked-list change after preview blocks restoration. The 0088 extension adds founder Unpublish and Publish for eligible public lists and guides. The author’s public URL is reserved while withdrawn. To republish, the current revision must match an applied founder Unpublish receipt and the publication graph must match, including member recommendation revisions. Pinned lists keep the creator’s original publishing flow. The pilot leaves existing visibility holds and production behavior in place.

**Files** `API/contentHistory.ts` · `API/contentCommands.ts` · `UI/ModerationPanel.tsx` · `UI/HoldReviews.tsx` · `UI/Audit.tsx` · `+DB/admin_content_undo.sql`

- [ ] In `TEST/admin/moderation.integration.test.ts`, add “Undo cannot override a changed parent”. Assert `expect(result.outcome).toBe('conflict')`.
- [ ] Run `npm --prefix tunes run test:admin-db -- server/test/admin/moderation.integration.test.ts` and verify the expected failure.
- [ ] Add undo_content with revisionId and expected current versions to C2. Restore graph and media atomically, or reject conflicts including reused slugs, creator edits, expired evidence or a missing attachment. Reverse create by archiving. Append a compensating event. Verify two-list restore and original private visibility. Remove routine Hide and Restore from normal navigation. Preserve legacy enforcement, notices and appeals with a separate authorized review path. Inventory each active hold, require explicit safe disposition and verify guest visibility across direct URLs, search, QR and caches before any release. Never mass-release.
- [ ] Repeat the command and require green with the new case executed.
- [ ] Review the scoped diff and commit with `git commit -m "C3 Implement undo and retire routine hide controls"`.

### D · Measurement and geography

#### D1 · Define growth and engagement facts

The analytics specification defines the event sources, deduplication and coverage. A PostgreSQL test using canonical provenance verifies that a later claim adds a handover with zero new logins and zero new accounts that day. Migration 0089 records first onboarding and first original recommendation saves for ordinary creator transactions. Migration 0090 records first guest publication for owner-origin content created under its source coverage. Migration 0091 captures private daily growth summaries. The D2 chart reads those rows through an audited aggregate endpoint. 0096 adds a seven-day activation rate for fully mature and covered retained organic cohorts.

**Files** Existing `ops.creator_milestones` and `ops.daily_snapshots` in 0074, growth readers in 0076, activation source triggers in 0089, and the owning commands in `explorersAccountRepository.ts`, `explorersRecommendationRepository.ts` and `application/guides.ts`. Keep opt-in traffic in `explorersAnalyticsEventRepository.ts`. Introduce worker and migration changes when the owning-write and snapshot contracts are defined.

- [x] Preserve the existing later-claim regression in `TEST/admin/Metrics.integration.test.ts`, which asserts zero new users and accounts and one handover.
- [x] Exercise first onboarding and first original save through actual creator commands and the restricted database login. Verify rollback, replay, sample exclusion and edits to historical records.
- [x] Verify first guest publication against the canonical guest views. The restricted runtime cases cover direct publication, category and profile visibility, attaching a recommendation, restoring a guide, founder publication, sample conversion, replay and rollback.
- [x] Use `ops.capture_growth(date)` with separate login, account origin, first ownership, handover, onboarding, original save and first publication metrics. The worker retries only the previous 14 closed UTC days. The measurement plan records each source and coverage boundary. Capture preserves equal retries, records late retained evidence, labels unknown coverage and leaves older dates frozen. Traffic still uses its separate consented source.
- [ ] Repeat the command and require green with the new case executed.
- [ ] Review the scoped diff and commit with `git commit -m "D1 Define growth and engagement facts"`.


##### D1a implementation order from the owning-command review

1. Record the first transition to complete inside the existing account update transaction, after the account, category, presentation and media writes. Sample provisioning runs after that transaction. Preserve the first observation on retries or a later transition.
2. Record the first owner-created recommendation after validation and list membership writes in the existing idempotent recommendation transaction. Exclude both sample recommendations and sample lists. Provider-backed catalog entities can still carry an original owner recommendation.
3. Record first guest publication when an owner command changes canonical guest eligibility. Compare eligible content before and after relevant profile and category updates, collection creation and restoration, recommendation changes, and attachment. Current public state alone cannot distinguish earlier founder writes from the owner transition. Use durable origin wherever claimed samples or seeded content would otherwise pass the current flags.
4. Capture the first two facts through deferred database triggers on the actual owner transitions. The runtime role has no direct reporting table or function access. Keep reporting reads and worker processing outside the owner transaction. Use one database clock sample for synchronous occurrence and observation, and ensure retained origin evidence follows account erasure.
5. Set a fixed coverage start for the new producers. Assess activation only for fully observed cohorts and keep existing live sign-in and account creation definitions independent of later handovers. Cover duplicate, failed and delayed commands before enabling summary capture.

#### D2 · Deliver Overview, Growth, Content and Traffic

The daily Growth chart compares users and accounts over the selected closed UTC range. Migration 0093 restricts its audited read to the two version 2 totals. Coverage, capture times, gaps and zeroes are visible in the accessible table. Live totals and chart retries operate independently. Weekly and monthly groupings use the same daily report. They sum selected UTC dates, label clipped periods, and show complete, partial, missing and unavailable days for each metric. The existing 90-day bound applies. Growth CSV uses the same dates and grouping for both metrics and includes coverage per row. Missing and unavailable values remain blank and observed zeroes remain numeric. The unit suite and the built-browser walkthrough passed at phone width, including the downloaded CSV. Cumulative balances, exports from other reports and broader breakdowns remain pending.

**Files** `SH/metrics.ts` · `API/metrics/index.ts` · `API/metrics/period.ts` · `UI/metrics/Analytics.tsx` · `+DB/admin_report_series.sql`

- [ ] In `UI/metrics/M6.test.tsx`, add “New users and accounts have different series”. Assert `expect(series.map(d=>[d.users,d.accounts])).toEqual([[2,3],[0,1]])`.
- [ ] Run `npm --prefix explorers-earth run test:unit -- src/admin/metrics/M6.test.tsx` and verify the expected failure.
- [ ] Extend POST /analytics with dailyGrowth and validated grain day/week/month. Add daily and cumulative graphs from a known opening balance, net changes, origin and account type splits, creator and content rankings, distinct entities vs recommendations, outbound clicks, campaign sources and device coverage. Define metric tooltips, previous equivalent UTC period, incomplete-day marker, authorized drill-down and bounded CSV export with formula escaping. Update SQL and filter controls together. Existing 90-day raw cap stays. Quarter/year ranges use covered summaries only. Distinguish unknown, withheld and zero. Test unsupported filters and removal of Music from selectors.
- [ ] Repeat the command and require green with the new case executed.
- [ ] Review the scoped diff and commit with `git commit -m "D2 Deliver Overview, Growth, Content and Traffic"`.

#### D3 · Deliver Activation & Retention, Discovery, Seeding & Claims and QR

The Growth view now shows seven-day activation for retained organic first ownership from the audited series response. Fully covered and mature UTC cohorts enter the denominator. Younger and uncovered cohorts, deleted accounts and source gaps are shown separately. 0109 adds intermediate seven-day funnel counts from the original covered cohort, a dedicated Seeding & Claims export, and a consistent filtered QR share. Discovery search events, creator retention, seed-run trends, device and city dimensions still need committed data.

**Files** `SH/metrics.ts` · `API/metrics/worker.ts` · `UI/metrics/Analytics.tsx` · `+UI/metrics/Cohorts.tsx` · `+DB/admin_cohorts.sql`

- [ ] In `TEST/admin/Metrics.integration.test.ts`, add “Younger users stay out of day seven”. Assert `expect([report.eligible,report.returned]).toEqual([3,1])`.
- [ ] Run `npm --prefix tunes run test:admin-db -- server/test/admin/Metrics.integration.test.ts` and verify the expected failure.
- [ ] Add report section keys activation, discovery, seeding and qr. Use D1 milestones and F4 receipts when available. Define active creators by original creation/update/publication and visitor actions by meaningful discovery events. Report distinct daily/weekly/monthly populations, funnel drop-off, day 1/7/30 retention and weekly cohorts only with complete follow-up and permitted identifiers. Keep unlinked anonymous traffic aggregate. Show searches, zero results and result clicks without exposing private query text. Distinguish agent batches, unique profiles, published editions and actual claims. Report tagged QR views, never physical scans. Gate unsupported measures as unavailable.
- [ ] Repeat the command and require green with the new case executed.
- [ ] Review the scoped diff and commit with `git commit -m "D3 Deliver Activation & Retention, Discovery, Seeding & Claims and QR"`.

#### D4 · Show Geography and per-account analytics

The current country SVG, zoom/reset controls and accessible country table work at phone widths. The data contract still supplies countries only. City, growth layers and per-account analytics remain open.

**Files** `API/auth/requireFounder.ts` · `API/metrics/index.ts` · `UI/metrics/Geography.tsx` · `UI/metrics/metrics.css` · `UI/accounts/Account.tsx` · `SH/metrics.ts` · `+DB/admin_geo_scope.sql`

- [ ] In `ROOT/explorers-earth/e2e/admin/dashboard.pw.ts`, add “Map and controls visible on a phone”. Assert `await expect(page.getByLabel('Country distribution')).toBeVisible()`.
- [ ] Run `npm --prefix explorers-earth run test:admin:e2e` and verify the expected failure.
- [ ] Extend POST /analytics/geo for users, new users, active users, accounts, creators, businesses and recommendations alongside existing layers. Separate snapshot, registration, visitor and place location. Drill country to region to city only with approved coarse data. Suppress small groups and derived differences. Remove 700px map suppression. Verify in dashboard.pw.ts at 390, 700, 701 and 1440px, including map failure and sortable table. Add POST /analytics/accounts/:id under the report pool, with scoped views, lists, QR, geographic and engagement data. Test wrong-account drill-down and privacy leakage with real DB fixtures.
- [ ] Repeat the command and require green with the new case executed.
- [ ] Review the scoped diff and commit with `git commit -m "D4 Show Geography and per-account analytics"`.

### E · Support conversations

#### E1 · Migrate one continuous support timeline per user

The requester read starts as a test-only read through the existing requester login. Resolve the current retained authenticated contact on every read. The authenticated user key is opaque text. A conversation, email, guest cookie, account membership or cursor alone cannot authorize it. Derive ticket metadata from requester-visible messages and state changes so an internal note cannot affect order, version, timestamps or unread counts. Use a private monotonic position for future catch-up instead of a message timestamp. Allocate positions under a per-conversation lock shared by live writes and bounded historical imports. Bind opaque tokens to the current conversation, authenticated session, audience and direction. Prove same-time paging, late historical imports, contact erasure, guest isolation, session revocation and unchanged legacy acknowledgements before enabling a requester cursor.

**Files** `SH/inbox.ts` · `SH/support.ts` · `API/inbox.ts` · `SRV/application/support.ts` · `SRV/routes/support.ts` · `+DB/support_conversations.sql`

- [ ] In `TEST/admin/S2.integration.test.ts`, add “Two tickets share one chat and private sequences are invisible”. Assert `expect([chats.length,chat.tickets.length,afterNote.cursor]).toEqual([1,2,before.cursor])`.
- [ ] Run `npm --prefix tunes run test:admin-db -- server/test/admin/S2.integration.test.ts` and verify the expected failure.
- [ ] Create unique authenticated-user conversations, ticket association, encrypted standalone messages, per-audience ordered timeline references and per-viewer acknowledgments. Preserve existing ticket keys, opening-message constraints and per-ticket requester_sequence. Backfill by verified auth_user_id with stable ordering and restart checkpoints. Keep guest requests separate even with identical email. Preserve legacy reads, retention and legal holds. Return {items,next,unread,tickets} from POST /inbox/conversations/:id/timeline and requester GET /conversation under existing support mount. Never serialize admin data into requester payloads. Keep ops_support_login separate from the founder role.
- [ ] Repeat the command and require green with the new case executed.
- [ ] Review the scoped diff and commit with `git commit -m "E1 Migrate one continuous support timeline per user"`.

#### E2 · Move Inbox to chat and inline tickets

The per-ticket founder composer groups the text field, audience and action. Private notes save directly. Public replies still require preview and confirmation. The phone-width browser flow confirms both actions and unchanged requester visibility. The opt-in founder preview now shows inline cards for the verified requester's tickets, with keyboard jumps and links to each ticket's existing actions. The browser test verifies targeted replies at phone width, a separate guest, and private-note isolation. Founder history pagination, standalone chat composition and independent chat lifecycle remain pending.

**Files** `UI/support/Inbox.tsx` · `UI/support/Thread.tsx` · `API/inbox.ts` · `SH/inbox.ts` · `+UI/support/Composer.tsx`

- [ ] In `UI/support/Inbox.test.tsx`, add “Close chat without closing either ticket”. Assert `expect(ticketStates).toEqual(['in_review','waiting'])`.
- [ ] Run `npm --prefix explorers-earth run test:unit -- src/admin/support/Inbox.test.tsx` and verify the expected failure.
- [ ] Use the approved prototype inside Shell. Add POST /inbox/conversations/:id/commands with discriminated message, note, open, close, create_ticket and ticket_update. Keep existing investigation links and separate authors. General messages require no ticket. Explicit Reply chip applies once. Structured submissions create a ticket. Resolve, reopen, set waiting party, follow-up and reason on the targeted ticket only. A closed chat with unresolved work stays in the ticket queue. Due reminders surface independently. Separate unsent drafts by conversation, audience and ticket. Keep standalone delivery off until E3. Account mutations stay in account management.
- [ ] Repeat the command and require green with the new case executed.
- [ ] Review the scoped diff and commit with `git commit -m "E2 Move Inbox to chat and inline tickets"`.

#### E3 · Deliver requester chat and audited corrections

**Files** `WEB/features/Support/HelpPanel.tsx` · `SRV/application/support.ts` · `SRV/routes/support.ts` · `API/inbox.ts` · `+DB/support_revisions.sql`

- [ ] In `TEST/admin/S3.integration.test.ts`, add “Edit after the requester read the original”. Assert `expect(delta.items.map(m=>m.body)).toEqual(['Corrected text'])`.
- [ ] Run `npm --prefix tunes run test:admin-db -- server/test/admin/S3.integration.test.ts` and verify the expected failure.
- [ ] Add requester POST /conversation/messages with requestKey, optional ticket reference, body and cursor. Authenticate from session. Show one timeline with ticket cards, status, appeal and targeted follow-up. Add edit_reply(messageId,expectedVersion,body,reason) for authorized founder replies. Append encrypted history and increment public change cursor even after read. Preserve legacy ticket sequence and show corrected text on legacy reads. Exclude notes from preview, timestamps, exports and email. Exercise chat transfer isolation, private history, revocation and separate guest flow in two real browser contexts.
- [ ] Repeat the command and require green with the new case executed.
- [ ] Review the scoped diff and commit with `git commit -m "E3 Deliver requester chat and audited corrections"`.

#### E4 · Deliver changes and recover after outages

**Files** `SRV/routes/support.ts` · `API/inbox.ts` · `TEST/uat/pilotHost.ts` · `+SRV/socket/supportGateway.ts` · `+WEB/features/Support/sync.ts` · `+DB/support_delivery.sql`

- [ ] In `TEST/uat/support.integration.test.ts`, add “Reconnect after losing the acknowledgment”. Assert `expect(delivered.filter(m=>m.id===sent.id)).toHaveLength(1)`.
- [ ] Run `npm --prefix tunes run build:admin-uat && npm --prefix tunes run test:admin-db -- server/test/uat/support.integration.test.ts` and verify the expected failure.
- [ ] Write a durable outbox record with each committed public change. Use same-origin dedicated Socket.IO support paths with separate authenticated audiences and revocation. Emit cursor hints only. syncAfter(cursor:string) fetches bounded pages and merges by message ID/version. Include reconnect, multi-tab and polling fallback with backoff. Update test proxy, CSP, pilot request allowlist and release admission together. Verify staff-only notes never wake a requester and public pages work while gateway is down. Disable sockets independently.
- [ ] Repeat the command and require green with the new case executed.
- [ ] Review the scoped diff and commit with `git commit -m "E4 Deliver changes and recover after outages"`.

#### E5 · Qualify optional support images and deferred mail

**Files** `SRV/application/support.ts` · `WEB/features/Support/HelpPanel.tsx` · `UI/support/Composer.tsx` · `+SRV/application/supportImages.ts` · `+DB/support_media.sql`

- [ ] In `TEST/admin/S1.integration.test.ts`, add “A private note image cannot be downloaded by its requester”. Assert `expect(requesterDownload.status).toBe(404)`.
- [ ] Run `npm --prefix tunes run test:admin-db -- server/test/admin/S1.integration.test.ts` and verify the expected failure.
- [ ] Issue a short-lived private upload intent bound to message, audience and actor. Start with one JPEG, PNG or WebP up to 5 MiB. Quarantine, validate dimensions and actual bytes, scan and re-encode before release. Recheck access per fetch, erase abandoned files and test interrupted upload. Ship text separately if storage or validation is unavailable. Reserve delayed unread email delivery via E4 outbox with verified contact, opt-in, offline and read checks, coalescing and generic login links. Test non-delivery with a fake sink. No external mail or user-to-user rollout.
- [ ] Repeat the command and require green with the new case executed.
- [ ] Review the scoped diff and commit with `git commit -m "E5 Qualify optional support images and deferred mail"`.

### F · Seeding

#### F1 · Show seeded inventory and next actions

**Files** `UI/Seeding.tsx` · `UI/SeedReview.tsx` · `SH/seedWorkspace.ts` · `API/seeding.ts`

- [x] In `UI/Seeding.test.tsx`, add “Published version alongside a pending revision”. Assert `expect([row.publishedRevision,row.reviewRevision]).toEqual([1,2])`.
- [x] Run `npm --prefix explorers-earth run test:unit -- src/admin/Seeding.test.tsx` and verify the expected failure.
- [x] Extend POST /seeding/query summaries with per-edition categories, list/guide and unique recommendation counts, run reference, publication dates, ownership and stable accountId when mapped. Keep pages of 25, avoid full editions per row. Filter owned and unclaimed with a separate unpublished state. Offer state-appropriate row actions and sticky review controls using existing confirmation, evidence, revision and digest checks. Test stale editions, prior approval replay, public preview link and both directions of navigation. No invented account links before F4.
- [x] Repeat the command and require green with the new case executed.
- [x] Review the scoped diff and commit with `git commit -m "F1 Show seeded inventory and next actions"`.

Verified separately with focused UI tests and six PostgreSQL seed publication cases. The inventory shows the review and publication versions, source runs and edition counts. The published page uses the existing test preview. Account links depend on the durable F4 mapping.

#### F2 · Explain suggestions and the pause switch

The dashboard now lists named suggestions, qualifying accounts, thresholds and verified matches when the current model can identify them. Place branches and Instagram identities use exact matches. The current schema has no authoritative app or product mapping to an Explorers account. Settings explains the pause switch and checks the settings version before saving.

**Files** `UI/Seeding.tsx` · `UI/Settings.tsx` · `SRV/application/seedOpportunities.ts` · `API/seeding.ts`

- [x] In `TEST/admin/seedOpportunities.integration.test.ts`, add “Two eligible recommenders for one branch and one for another do not qualify”. Assert `expect(suggestions).toHaveLength(0)`.
- [x] Run `npm --prefix tunes run test:admin-db -- server/test/admin/seedOpportunities.integration.test.ts` and verify the existing branch separation. New display assertions cover the fields previously absent.
- [x] Show Suggested profiles, evidence, human-readable subject, current count, threshold, existing matches and manual review. Count eligible public accounts once per Instagram identity (2), Google place ID (3), canonical app (3) or catalog product (3). Exclude seeded and private contributions. Do not group on names. Allow multiple branches per business. Update settings with version checks. Explain that Pause stops agent calls, approval and publication while preserving review, withdrawal and existing pages. Test fewer signals after removal, settings changes and active-client revocation.
- [x] Repeat the command and require green with the new case executed.
- [x] Review the scoped diff and commit with `git commit -m "F2 Explain suggestions and the pause switch"`.

#### F3 · Prepare external agent integration

Settings now shows the Seeding MCP integration and its synthetic test or unavailable status. An approved external gateway and real Codex and Claude connection checks remain outstanding.

**Files** `UI/Settings.tsx` · `SRV/mcp/seedAccess.ts` · `SRV/mcp/seedTools.ts` · `SRV/mcp/seedTransport.ts` · `ROOT/docs/operations/seeding-agent.md` · `+SRV/mcp/seedGateway.ts`

- [ ] In `+TEST/admin/seedGateway.integration.test.ts`, add “Two gateway connections compete for the final tool reservation”. Assert `expect(successes).toBe(1)`.
- [ ] Run `npm --prefix tunes run test:admin-db -- server/test/admin/seedGateway.integration.test.ts` and verify the expected failure.
- [ ] Add Settings → Integrations → Seeding MCP with unavailable/test/verified states. Build a separately gated adapter using an isolated command role and authenticated scoped clients. Provision, rotate, expire and revoke without revealing credentials. Preserve cross-instance 60 attempts per rolling minute at READ COMMITTED, including discovery and denials. Test run receipts, retry keys and disabled sync. Verify actual client interoperability separately for Codex and Claude before showing connection instructions as ready. Keep live access off. Future-host setup requires an approved endpoint and client authorization, never a founder cookie.
- [ ] Repeat the command and require green with the new case executed.
- [ ] Review the scoped diff and commit with `git commit -m "F3 Prepare external agent integration"`.

#### F4 · Bind approved publications to durable accounts

**Files** `SRV/application/seedPublication.ts` · `API/seeding.ts` · `UI/SeedReview.tsx` · `UI/accounts/Directory.tsx` · `+SRV/application/seedAccount.ts` · `+DB/seed_account_links.sql`

- [ ] In `TEST/admin/seedPublication.integration.test.ts`, add “Republish keeps the same account and stable URL”. Assert `expect(republished.accountId).toBe(first.accountId)`.
- [ ] Run `npm --prefix tunes run test:admin-db -- server/test/admin/seedPublication.integration.test.ts` and verify the expected failure.
- [ ] Rehearse synthetic publication independently of hosted MCP. Before live F4, satisfy the original H4 gates. Implement publishApproved(input:ApprovedEdition) returning {accountId,publicationId,revision}. Persist a unique draft-to-account mapping independent of rotating publication receipts. Lock identity, slug, edition, status and current domain versions. Allocate an available username before confirmation. On collision after approval refresh the proposed alternative for review. Publish via domain invariants with provenance and attribution, no artificial login. Enable Manage account by accountId and guest links by current username. Exercise eight categories, business locations, disclosure, search, sitemap, QR, correction/removal, withdrawal and republish. Reject changes after claim or intervening founder edit. Preserve accepted content and links for the owner. Keep fixture-only helpers out of production.
- [ ] Repeat the command and require green with the new case executed.
- [ ] Review the scoped diff and commit with `git commit -m "F4 Bind approved publications to durable accounts"`.

### G · Access and lifecycle

#### G1 · Restrict logins and revoke user sessions independently

**Files** `UI/accounts/User.tsx` · `API/decisions.ts` · `SRV/auth/canonicalApp.ts` · `+API/userAccess.ts` · `+DB/admin_user_access.sql`

- [ ] In `TEST/admin/H1.integration.test.ts`, add “Block one login without mutating its accounts”. Assert `expect(after.memberships).toEqual(before.memberships)`.
- [ ] Run `npm --prefix tunes run test:admin-db -- server/test/admin/H1.integration.test.ts` and verify the expected failure.
- [ ] Add scoped revoke_user_sessions, restrict_login and restore_login decisions against an authentication user and current security version. Preview all affected sessions and accounts. Reuse existing security-state version checks. Invalidate access across guarded routes, refresh and socket rechecks. Restore never revives old sessions. Verify unrelated users and separate founder sessions survive. Keep permanent user deletion out.
- [ ] Repeat the command and require green with the new case executed.
- [ ] Review the scoped diff and commit with `git commit -m "G1 Restrict logins and revoke user sessions independently"`.

#### G2 · Rehearse account connection and recovery

**Files** `UI/ManageLogin.tsx` · `SRV/auth/canonicalApp.ts` · `SRV/auth/initialAccount.ts` · `ROOT/docs/architecture/account-access-inventory.md` · `+API/ownershipPreview.ts`

- [ ] In `TEST/admin/H1.integration.test.ts`, add “Existing manager claiming another profile”. Assert `expect([preview.state,createdAccounts]).toEqual(['review',0])`.
- [ ] Run `npm --prefix tunes run test:admin-db -- server/test/admin/H1.integration.test.ts` and verify the expected failure.
- [ ] Implement previewOwnership(userId:string,accountId:string,action:LinkAction) for connect, disconnect, reconnect and replace, including reciprocal navigation, verified evidence and a side-by-side comparison. Separate never-owned, former, disputed and claimed. Simulate claim, recovery and signup intents. Reject stale membership generations, conflicting bindings and weak evidence. Record proposed dispositions, never auto-merge. The preview never grants access. Require Identity approval of proofs, uniqueness, existing-profile behavior, no auto-provision and recovery before implementing live H2/H2a from the original plan. Update and review the access inventory after any line drift.
- [ ] Repeat the command and require green with the new case executed.
- [ ] Review the scoped diff and commit with `git commit -m "G2 Rehearse account connection and recovery"`.

#### G3 · Separate suspension, deactivation and account-only cleanup

**Files** `SH/lifecyclePolicy.ts` · `SRV/application/accountLifecycle.ts` · `SRV/application/accountLifecycleMaintenance.ts` · `SRV/application/accountDeletionGrace.ts` · `+DB/account_only_cleanup.sql`

- [ ] In `TEST/explorers-lifecycle.integration.test.ts`, add “Cleanup preserves a second account, login and shared media”. Assert `expect(after.unrelated).toEqual(before.unrelated)`.
- [ ] Run `npm --prefix tunes run test:admin-db -- server/test/explorers-lifecycle.integration.test.ts` and verify the expected failure.
- [ ] After H2a guarded provisioning and the original S3/S5 gates, implement and qualify H5/H6 together before live H2b. Persist suspension review dates and indefinite deactivation independently. Preserve owner recovery and founder restrictions separately. Quarantine ambiguous old schedules and shared or uncertain assets. Replace account cleanup that clears auth_user, credentials and sessions. Prove owner-path cleanup first. Enforce account-only scope and lease, upload, generation, restore and dependency fences before every destructive effect. Verify no visibility leak through caches, discovery, QR or media. Run lifecycleInventory and account-deletion-grace tests.
- [ ] Repeat the command and require green with the new case executed.
- [ ] Review the scoped diff and commit with `git commit -m "G3 Separate suspension, deactivation and account-only cleanup"`.

#### G4 · Schedule and cancel founder deletion

**Files** `UI/accounts/Account.tsx` · Account controls component · `API/decisions.ts` · `SH/lifecyclePolicy.ts` · `+API/deletion.ts` · `+DB/founder_deletion_schedule.sql`

- [ ] In `+TEST/admin/founderDeletion.integration.test.ts`, add “Cancellation races two workers”. Assert `expect(Number(cancelWon)+Number(claimWon)).toBe(1)`.
- [ ] Run `npm --prefix tunes run test:admin-db -- server/test/admin/founderDeletion.integration.test.ts` and verify the expected failure.
- [ ] After G3 and original H7 conditions, allow only deactivated accounts with no unresolved ownership or recovery blockers. Show impact and UTC eligibility. Bind fresh founder verification after preview to the exact action, version and typed username or immutable ID when absent. Require a reason. Schedule 720 hours from acceptance. Keep hidden. In Account controls, cancellation requires its own fresh founder verification, exact immutable account and schedule version, reason and private explanation. Cancellation is valid until durable worker claim and leaves the account deactivated. Disabling new schedules preserves cancellation and fenced pending work. Never reuse a schedule, reset the timer on retry or require owner approval. Run two-connection race, interruption, stale proof, restore and worker replay tests using a controlled clock.
- [ ] Repeat the command and require green with the new case executed.
- [ ] Review the scoped diff and commit with `git commit -m "G4 Schedule and cancel founder deletion"`.

### Q · Qualification

#### Q1 · Prove reporting isolation and service degradation

The synthetic rehearsal confirmed that ordinary admin reads and public sign-in, save, publish and guest paths still respond when the reporting pool is occupied. Today and Operations use the bounded reporting pool like Analytics. The performance budget remains open. Local latency varied beyond the proposed five percent target, so the functional check does not establish production performance.

**Files** `API/db.ts` · `API/auth/requireFounder.ts` · `TEST/uat/pilotHost.ts`

- [ ] In `+TEST/admin/reportIsolation.integration.test.ts`, add “Blocked reporting leaves ordinary reads available”. Assert `expect(ordinaryRead.status).toBe(200)`.
- [ ] Run `npm --prefix tunes run test:admin-db -- server/test/admin/reportIsolation.integration.test.ts` and verify the expected failure.
- [ ] Use distinct capped pools in a dedicated test host. Verify every aggregate route uses the correct pool. Saturate reports while login, save, publish and guest reads run. Compare matched workloads with reporting disabled, peak filters and failed workers. Require zero additional public failures, approved latency budgets and bounded queues. Start with proposed p95 and p99 increase at most 5% each under matched load, measure three runs and record public connection headroom. Verify timeout, last-known data with timestamp, no raw fallback and independent shutdown. The browser pilot has separate interactive and aggregate pools. Its synthetic isolation evidence leaves the release latency budget open.
- [ ] Repeat the command and require green with the new case executed.
- [ ] Review the scoped diff and commit with `git commit -m "Q1 Prove reporting isolation and service degradation"`.

#### Q2 · Qualify the integrated candidate and rollback

**Files** `TEST/uat/pilot-guide.html` · `ROOT/docs/replatform/super-admin-runbook.md` · `ROOT/docs/superpowers/plans/2026-12-15-super-admin-uat.md`

- [x] Require ordered U01–U12 and all pending founder results in the combined export. Keep the read-only five-case export and existing private-data exclusions.
- [x] Run the combined and interactive PostgreSQL rehearsals. Confirm the previous combined guide fails the new 12-ID assertion and the read-only guide remains green.
- [x] Extend the guide to 12 groups and track availability separately from founder results. Disable Passed on incomplete groups while keeping observations and blocked results available. The pilot switches remain unchanged.
- [ ] Qualify the integrated candidate on a fresh synthetic database and built dashboard. Add genuinely isolated requester and guest identities. Run the flow matrix and release gates, including denied access, outage, rollback and quarantined restore. Record founder acceptance independently.
- [x] Re-run the combined and interactive PostgreSQL suites. Both pass with the revised guide and record all outcomes in order.
- [ ] Review the scoped diff and commit with `git commit -m "Q2 Qualify the integrated candidate and rollback"`.

## Verification and release gates

Run commands from the isolated repository root with the pinned Node runtime. The command block and per-task builds use PowerShell 7. On Windows use npm.cmd where necessary and prepend Git Bash to PATH for release scripts. Check the actual bash executable before interpreting failures. Use Docker only with disposable local data. Never supply ambient live database credentials. Keep HEAD fixed until each test process exits. Run database commands serially. Existing integration tests that depend on a built web entry can otherwise silently skip.

```powershell
$env:PATH = 'C:/Program Files/Git/bin;C:/Program Files/Git/usr/bin;' + $env:PATH
node --version; if ($LASTEXITCODE -ne 0) { throw 'Verification stopped' }
git status -sb; if ($LASTEXITCODE -ne 0) { throw 'Verification stopped' }
git diff --check; if ($LASTEXITCODE -ne 0) { throw 'Verification stopped' }
node scripts/generate-music-fixture-dockerignore.mjs --check; if ($LASTEXITCODE -ne 0) { throw 'Verification stopped' }
npm --prefix explorers-earth run test:unit -- src/admin src/features/Support --maxWorkers=3; if ($LASTEXITCODE -ne 0) { throw 'Verification stopped' }
node explorers-earth/node_modules/typescript/bin/tsc --project explorers-earth/tsconfig.app.json --noEmit; if ($LASTEXITCODE -ne 0) { throw 'Verification stopped' }
npm --prefix tunes run music:types:baseline; if ($LASTEXITCODE -ne 0) { throw 'Verification stopped' }
npm --prefix tunes test -- server/test/admin/ server/test/migrations/music-migration-contract.test.ts server/test/contracts/runtime-table-manifest.test.ts server/test/deployment/admin-release.test.ts server/test/deployment/rehearsal-forward.test.ts --maxWorkers=3; if ($LASTEXITCODE -ne 0) { throw 'Verification stopped' }
npm --prefix explorers-earth run test:admin:e2e; if ($LASTEXITCODE -ne 0) { throw 'Verification stopped' }
npm --prefix tunes run build:admin-uat; if ($LASTEXITCODE -ne 0) { throw 'Verification stopped' }
npm --prefix tunes run test:admin-db -- server/test/admin/F2.integration.test.ts server/test/admin/F3.integration.test.ts server/test/admin/Q1.forward.integration.test.ts; if ($LASTEXITCODE -ne 0) { throw 'Verification stopped' }
npm --prefix tunes run test:admin-db -- server/test/migrations/music-migration.integration.test.ts; if ($LASTEXITCODE -ne 0) { throw 'Verification stopped' }
npm --prefix tunes run test:admin-db -- server/test/music-runtime-role.integration.test.ts; if ($LASTEXITCODE -ne 0) { throw 'Verification stopped' }
npm --prefix tunes run test:admin-db -- server/test/admin/seedQuota.integration.test.ts server/test/admin/seedIdentity.integration.test.ts server/test/admin/seedContent.integration.test.ts server/test/admin/seedDrafts.integration.test.ts server/test/admin/seedOpportunities.integration.test.ts server/test/admin/seedPublication.integration.test.ts; if ($LASTEXITCODE -ne 0) { throw 'Verification stopped' }
npm --prefix tunes run test:admin-visibility; if ($LASTEXITCODE -ne 0) { throw 'Verification stopped' }
npm --prefix tunes run test:admin-visibility-browser; if ($LASTEXITCODE -ne 0) { throw 'Verification stopped' }
npm --prefix tunes run test:admin-uat; if ($LASTEXITCODE -ne 0) { throw 'Verification stopped' }
```

Also run each task's listed tests on the final candidate, full affected public feature suites, release matrix and full Linux regression per the [runbook](../../replatform/super-admin-runbook.md). Fail on unexpected skip, new diagnostics, zero tests selected, missing generated assets or unresolved failures. The server baseline compares known diagnostics. It does not imply a clean compiler run. Recheck role boundaries and recovery after restore. Check current deployment contracts and affected creator routes before promoting anything.

### Combined founder UAT · 12 journey groups

Use `npm --prefix tunes run admin:combined` for the synthetic founder guide. The guide alone does not qualify unavailable capabilities. Use the [flow matrix](2026-12-16-super-admin-flow-uat.md) for independent subcase results, fixture and evidence requirements. The dedicated test browser opens at sign-in, alongside the guide. Use only synthetic identities. Save notes before closing or the 60-minute timeout. Use separate sessions if necessary, retaining completed evidence by build. Keep identifiers U01–U12 aligned with the combined guide. The read-only guide uses U01–U05 only. Prefix these records with the run/build ID to distinguish them from the older release matrix.

| Check | Journey and expected proof |
|---|---|
| U01 | Different account denied. Test founder allowed. Lock two tabs and verify no data on back. Confirm creator sign-in unchanged separately. |
| U02 | Today to Operations. Name the late job, unknown service and pending grace case. Verify tooltip via focus and touch, full-height rail, collapse, resize and return. |
| U03 | Find River Club and Alex by email, handle and name. Copy correct user ID, see multiple managed accounts and previous access. Check zero and one memberships too. |
| U04 | Inspect Winter reading shortlist for support. End inspection. Confirm no title, media, search snippet or browser history leak. |
| U05 | Reconcile daily growth and QR totals against fixture facts. Change dates, sort, drill into Books and return. Compare country map and table at phone width. Check unknown and withheld groups. |
| U06 | One chat, two tickets. Resolve one, close chat, send general message, then a targeted follow-up. Verify notes absent in requester traffic, edits visible after reconnect and a guest isolated. |
| U07 | Edit Mira, change type, verify, rename and test cancellation and stale confirmations. Compare manager, URL, history and links after refresh. |
| U08 | Review Ana, compare revisions, pause and resume seeding, approve and publish in test. Open guest view, decode QR and submit help. Withdraw. Rehearse claimed freeze and manage-account round trip only where supported. |
| U09 | Create, publish, unpublish, edit, archive and restore a shared recommendation. Verify pins, order and conflict handling. Repeat for guides and lists. |
| U10 | Preview access conflict and cancellation at deletion deadline. Exercise active-account denial and login preservation on synthetic workers only. |
| U11 | Check Audit deep links and unavailable targets. Inspect settings, client scope and revocation. Demonstrate 2/3 recommendation thresholds, branch separation and replay without duplicate seeds. |
| U12 | Disable sockets and reports independently, verify public reads, signup and saves. Check restore quarantine, pre-restore session rejection and staged rollback. |

Record Pass, Fail, Blocked or Pending for each, together with build, viewport, expected vs observed, redacted evidence, owner and retest result. The founder alone records acceptance. An unavailable live feature stays blocked for release even when simulation passes.

### Rollout and rollback

1. Record exact source, schema and artifact digests, enabled capabilities, owners, load budgets, retention policy and tested fallback. Resolve discrepancies before activation. Require independent review of each enabled command, restore evidence and real-host founder callback verification. No deployment is authorized by this plan.
2. Start with read-only access. Enable individual verified capabilities independently. Compare public errors, latency, database headroom, queue lag and unexpected authorization denials after each change. Stop on any new exposure, unreconciled writes, failed isolation or identity crossover.
3. Stop new operations at ingress and on the server. Revoke affected sessions or clients. Preserve receipts, restrictions, pending cancellations and protected media. Reconcile in-flight operations by key. Use a compatible read artifact, never roll back schema destructively. Keep the admin path reserved even when unavailable. Restore into quarantine and prove session invalidation, worker fencing and role checks before reopening.

## Remaining implementation after the code review

The [flow acceptance matrix](2026-12-16-super-admin-flow-uat.md) is the checklist for every enabled flow. The table below splits the remaining parts of the existing tasks. Keep earlier implementation and history intact. Each row ends with focused failing and passing tests, an independent review and the matching acceptance subcases.

| Increment | Required implementation and proof |
| --- | --- |
| A3 follow-up | Complete exact Audit destinations as E and F add stable IDs. Use the existing scoped content-history locator for archived test edits. Add resource-specific locators only when an audit receipt supplies a verified target. Keep the unavailable explanation for events with no retained target. Run R4 and U11a. |
| B1 follow-up | Preserve the read-only count if individual session metadata is unavailable. Add only approved active-session timestamps and device/provider summaries if the Identity contract can attest them. Keep secrets, raw IPs and tokens out. Exercise wrong scope, zero and multiple memberships, and no access change in R1/H1 and U01b/U03a. |
| B2/B3 qualification | PostgreSQL and built-browser evidence covers all eight collection categories, shared recommendation counts and exact parent paths, inspection-only standalone content, Back navigation and focus, and decoded list and guide QR URLs. Direct guest-page, discovery and indexing parity remain separate checks. U03c, U04b. |
| C2a Pilot extension | 0088 implements confirmed Unpublish and exact-revision Publish for eligible public lists and guides, with Undo and the existing guest gates. 0103 adds test-founder creation of empty private lists and guides with creator validation, including the Places details record. The audit receipt opens the exact draft. Undo archives it if the draft, owner and content graph are still unchanged. 0105 adds a test-founder path for populating a private Games list with an eligible existing same-account recommendation or a private guide with one text section. It qualifies first publication, withdrawal and publication Undo against the exact content graph and retained visibility. New recommendations, arbitrary populated drafts, broader guide editing and separate Undo of population remain open. U09a, U09b, U09d. |
| C2b/C3 Recommendation commands | 0098 qualifies a test-only rating edit, clearance and exact Undo on a guest-visible manual Games recommendation. It uses the creator API lock order and freezes target and source revisions, parent memberships and order, holds, pins and ready media. The encrypted before-state and applied graph are retained with the receipt. Browser UAT verified edits and Undo through both public parent routes. PostgreSQL tests cover replay, detachment, stale parent revision and audit resolution. Creation, richer edits, publication and archive graph reconstruction, plus Places rank behavior, follow separately. Keep existing holds during overlap, appeal, search and QR qualification. U09c, U09d. |
| D1a Source coverage | Implement committed first onboarding, original save and guest publication facts in their owning transactions, with independent login/account/handover definitions. Keep consent and non-consented sources separate. Test replay, late arrivals, sample and admin exclusions, and support the earlier handover test. U05a, U05b. |
| D1b Daily summaries | 0091 captures versioned, indexed closed UTC days with per-day serialization. Tests cover late changes, equal retry, frozen dates, unknown coverage and caller denial. The isolated worker retries each of the last 14 days. 0093 reads the daily Growth summaries and 0096 adds mature activation cohorts. The Growth chart and bounded CSV group the existing daily counts by UTC day, week or month. 0104 adds organic, founder-seeded and unknown-origin account counts plus first claims from the retained summaries, with coverage per series and the same bounded CSV. 0106 adds date and target filters to Traffic and tagged QR reports, account drill-down, country maps and bounded CSV from accepted events. Registration and city geography, retention and further exports remain open. Production latency qualification remains part of Q1. |
| D4a Existing map | The built dashboard rehearsal verifies the real map, zoom, reset, keyboard country selection, the sortable table and the Views-to-QR layer switch at phone and desktop widths. Other geographic measures, city rows and account drill-down stay in D4 after D1/B2. U05d. |
| E1a Durable audience migration | 0092 adds private background associations from retained verified requester contacts. Bounded owner-run backfill groups one user across accounts and keeps guests separate. Proven concurrency allows legacy acknowledgement during scans. Contact erasure drops the association. Migration 0094 attaches new authenticated tickets and writes private founder and requester message references in the existing transactions. Guest intake stays separate. 0095 backfills historical references in resumable bounded slices and picks up rows skipped while locked. 0097 adds a test-founder preview for verified requester conversations. 0099 adds a test-only requester preview through the existing verified support session. It reads the newest 25 public messages and reports missing references in that window. 0100 adds owner-only assignment of retained requester message positions. 0101 atomically allocates positions for new requester-visible messages in test. 0102 uses those positions for backward requester history with encrypted session-bound tokens. Forward change and reconnect cursors, standalone messages and UI cutover remain open. U06a, U06c. |
| E2a Founder inbox | 0097 gives the test founder a read-only conversation preview based on the verified requester of the open ticket. It returns at most 25 recent messages across a maximum of 20 retained tickets, and labels partial coverage. Inline ticket cards link to the exact original ticket controls, with keyboard focus and phone-width coverage. 0107 adds test-only general text, private notes, independent chat closure and reopening, and audited corrections of standalone founder replies. The founder can open a ticket-only conversation from its existing queue and reach users with a chat record from the chat directory. The standalone window renders the latest 25 messages. Ticket promotion, corrections of legacy ticket replies, forward cursors and mobile drawer cutover remain open. U06b. |
| E3/E4 Requester and delivery | 0108 adds authenticated HTTPS catch-up for committed standalone messages, corrections and public chat-state changes. The retained stream is bounded. Its cursor is tied to the current session, and a fresh snapshot can recover from an old cursor. Private notes leave the public cursor unchanged. Older messages are reloaded or removed on refresh. Socket.IO hints, dedicated ingress, and full ticket-event change cursors remain pending. U06c, U06d, U12a. |
| E5a Images and mail | Qualify private image intent, re-encode/scan, exact payload authorization and cleanup independently. Fake-sink, unread/offline, preference, revocation and dedupe tests qualify the design only. Real email stays deferred until separately approved. U06d. |
| F1/F2 closeout | F1 adds bounded retained run receipts, current draft links and superseded revision labels. F2 shows the actor, reason and time of a recorded pause or resume and explains that external schedules still run. Exact app/product account matches require a canonical operator association. U08a, U11b. |
| F3a/F3b MCP | Two synthetic SDK handlers share durable reservation and receipt checks. PostgreSQL confirms one winner for the final slot, replay isolation, scoped reads and denial after pause, expiry and revocation. Real local MCP SDK clients submitted and replayed private drafts over stdio and TLS, with publication denied by scope. Hosted Codex and Claude authorization, credential rotation and operator controls remain open. Settings reflects synthetic availability. U11c. |
| F4 durable publication | The synthetic fixture reserves one private canonical account and one preview URL across revisions, withdrawal and republication. Exact receipts, source attribution, founder edit conflicts, duplicate handle reservation, and the pilot discovery, sitemap and QR paths are exercised. The later disposable canonical pilot uses the normal guest profile API and stable handle for profile fields and approved social links. The preview still owns the unclaimed label, sample lists, guide and visitor help. Live publication needs canonical content materialization with ownership-ready provenance, then checks across the guest routes, discovery, sitemap and QR. Identity handover remains gated. U08b. |
| G1 independent login controls | Owner recovery clears the existing lifecycle security block. Use a distinct founder restriction and credential generation. Serialize exact-user session issuance and revocation, bind recovery proofs to founder revocation, and preserve sibling accounts and founder sessions. Verify the ordinary auth paths and support requester boundary before enabling operator controls. U01b, U10a. |
| G2a/G2b Ownership | Start with read-only comparison fixtures. After the separate Identity approval, add guard-only provisioning and generations (original H2a) before live mutation (H2b). Preserve existing accounts and do not create an empty account during claim. U10b. |
| G3a/G3b Cleanup | Read-only inventory distinguishes any shared login, an active sibling account, and an active sibling affected by a global login block. The legacy worker can release a Music venue before durable claim and later modifies the shared sign-in identity. Pair the owner-path restriction migration and fenced worker qualification (H5/H6), recheck exact account, upload, asset ownership and generation before each effect, then preserve linked login and sibling accounts. Founder scheduling follows approved Identity and the qualified owner path. U10c, U12b. |
| G4 Account controls | Use Account controls for schedule and cancel. Separate fresh cancel proof, require exact immutable target and reason, preserve cancellation if new schedules are disabled. Exercise retry, a distinct reschedule, 720-hour grace, race and restore fencing. U10c. |
| Q1/Q2 Qualification | Finish matched-load latency and degraded-reporting evidence. Keep guide/export tooling distinct from fully integrated combined acceptance. Use the flow matrix for real host, restore and rollback evidence. Record blocked capabilities and founder results separately. U12. |

### Review decision

The December 16 product changes authorize a gated founder content-operations workstream and replace the earlier hide-only wording for that workstream. The PRD's no-impersonation, visibility, audit and appeal guarantees still apply. The test-only 0087 and 0088 pilots cover title and description edits, archive, Undo and eligible publication transitions for public lists and guides. 0098 also qualifies rating edit, clearance and Undo for a shared public Games recommendation in test. 0103 adds the private draft creation and Undo pilot for lists and guides. Other recommendation mutations, populated drafts, live claims, production activation and routine hold retirement remain pending.


### Delivery, Seeding and reporting evidence · 17 December

The integrated application build at 917f24b6 passed all 15 available Super Admin UAT scenarios and the reporting-isolation check with migrations through 0109. The focused database verification also passed activation, publication, scoped local MCP, retention and fresh/upgrade migration checks. The frontend suite passed 274 checks and server, route-security and release contracts passed 1,008. Dashboard and main web Vite builds passed. The backend type baseline reported no new diagnostics.

The matched workload ran 108 public workflows per condition against a disposable fixture with 10,800 events and 60 searchable recommendations. All public workflows succeeded. The final peak reporting sample measured 1.4% higher p99, and the failed-worker sample measured 11% lower p99. An earlier matched run measured 7.6% higher p99 in the failed-worker condition, so the proposed 5% budget still needs consistent production-sized evidence. The smallest observed public pool headroom was one connection.

### Pilot release and migration rehearsal · 17 December

At 6c55c8b0, the disposable PostgreSQL 15 drill through 0109 passed six recovery cases. The encrypted roundtrip included 124 tables and two synthetic media objects. The quarantined restore verified media hashes and private role and key boundaries, and left zero previous founder sessions, attempts, previews and unreconciled operations. The forward rehearsal applied only a synthetic newer marker and confirmed the earlier migrator rejected it without changing the journal.

On the integrated build at 5af7ed41, the matched local workload completed 648 public journeys and passed its functional isolation checks. At four concurrent journeys, baseline p99 was 148 ms, with concurrent report filters it was 173 ms, and with a synthetic failed-worker record it was 224 ms. All three reached zero public pool headroom and eight queued requests. At one concurrent journey the local p99 values were 72, 81 and 68 ms, respectively. These samples miss the proposed 5% regression budget. Reproduce the paired cold and warm samples against approved QA or equivalent capacity before deciding whether to tune report queries, worker cadence or connection budgets.

The independent 0106 upgrade rehearsal applied the exact migration from a 0105 fixture with 250,000 Analytics events across eight accounts. Four authenticated database writers each inserted 20 events and their receipts atomically. The pre-existing writer held a lock that delayed the index build. Later writers queued behind the migration and completed in 93–95 ms from dispatch, compared with 4–6 ms after warm-up without the migration. The migration finished in 148 ms and the valid BRIN index used 24 KiB. Measure the write queue, errors, retry and drain time on QA at its actual relation size and sustained ingest rate before using this result to choose a release window.

### Implementation evidence · 17 December

The isolated application build at 614208cd passed 13 Super Admin browser scenarios across the combined run and a targeted rerun of the workspace navigation fixture at aac5da3a. All 11 Content database checks passed against migration 0107. The adjacent focused run verified all eight older Content actions, 17 Analytics cases, the Support authority and retention scenario, three migration checks and the reporting-isolation scenario. The frontend suite passed 261 tests. The server and release contracts passed 1,003 checks. Frontend type checking passed and the backend baseline reported no new diagnostics.

The reporting isolation rehearsal preserved public sign-in, profile browsing, saving and publishing with the reporting pool held. The production latency budget and the analytics index build on production-sized event data still require Q1/Q2 qualification. Founder acceptance remains pending.

### Implementation evidence · 16 December

- The parallel Content, Analytics and Support wave passed all 12 built-browser UAT scenarios on 1588453c against disposable PostgreSQL through 0104. It also passed 20 focused PostgreSQL cases, 250 dashboard unit tests, 498 server regression checks and another 237 release and runtime contract checks. The walkthrough verified private list and guide creation and Undo, the founder-seeded Growth series and its CSV coverage, and replies applied to the exact ticket from the requester timeline. The 12 founder acceptance outcomes remain pending.

- The per-ticket composer passed all 247 dashboard unit checks and the support and combined browser rehearsals. The phone-width flow verified both note and reply controls inside the composer, preserved the public reply confirmation, and showed no horizontal overflow. The combined rehearsal still leaves all 12 founder outcomes pending.

- 0102 passed all 11 available-flow browser UAT scenarios, separate from the 12 pending founder outcomes. It also passed ten focused support database and built-browser checks, ten requester HTTP tests, 245 dashboard unit tests and 498 server regression checks. Backward history uses private durable positions and an encrypted continuation bound to the current verified session and retained conversation. Tests covered 25-message pages, the 20-ticket limit, redacted and erased correspondence, production route exclusion, malformed internal positions, and malformed, expired and foreign tokens. Coverage describes the newest 26 source messages checked, while older pages may contain gaps. Independent PostgreSQL 15.19 replay and restore preserved all 101 historical rows and exact page results.

- 0101 passed nine support DB tests and 497 server regression checks. Test requester messages and public founder replies assign one durable position. Replay, internal notes, guest intake and the production environment path do not add positions in the fixture. An ordering failure rolls back the message, and contact erasure removes its positions. Independent PostgreSQL 15.19 replay and restore retained all 100 historical migrations, existing routine grants and existing position sequence state.

- The public and creator regression run on e3c13b29 and 0100 passed 442 checks across 27 files. A3 then passed the exact Seeding history tests and the built-browser route from Audit to the original published edition after withdrawal from a newer draft. The history list filters out unrelated events before its 50-row limit. The exact lookup rejects a wrong session and preserves Audit filters on Back. An additional exact Seeding run reader resolved identical run IDs across clients, opened a run outside the latest 100 and passed the browser history link for the retained client/run tuple.

- 0100 passed four E1 PostgreSQL checks. Two owner connections proved that a pending write holds its conversation, an unrelated conversation advances independently, and retry after rollback gets a fresh position. Normal replies and acknowledgements continued while assignment ran. The requester, founder and public runtime roles each lacked access. Erasure removed the exact ticket positions. PostgreSQL 15.19 backup and restore preserved retained positions and all 99 earlier journal rows.

- 0099 passed nine PostgreSQL and built-browser checks and 497 server regression checks. A note written in the founder browser left the requester preview identical. Both audiences saw the expected reply, while an unrelated login and same-email guest remained separate. The tests covered the 26-message limit, partial lookahead, content redaction, erased contacts, revoked sessions and production route exclusion. PostgreSQL 15.19 backup and restore preserved the exact preview and all 98 earlier migration journal rows.

- 0098 compiled and replayed on PostgreSQL 15.19. The scoped command ran the five deferred recommendation checks before returning to its restricted caller. A real dump and restore retained the rating edit receipt and allowed exact retry and Undo while preserving both public parents. All 97 earlier migration journal rows were retained. The full disposable database and browser run passed 19 checks across 10 files, and the server regression run passed 496 checks.

- The cumulative public and creator visibility run on f9bbf60b passed 442 checks across 27 test files in disposable PostgreSQL. The full available-flow Super Admin browser walkthrough passed 10 checks before the Games rating increment. Founder acceptance remains pending.

- The SDK, durable Seeding quota and publication integration passed all 10 PostgreSQL cases. The full available dashboard rehearsal passed 10 cases, and the headless viewport suite passed 24 checks. Founder acceptance is still pending.

- 0097 passed 14 support, audit, readiness and browser cases. Independent backup and restore preserved the preview and audit. The founder preview retained private notes and replies from the exact requester, preserved source ticket navigation, and excluded the linked guest. Closing the preview removed its loaded data.

- 0096 passed eight targeted database and browser cases, including exact seven-day eligibility, observed zero, empty cohorts, source gaps, uncovered, younger and erased cohorts, and Today. Independent backup and restore retained the audited activation result.

- 0095 passed historical support backfill, locked-row retry, replay and audience isolation in PostgreSQL. Restore kept the references and redacted source state.

- 0094 passed live authenticated intake, existing ticket browsing, requester and founder audience separation, idempotent replay and contact erasure. Restore retained the associations and references. The new message references stay private. 0097 reads them through an audited test-founder preview. Requester-facing ordering and cutover remain open.

- 0093 passed PostgreSQL reader and audit checks plus the standalone and combined built-browser walkthroughs. The Growth chart renders partial values, complete zeroes and unavailable days distinctly, and Today keeps the live cards available without a closed-day chart.

- 0092 passed support intake, requester isolation, private association concurrency, retention cleanup and restore. The owner-only backfill attaches retained authenticated contacts while legacy support browsing remains active.

- 0091 passed 21 PostgreSQL tests for growth, reporting and migration readiness. Independently restored daily rows remained ready, with both public time indexes preserved.

- 0090 records the owner origin of new collections and recommendations, then compares canonical guest item identities before and after the creator transaction. Real PostgreSQL dump and restore retained the publication fact and its origin, with no temporary check rows. The expanded combined walkthrough and targeted database suites passed all 30 cases.

- 0089 preserved all 88 prior migration journal entries. Disabling either activation trigger failed readiness. The 442-case guest visibility suite passed, including sample claims, recommendation writes and public readers.

- 0088 preserves the installed 0087 journal. Independently replayed on PostgreSQL 15.19, verified the new schema fingerprint and repeated the migration with no changes. The rollback probe prevented partial publication changes.
- The built-browser list and guide rehearsals covered edit, archive, exact Audit recovery, unpublish, republish, Undo and guest URL and QR checks. PostgreSQL covered pinned lists, changed member recommendations, protected creator drafts and changed category visibility.
- The combined and standalone built dashboard rehearsals exercised the maps at 390 px and 1400 px. The local atlas route uses the same-origin preview session.
- Seeding run history scopes receipts to the client and run. It opens the current draft directly, labels superseded revisions and bounds each retained detail list to 25. Pause and resume record the founder grant, reason and time; older transitions without explicit evidence do not get inferred metadata.
- Undo of a founder Publish returns the item to draft. The creator can publish it again through their ordinary publishing flow. The pilot accepts only drafts tied to a current founder Unpublish receipt.

## Independent review record · 16 December

Three read-only reviews covered identity/content, reporting/chat, and seeding/release at ef80c961. Findings incorporated in B1, C1–C3, D2/D4, E1–E4, F3/F4, G2–G4 and Q1. No remote branch refresh was performed. Recheck the target before allocating migrations.

Fresh checks on the existing candidate during planning passed 159 UI tests in 17 files, 20 admin browser cases, the separate guest visibility browser check, the offline chat prototype checks across five widths, 493 selected server checks in 31 files with Git Bash and 62 disposable PostgreSQL checks in nine files (F2, F3, R1, Metrics, S2, S3, seedPublication, seedQuota and lifecycleInventory). The first Windows server run failed three admin-release checks before the Git Bash rerun. These were the baseline results at planning. Later implementation and UAT evidence appears above.
