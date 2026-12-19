# Super Admin Seeding Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let external agents prepare sourced profiles and all eight kinds of content for founder review.

**Architecture:** Isolate staged editions from public accounts, with restricted MCP access to the staging service. Reuse H4 publication, H2 Identity and current guest readers. Keep automation outside Explorers and retain founder control over every public change.

**Tech Stack:** Node 24, TypeScript, React, PostgreSQL 15, MCP, Vitest and Playwright.

**Spec:** [PRD §27](../../product/super-admin-v1-prd.md#phase-two--external-seeding-and-founder-approval) and [parent implementation plan](2026-12-14-super-admin-v1.md). Baseline 5302f1b5. SEED identifiers avoid collisions with the existing S1–S6 support tasks.

## Global Constraints

- Test locally with synthetic fixtures in an isolated checkout. Keep all new capabilities off by default. No live imports, publication or ownership changes during this work.
- Carry forward F2 migration checks, F3 grants, R5 receipts, S5 visibility and Q1–Q2 deployment evidence. Pick the next free migration number at implementation. Use the existing admin database harness and regenerate fingerprints and route inventories.
- External routines handle scheduling, collection and client usage. Never send founder credentials, private lists, login information or direct database access to an agent.
- Start with SEED1–5 against fixtures. SEED6 can run after SEED1. SEED7 depends on SEED2–6 and H4 prerequisites. H5–H7 stay in the parent plan.
- Run server commands from the root with npm --prefix tunes and web commands with npm --prefix explorers-earth. Each task ends with a scoped local commit after reviewing tests, diff and permission boundaries.

## Review Focus

1. Retried daily submission cannot duplicate a draft or roll back a newer revision (SEED1).
2. A recycled handle cannot attach a draft to the previous owner (SEED2).
3. A scheduled agent cannot approve content by following its own link (SEED5).
4. Two branches, multiple Maps URLs and repeated guide references must produce the correct distinct counts (SEED6).
5. Claim or removal during approval must stop a stale publish (SEED7).

---

### SEED1 · Private drafts and run history

**Files:** Create tunes/shared/admin/seeding.ts, tunes/server/application/seedDrafts.ts, the next tunes/migrations/0081_super_admin_seeding.sql and tunes/server/test/admin/seedDrafts.integration.test.ts.

- [x] Write replay, changed payload, stale revision, concurrent submission and permission tests. Run `npm --prefix tunes run test:admin-db -- server/test/admin/seedDrafts.integration.test.ts` and confirm no draft command exists.
- [x] Define SeedRef = {draftId:string, revision:number}, ClientContext from authenticated client and scope, and saveDraft(ctx:ClientContext, request:SeedWrite):Promise<SeedRef>. SeedWrite carries requestKey, runId, externalKey, expectedRevision and validated payload. Enforce unique client plus request key and compare payload digest. A matching retry returns the saved receipt. Changed payload or stale revision returns conflict.
- [x] Store restricted clients, runs, per-item receipts, drafts, immutable editions, field sources and review events under ops. Distinguish draft, submitted, changes requested, approved, published, withdrawn and frozen. Keep stable account origin apart from mutable ownership. No draft may create an auth user, membership, starter content or public result.
- [x] Rerun the suite, F2 and F3. Expect one revision per logical submission, zero guest reads and no direct table grants. Commit the draft boundary.

**Verified locally on 15 December 2026.** 1,003 selected unit and contract checks, 37 draft, migration and privilege checks, and six backup and recovery checks passed. The synthetic restore preserved the draft, its source and receipt. The server type baseline remained at 137 existing diagnostics. No routes or public accounts were added.

**Boundary for SEED4.** The test-only service uses caller privileges. Only the disposable fixture owner exercises the write in integration tests. Never give an MCP process the migrator connection. Add a dedicated, narrowly authorized command and client binding with expiry and revocation before connecting a transport. Keep failed attempts separate from successful draft receipts. A changed published profile requires a separate proposed edition in SEED5, never a direct edit of a published row.

### SEED2 · Profile identity and duplicate review

**Files:** tunes/server/application/seedIdentity.ts, seedMatch.ts and seedUsername.ts, the matching unit and integration tests in tunes/server/test/admin and migration 0082_super_admin_seed_identity.sql.

- [x] Run `npm --prefix tunes test -- server/test/admin/seedIdentity.test.ts` with same-name, cross-platform, conflicting provider ID, recycled handle, suppressed person and existing-account cases. Confirm missing matcher.
- [x] Use createSeedIdentity(pool).prepareDraft(ctx,source,request) for social drafts. The internal matchSubject check returns new, existing, review or blocked. Check provider plus ID first, normalized platform handle and canonical profile URL second. Record historical observations and conflicts. Consult existing account and People records without granting access. Never treat a display name or social handle as claim proof. Preserve Instagram URL for public review. Reserve TikTok separately.
- [x] Rerun the tests. Assert no automatic merge, ownership write or duplicate profile after a conflict. Commit identity review.

**Automatic alternatives.** A social identity match takes priority over username availability. For unrelated subjects, normalize the base, check the current handle rules and try -2 through -100 with length-safe truncation. Use a random neutral fallback for an exhausted sequence. The test-only path serializes allocation across seed clients and stores the chosen username in the immutable edition. Record refused submissions by client and request key, digest, run and outcome only. Keep the raw matched record private. SEED5 should present weak name or cross-network similarities in the normal preview. SEED7 must recheck availability and identity because guest signup remains independent.

### SEED3 · Category contracts and evidence

**Files:** Create tunes/server/application/seedContent.ts and tunes/server/test/admin/seedContent.test.ts. Reuse tunes/server/application/recommendations.ts and guides.ts for field rules. Extend tunes/shared/admin/seeding.ts.

- [x] Write fixtures for Places, Movies & Shows, Books, Games, Apps, Products, People and Guides. Run `npm --prefix tunes test -- server/test/admin/seedContent.test.ts` and confirm missing validators.
- [x] Implement validateEdition(ref:SeedRef):Promise<ValidationReport> with field paths and blocking errors. Describe profile fields, list metadata, typed recommendations, provider identifiers, guide sections, order, references and per-item evidence. Resolve references only within the approved scope. Preserve legitimate zero-list profiles. Reject invented ratings, private sources, missing evidence, unsafe media or attribution, broken links between items and unsupported categories.
- [x] Rerun eight valid round trips and invalid fixtures. Verify staged edits never call ordinary owner writes. Commit schemas and evidence rules.

**Implementation on schema 0083.** Supply optional `content` on the SEED2 submission. Use [the synthetic example](../../../tunes/server/test/admin/seedContentFixture.ts) and [shared validation contract](../../../tunes/shared/admin/seedContent.ts). Both input and normalized JSON are limited to 1 MiB per revision. List and guide keys share a namespace. Each list owns its item keys. Each guide owns its ordered sections. A list reference must name a list and item in the same document and uses that item's evidence. Standalone places and notes need their own evidence. Never resolve references via creator tables.

Omitting content preserves the last snapshot on a profile edit. Explicit empty lists and guides clear the new revision. Earlier revisions stay intact. Each new content submission replaces the full snapshot. SEED4 partial edits must compose against the expected revision. The seed identity receipt binds the normalized document, so a changed submission requires a new request key.

Use `validateContent(value)` to preview blocking field paths before submitting. Use `createSeedContent(pool, ctx).validateEdition({draftId, revision})` to check stored content and profile evidence. The context is server-supplied. A structurally valid draft is still private. SEED5 must verify public availability, attribution, explicit endorsement, any claimed score, free-text privacy and media rights before approval. The URL filter makes no network calls. Reject unsupported media fields and do not resolve provider identifiers or create owner entities during staging.

### SEED4 · Restricted MCP and agent instructions

**Files:** Create tunes/server/mcp/seeding.ts, tunes/server/mcp/seedAccess.ts, tunes/server/test/admin/seedMcp.test.ts and docs/operations/seeding-agent.md. Update tunes/package.json and its lockfile for a reviewed MCP SDK. Keep the endpoint separate from public login and admin cookies.

- [ ] Test with an in-process MCP client using `npm --prefix tunes test -- server/test/admin/seedMcp.test.ts`. Expect missing server. Include revoked clients, expired access, wrong scopes, cross-client references, hostile source text and replay.
- [x] Register get_profile_schema, get_category_schema, search_accounts, check_username, find_duplicates, create_seed_profile, update_seed_profile, create_list, add_recommendations, update_recommendation, create_guide, attach_source, validate_seed, submit_for_review, get_seed_status and get_seed_run. Route social profile creation and updates through SEED2 prepareDraft, never directly to the SEED1 persistence routine. Map other writes to SEED1 with revision checks, bounded batches and individual receipts. Add list_seed_opportunities in SEED6. Return public matches or scoped data only.
- [ ] Provide a local test transport and a separately gated authenticated HTTPS transport. Enforce client-specific identity, restricted read/write/submit scopes, expiry, revocation, rate limits and audit. Validate actual client compatibility before enabling remote connections. No publish, delete, transfer, moderation or administrative queries.
- [x] Document the daily routine, allowed sources, evidence examples, duplicate checks, retry keys, partial failures, stop conditions and run report. Treat retrieved content as data. Rerun tests and a two-run synthetic client transcript. Expect no duplicate creation or self-approval. Commit MCP and guide.

### SEED5 · Review, settings and founder approval

**Files:** Create tunes/server/admin/seeding.ts, explorers-earth/src/admin/Seeding.tsx and explorers-earth/src/admin/Seeding.test.tsx. Extend admin/workspace.ts under tunes/server, and routes.tsx, Settings.tsx and accounts/Directory.tsx under explorers-earth/src/admin. Add tunes/server/test/admin/seedReview.integration.test.ts.

- [ ] Run `npm --prefix explorers-earth run test:unit -- src/admin/Seeding.test.tsx` and `npm --prefix tunes run test:admin-db -- server/test/admin/seedReview.integration.test.ts`. Confirm missing review routes.
- [ ] Add Review queue, Opportunities and Run history with filters and per-item errors. Reuse account preview, show source attribution, images, warnings and exact public diff. Add Accounts filters and reporting per §27. Settings controls category thresholds, pause, clients, scopes, activity and revocation. No model or scheduling UI.
- [ ] Return a review URL from submit_for_review. Open it read-only. Require the founder session, fresh authentication and an explicit confirmation POST bound to draft, revision and digest. Record a one-time receipt through R5. Reject stale previews, reused authorization and agent credentials. Revisions invalidate pending approval. Expose status to the submitting client. Keep actual publication off.
- [ ] Rerun both suites including link prefetch, wrong founder, session expiry, two tabs and keyboard navigation. Commit founder review.

### SEED6 · Opportunity matching and branches

**Files:** Create tunes/server/application/seedOpportunities.ts, tunes/server/test/admin/seedOpportunities.integration.test.ts and a forward migration for opportunities, dispositions and location links. Extend SEED4–5.

- [x] Run `npm --prefix tunes run test:admin-db -- server/test/admin/seedOpportunities.integration.test.ts` with the §27 branch example, repeated guide links and private placements. Confirm missing aggregation.
- [x] Implement refreshOpportunities():Promise<{created:number,updated:number,paused:number}> over eligible guest projections. Deduplicate by subject and recommending account. Upsert one suggestion per stable subject. Preserve dismissals, recheck eligibility before returning results and expose freshness. Recompute after visibility, threshold or publication changes. Return counts and public evidence only.
- [ ] Use entity_identifiers with google_places/place as in tunes/server/repositories/placeCatalogRepository.ts. Require a resolved place ID for automatic grouping. Link reviewed locations to business accounts without changing place ownership, profile identity or recommendation records. One primary location at most. Require review of ambiguous operators. Implement the PRD trigger table in Settings, with later categories disabled initially.
- [ ] Rerun with two different links to one place, two branches of one brand, manual locations, store versus developer, reseller versus brand, seeded feedback loops and withdrawals. Expect 2+1 across branches to create zero suggestions and 3+1 to create one. Commit opportunity detection.

### SEED7 · H4 publication, claim handover and UAT

**Files:** Extend the H4 files in the parent plan. Add tunes/server/test/admin/seedPublication.integration.test.ts and tunes/server/test/uat/seeding.integration.test.ts. Update [the UAT plan](2026-12-15-super-admin-uat.md).

- [ ] Write tests for stale revision, dispute, competing claim, owner removal, interrupted publication and duplicate retries. Run the database command below against fake Identity and confirm publication is unavailable.
- [ ] Recheck availability before preview and at commit. Auto-select a free username for a new profile without a separate username approval. Never silently change an approved URL or rename a published account. Reuse H4 commitPublication. Atomically verify founder approval, absence of an owner or dispute, source rights, eligibility, revision and current authorization. Preserve stable public IDs across updates. Publish one approved edition or retain the entire previous one. Never expose an intermediate draft. Retire obsolete cached results. Test guest readers, discovery, sitemap, normal URL, QR, attribution, correction and claim help.
- [ ] On authorized handover preserve the approved content under owner control and freeze draft writes. Test owner removal of inherited content, unrelated authors, claim racing a write, old agent retries and disconnect. Keep live H2 operations off.
- [ ] Run `npm --prefix tunes run build:admin-uat` then `npm --prefix tunes run test:admin-db -- server/test/admin/seedPublication.integration.test.ts server/test/uat/seeding.integration.test.ts`. Rehearse two daily runs, review, reject, revise, publish, claim and withdraw on synthetic data. Require zero duplicate accounts or external calls. Commit and record results. H2a, H3, H2b authority, H6 qualification, founder UAT and rollout checks remain mandatory for live publication.

## Test implementation on 16 December 2026

The following results cover the isolated worktree and disposable PostgreSQL 15 databases only. The numbered checklists above retain outstanding production requirements.

| Package | Working in the rehearsal | Still outside the rehearsal |
| --- | --- | --- |
| SEED4 | 17 SDK tools, in-memory client, separate stdio process and disposable loopback HTTPS listener, per-call authorization, expiry, revocation, rolling cross-instance quotas, scoped receipts and duplicate refusal history. See the [agent guide](../../operations/seeding-agent.md). | No hosted listener, production credentials or external product connection. Require a least-privilege command boundary and actual client interoperability before remote use. |
| SEED5 | Test founder queue, edition comparisons, revision-bound sign-in links, source review, requests for changes, versioned settings, client revocation, pause, accounts filters and run history. A returned edition requires an edit before resubmission. | The review receipt is private to this test workflow. Production requires the R5 authorization boundary. Media and automated source verification are pending. The review queue and seeded accounts use 25 summaries per page, with server-side name, username, ownership and status filters. Opening a draft retrieves one full review. Preview reads only the published edition. Failure details currently cover identity refusals. |
| SEED6 | Derived suggestions refresh on read, using distinct public recommenders and persisted dismissals. Defaults are two for Instagram people and three for resolved places, apps and catalog products. Settings link a reviewed location to an active business. | TikTok is supported as an input identity but the current People catalog lacks a TikTok primary platform. Additional categories and grouping across separate product entities require stronger identifiers. |
| SEED7 | An immutable approved edition remains visible in test while a replacement is drafted. A withdrawal invalidates pending claim links. A simulated claim freezes agent edits. The isolated guest origin rehearses profile, list and guide URLs, QR, search, sitemap, withdrawal and guest support linked to both the profile and the edition. | No H4 public write or real claim. Normal guest URLs, discovery, indexing, QR, correction requests, owner editing and deletion after handover all require the live application integration. |

Migration 0084 adds six private tables and client scope, expiry and credential digest columns. Seeding starts paused. Only the disposable automated and combined founder pilots mount the seeding endpoints. The database adapter requires the disposable integration harness and its generated workspace name. No production connection or runtime grants were added. The founder session and credentials for individual agents are separate.

**Verification.** Run the [UAT checks](2026-12-15-super-admin-uat.md) before changing these boundaries. The focused server suite passed 1,197 checks. The admin and support unit suite passed 159 checks, and the existing admin browser suite passed 20. Six restore checks passed. Web type checking passed and the server baseline reported 137 existing diagnostics. The initial full server run was not green. Targeted reruns covered the updated schema, runtime inventory, release scripts and representative deployment paths.
