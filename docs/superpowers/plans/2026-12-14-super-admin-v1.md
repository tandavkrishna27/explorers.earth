# Explorers.earth Super Admin v1 Implementation Plan

**16 December · H2a and H5–H7 preparation.** The [account access inventory](../../architecture/account-access-inventory.md) tracks membership reads and writes before Identity cutover. The [lifecycle policy](../../../tunes/shared/admin/lifecyclePolicy.ts) and account preview exercise restrictions, cancellation and worker decisions against synthetic data. Keep ownership writes disabled pending claim integration. The existing owner cleanup path still affects login identity. Require account-only cleanup and race tests before enabling founder schedules. No permanent user deletion.

> **Reviewed 15 December 2026.** Local founder pilot built. Release qualification and founder acceptance remain pending. [Read the independent review and coordination guide](./2026-12-15-super-admin-review.md). Use one writer per change and independent review before integration.

**Goal:** Give the founder an isolated workspace at `/super-admin` to understand operations and safely manage users, accounts, content and support. Deliver the first useful read-only slice before enabling changes.

**Architecture:** Route a separate React entry and private API through the existing host. Use a distinct process in the same immutable API image and the existing PostgreSQL database with private `ops` permissions. Identity, profile, moderation and lifecycle commands own their domain changes. Never copy ownership into an admin master table.

**Tech Stack:** Pinned Node 24.22.1, npm lockfiles, TypeScript, React/Vite, Express and pg, PostgreSQL 15, Vitest, Playwright, Docker Compose and nginx.

**Spec:** [PRD §§01–36](../../product/super-admin-v1-prd.md) · [Evidence A1–A9](../../product/super-admin-v1-application-review.md) · [Architecture B1–B11](../../product/super-admin-v1-architecture.md) · [Metrics M1–M4](../../product/super-admin-v1-measurement.md) · [Logical model](../../product/super-admin-v1-schema.dbml) · [Offline walkthrough](../../product/super-admin-v1-walkthrough.html)

**How to use this plan.** Start with F1 and follow the dependency table. Tasks are grouped by workstream. S4 runs before Q1. The [test and release matrix](./2026-12-14-super-admin-v1-tests.md) defines proof for every acceptance case. Read the engineering review at the end before allocating branches. Record release evidence separately from local verification.

## Review sequence agreed with the founder

Engineering performs Phase 1 independently using the running synthetic dashboard. Proceed from the verified read workflows to Phase 2 implementation on isolated fixtures and Phase 3 release preparation. Schedule **one combined founder walkthrough** after those phases. Intermediate engineering checks do not require the founder to repeat each flow. Record the founder’s decision only after the joint review.

Keep the read pilot isolated from write routes. Build and test future commands in a separate, disabled configuration. Live ownership changes remain off pending the separate Identity plan. Keep real authentication checks and production activation distinct from local testing. The release decision still requires evidence for every enabled operation.

## Local implementation status

| Work | Evidence | Remaining gate |
| --- | --- | --- |
| F1 · route preflight | `270767ca` checks reserved handles and existing holders on synthetic data. | Run the live read-only inventory before reservation and again before routing. Preserve any current holder. |
| F2 · private schema | `8edd827d`, `fe6725c9`, `483796c5` install 0072–0074 with 18 private tables, verify the public and private catalogs separately and reject stale authorization after lock waits. | Recheck the migration order on integration. Register a private catalog manifest for each later marker, including a public-only change. |
| F3 · permissions and evidence | `d177f645` and `fe6725c9` separate the four capabilities, validate creator permissions and flush audit entries in the protected transaction. | No founder is enrolled. Owner and worker permission cutovers remain with H2a and H5–H6. |
| F2–F3 · recovery | `dff300dd`, `fa60a55e`, `fe6725c9` and the [DB05 check](./2026-12-15-super-admin-uat.md#foundation-checks-before-a-ui-exists) cover synthetic backups, missing roles, disabled sessions and unresolved work. | Obtain fresh operator evidence on the deployment path. Keep the previous receipt unchanged. A disposable PostgreSQL test cannot authorize a release. |
| F4–F7 · founder workspace | Dedicated sign-in, separate session cookie, inspection verification, Settings, Lock, shell and opt-in host routing. Migration 0076 adds session, record, report and support routines. | Test real Google, host secrets, storage, service outage and rollback against the selected release. |
| R1–R4, R5a, S4 | Separate user and account search, profiles, links, content, private inspection, guest projections and filterable Audit. Manager and profile reviews explain unavailable actions. | Validate guest parity on the release artifact. The read-only claim comparison is available on eligible records. No R5b command routes in Q1. H1 evidence is informational until authorization and binding checks are complete. |
| M1–M6 | Today, Analytics, geography, Operations, retention and worker routines are connected. | Verify production observation sources, capacity, scheduler, retention job and historical coverage. No invented data for missing integrations. |
| S1–S3 · separate opt-in | Requester intake and personal conversations, founder Inbox, internal notes, status, linked investigations and follow-ups tested with synthetic data. | Disabled in Q1. Run U06 and qualify requester access, delivery, throttling and retention before any launch. |
| S5 · public reads | `0077_super_admin_visibility` aligns current public projections and founder diagnostics. [Local checks and rollout gates](../../operations/super-admin-moderation.md) cover overlapping holds and missing targets. | Repeat on the deployment candidate across proxies and replicas before enabling any command. |
| S6 · review queue | `9f5ae4d9` · `0078_super_admin_reviews` adds a limited read to the existing audited reader. Today and Analytics open due and active restrictions. Account and item panels preserve inspection boundaries. | Run U02 and U04 with the founder. R5b, notices, renewal, hide and release remain pending. |
| R5b and H3 · local only | Migration 0079 adds a single restricted command function and revision-bound internal verification. The local dashboard previews, confirms and reconciles profile name, plain biography, username, type and verification changes. Separate encrypted explanations expire after 30 days. | No live command switch. Complete ticket-bound commands, reauthentication continuity, richer profile and media editing, and release verification before expanding scope. |
| Combined rehearsal | Run the [seven founder checks](../../replatform/super-admin-runbook.md#combined-founder-review) on a disposable fixture. The read-only pilot retains its original five. | Record actual feedback after the joint session. Keep H2 ownership, H4 seeding, S6 moderation writes and H5–H7 lifecycle work disabled. |
| Q1 and Q2 | [Runbook](../../replatform/super-admin-runbook.md) and [acceptance record](./2026-12-15-super-admin-uat.md) distinguish automated evidence from sign-off. | Q1 pending. Keep all mutations unavailable on real hosts. The separate Identity plan and Q2 remain open. |

Checked tasks below describe local implementation and verification only. Pending steps include live preflight, fresh-host recovery, founder acceptance and all deployment switches. F4 was tested with synthetic signed Google responses. It has no public mount or real grant. Keep regular creator authentication independent.

## Global Constraints

- On 15 December 2026 the upstream default branch and local `origin/main` both resolved to `24d3b2c806867bd20dc4349dad12743f009c9fbe`. The review branch is `codex/super-admin-v1-review`. Paths start at the Git root containing `tunes` and `explorers-earth`. Verify main again at F1. Keep this branch for the reviewed documents. Start implementation from their approved commit in a different worktree.
- Founder only. Separate Google web client and callback. No signup, password, PIN, extra staff or creator session upgrade. One active grant per environment. Idle 15 minutes, absolute eight hours, sensitive verification less than five minutes old. A deletion schedule always needs a new action-bound Google check.
- One effective manager per account and at most one managed account per user. A user, a profile account and an admin grant are separate records. Personal, Creator and Business are types. A disconnected profile stays reserved. Only a reviewed never-owned profile may be publicly claimable.
- Keep the independent username and Instagram flow with Identity. Revisit the unanswered questions in §36 **before H2 integration**, without delaying founder sign-in, reading or reporting. No forced ticket on successful self-service claims.
- No creator-content CRUD or impersonation. Founder inspection requires a logged purpose. Support handles correspondence. Changes belong on the affected record. Account deletion preserves the user and requires prior deactivation. No owner confirmation.
- UTC instants, 25 rows per page with stable tie-breaker, 60-second visible-queue refresh, 44 px targets and drawer below 768 px. No tracking from admin views. Never show missing values as zero.
- All domain change switches start disabled. Session, audit and authorized observation writes are required for a working read pilot. Scope feature flags and approvals per deployment. Use synthetic identities and a disposable PostgreSQL instance for testing. Never load production secrets into fixtures or browsers.

## Review Focus

1. Two tabs, one ordinary creator and one founder. Logout, back navigation and slow responses must never leak or recreate access. Test F5, F7, Q1.
2. A held handle collides with the private route or an old printed link resolves elsewhere. Stop cutover and preserve public destinations. Test F1, F6, R4.
3. A public claim completes during a manual review, or normal sign-in already created an empty account. Exactly one verified assignment or a visible block. Test H1, H2 and H4.
4. The same recommendation appears in multiple lists, a reporter is unrelated, or a draft is opened in another tab. Preserve private scope and authorship. Test R3, S2, S4–S6.
5. A founder cancels deletion as the worker starts, or a stale worker retries after a partial cleanup. Protect the login, linked Music records and unrelated objects. Test H6, H7, Q2.

---

## User acceptance testing

Use the [UAT checklist and sign-off record](./2026-12-15-super-admin-uat.md) throughout. Run DB01–DB05 as the foundation lands. Q1 requires the founder’s read-only walkthrough on the actual candidate. Q2 repeats that walkthrough and adds the approved changes, interruptions and rollback. Record blocked and pending rows separately from passing results.

## Delivery sequence

**First demonstration.** A different Google account is denied. The founder signs in, sees the Test environment, searches for River Club by email, opens the Business profile, checks its links and activity, sees a stale job separately from a healthy service and locks the workspace. The creator stays signed in and no record is provisioned. No ticket, content or account change is enabled.

| Milestone | Tasks and dependencies | Release condition |
|---|---|---|
| Foundation | F1, paired F2–F3 with restore coverage, F4 → F5 → F6 → F7. Preserve existing public-runtime permissions until each replacement is ready. | Entry isolated. Service can be disabled without changing the public site. |
| Read pilot | R1 → R2 → R3 → R4 → S4 (read diagnosis). R5a after R2. Build M3 in parallel, M1 after S4, then M2 and M4, then M5–M6. Use a disabled support adapter. Run Q1. | Founder can find and inspect a record, see usable metrics and lock out all private views. |
| Support | S1–S3 after Q1. Rehearse with fictional messages for Q1. Replace M5’s disabled queue adapter, turn on S3 internally first. | Staffed queue and scoped replies work before enabling public intake. |
| Moderation | R5b after Q1. S5 after S4. S6 requires R5b, S3 and S5. | Independent guest reads confirm the outcome on all surfaces. |
| Account operations | H1 after R5b and S4. H3 after H1 and S5. H2a requires an approved Identity contract. H2b and H4 need integrated evidence. H4 also needs H3, S3 and S5. H5 depends on H2a, S3 and S5. | Enable a family only after its own tests. Keep dependent claims unavailable until both paths agree. |
| Account-only cleanup | H6 after H5. Stage both together. H7 after H6, the ownership freeze and all recovery gates. | Legacy cleanup cannot consume the new schedules. Worker ownership, cancellation and recovery drills pass. |
| Full release | Q2 after all enabled families. Repeat Q1 on the release artifact. | Qualified v1 requires all in-scope operations. Record remaining holds and call a subset a pilot. |

**Activation order.** Technical dependencies differ from release order. Build H2a (provisioning guards), H5 and H6 together behind gates. Pause legacy scheduling and workers at cutover, account for every pending operation and qualify the replacement before exposing founder account mutations, manual transfers or seed publication. H2b is the live handover gate. It can stay closed while owner recovery is qualified. Earlier releases leave the existing owner flow untouched. Changes to moderation never authorize ownership or cleanup.

**Cutover order.** Qualify deployments with a synthetic grant and each relevant switch on in a disposable environment. Do not require a live activation to pass a rehearsal. The first production change is limited to route reservation after verifying availability. The public domain never depends on starting the optional admin service. Enforcing an existing hold or an account restriction remains the public domain’s responsibility even if the admin service is down.

**Work allocation.** One integration owner controls the migration chain, shared DTOs, service entry, route registries and release manifest. After F3 lands, separate branches may implement admin session, read-model and measurement code against the same committed contracts. After R2 the UI, support and moderation streams can split. Serialize changes to shared entry files, public readers and the lifecycle worker. Merge test fixtures before features which consume them. Each task ends in a reviewable commit. Split release families into separate pull requests. No changes to other active worktrees.

### Rollout controls

F6 implements the following proposed switches in `tunes/server/admin/config.ts` and a shared non-secret policy in `tunes/shared/admin/capabilities.ts`. Default all new operations to off. The ordinary API and worker consume only their own settings. Return computed capabilities to the private shell after authentication. Recheck authorization, deployment policy and required evidence at commit. Reject invalid combinations before deployment. An unavailable admin configuration must not prevent the ordinary site from starting.

| Proposed control | Prerequisites for activation | What turning it off does |
|---|---|---|
| `adminRead` | F1–F7 and Q1 for promotion. In rehearsal use only synthetic grants. Require matching environment, private role and healthy audit | Deny new founder access, invalidate admin sessions and preserve creator sessions. A disabled route cannot fall through to a profile. |
| `privateInspection` | Read access plus R3, purpose-specific freshness and individual audit tests | Refuse opens and reads, revoke scopes and clear the screen. Public diagnosis remains available. |
| `inbox`, `supportIntake` | S1–S3 privacy and reply checks. Activate Inbox first. Require staffed support before public intake. | Stop accepting new tickets independently. Keep existing conversations and the configured fallback. Disable new intake if Inbox is unavailable. |
| `moderationWrites` | R5b, S3 and S4–S6 pass every protected public path | Deny new commands. Keep all active restrictions, evidence, due dates and guest checks. |
| `profileWrites`, `accessWrites`, `seedPublication` | Separate approvals after H6. H3 for edits, H2b for management changes and H4 for publication. | Stop initiating the affected family. Reconcile pending effects by original key. Never undo a revocation or republish an old edition automatically. |
| `accountRestrictions`, `founderDeletion` | H5–H6 qualified, owner recovery and notices available. H7 and a successful interruption drill for deletion | Stop new restrictions or schedules. Preserve applied restrictions. Retain a controlled cancellation route before worker claim. |
| `cleanupMode` | Preserve the existing owner worker until coordinated H5–H6 migration. Use exactly one of legacy, paused or account-only. Record mode and schema in the deployment manifest. | Pause new claims on uncertainty. Fence retired workers at the database. Drain or reconcile claimed operations by their original IDs before resuming. Never fall back to legacy after cutover. |

**First pull request.** Deliver F1 alone, including the isolated harness, before mounting any private route. Attach the exact source revision, tested fixture outcomes and the route preflight result. If real handle inventory is unavailable, a verified fixture suite can merge while route activation remains blocked. The second pull request covers F2 and F3 together so migration and permission checks can be reviewed as a unit.

## What already exists

| Evidence on the reviewed revision | Reuse and important limit |
|---|---|
| `tunes/server/auth/canonicalApp.ts:144–173` and `tunes/server/auth/initialAccount.ts` | The ordinary session path can provision an account. Keep it out of founder reads and claim-only sign-in. |
| `tunes/server/db/migrate.ts:120–205`, `tunes/shared/music-migration-contract.ts:1–75`, `tunes/server/db/music-runtime-role.ts:696–706` | Extend the journal and release gate. Public schema fingerprinting and the broad public runtime permissions do not protect private objects by themselves. |
| `deploy/nginx/explorers.conf:104–106,175–204`, `deploy/production.compose.yml:51–126`, `deploy/rehearsal/rehearse.sh:267–270` | Preserve public SPA and API routes. Verify the host build, host rules and private upstream together. |
| `tunes/shared/explorersReservedHandles.ts`, `explorers-earth/src/utils/listShareUrls.ts`, `explorers-earth/src/utils/qrCodeService.ts` | Reuse validation and link tools. Use persisted slugs and the deployment origin. The offline walkthrough contains fictional data and example destinations. |
| [Existing model checks](../../product/super-admin-checks/README.md) | Preserve the 18-table launch boundary. Use the DBML for design checks, reviewed SQL for installation and the real role matrix for permission tests. |

## Files and service contracts

| Area | Planned location and boundary |
|---|---|
| Admin entry | `tunes/server/admin/main.ts` starts the private process. `router.ts` mounts private handlers only. `context.ts` constructs authenticated request scope. |
| Types | `tunes/shared/admin/contracts.ts` holds browser-safe DTOs. Domain-specific types may live beside it. Import types only in the UI. Never import the server package into the browser. |
| UI | `explorers-earth/src/admin/main.tsx` bootstraps a dedicated bundle. `routes.tsx` owns private routes. `api.ts` handles session generation, errors and aborts. No public analytics, session bootstrap or service-worker registration. |
| Data | `tunes/migrations/` holds sequential SQL. Private adapters read through permission-limited views or routines. Domain commands run through a checked service boundary with transaction-scoped access. |
| Tests | `tunes/server/test/admin/` contains unit and real database integration suites. `explorers-earth/src/admin/` holds UI tests. `explorers-earth/e2e/admin/` holds release journeys. |

**Relative routes** use `/api/explorers/v1/admin` for founder API, `/api/explorers/v1/support` for public support and `/super-admin` for UI. Follow A5 and B3. Return 401 when signed out, 403 when unauthorized, 404 for an unavailable scoped resource, 409 when state or request input changes, 422 for invalid fields, 429 with a wait time and 503 when an authority is unavailable. Return sanitized codes and request IDs. No raw provider errors.

```ts
type Page<T> = { items: T[]; next: string | null; asOf: string; coverage: 'complete' | 'partial' | 'unavailable' }
type Target = { type: TargetType; id: string; version: string }
type DecisionInput = {
  requestKey: string; action: ActionType; target: Target; reasonCode: string; explanation?: string
  ticket?: { id: string; version: number }; change: ActionPayload
}
type DecisionRequest = DecisionInput & {
  previewId: string; confirmation?: string
}
type DecisionReceipt = {
  requestKey: string; state: 'previewed' | 'pending' | 'applied' | 'rejected' | 'cancelled' | 'expired'
  receiptId: string | null; target: Target; at: string; outcome: string
}
// Server only. Construct after checking the grant and current session.
type AdminContext = {
  grantId: string; grantVersion: string; sessionId: string; environment: string
  requestId: string; verifiedAt: Date; now: Date; signal: AbortSignal
}
```

Define `ActionType` from the enabled values of `ops.actions.action_type`, `TargetType` from A5 and the schema, and a tagged `ActionPayload` per command. Reject unknown fields and mismatched tags. Support and inspection have separate command types. Bind all decisions to the server-resolved target version. Resolve services via constructor injection when mounting the route, never by taking a database handle or principal from a request.

```text
Browser     -> nginx -> private shell -> session guard -> founder UI
                         private API -> verify grant -> checked reader -> data + audit
Public Help -> ordinary API -> requester check -> support command -> own messages only
Public claim -> Identity -----------+-> one ownership decision -> profile + receipt
Founder preview -> confirm -> domain+
Expired check -> Google -> same frozen preview -> explicit action
Lost response -> pending -> receipt lookup by requestKey -> reconcile once
```

### Permissions and approval checks

| Operation | Enforce on the server and exercise at the boundary |
|---|---|
| Directory and public diagnosis | Active grant and session, authorized view, logged access and no private snippets. Audit reads never include reusable proof or message text. |
| Inspect saved originals | Require purpose, account, active session and matching founder verification under five minutes. At 5:00 start a single-use inspection challenge. After return, verify the stored intent and require an explicit open. Deny further private reads and media when freshness expires. |
| Support and routine profile edits | Constrain thread membership and version on support writes. Profile commands require an explicit, versioned review. Require fresh verification for sensitive actions such as signing a user out, changing a username, verification or visibility enforcement. |
| Connect, disconnect, reconnect or replace | Check founder freshness at commit. At 5:00 require the exact preview check. Separately require Identity proof for access grants, including reconnection. |
| Draft, review, publish, correct, withdraw or remove an unclaimed profile, lifecycle or suspension changes | Always require a new Google verification tied to this preview after creation, including cancellation. Check elapsed time again at commit. A chooser alone gives no assurance of a new password or second factor. No implicit submission on return. |
| Notifications, invitations and staff roles | Absent from the live command registry. Deny arbitrary action types even when sent directly. |

Require a reason on decisions. Validate 1–500 trimmed characters in the restricted explanation on lifecycle changes, suspension, cancellation, reversal and Other. Reject a blank required explanation or 501 characters. Keep it separate from search, audit summaries, notices and analytics. Test verification at 4:59 and 5:00, revocation during an open view and clock skew. Use the server clock.

### Contract ownership

Use the [route table in A5](../../product/super-admin-v1-application-review.md#a5-proposed-service-contract) and the requester table in B3. A form or deep link identifies a possible record. Resolve ownership, scope and version independently at the server. Keep a route's method, input, response, errors and auth class in the same change as its test. For each new router update `tunes/scripts/inventory-runtime-surfaces.ts`, `docs/architecture/music-runtime-surface-inventory.json` and `tunes/server/test/contracts/runtime-surface-inventory.test.ts` where applicable. Extend discovery to the separate process and include method guards, new job owners and permission boundaries. Classify mounted prefixes and source in `tunes/server/policies/musicSurfacePolicy.ts`. From `tunes/` run `npx --no-install tsx scripts/inventory-runtime-surfaces.ts --write` then `npx --no-install tsx scripts/generate-music-authorization-matrix.ts`. Review `docs/architecture/music-authorization-matrix.json`. Run inventory and authorization contracts after every route, timer and source-line change. Preserve legacy admin retirement. Review each count change from the 234-route baseline and reject unclassified routes.

**Task convention.** Tests below are contract examples. Arrange the named fixtures in the indicated suite. First demonstrate a failing assertion or a missing planned export. Fix configuration failures before counting a red test. Run the same command after the change and retain the result. Stage only the task’s declared files and tests, inspect `git diff --cached --check` and `git diff --cached --stat`, then run the task’s commit. Keep deployment disabled during development. Commands start at the Git root. The PostgreSQL suite uses the attested disposable database accepted by `tunes/server/test/integration-global-setup.ts`. Never point it to a shared database.

### Test environment before F1

- [x] In a fresh implementation worktree, record `git ls-remote origin refs/heads/main`, `git rev-parse HEAD`, `git rev-parse origin/main`, `git status --short` and `git diff --name-status 24d3b2c8 origin/main` after refreshing the source reference. Confirm the approved documents are present and there is no unrelated source delta. Reconcile changes to identity, routing, grants and migrations. Stop if the planned paths or migration order no longer match.
- [x] Match `node --version` to `.nvmrc`. Check that `npm version` reports the same Node process. On Windows a global npm launcher may select a different executable. Install the pinned dependency sets with `npm ci`, `npm --prefix tunes ci --legacy-peer-deps` and `npm --prefix explorers-earth ci`. On Windows use `npm.cmd` if needed. CI shell blocks below use Bash.
- [x] Add a test-only wrapper in `tunes/scripts/admin-integration.ts` and a `test:admin-db` npm script in `tunes/package.json` with F1. Reuse `startC10StandalonePostgres({commit, port, passwordFile})` from `tunes/scripts/music-qualification-postgres.ts` for a new disposable PostgreSQL 15 container with the exact HEAD, protected temporary password and an allowed free loopback port. Require the local `postgres:15-alpine` image, Docker daemon and a supported context. Serialize same-HEAD tests because container names incorporate the commit prefix. Reuse `tunes/scripts/music-cli.ts` where possible. Use the returned authority. Export its ID, port and commit under the corresponding `MUSIC_C10_STANDALONE_POSTGRES_*` variables and the required ACK only inside the child. Set `MUSIC_C3_POSTGRES_TEST=1` and `DATABASE_URL_TEST` for its local `music_migrator` and `music_fixture`. Reject inherited targets and mixed authorities. Never bypass global setup.
- [x] The wrapper calls `npm run test:integration -- <filters>` from tunes, forwarding the selected files and exit code. Always call `stopC10StandalonePostgres(authority)` in finally and remove the temporary credential. Test teardown after failure and rejection of another commit. Reattest per HEAD. In commands below substitute `npm --prefix tunes run test:admin-db --` for the integration prefix outside an already attested CI harness. Use separate test suites for destructive role and restore work.

## Foundation and access

### Migration and release checklist

Repeat these checks with every migration, including F4, F5, H2 and H5. Numbers assume the reviewed 0071 head. Reallocate in order if main advances. Reserve 0072–0074 together for the private schema. F4 uses 0075 for private authentication. Later filenames marked NNNN need the next free number when integrated. Allocate each additional migration from the actual journal at integration. Never preassign an Identity slot ahead of required observation, intake or reader routines. A later workstream may develop fixtures against the future contract but cannot skip an earlier migration. The integration owner alone changes the journal, expected marker and smoke fixtures.

- [x] Re-read `tunes/shared/music-migration-contract.ts`. Update the expected ID, ordered chain, deployable markers and matching test fixtures in one change. Reconcile the 0071 references surfaced by `git grep -n 0071_explorers_samples` against the intended new head. Keep historical baselines intact.
- [x] Inspect `scripts/platform-runtime-smoke-contract.mjs`, `tunes/deployment/music-deploy-engine.sh`, `deploy/platform.compose.yml`, `deploy/production.compose.yml`, `docker-compose.replatform.yml`, `docker-compose.music-test.yml`, `docker-compose.yml`, `.github/workflows/tunes.yml`, `tunes/scripts/music-docker-release-rehearsal.ts` and `tunes/scripts/platform-proxy-browser-fixture.ts`. Update live marker consumers and rehearsal fixtures. Do not change previously shipped SQL.
- [x] Update `fixtures/db/music-runtime-table-manifest.json`, `tunes/scripts/inventory-runtime-tables.ts` and its contract tests. Recognize qualified names in both schemas without counting every private relation as a table named ops. Keep the 107-table public baseline for the private-only change. Give the 18 private tables a distinct manifest. Test identical names across schemas, quoted names, missing and extra objects. Keep private rows out of creator fixture cleanup. Review `.env.music.example`, `.env.music.test.example`, deployment fixtures and runtime tests. Maintain the public schema hash and a second versioned private manifest. Preserve owner, role and function checks on repeated provisioning.
- [x] Include backup and restore changes in the F2–F3 review unit. Amend `tunes/deployment/platform-backup.mjs`, its declaration, `tunes/shared/platformRecoveryContract.ts`, `scripts/platform-restore-drill.ts` and `scripts/platform-recovery-gate.ts`. Add a versioned private-schema count and fingerprint section, preserve old manifest reads, enumerate allowed roles and inheritance explicitly and restore grants before verifying access. Test missing roles, unavailable keys, wrong environment and unapproved grants. Restore never reactivates sessions or pending Google attempts. Invalidate them and reconcile pending work under quarantine before reopening.
- [ ] Obtain a fresh restore receipt for the pre-upgrade database at the deployment gate. On 15 December 2026 the 27 October receipt in this checkout exceeded the 30-day freshness check. Prove a real restore of the upgraded marker and a second release before claiming compatible rollback. Never hand-edit `docs/replatform/evidence/recovery-receipt.json` to match a candidate. Exercise `tunes/server/test/contracts/platform-recovery.test.ts` and `tunes/server/test/explorers/platform-recovery.integration.test.ts`.
- [x] Verify `npm --prefix tunes test -- server/test/migrations/music-migration-contract.test.ts server/test/contracts/platform-runtime-smoke.test.ts server/test/deployment/music-deployment-files.test.ts`. Test an upgrade through the previous head, two concurrent starts, an unauthorized role and a missing ops constraint. Fail readiness on drift. Confirm the public runtime still has no direct access to the private schema.
- [ ] When a task adds a database routine, field or grant after a migration ships, append a reviewed migration and repeat this checklist. A release rollback changes routing and flags first. Never rewrite the database journal or redeploy an image incompatible with the current schema.

### Task F1. Establish the release baseline and protect existing handles

**Depends on** Complete the test environment checklist first. Run before adding the route.

**Files.** Read `tunes/scripts/list-reserved-handle-holders.ts`. Add `tunes/scripts/check-super-admin-route.ts`. Edit `tunes/shared/explorersReservedHandles.ts`, `explorers-earth/src/routes/__tests__/reservedHandles.routes.test.ts` and the shared cases `tunes/shared/explorersHandleRuleCases.ts`.

**Contract.** `checkAdminRoute(db: PoolClient): Promise<{ current: number, activeHolds: number, redirectingHolds: number }>` performs a read-only count across public and private usernames, active holds and aliases. No identifying output.

- [x] **Write the failing cases** in `tunes/server/test/admin/F1.integration.test.ts` and `explorers-earth/src/admin/__tests__/F1.test.tsx`. Use these assertions in the respective suites.

```ts
it('blocks a held route before deployment', async () => {
  await seedHandleHold('super-admin')
  expect((await checkAdminRoute(db)).activeHolds).toBe(1)
})
// Browser-side shared rule tests
expect(isReservedHandle('SUPER-ADMIN')).toBe(true)
expect(isReservedHandle('super-admin-walks')).toBe(false)
```

- [x] **Run red.** Run the focused npm test commands below. Confirm failure at the missing behavior or export for F1.

- [x] Begin a read-only repeatable snapshot. Count every current `creator_accounts.handle_key = 'super-admin'`, even for private or inactive accounts. Count unexpired `account_handle_holds` by the same key. Derive the redirecting subset by joining to a currently eligible destination. A redirect is a subset of active holds in 0062. A list slug from 0066 is scoped to a category and account. A list called super-admin alone does not block the route. Test just before, exactly at and after expiry against the database clock.
- [x] Return exit 0 only on known zero blockers, 2 on collision and 1 on incomplete checks. Emit only the environment label, time and aggregate counts. Use the existing report as a source reference, never its identifiable output. Package a read-only operator command separately from the web server. Do not grant operator rights to the SPA or the public API.
- [ ] Test taken, private, held, redirected and free variants. On a nonzero count or unknown inventory stop route activation. Preserve the old URL and escalate naming. Preflight before reservation. Roll out the exact shared reservation to all account writers, drain old writers and repeat the preflight immediately before routing. If a name was taken during transition leave its guest URL functioning and stop the cutover.
- [x] Test public deep links, category links and `super-admin-walks` remain reachable. Do not change the reserved `/admin` or revive the retired endpoint.

- [x] **Run green.** Execute the full block. Require exit 0 for every command, including the new assertions.

```sh
npm --prefix tunes test -- server/test/handle-rules.test.ts server/test/publicProfile/handleRedirect.test.ts
npm --prefix tunes run test:integration -- server/test/admin/F1.integration.test.ts
npm --prefix explorers-earth run test:unit -- src/admin/__tests__/F1.test.tsx
npm --prefix explorers-earth run test:unit -- src/routes/__tests__/reservedHandles.routes.test.ts
```

- [x] **Commit** the scoped change with `git commit -m "Reserve the verified Super Admin route without displacing profiles"`.

### Task F2. Install and fingerprint the private model

**Depends on** F1. One migration owner throughout.

**Files.** Create `tunes/migrations/0072_super_admin_foundation.sql`, `0073_super_admin_operations.sql`, `0074_super_admin_metrics.sql` in that directory. Modify `tunes/shared/music-migration-contract.ts`, `tunes/server/db/migrate.ts`, `tunes/server/deployment/run-migration-gate.ts`. Add `tunes/server/db/adminSchema.ts`. Apply the migration checklist above. Also update `docs/product/super-admin-v1-schema.dbml` and the matching `docs/product/super-admin-checks/` fixtures in this implementation task.

**Contract.** `inspectAdminSchema(client: PoolClient, through: string): Promise<{ready: boolean, drift: string[]}>` compares a versioned, sorted catalog projection with a reviewed manifest. Keep the existing public fingerprint and historical checksums stable.

- [x] **Write the failing cases** in `tunes/server/test/admin/F2.integration.test.ts`. Use these assertions in the respective suites.

```ts
it('detects drift and preserves the old chain', async () => {
  await upgradeFixture('0071_explorers_samples')
  expect(await countLaunchTables('ops')).toBe(18)
  expect(await outreachTables()).toEqual([])
  await dropFixtureIndex('admin_one_current_founder')
  expect((await inspectAdminSchema(db, head)).ready).toBe(false)
})
```

- [x] **Run red.** Run the focused npm test commands below. Confirm failure at the missing behavior or export for F2.

- [x] 0072 creates `ops`, `admin_grants`, `admin_sessions`, `auth_attempts`, `actions`, `audit_events` and `job_runs`. Defer cross-references to tickets until 0073. Restrict table, sequence and function defaults inside each migration. Match B4 and the logical checks, including grant/session/version binding. No founder seed row.
- [x] Reconcile two model gaps before generating SQL. Add an explicit inspection purpose to `ops.auth_attempts` with a session, account and purpose digest, mutually exclusive with sign-in and action fields. Keep the composite action foreign key mandatory for action reauthentication through its existing check. Expire and consume each attempt once. Add the session binding, encrypted normalized preview payload and versioned digest to `ops.actions`. Bind to the grant version and session generation without preventing session expiry. Clear the temporary payload on expiry or resolution once recovery no longer needs it. Reject mixed-purpose attempts, altered previews and a lost session. Maintain 18 launch tables.
- [x] 0073 adds tickets, contacts, messages, events, visibility holds, lifecycle reviews, suspensions, provenance, history and verification. Install pending foreign keys after referenced tables. Include profile edition and exact hold constraints. Exclude all four outreach tables and dispatch privileges. Disable outreach commands explicitly.
- [x] 0074 adds `creator_milestones` and `daily_snapshots`. Reconcile the launch export against actual SQL. Cover fresh install, 0071 upgrade, repeated gate, missing object, changed constraint, rejected old app marker and failed migration rollback on disposable PostgreSQL 15.
- [x] Resolve the [schema changes listed in the second review](./2026-12-15-super-admin-review.md#model-changes-before-sql) in the logical design and its offline checks. The 14 December model is a baseline, not a migration input. Use fresh schemas for install tests and a separate disposable database at the previous head for upgrade tests. The standard integration setup automatically migrates its target to HEAD. A test running there cannot prove an upgrade merely by inserting old fixture rows.
- [x] Fingerprint tables, columns, defaults, keys, checks, indexes and routines per schema version. Verify grants independently after provisioning. Use additive follow-ups for future changes.

- [x] **Run green.** Execute the full block. Require exit 0 for every command, including the new assertions.

```sh
npm --prefix tunes run test:integration -- server/test/admin/F2.integration.test.ts
npm --prefix tunes run test:integration -- server/test/migrations/music-migration.integration.test.ts
```

- [x] **Commit** the scoped change with `git commit -m "Install the isolated Super Admin launch schema and drift checks"`.

### Task F3. Prove database isolation and fail-closed audit writes

**Depends on** F2.

**Files.** Add `tunes/server/db/adminRoles.ts`, `tunes/server/admin/db.ts`, `tunes/server/admin/audit.ts`, `tunes/server/admin/context.ts`, `tunes/shared/admin/contracts.ts` and `tunes/server/test/admin/fixtures.ts`. Modify `tunes/server/deployment/run-migration-gate.ts`. Modify `tunes/server/db/music-runtime-role.ts` and `tunes/server/test/music-runtime-role.integration.test.ts` alongside the admin gate.

**Contract.** `provisionAdminRoles(db: PoolClient): Promise<void>`, `writeAudit(tx: PoolClient, event: SafeEvent): Promise<void>` and `withAdminTx<T>(ctx: AdminContext, work: (tx: PoolClient) => Promise<T>): Promise<T>`. Define types above. `SafeEvent` is the allowlist from B7 with opaque record references.

- [x] **Write the failing cases** in `tunes/server/test/admin/F3.integration.test.ts`. Use these assertions in the respective suites.

```ts
it('separates creator, founder and deployment capabilities', async () => {
  await expect(readGrantAs('creator')).rejects.toMatchObject({code:'42501'})
  await expect(updateAuditAs('admin')).rejects.toMatchObject({code:'42501'})
  expect(await runWithBrokenAudit()).toMatchObject({status:503, committed:false})
})
```

- [x] **Run red.** Run the focused npm test commands below. Confirm failure at the missing behavior or export for F3.

- [x] Implement B7 with distinct logins or NOLOGIN capability roles and operator-controlled assignment. Revoke PUBLIC on each new function in its creation transaction and grant only named capabilities. Apply default privileges as the actual creating role. A per-schema revoke cannot cancel global execution defaults. See [PostgreSQL default privileges](https://www.postgresql.org/docs/15/sql-alterdefaultprivileges.html). Harden any definer function with explicit schema qualification, fixed trusted search path and explicit execute grants. Test public runtime, public support commands, admin reads, command execution and retention separately using actual roles.
- [ ] **Later cutovers with H2a and H5–H6.** Replace indiscriminate re-grants for protected public objects in both permission setup and its expected-permissions checks. Preserve existing required creator operations through narrowly scoped routines. In F3 isolate new private objects and deny the founder web role all direct public writes. Keep the ordinary runtime’s current signup, recovery and cleanup working. H2a must replace existing direct ownership writes before removing permission. H5–H6 must transfer worker duties before removing public execution and direct lifecycle permissions. Cut over the matching job, grants and runtime expectations as one controlled release. Verify existing app functionality and every denial after two provisions, migrations and a restore.
- [x] Make `fixtures.ts` expose `seedAdminScenario(db, clock)` for founder, revoked founder, independent creator, Guest, empty signup, linked, disconnected and unclaimed accounts. Use stable synthetic IDs and controlled UTC time. Do not read development secrets or real identities.
- [x] Bound query pools, cancellation and timeouts independently. Allow the web principal to call precise routines, never issue grants or mutate protected tables directly. Test `UPDATE`, `DELETE`, `TRUNCATE`, leaked function access, private read without an audit record and loss of privileges after restore.

- [x] **Run green.** Execute the full block. Require exit 0 for every command, including the new assertions.

```sh
npm --prefix tunes run test:admin-db -- server/test/admin/F3.integration.test.ts
npm --prefix tunes run test:admin-db -- server/test/music-runtime-role.integration.test.ts
```

- [x] **Commit** the scoped change with `git commit -m "Constrain admin roles and require transactional audit evidence"`.

### Task F4. Start a dedicated Google sign-in and consume it once

**Depends on** F3. Synthetic provider first. The real founder address is private launch configuration.

**Local delivery.** Migration `0075_super_admin_auth` adds three permission-limited routines on the existing 18 private tables. Entry uses `ops_command`. The browser sends an exact-origin form POST. Each attempt gets its own five-minute binding. The verifier is consumed before contacting Google. Successful verification returns only to a server-controlled handoff. A changed verified address on the pinned subject closes access pending independent replacement. See the [operator procedure](../../operations/super-admin-enrollment.md) and [DB06–DB07 acceptance rows](./2026-12-15-super-admin-uat.md#foundation-checks-before-a-ui-exists).

**Files.** Create `tunes/server/admin/auth/google.ts`, `auth/attempts.ts`, `auth/grants.ts` and `router.ts` under `tunes/server/admin/`. Add `tunes/scripts/provision-admin.ts`. Include separate bootstrap, replacement and revoke entry points in the operator artifact. Update `tunes/package.json` and `tunes/package-lock.json` for a supported ESM `openid-client` 6.x release pinned by the lockfile.

**Contract.** `startAdminAuth(input: StartIntent): Promise<Redirect>` and `finishAdminAuth(callback: URL, browserBinding: string, activeSession: SessionGeneration | null): Promise<VerifiedFounder>`. `POST /auth/start`, `GET /auth/callback/google`. Match one issuer, subject and exact approved verified email in the requested deployment.

- [x] **Write the failing cases** in `tunes/server/test/admin/F4.test.ts` and `tunes/server/test/admin/F4.integration.test.ts`. Use these assertions in the respective suites.

```ts
it('rejects a matching email with the wrong subject', async () => {
  expect((await callback({sub:'different', email_verified:true})).status).toBe(403)
  expect(await countCreatorWrites()).toBe(0)
})
expect(await consumeInParallel(oneAttempt)).toEqual({accepted:1,denied:1})
```

- [x] **Run red.** Run the focused npm test commands below. Confirm failure at the missing behavior or export for F4.

- [x] Prove first enrollment with no existing grant. Use a separate operator-only, short-lived verification session outside the public API, with a distinct approved redirect. Verify the Google response, controlled Gmail or Workspace identity, issuer, subject and exact approved address against the independent record. Do not insert a sign-in attempt referencing a missing grant. Record approval atomically before permitting normal sign-in. Package the setup, revoke-only and replacement commands in a restricted operator runner. Do not run the unrelated legacy Music admin script.
- [x] Create an operator-only setup and replacement command with independent approval reference, verified identity capture, encrypted Settings address and keyed digests. Revoke the old grant, sessions and outstanding attempts atomically. Refuse public enrollment or automatic rebinding. Keep credentials out of command arguments, logs and public bundles.
- [x] Enforce exact allowed origin at start. Deny unrelated Google subjects without locking out the approved founder. If the pinned identity presents a changed address, close that grant’s sessions pending operator review. Reject consumed attempts and remove expired, unused attempts with their encrypted verifiers. Use a separate web client, the B2 callback `https://explorers.earth/api/explorers/v1/admin/auth/callback/google` on production and a separately registered test origin, authorization code, PKCE S256, state, nonce, short-lived browser binding, `openid email` only and a server-validated local return path. Consume the five-minute attempt once even on failure. Verify the provider signature, issuer, audience, authorized party, times, nonce, subject and verified address using maintained libraries. Discard provider tokens. Never call `/me`.
- [x] Cover cancelled, expired, wrong-client, claim/recovery callback, failed exchange, changed email, revoked grant, lost configuration and safe retry. An action challenge can only return to the matching preview. An inspection challenge returns only to its bound record and purpose. Neither can authorize the other. Test both identity mismatch and a repeated authorization response.

- [x] **Run green.** Execute the full block. Require exit 0 for every command, including the new assertions.

```sh
npm --prefix tunes test -- server/test/admin/F4
npm --prefix tunes run build:admin-operator
npm --prefix tunes run test:admin-db -- server/test/admin/F4.integration.test.ts server/test/admin/F4.operator.integration.test.ts
```

- [x] **Commit** the scoped change with `git commit -m "Isolate founder Google entry and operator provisioning"`.

### Task F5. Enforce founder sessions, lock and Settings

**Depends on** F3–F4. Use an additive migration for the session capability. Complete the F4 handoff once under lock by checking the allowed Google verification receipt against the same consumed, unexpired attempt, grant, environment, purpose, session generation and preview or inspection scope. Revalidate at commit. Never authorize from a client-supplied attempt ID or a consumed row alone. Keep the router unmounted until F6.

**Files.** Add `tunes/server/admin/auth/sessions.ts`, `auth/requireFounder.ts` and `settings.ts` in that server directory. Extend `router.ts` and `context.ts`.

**Contract.** `requireFounder(req, res, next): Promise<void>` constructs `AdminContext`. `GET /session`, `GET /access`, `POST /sessions/revoke`, `POST /logout`. Return coarse devices, approved email, expiry and access history only to the current founder.

- [ ] **Write the failing cases** in `tunes/server/test/admin/F5.test.ts` and `tunes/server/test/admin/F5.integration.test.ts`. Use these assertions in the respective suites.

```ts
it('expires idle sessions despite background reads', async () => {
  advanceMinutes(14)
  expect((await pollToday()).status).toBe(200)
  advanceMinutes(1)
  expect((await getSession()).status).toBe(401)
})
expect(await revokeOtherSession()).toMatchObject({current:true, other:false, creator:true})
```

- [ ] **Run red.** Run the focused npm test commands below. Confirm failure at the missing behavior or export for F5.

- [ ] Issue a distinct host-only Secure, HttpOnly, SameSite=Lax cookie on `/api/explorers/v1/admin`. Persist only its digest. Recheck environment, current grant, version and clocks on every request including media and command commit. Verify origin and anti-forgery token for authenticated writes. Bind pre-session intent separately. Reject unexpected methods and unknown routes.
- [ ] Only deliberate user activity extends idle expiry within eight hours. Rotate the opaque cookie digest and increment a server session generation on recheck, retaining the original absolute deadline. Invalidate the prior generation, outstanding inspections and unrelated previews. Reject a late response tagged with an old generation. Rebind only the exact approved preview or inspection intent to the rotated session within one transaction. On revocation clear attempts, deny old tabs and preserve ordinary sessions. Reject all principal switches until sign-out is confirmed. Test confirmation at 7:59 and expiry at 8:00 hours, including a late callback after lock.
- [ ] Test 14:59, 15:00, absolute eight hours, cross-device revocation, lost store, wrong origin, absent cookie and an ordinary signed-in request. Require generic entry errors with no grant hints.

- [ ] **Run green.** Execute the full block. Require exit 0 for every command, including the new assertions.

```sh
npm --prefix tunes test -- server/test/admin/F5.test.ts
npm --prefix tunes run test:integration -- server/test/admin/F5.integration.test.ts
```

- [ ] **Commit** the scoped change with `git commit -m "Enforce founder session lifetime and revocation boundaries"`.

### Task F6. Package the private service and isolate host routes

**Depends on** F1–F5. Keep the release switch off until F7 and Q1.

**Files.** Create `tunes/server/admin/main.ts`, `tunes/server/admin/config.ts`, `explorers-earth/vite.admin.config.ts`, `explorers-earth/admin/index.html`, `explorers-earth/src/admin/main.tsx`. Update `tunes/package.json`, `explorers-earth/package.json`, `deploy/production.compose.yml`, `deploy/production.env.example`, `deploy/nginx/explorers.conf`, `deploy/nginx/validate-offline.sh`, `deploy/rehearsal/rehearse.sh`, `deploy/assemble-release.sh`, `deploy/host/explorers-deploy.sh`, `deploy/host/validate-production-env.sh`, `.github/workflows/ci.yml` and `.github/workflows/explorers.yml`. Implement the rollout controls, including `tunes/shared/admin/capabilities.ts`.

**Contract.** `createAdminApp(deps: AdminDeps): Express` mounts only the admin API and private readiness. `build:admin` runs `vite build --config vite.admin.config.ts --mode platform` following the public platform build, with output under `dist/super-admin/`.

- [ ] **Write the failing cases** in `tunes/server/test/admin/F6.test.ts`. Use these assertions in the respective suites.

```ts
it('keeps public fallback separate from founder entry', () => {
  expect(routeMatrix(['/super-admin','/super-admin/accounts','/super-admin-walks']))
    .toEqual(['private','private','public'])
})
expect(adminEntrypoints).toContain('dist/server/admin/main.js')
```

- [ ] **Run red.** Run the focused npm test commands below. Confirm failure at the missing behavior or export for F6.

- [ ] Include `deploy/render-production-env.sh`, `deploy/host/explorers-bootstrap.sh`, `tunes/Dockerfile` and the host contract suites in scope. Create an optional `deploy/admin.compose.yml` and a separately validated admin env file. Supply distinct file-mounted credentials, approved owner/mode and a private readiness check against the correct internal port. Do not add required admin variables to the base Compose interpolation. Explicitly stop the previous private process and revoke access on disable. Prove a public-only release with missing admin config and again with an unhealthy private upstream.
- [ ] Include `server/admin/main.ts` in the existing esbuild entry lists for `build:api` and `build`. Reuse the pinned API image and start a distinct process on a proposed loopback-only host port 5001 after checking availability. Mount only private secrets in this service. No admin connection string or OAuth secrets in the public app. Separate readiness, error budget and restart policy. Restrict provider egress per release policy.
- [ ] Keep the public Compose service independent of the optional deployment and its readiness. Use a small boot page that remains blank until session resolution. Copy just its static artifacts. Set Vite base `/super-admin/`, no public static copy, no public env prefixes and empty only the nested output. Ensure no duplicate HTML entry in public build or metadata. Run the public `vite.platform.config.ts` build before `build:admin` so cleaning the platform output cannot erase the admin entry. Verify immutable artifact contents before swapping releases.
- [ ] Configure exact root plus slash-delimited UI/API prefixes ahead of public fallback. Missing assets give 404. Unknown API paths give JSON. A disabled or failed service returns an unavailable response and never the public share shell. Apply no-store, noindex, no framing, restrictive CSP, referrer protection, inherited transport headers and callback log redaction. Check service-worker scope and same-origin risk. Keep the exact private proxy destination restricted to the admin prefix in `tunes/server/test/deployment/production-nginx-site.test.ts`. Its current allowlist excludes another loopback upstream. Preserve the no-regex rule and all inherited headers. Repeat nginx validation, deep-link reload and artifact rehearsal in release CI.

- [ ] **Run green.** Execute the full block. Require exit 0 for every command, including the new assertions.

```sh
npm --prefix tunes test -- server/test/admin/F6.test.ts
npm --prefix tunes test -- server/test/deployment/production-nginx-site.test.ts server/test/deployment/production-compose.test.ts server/test/deployment/explorers-production-env.test.ts server/test/deployment/release-assembly.test.ts server/test/deployment/explorers-deploy-workflow.test.ts
npm --prefix tunes run build:api
(cd explorers-earth && npx --no-install vite build --config vite.platform.config.ts --mode platform)
npm --prefix explorers-earth run build:admin
```

- [ ] **Commit** the scoped change with `git commit -m "Package the isolated admin runtime and private host entry"`.

### Task F7. Build the persistent workspace, access screen and navigation

**Depends on** F5–F6.

**Files.** Extend `explorers-earth/src/admin/main.tsx`. Add `routes.tsx`, `Shell.tsx`, `api.ts`, `Settings.tsx`, `Access.tsx` and `admin.css` in that directory. Use the dedicated entry instead of public providers.

**Contract.** `adminFetch<T>(route: string, init?: RequestInit): Promise<T>` uses relative URLs, generation checks and AbortController. `AdminShell` mounts the §04 order, environment, search, New ticket when enabled, founder menu and lock. `Settings` consumes F5.

- [ ] **Write the failing cases** in `explorers-earth/src/admin/__tests__/F7.test.tsx`. Use these assertions in the respective suites.

```ts
it('drops an old response after another tab locks', async () => {
  const late = deferAccountResponse()
  await lockFromPeerTab()
  await late.resolve()
  expect(screen.queryByText('River Club')).toBeNull()
  expect(await screen.findByRole('button',{name:'Continue with Google'})).toBeVisible()
})
```

- [ ] **Run red.** Run the focused npm test commands below. Confirm failure at the missing behavior or export for F7.

- [ ] Persist a non-sensitive lock indicator before logout and clear sensitive state across tabs. If the request or reply is lost, stay locked through refresh, new tab, Back and restored page. Retry idempotent logout and confirm termination before resuming or switching. Revalidate on focus and restore. Client state cannot replace server revocation.
- [ ] Render only public entry during session discovery. Handle cancellation, retry, revoked access and a safe normalized deep link. On lock, sign-out, page restore or expiry clear record caches, forms, preview state and in-flight responses. Broadcast only invalidation. Recheck before restoring any private screen. Display the exact approved email in authorized Settings. Never show an enrollment control.
- [ ] Create a stable header and seven destinations from §04. Keep disabled sections explicit and omit unavailable actions. Add breadcrumbs based on the current record, keyboard navigation, visible focus, focus return, responsive drawer and unsaved-change warning. Reuse Poppins and approved tokens with local assets. Keep the public session, telemetry bootstrap and analytics scripts out of this bundle.
- [ ] At 320, 390, 768, 1040 and 1430 px check wrapping, zoom, Escape, keyboard-only operation and no clipped dialogs. Support distinct loading, empty, partial, unavailable, denied and retry states. Hide stale private screens while access is unconfirmed.

- [ ] **Run green.** Execute the full block. Require exit 0 for every command, including the new assertions.

```sh
npm --prefix explorers-earth run test:unit -- src/admin/__tests__/F7.test.tsx
npm --prefix explorers-earth run build:admin
```

- [ ] **Commit** the scoped change with `git commit -m "Build founder navigation and clear stale private views"`.

## Read-only records and the decision workflow

### Task R1. Search people and accounts independently

**Depends on** F3, F5, F7.

**Files.** Create `tunes/server/admin/lookup.ts`, `explorers-earth/src/admin/Search.tsx` and `explorers-earth/src/admin/accounts/Directory.tsx`. Extend `tunes/shared/admin/contracts.ts`, the private router, routes and shell.

**Contract.** `lookup(ctx: AdminContext, query: LookupInput): Promise<LookupGroups>` backs `POST /lookup`. Return separate pages and counts for accounts, users and eligible content, with extensions for messages, decisions and operations. Queries stay in memory.

- [ ] **Write the failing cases** in `tunes/server/test/admin/R1.integration.test.ts` and `explorers-earth/src/admin/__tests__/R1.test.tsx`. Use these assertions in the respective suites.

```ts
it('resolves a held list URL to the current profile', async () => {
  const r = await lookup(ctx, heldLinkWithTracking)
  expect(r.accounts.items[0]).toMatchObject({id:river, matchedBy:'prior_handle'})
  expect(fetchExternal).not.toHaveBeenCalled()
})
expect(await directoryWithApprovedPublicSeed()).toContain('Unclaimed')
expect(await directoryWithMissingBinding()).not.toContain('Unclaimed')
```

- [ ] **Run red.** Run the focused npm test commands below. Confirm failure at the missing behavior or export for R1.

- [ ] Validate known origins and supported paths locally, remove tracking and fragments and reject ambiguous text. Support exact IDs, normalized login email and held/current handles. Use a three-character name threshold and deterministic rank plus ID. Fetch labels and current managers in batches. After expiry or reassignment label historical results using retained evidence only. Never infer a past link from today’s username holder. Always log the scope of a protected lookup before release, never raw input.
- [ ] Bind Ctrl/Cmd+K and the directory field to one typed client. Cancel obsolete responses. Persist search, filters, cursor, scroll and focus in memory. Include unloaded types and no-account users. Display real names, guest-safe photo or fallback, full authorized login email and an explicit label for former or verified pending links. Test equal names, a previous login, all types and no result.

- [ ] **Run green.** Execute the full block. Require exit 0 for every command, including the new assertions.

```sh
npm --prefix tunes run test:integration -- server/test/admin/R1.integration.test.ts
npm --prefix explorers-earth run test:unit -- src/admin/__tests__/R1.test.tsx
```

- [ ] **Commit** the scoped change with `git commit -m "Find users and accounts with separate identity and visibility states"`.

### Task R2. Open a record and read its history

**Depends on** R1.

**Files.** Create `tunes/server/admin/records.ts`, `tunes/server/admin/history.ts`, `explorers-earth/src/admin/accounts/Account.tsx`, `User.tsx` and `Activity.tsx` beside it. Extend contracts, routes and private router.

**Contract.** `readRecord(ctx, kind: "account" | "user", id: string): Promise<RecordView>` and `readActivity(ctx, filter: HistoryFilter): Promise<Page<HistoryEvent>>`. Use `GET /accounts/{id}`, `GET /users/{id}` and their `/activity` children.

- [ ] **Write the failing cases** in `tunes/server/test/admin/R2.integration.test.ts` and `explorers-earth/src/admin/__tests__/R2.test.tsx`. Use these assertions in the respective suites.

```ts
it('never transfers sign-in history to a new manager', async () => {
  expect(await historyKeys(ctx,accountScope)).not.toContain(oldSignIn)
  expect(await historyKeys(ctx,newUserScope)).not.toContain(oldSignIn)
})
expect(await tabLabels()).toEqual(['Overview','Content','Links & QR','Account','Messages','Activity'])
```

- [ ] **Run red.** Run the focused npm test commands below. Confirm failure at the missing behavior or export for R2.

- [ ] Load persisted projections without owner reads that can seed samples. Show guest-safe photo, username, permitted profile fields, public state, type, verified status, current and former login relationships, sessions and onboarding separately. Keep user sign-out on Users. Link real record names. A missing link requires explicit state, never an inference that a profile is claimable. Show authorized full login emails. Require R3 for hidden contacts, private feeds, image URLs and originals. Inspect raw responses before inspection and after expiry.
- [ ] Add `tunes/server/application/accountHistory.ts` for minimized source facts. Wire the committing transactions in `tunes/server/repositories/explorersAccountRepository.ts`, `explorersRecommendationRepository.ts`, `tunes/server/application/guides.ts` and `tunes/server/auth/initialAccount.ts`. Record an event on the same client after replay checks and before commit. The profile service has already committed on return. `ownerContent.ts` is a reader. Test a real save, rollback, receipt replay, concurrent transfer and process loss before projection.
- [ ] Distinguish full sign-ins in `tunes/server/auth/betterAuth.ts` from temporary sessions in `recoveryCallback.ts`. In `accountRecovery.ts` tie success to the authoritative receipt. Record sanitized failure separately after rollback only for verified scopes. Keep sign-in history user-only. Show recovery outcomes under exactly the affected account and user at event time. Test failure then success then transfer.
- [ ] Merge authorized founder audit and identity history by event-time scope. Deduplicate by stable source, order by time, source and ID, show three recent events and filter full history per §31. Add user-only sign-in scope. Show coverage gaps and source-specific failure instead of guessing chronology. Load Messages through S3 once enabled.
- [ ] Assert zero setup, membership or analytics writes from a read. Allow only permitted security activity and audit writes. Verify filtering across page boundaries and that searches survive the round trip to a record.

- [ ] **Run green.** Execute the full block. Require exit 0 for every command, including the new assertions.

```sh
npm --prefix tunes run test:integration -- server/test/admin/R2.integration.test.ts
npm --prefix explorers-earth run test:unit -- src/admin/__tests__/R2.test.tsx
```

- [ ] **Commit** the scoped change with `git commit -m "Expose scoped record details and chronological activity"`.

### Task R3. Inspect content without changing it

**Depends on** R2 plus F3 audit.

**Files.** Create `tunes/server/admin/inspection.ts`, `tunes/server/admin/content.ts`, `explorers-earth/src/admin/accounts/ItemDetail.tsx`, `explorers-earth/src/admin/Content.tsx` and `InspectionBanner.tsx`. Register contracts, API and UI routes.

**Contract.** `openInspection(ctx, accountId, purpose): Promise<InspectionScope>` and `readContent(ctx, filter, scope?): Promise<Page<ContentRow>>`. `POST /inspections`, `DELETE /inspections/{id}`, `POST /content/query`, `GET /content/{kind}/{id}` and scoped `/media/{id}`.

- [ ] **Write the failing cases** in `tunes/server/test/admin/R3.integration.test.ts` and `explorers-earth/src/admin/__tests__/R3.test.tsx`. Use these assertions in the respective suites.

```ts
it('withholds a private draft when the audit insert fails', async () => {
  expect((await brokenAuditRead(draftId)).status).toBe(503)
  expect(privateBytesSent()).toBe(0)
})
expect(await changeAccountThenReadOldMedia()).toHaveProperty('status',403)
```

- [ ] **Run red.** Run the focused npm test commands below. Confirm failure at the missing behavior or export for R3.

- [ ] Enforce the inspection branch in F2, F4 and F5. At the freshness boundary withhold all protected bytes. Use one consumed Google return for one account and purpose. A redirect never opens content by itself. Invalidate on a different purpose, tab scope exit, launch grant change or session rotation. Test 4:59, 5:00, retry, delayed media and audit-store outage. Close the view and clear cached bytes when the scope expires.
- [ ] Support all eight categories, updated dates, draft and sample labels, visibility, parent paths and filters from §10. Before purpose selection return restricted counts only. Fetch hidden profile fields through `GET /inspections/{id}/profile`. Never serialize restricted data into an ordinary account detail. A short-lived opaque scope is bound to session, grant, account and purpose. Use a bounded in-memory map in the single v1 service, keyed by an opaque random inspection ID. Expire at the earlier of the verification deadline and the session deadline and deny after restart. Require a shared revocation store before scaling to multiple instances. End on explicit close, account change, guest preview, logout or permission loss.
- [ ] Authorize and record each private item and media read before disclosure. For multi-item pages audit the exact exposed IDs before releasing the batch. Prevent direct storage bypass, public URLs, QR, search snippets or private caches for restricted content. Render untrusted text safely. Never expose owner editing commands. Test app, product and person notes plus shared items and Guide maps.

- [ ] **Run green.** Execute the full block. Require exit 0 for every command, including the new assertions.

```sh
npm --prefix tunes run test:integration -- server/test/admin/R3.integration.test.ts
npm --prefix explorers-earth run test:unit -- src/admin/__tests__/R3.test.tsx
```

- [ ] **Commit** the scoped change with `git commit -m "Inspect saved content with revocable logged access"`.

### Task R4. Check the real public address and QR destination

**Depends on** R2–R3.

**Files.** Add `tunes/server/admin/publicView.ts`, `explorers-earth/src/admin/accounts/Links.tsx`, `PublicPreview.tsx`. Extend Account and ItemDetail. Reuse `explorers-earth/src/utils/listShareUrls.ts` and `explorers-earth/src/utils/qrCodeService.ts`.

**Contract.** `publicView(ctx: AdminContext, target: Target): Promise<PublicResult>` returns a guest-safe projection, supported canonical and tagged destinations, availability and observedAt. `POST /public-view`. Build the base guest projection now. S4 extends it with diagnosis before Q1.

- [ ] **Write the failing cases** in `tunes/server/test/admin/R4.integration.test.ts` and `explorers-earth/src/admin/__tests__/R4.test.tsx`. Use these assertions in the respective suites.

```ts
it('keeps guest output independent of inspection', async () => {
  expect((await publicView(ctx,privateList)).url).toBeNull()
  expect(await decodeQr(guide)).toEqual(publicGuideRoute)
  expect(await previewEventCount()).toBe(0)
})
```

- [ ] **Run red.** Run the focused npm test commands below. Confirm failure at the missing behavior or export for R4.

- [ ] Resolve the current username, category and stored slug. Use the dedicated Guide link contract and supported parent destinations for items with no individual route. Generate individual working QR codes on demand. Verify copy and download. Decode the rendered QR and compare against the canonical guest route. A preview itself emits no view. Never substitute a Places URL or an example domain.
- [ ] Close inspection before returning a guest-only projection. Test zero-list profiles, attributed unclaimed pages, redirects under live holds, suspended accounts, private categories and unavailable media. Render unavailable with the correct reason. Keep creator links and QR event tags unchanged.

- [ ] **Run green.** Execute the full block. Require exit 0 for every command, including the new assertions.

```sh
npm --prefix tunes run test:integration -- server/test/admin/R4.integration.test.ts
npm --prefix explorers-earth run test:unit -- src/admin/__tests__/R4.test.tsx
```

- [ ] **Commit** the scoped change with `git commit -m "Preview guest destinations and generate eligible QR codes"`.

### Task R5. Review changes once and reconcile uncertain outcomes

**Depends on** F3–F5, R2. Ship the audit reader for the pilot. Enable mutation handlers later by family.

**Split this task at Q1.** R5a delivers the authorized audit reader, filters, empty states and a fixture test for audit reads across grants. Commit it separately with `git commit -m "Expose authorized founder activity without mutation routes"`. R5b can proceed in isolation after the Phase 1 engineering review. Rehearse preview, commit and receipts on synthetic records only. No command routes ship in the read pilot.

- [ ] For R5a add a read fixture to `tunes/server/test/admin/R5.integration.test.ts` and the Audit screen assertions to `explorers-earth/src/admin/__tests__/R5.test.tsx`. Run just those two suites from the block below before and after wiring `GET /audit`. Verify pagination, access versus decision filters, rejected cross-environment lookup and a 404 for the absent preview route. Add the remaining test file and command cases in R5b.

**Files.** Add `tunes/server/admin/decisions.ts`, `tunes/server/admin/receipts.ts`, `explorers-earth/src/admin/DecisionReview.tsx` and `Audit.tsx`. Extend contracts, audit, session browser client, settings, router, routes and User.

**Contract.** `preview(ctx, input: DecisionInput): Promise<Preview>`, `commit(ctx, input: DecisionRequest): Promise<DecisionReceipt>`, `receipt(ctx, requestKey: string): Promise<DecisionReceipt>`. Mount `POST /actions/preview`, `POST /actions/commit`, `GET /actions/{requestKey}`. Read `GET /audit` through R2’s scoped history rules.

- [ ] **Write the failing cases** in `tunes/server/test/admin/R5.test.ts` and `tunes/server/test/admin/R5.integration.test.ts` and `explorers-earth/src/admin/__tests__/R5.test.tsx`. Use these assertions in the respective suites.

```ts
it('returns one outcome after a lost reply', async () => {
  await commitThenDropResponse(req)
  expect((await receipt(ctx,req.requestKey)).state).toBe('applied')
  expect(await effectsFor(req.requestKey)).toHaveLength(1)
})
expect((await changePayloadAndRetry(req)).status).toBe(409)
```

- [ ] **Run red.** Run the focused npm test commands below. Confirm failure at the missing behavior or export for R5.

- [ ] Create the audited `GET /audit` reader and Audit view for the read pilot first. Show Decisions, Pending results and Access history. Filter by §15. Hide mutation controls until their command is enabled. Handle direct actions with or without a ticket. Store bounded internal explanations separately from sanitized summaries.
- [ ] Before generating the preview the client creates a random request key. Persist it uniquely with the normalized decision digest, encrypted frozen payload, environment, grant version, session binding and expiry at preview creation. Compare by key on retries. Return the previous result for the same actor and input, reject changed input and conceal other actors’ keys. Keep confirmation text outside the digest. A lost preview reply is recoverable as `previewed` with no execution. A pending intent cannot be submitted again. Resolve by lookup, including after a restart, or expire safely before effects. Rotate only the matching binding on reauthentication. Test a missing payload, lost callback and double submit.
- [ ] Use an allowlisted handler registry. Bind a short-lived single-use preview to grant, session, operation, input fingerprint, reason, versions, optional ticket and any required proof. Reuse the client-generated request key through retries. Require explicit named action and exact handle when specified. Never rely on a checkbox. Invalidate stale approvals on edit or expiry.
- [ ] Within a single-authority transaction lock targets in stable order, recheck permissions, versions, holds and proof, apply the change and write its receipt and audit event together. On failure roll back. Where Identity owns a distinct transaction, durably record pending intent before dispatch and reconcile its idempotent authority receipt. Reserve the account and both affected users at the authority across founder and self-service attempts. Reject a different key or proof while the outcome is pending. A single reconciliation worker looks up the same operation after restart. For a never-dispatched request resume the same intent only after a definitive never-accepted answer and a new validity check. Expire unaccepted stale intent or retain pending status on uncertainty. Apply a committed result once. Test crashes on both sides of dispatch, expired sessions and a competing key. Never call it twice under different keys. Pending is not success. For ambiguous failures disable retry until status lookup resolves.
- [ ] Test `revoke_sessions` with a fake authority first. Keep it disabled until H2b. Require the Identity contract, retire prior recovery authority and leave membership intact. Test wrong principal, stale confirmation, replay, repeated click, failed receipt and late response. Add a diagram comment here and in the deletion worker.

- [ ] **Run green.** Execute the full block. Require exit 0 for every command, including the new assertions.

```sh
npm --prefix tunes test -- server/test/admin/R5.test.ts
npm --prefix tunes run test:integration -- server/test/admin/R5.integration.test.ts
npm --prefix explorers-earth run test:unit -- src/admin/__tests__/R5.test.tsx
```

- [ ] **Commit** the scoped change with `git commit -m "Bind founder decisions to a typed preview and a single receipt"`.

## Analytics and operations

### Task M1. Reconcile creation, ownership and public inventory

**Files and dependencies** — After S4, extend `tunes/shared/admin/contracts.ts` and use the same guest eligibility, including missing-parent behavior, as S4. Create `tunes/server/admin/metrics/growth.ts`, `tunes/server/application/creatorMilestones.ts` and `tunes/server/test/admin/M1.integration.test.ts`. Define `ReportFilter`, `Period`, `GrowthReport` and `CreatorTransition` in contracts. Use `AdminContext` from `tunes/server/admin/context.ts`, the restricted read pool, platform-owned `tunes/migrations/0074_super_admin_metrics.sql`, identity transitions and canonical guest eligibility. Run commands from the nested repository root. Integration tests require the attested, disposable PostgreSQL 15 target accepted by `tunes/server/test/integration-global-setup.ts`.

- [ ] **Write D01 and D02.** Seed three first owners, two onboarded and one guest-visible. Two owners sign up organically. One claims a previously seeded account created outside the window. Add two public lists sharing a recommendation, one four-stop Guide and a sample. Set `now` to 2026-12-14 09:00 UTC. Derive `period` as December 7 through 13. Use the established founder fixture for `ctx`.

```ts
it('keeps first ownership distinct from creation', async () => {
  expect(await growth(ctx, period)).toMatchObject({
    organicCreated: 2, handovers: 1, firstOwned: 3, complete: 2,
    publicProfiles: 1, lists: 2, guides: 1, recommendations: 1
  })
})
```

- [ ] **Run red.** `npm --prefix tunes run test:integration -- server/test/admin/M1.integration.test.ts` must fail on missing growth implementation. A fixture admission failure needs fixing first.
- [ ] **Define** `periodFor(input: ReportFilter, now: Date): Period` and `growth(ctx: AdminContext, period: Period): Promise<GrowthReport>`. Default to seven complete UTC days. Accept 30, 90, custom 1–90 days or Today. Use inclusive start, exclusive end, preceding equal interval and same elapsed time yesterday for Today. Test midnight, invalid dates, 91 days and absolute change against zero.
- [ ] **Capture origin.** In the feed migration set an immutable creation source. Existing rows start unknown absent proof. Capture organic signup and H4 seeding in their creation transactions. Ownership changes never rewrite origin. D01 also needs a separate fixture with three accounts created inside the interval, distinct from the previously seeded conversion fixture.
- [ ] **Record** `recordMilestone(tx: PoolClient, event: CreatorTransition): Promise<void>` at the authorized transition consumer. Map committed ownership, `ProfileService` completion and `RecommendationService` save or publication events by stable ID. Store first ownership, completed onboarding, original save and first guest publication once per account and milestone. Reconcile out-of-order deliveries by authoritative occurrence time. Require ordered events within seven days and full coverage. Measure claims granted in seven days against mature submissions. Separate young cohorts. Ignore samples, inherited records and automatic seeds.
- [ ] **Wire real transitions.** Project the R2 transactional facts in restartable batches in `tunes/server/application/creatorMilestones.ts`. Deduplicate by account and milestone. Keep the earliest eligible timestamp on late arrivals. Add H2 and H4 producers once enabled. Compare real committed signup, completed profile, first original recommendation and eligible publication under rollback, duplication and reordered delivery. A reporting outage never retries the creator mutation. Mark gaps until reconciled.
- [ ] **Read** distinct user and account creations, organic, seeded and unknown origins, first ownership, claim outcomes, connection status and verification separately. Exclude never-owned and deleted accounts from onboarding. Split current guest profiles by ownership. Include zero-list profiles. Count distinct eligible collections, recommendations, People subjects, endorsements and authors. Test a hold, suppressed subject and duplicate claim. Missing feed coverage returns Unknown.
- [ ] **Run green.** Repeat the M1 command. Require D01, D02 and boundary tests to pass.
- [ ] **Commit** `git add tunes/server/auth/initialAccount.ts tunes/shared/admin/contracts.ts tunes/server/admin/metrics/growth.ts tunes/server/application/creatorMilestones.ts tunes/server/test/admin/M1.integration.test.ts` then `git commit -m "Measure creator growth and eligible public inventory"`.

### Task M2. Report traffic and geography from the same population

**Files and dependencies** — Create `tunes/server/admin/metrics/traffic.ts`, `tunes/server/admin/metrics/geography.ts` and `tunes/server/test/admin/M2.integration.test.ts`. Extend `tunes/shared/admin/contracts.ts`. Consume M1 periods and guest eligibility. Preserve the creator-only reader in `tunes/server/repositories/explorersAnalyticsEventRepository.ts`.

- [ ] **Write D03, S08 and S09.** Seed 20 accepted views distributed 10, 6, 1, 1 and 2 missing. Test a separate two-view sample with a retried `utm_source=qr_code_scan` and `utm_medium=qr_code` event, one click, one Guide open and an exclusive-end event.

```ts
it('suppresses tiny countries before serialization', async () => {
  const layer = await geography(ctx, views)
  expect(layer.rows.map(row => row.count)).toEqual([10, 6, 2, 2])
  expect(layer).toMatchObject({ total: 20, known: 18 })
})
```

- [ ] **Run red.** `npm --prefix tunes run test:integration -- server/test/admin/M2.integration.test.ts` should fail on missing geography.
- [ ] **Implement** `traffic(ctx: AdminContext, filter: ReportFilter): Promise<TrafficReport>`. Read accepted events by account and client event ID, grouped by occurrence, category and source. Prefer UTM source, then referring domain, then direct. Require `utm_source=qr_code_scan` and `utm_medium=qr_code` on the same accepted view. Label it a QR-attributed view. Never count inspection or download. Divide QR views by all comparable views after clearing conflicting source filters. Expect two views, one QR view, one click and one interaction. Replay the same client key on a different account and count it independently. Rank ten currently public accounts and collections by attributed views.
- [ ] **Implement** `geography(ctx: AdminContext, filter: GeographyFilter): Promise<GeoReport>`. Use approximate event country for traffic, explicitly public addresses for current profiles and normalized eligible Places for distinct places. Ignore dates on inventory. Exclude Guide stops. Count a place recommended twice once. Preserve Unknown and unplottable codes. Combine source and country buckets below five after filtering and suppress complementary cells if subtraction identifies a small group. Expose known-country coverage, worldwide total and ranked share. Send one ranked result for map and table. Test no suppressed IDs, coordinates or drill-downs.
- [ ] **Run green.** Repeat M2 and require both distributions to reconcile, including empty denominators.
- [ ] **Commit** `git add tunes/server/admin/metrics/traffic.ts tunes/server/admin/metrics/geography.ts tunes/server/test/admin/M2.integration.test.ts tunes/shared/admin/contracts.ts` then `git commit -m "Reconcile traffic attribution and protected country totals"`.

### Task M3. Distinguish delayed jobs from missing evidence

**Files and dependencies** — Create `tunes/server/application/jobObservation.ts`, `tunes/server/admin/operations.ts` and `tunes/server/test/admin/M3.test.ts`. Modify `tunes/server/auth/canonicalStartup.ts` and `tunes/server/application/analyticsMaintenance.ts`. Add `JobRun`, `HealthState` and `OperationsReport` to `tunes/shared/admin/contracts.ts`. Require the authorized job writer, existing readiness endpoints and lifecycle authority.

- [ ] **Write D04 and D05.** Freeze time. Include missing and failed transitions, a later successful successor, an account in grace, an overdue cleanup and a deliberate recovery pause.

```ts
it('separates worker silence from a deliberate pause', () => {
  expect(jobState(undefined, now)).toBe('Unknown')
  expect(jobState(paused, now)).toBe('Paused')
  expect(jobState(sixMinutesOld, now)).toBe('Warning')
})
```

- [ ] **Run red.** `npm --prefix tunes test -- server/test/admin/M3.test.ts` should fail on missing jobState.
- [ ] **Implement** `observeJob<T>(key: string, work: () => Promise<T>, sink: JobSink): Promise<T>` around lifecycle, media and analytics retention runs. Define `JobSink` as the narrow start and finish writer. Wrap the purge inside its own callback before errors are swallowed. Preserve 60-second scheduling, pause, shutdown, error propagation and single-flight behavior. Record start, finish, last success, partial failures, processed counts and allowlisted error codes. Missing counts stay unknown. A failed observation must never cause duplicate cleanup.
- [ ] **Implement** `jobState(run: JobRun | undefined, now: Date): HealthState` and `operations(ctx: AdminContext): Promise<OperationsReport>`. Warn after five missed minutes. Mark fresh success Healthy, confirmed outages Critical and inaccessible observations Unavailable. Check latest successors before flagging recovery. Flag pending cleanup 60 minutes after eligibility. Count transitions once by original initiator. Preserve the 30-day wait.
- [ ] **Capture real outcomes.** Instrument `tunes/server/application/accountLifecycleMaintenance.ts`, `mediaCleanupMaintenance.ts` and `media.ts` at inner success, skip and catch sites. Current counts mean claimed operations and accounts visited. Report visited, succeeded, failed and skipped separately. Test mixed success, skipped locks, a failed object deletion and 26 eligible accounts. Preserve existing return values.
- [ ] **Wire observations.** In `operations.ts` accept sanitized deploy and monitor observations from an operator-owned, read-only mounted source with a version, allowlisted probe name, timestamp, outcome and duration. Configure the mount in `deploy/production.compose.yml`. Do not accept arbitrary destinations or query URLs from the UI. Map missing, malformed, late or future observations to explicit gaps. Test a real job start and completion and a missing observation source, then expose the authenticated read through M5.
- [ ] **Check backlogs** against `tunes/server/repositories/mediaRepository.ts`. Test 26 eligible rows against a 25-item worker batch, wrong environment, uploads older than ten minutes and unreferenced ready assets older than 24 hours. Distinguish `/health/live`, `/health/ready`, ops schema and grant checks. Ingest sanitized external readiness, DNS, TLS, sign-in, storage, pool, latency, error, deployment, backup and restore observations. Leave unobserved quotas unknown. Keep empty searches distinct from provider failures.
- [ ] **Run green.** Repeat M3 including the 61-minute case and partial counts.
- [ ] **Commit** `git add tunes/server/application/accountLifecycleMaintenance.ts tunes/server/application/mediaCleanupMaintenance.ts tunes/server/application/media.ts deploy/production.compose.yml tunes/server/application/jobObservation.ts tunes/server/admin/operations.ts tunes/server/test/admin/M3.test.ts tunes/shared/admin/contracts.ts tunes/server/auth/canonicalStartup.ts tunes/server/application/analyticsMaintenance.ts` then `git commit -m "Observe recovery and maintenance without changing worker outcomes"`.

### Task M4. Capture snapshots and expire sensitive payloads

**Files and dependencies** — Create `tunes/server/application/adminReportingJobs.ts`, `tunes/server/application/adminRetention.ts` and `tunes/server/test/admin/M4.integration.test.ts`. Add `tunes/server/admin/reportingWorker.ts` with independent credentials, single ownership and no public listener. Package it in `tunes/package.json` and `deploy/admin.compose.yml`. Respect the recovery pause in `tunes/server/auth/canonicalStartup.ts`. Use M1 inventory definitions and M3 observations. Restrict writes to `JobStore`, an adapter exposing approved snapshot, milestone and redaction commands. Never grant the reporting pool writes.

- [ ] **Write regression tests.** Seed a closed ticket with an encrypted message, a reopened thread, an active hold, an actual snapshot of one profile and a retained receipt. Run the same capture and expiry batch twice in fixture setup. Define local helpers `readSnapshot(day)` and `retained()` as reads of that fixture through the test pool.

```ts
it('preserves earlier counts and retained records', async () => {
  expect(await readSnapshot(day)).toMatchObject({ value: 1, coverage: 'complete' })
  expect(await retained()).toMatchObject({
    closedBody: null, reopenedBodyPresent: true, holdActive: true, receipts: 1
  })
})
```

- [ ] **Run red.** `npm --prefix tunes run test:integration -- server/test/admin/M4.integration.test.ts` should fail on missing job commands.
- [ ] **Implement** `captureDay(store: JobStore, day: string): Promise<void>` after UTC close under a single-worker lock. Store version, metric, dimension, bucket, coverage and capture time. Capture backlog, health and eligible inventory. Mark missed observations unavailable with null values. Never reconstruct a prior count from later visibility. Keep the first complete snapshot immutable. Test a hold imposed after capture.
- [ ] **Implement** `expireAdminData(store: JobStore, now: Date, limit: number): Promise<number>` in bounded, restartable batches. Recheck ticket status and preservation holds under lock. After approval apply proposed defaults of five minutes for attempts, 30 days after resolution for correspondence and contacts, 30 days for explanations, ended sessions and job observations, and 365 days for minimized history. Earlier deletion retires relevant evidence and milestones. Preserve unrelated logins, restrictions and minimal linked receipts. Keep the existing 366-day traffic purge separate.
- [ ] **Run green.** Repeat M4. Verify interrupted retries, simultaneous reopen, held records and disabled worker behavior.
- [ ] **Commit** `git add tunes/server/admin/reportingWorker.ts tunes/package.json deploy/admin.compose.yml tunes/server/application/adminReportingJobs.ts tunes/server/application/adminRetention.ts tunes/server/auth/canonicalStartup.ts tunes/server/test/admin/M4.integration.test.ts` then `git commit -m "Capture bounded snapshots and redact expired admin data"`.

### Task M5. Serve Today independently of reporting failures

**Files and dependencies** — Extend `tunes/server/admin/router.ts`. Create `tunes/server/admin/reportRoutes.ts`, `tunes/server/admin/metrics/support.ts` and `tunes/server/test/admin/M5.test.ts`. Extend `tunes/shared/admin/contracts.ts`. Consume M1–M4, the authenticated admin router, ticket queue and audit readers. For Q1, use an adapter that returns unavailable for support metrics until S3 mounts the real queue. Never substitute a zero.

- [ ] **Write D05 and S10.** Feed three reports linked to one investigation, one pending action, an active hold, a delayed report and an empty visitor series.

```ts
it('keeps work available during a reporting outage', async () => {
  expect(await today(ctx)).toMatchObject({
    submissions: 3, investigations: 1, pendingActions: 1
  })
})
```

- [ ] **Run red.** `npm --prefix tunes test -- server/test/admin/M5.test.ts` should fail on missing today.
- [ ] **Implement** `support(ctx: AdminContext, period: Period): Promise<SupportReport>`. Count independent receipts before grouping. Compute overdue groups by earliest deadline, first-review median for reviews in range, requester-visible first replies, appeals, resolutions and reopens. Exclude notes. Separate action outcomes, reversals, active holds, inspection outcomes, live sessions and sign-in decisions. Deduplicate transitions by source and reference.
- [ ] **Implement** `today(ctx: AdminContext): Promise<TodayReport>` and `registerReportRoutes(router: Router): void`. Mount authenticated GET handlers under `/api/explorers/v1/admin` for `/today`, `/analytics`, `/analytics/geo` and `/operations`. Today returns ten prioritized investigations and five latest decisions independently of analytics and health requests. Order urgent, overdue, then oldest unreviewed. Include conflicts, due restrictions, unresolved operations and pending receipts. Expose overlapping counts separately.
- [ ] **Prove route access.** Add `tunes/server/test/admin/M5.integration.test.ts` for the mounted handlers. Require denial under creator credentials and inaccessible data under ordinary roles. Fail reports separately from the work queue. Run `npm --prefix tunes run test:integration -- server/test/admin/M5.integration.test.ts`.
- [ ] **Isolate reads.** Cap concurrent analytics, parameterize filters, reject stale authorization and prevent shared caching. Invalidate private aggregates on late arrivals, holds, publication, privacy changes and purge. Include as-of time, effective filters, coverage and definition version. Never expose ticket bodies or individual visitor data.
- [ ] **Run green.** Repeat M5. Require denied requests to issue zero report queries and failed analytics to leave Today usable.
- [ ] **Commit** `git add tunes/server/test/admin/M5.integration.test.ts tunes/server/admin/router.ts tunes/server/admin/reportRoutes.ts tunes/server/admin/metrics/support.ts tunes/server/test/admin/M5.test.ts tunes/shared/admin/contracts.ts` then `git commit -m "Separate founder work from analytics and diagnostics reads"`.

### Task M6. Connect Today, Analytics, Maps and Operations

**Files and dependencies** — Create `explorers-earth/src/admin/reports/Today.tsx`, `Analytics.tsx`, `Geography.tsx` and `Operations.tsx` in the same directory. Test in `explorers-earth/src/admin/__tests__/M6.test.tsx`. Mount the report screens in `explorers-earth/src/admin/routes.tsx`. Use the admin shell and its API client for M5 endpoints. Reuse `world-atlas/countries-110m.json?url` as in `explorers-earth/src/features/Analytics/components/charts/WorldMapChart.tsx`. Keep aggregation on the server.

- [ ] **Write UI tests.** Mock analytics timeout and successful queues. Freeze timers and render Today with the authenticated shell.

```tsx
it('retains attention rows on analytics failure', async () => {
  expect(await screen.findByText('Unavailable')).toBeVisible()
  expect(screen.getByRole('link', { name: /Review ticket/ })).toBeVisible()
})
```

- [ ] **Run red.** `npm --prefix explorers-earth run test:unit -- src/admin/__tests__/M6.test.tsx` must fail on missing views.
- [ ] **Render** product pulse, operations, attention, first ten issues and last five decisions in order. Refresh visible queues every 60 seconds, pause while hidden and recheck on focus. Keep the selected row fixed. Preserve filter, position and focus on Back. Disable dependent actions on stale sources.
- [ ] **Connect** growth, content, visitor and Inbox details with UTC comparisons, current inventory labels, incomplete cohorts and visible denominators. Use one aggregate response for the shaded map, zoom, reset, ranked table and keyboard-accessible details. Provide a narrow-screen table alternative. Clear source filters on QR selection. Keep suppressed groups inert. Show the metric name, population, unit and applicable period. Test range, category, chart, sortable table, drill-down, and Back. Discard obsolete responses and disable unsupported filters. Distinguish partial coverage from zero.
- [ ] **Expose** last check, last success, first seen, affected records, retry state and optional ticket linkage. Copy only environment, time, reference, state and safe code. Recheck before clearing. Never expose deploy, restore or forced cleanup controls. Verify zero Google Analytics, Clarity or visitor-event calls on admin and preview routes.
- [ ] **Run green.** Repeat M6 with narrow layout, keyboard navigation, source timeout, genuine zero and unavailable map data.
- [ ] **Commit** `git add explorers-earth/src/admin/routes.tsx explorers-earth/src/admin/reports/Today.tsx explorers-earth/src/admin/reports/Analytics.tsx explorers-earth/src/admin/reports/Geography.tsx explorers-earth/src/admin/reports/Operations.tsx explorers-earth/src/admin/__tests__/M6.test.tsx` then `git commit -m "Connect founder reporting and operational drill-downs"`.

## Support and moderation

### Task S1. Accept one private request per submission

**Files and interfaces**

Create `tunes/server/routes/support.ts` and register it in `tunes/server/auth/canonicalApp.ts` alongside normal application routes. Define strict `TicketInput`, `TicketReceipt` and `TicketThread` DTOs in `tunes/shared/admin/contracts.ts`. Export `submitTicket(caller: SupportCaller, input: TicketInput): Promise<TicketReceipt>` from new `tunes/server/application/support.ts`. Derive `SupportCaller` from an ordinary authenticated user ID or random guest submission context. Use the migration’s restricted support commands.

- [ ] In `tunes/server/test/admin/S1.integration.test.ts`, race two identical guest requests against the disposable database. Assert one reference, one ticket, one opening event, one message, zero new accounts. Simulate a failed audit insert and verify rollback. Test changed payload, unsupported fields, 100/101 and 2,000/2,001 trimmed characters, throttling and session expiry (S01, S05).

```ts
expect(first.body).toEqual({ reference: retry.body.reference, receivedAt: retry.body.receivedAt })
expect(changedPayload.status).toBe(409)
expect(expiredSession.status).toBe(401)
```

- [ ] Run `npm --prefix tunes run test:integration -- server/test/admin/S1.integration.test.ts`. Expect missing receipt or route.
- [ ] In the support router implement `POST /api/explorers/v1/support/context` through a user-session-only resolver. Return one opaque, expiring form intent, scoped to the current verified user and session or a bound guest. Never accept a caller-supplied user ID. Revalidate at submission and preserve the same request key for a lost result. Check duplicate receipts before rejecting an already-consumed matching intent. Test expired, switched and restricted users.
- [ ] Mount `POST /api/explorers/v1/support/tickets` behind an independent intake switch. Check origin, CSRF, body size and burst/sustained limits per session and rotating keyed network bucket. Return a retry delay on 429. Never call account provisioning or use founder cookies.
- [ ] Validate §22 topics, required plain text, optional guest name, required guest reply email and optional link/reference. Accept only Explorers destinations, discard query and fragment and never fetch. For assisted claims, corrections or removal, lock and validate server-issued account and publication context. Reject withdrawn editions. Self-service claims bypass intake.
- [ ] Bind one server-issued intent to one source, requester context and submission key. A unique claim digest prevents two different keys from opening two tickets on that intent. In the same transaction persist the payload digest on the opening message. On a repeated submission recheck the caller and compare the intent, key and payload before returning the stored reference. Test two different keys against one intent at once, a replay after restart and a lost response under an expired session.
- [ ] Atomically store encrypted subject, contact, requester-visible opening message, opening event and minimized audit. Deduplicate on keyed caller, source and submission key. Compare a separate payload digest before returning an existing receipt. Set urgency for takeover or exposed private information and calculate the first review deadline from receipt. Reject a signed-in submission if the verified user changes between rendering and submitting. Never silently file it as anonymous.
- [ ] Repeat the S1 command. Expect all cases green and no message or address in logs.
- [ ] Commit just this boundary.

```sh
git add tunes/server/routes/support.ts tunes/server/auth/canonicalApp.ts tunes/shared/admin/contracts.ts tunes/server/application/support.ts tunes/server/test/admin/S1.integration.test.ts
git commit -m "Accept scoped support requests atomically"
```

### Task S2. Let requesters follow their own conversations

**Files and interfaces**

Extend S1’s route, service and contracts with `readThread(userId: string, ref: string): Promise<TicketThread>` and `appendReply(userId: string, ref: string, input: TicketReply): Promise<TicketThread>`. Create `explorers-earth/src/features/Support/HelpPanel.tsx` and mount it in `explorers-earth/src/pages/Contact.tsx` and `explorers-earth/src/components/Header.tsx`. Reuse the existing Contact route and dashboard header on desktop and mobile.

- [ ] Create `tunes/server/test/admin/S2.integration.test.ts` and `explorers-earth/src/features/Support/HelpPanel.test.tsx`. Submit as A, switch browsers/users, transfer the account and try the same reference as guest, B and new manager. Race a reply with closure. Test replay, appeal, session expiry, timeout and disabled intake (S02, S04).

```ts
expect(otherUser.status).toBe(missing.status)
expect(otherUser.body).toEqual(missing.body)
expect(thread.messages.map(m => m.body)).toEqual(["Original", "Public reply"])
```

- [ ] Run `npm --prefix tunes run test:integration -- server/test/admin/S2.integration.test.ts` and `npm --prefix explorers-earth run test:unit -- src/features/Support/HelpPanel.test.tsx`. Expect unavailable routes and missing panel.
- [ ] Use S1 context in HelpPanel on direct Contact and profile entry. `authClient.refresh()` calls the provisioning path. Do not invoke it for support. Test signed-in users without an account, a suspended account and a guest. Assert zero `/me` requests. Clear every conversation and form intent on a user switch and reject stale replies.
- [ ] Implement cursor-paged `GET /tickets`, `GET /tickets/:ref` and `POST /tickets/:ref/messages` under S1’s support prefix. Authorize against the original authenticated contact before reading. Return only reference, redacted subject, status, updated time, unread state, version and requester-visible messages. Use a dedicated `POST /tickets/{ref}/ack` only after displaying the response. The requester-visible sequence increments only on public thread changes. Acknowledge a server-issued visible cursor on the same thread, never advance past it and do not use timestamps to order ties. Guard every write with live session identity in the transaction. Race two same-time replies, a private note, an old acknowledgement and an identity switch.
- [ ] Lock each thread. Validate reply text, delivery key and expected version. Append a keyed reply or appeal once. Return Waiting or Resolved to In review with unread state and a fresh deadline. If closure committed first, preserve the follow-up. Reject stale founder closure. Preserve first review and record one event per committed version.
- [ ] Build Get help, New ticket and My tickets. Keep the email fallback visible, warn against credentials, allow removing prefilled context, retain failed drafts and submission keys in memory. Offer explicit retry or guest submission after expiry. Clear private state on user switch. Guests see only a copyable reference and email instructions.
- [ ] Repeat both commands. Expect green, including keyboard submission, status announcements, narrow layout, late response after logout and no private data in history or telemetry.
- [ ] Commit the requester surface.

```sh
git add tunes/server/routes/support.ts tunes/server/application/support.ts tunes/shared/admin/contracts.ts tunes/server/test/admin/S2.integration.test.ts explorers-earth/src/features/Support/HelpPanel.tsx explorers-earth/src/features/Support/HelpPanel.test.tsx explorers-earth/src/pages/Contact.tsx explorers-earth/src/components/Header.tsx
git commit -m "Isolate requester conversations and preserve appeals"
```

### Task S3. Triage investigations while keeping threads separate

**Files and interfaces**

Create `tunes/server/admin/inbox.ts` and `explorers-earth/src/admin/Inbox.tsx`. Define `QueueQuery`, `QueuePage`, `TicketChange` and `FounderThread` in `tunes/shared/admin/contracts.ts`. Export `listInbox(ctx: AdminContext, query: QueueQuery): Promise<QueuePage>` and `changeTicket(ctx: AdminContext, change: TicketChange): Promise<FounderThread>`. Keep `/inbox` as the screen route. Register founder `POST /tickets/query`, `POST /tickets`, `GET /tickets/{id}`, `PATCH /tickets/{id}` and `POST /tickets/{id}/messages` in `tunes/server/admin/router.ts` and `explorers-earth/src/admin/routes.tsx`.

- [ ] Create `tunes/server/test/admin/S3.integration.test.ts` and `explorers-earth/src/admin/Inbox.test.tsx`. Cover S03–S04, linked urgent and overdue children, cycles, private replies, competing versions, status changes without permissions and a hidden navigation action invoked directly.

```ts
expect(queue.needsReviewCount).toBe(1)
expect(queue.rows[0].threadCount).toBe(3)
expect(requesterText).not.toContain(privateNote)
expect(staleClose.status).toBe(409)
```

- [ ] Run `npm --prefix tunes run test:integration -- server/test/admin/S3.integration.test.ts` and `npm --prefix explorers-earth run test:unit -- src/admin/Inbox.test.tsx`. Expect missing queue and screen.
- [ ] Group by primary or own ID with one-level links only. Derive badge and Needs review from the same groups containing new, unread, open urgent or due work. Rank urgent, overdue, oldest, then stable ID. Preserve earliest outstanding deadline. Reject grouping cycles and chains after locking affected threads in ID order. Test four-hour urgent and 24-hour routine boundaries with a fixed clock.
- [ ] Staff edits use an expected internal version and actor-scoped mutation key with a payload digest. Treat duplicate notes and status updates as idempotent. A conflicting replay returns 409. Separate preservation from content moderation. Require a retention authority reference for pausing erasure, audit release and have M4 lock and recheck it before redaction. Test reopening, hold release and expiry in parallel.
- [ ] Implement versioned New, In review, Waiting and Resolved transitions. Record first review once. Require a waiting reason, responsible party and follow-up date. Keep escalation reference and date separate. Store explanations and reference details in encrypted internal messages. Acknowledge only the last displayed version so concurrent replies stay unread. Require resolution code, safe summary where applicable and verified interventions. Append events and audit atomically. Schedule correspondence/contact erasure 30 days after resolution, cancel on reopening and respect retention holds.
- [ ] Build all five §04 tabs, §11 rows showing subject, sender, full email, source, status, priority and age, search by these fields plus account, due date and reference, manual New ticket with original receipt time and contactless operational observations. Use a bounded cursor and protected search request body. Audit before decrypting contacts. Never index plaintext subjects or addresses. Label partial results on a capped scan. Keep private notes selected initially, preview explicit replies and log guest email contact manually. Separate submitted link, confirmed target and requester. Offer View user and View account. No management controls belong in Inbox. Restore filters, focus and scroll on return.
- [ ] Attach related Messages to User and Account, ticket lookup to global search and the canonical grouped badge to Shell and Today. Replace M5’s disabled adapter with the same S3 queue query. Check F02, F07 and D05 through the mounted shell, including stale counts and partial results. Exercise one real thread with an unrelated target.
- [ ] Repeat both commands. Expect independent replies, histories and resolution. Test revoked founder access and zero ownership, publication or hold changes. Check that the queue badge equals the distinct investigations in Needs review after resolving a primary with one open child.
- [ ] Commit the queue.

```sh
git add tunes/server/admin/lookup.ts tunes/server/admin/metrics/support.ts explorers-earth/src/admin/Shell.tsx explorers-earth/src/admin/Search.tsx explorers-earth/src/admin/accounts/User.tsx explorers-earth/src/admin/accounts/Account.tsx tunes/server/admin/inbox.ts tunes/server/admin/router.ts tunes/shared/admin/contracts.ts tunes/server/test/admin/S3.integration.test.ts explorers-earth/src/admin/Inbox.tsx explorers-earth/src/admin/Inbox.test.tsx explorers-earth/src/admin/routes.tsx
git commit -m "Group investigations without joining requester threads"
```

### Task S4. Explain why a guest can reach an item

**Depends on** R3 and the R4 baseline. This task is a read-only prerequisite for M1 and Q1. No dependency on intake or action handlers.

**Files and interfaces**

Add `tunes/server/application/guestVisibility.ts` for shared eligibility and `tunes/server/admin/visibility.ts` for founder-only explanations. In `tunes/shared/admin/contracts.ts` define `VisibilityTarget` with kind, stable ID and owning account ID, and `VisibilityReport` with checks, revision, eligible parents and guest outcome. Resolve `Target` to `VisibilityTarget` by loading the canonical parent and owning account server-side, checking revision and inspection access before returning any explanation. Never rely on a supplied owner. Export `explainVisibility(ctx: AdminContext, target: VisibilityTarget): Promise<VisibilityReport>`. Mount `POST /content/visibility` in `tunes/server/admin/router.ts`. Add `explorers-earth/src/admin/VisibilityPanel.tsx` to `explorers-earth/src/admin/accounts/ItemDetail.tsx`. Extend the baseline guest read in `tunes/server/admin/publicView.ts` without importing admin code into the public app.

- [ ] In `tunes/server/test/admin/S4.integration.test.ts`, build §10 fixtures for all eight categories, two authors sharing a subject, two parents, an alias, a sample and an unpublished edit. Test absent, stale and conflicting targets. Compare the explanation with the guest reader, including profiles with zero lists.

```ts
expect(report.eligibleParents).toEqual([secondList.id])
expect(report.checks.find(c => c.key === "sample")?.result).toBe("passed")
expect(report.guestVisible).toBe(true)
```

- [ ] Run `npm --prefix tunes run test:integration -- server/test/admin/S4.integration.test.ts`. Expect no explanation.
- [ ] Keep guest eligibility and founder explanations distinct. Test the held-handle shell and direct share metadata separately. Resolve to the new address only while ownership and redirect validity are proven. Never treat a current holder of an expired handle as the prior person.
- [ ] Resolve typed URLs, QR paths and live aliases against canonical IDs without fetching them. Never silently retarget a saved reference. Check lifecycle, suspensions, completed onboarding or approved seed publication, profile, category, collection publication/archive, sample, recommendation, eligible parents, suppression and active holds. Distinguish passed, blocked, unknown and inapplicable. Unknown cannot authorize disclosure or writes.
- [ ] Against the supplied read-only library, preserve Content search by title, URL, handle, ID and category. Verify owner, visibility, publication, hold and date filters with update, creation, title and size sorting. Count each Guide once. Display the guest result separately from logged inspection. Open resolved items under their account. Keep private names, fields and media behind the existing purpose and per-read checks. Verify guide days/stops, Places pins, category-specific details and People attribution per §10. Preview emits no traffic. Escalate shared catalog errors independently.
- [ ] Repeat S4. Expect no private fields in guest output, even if inspection was previously open.
- [ ] Commit the explanation.

```sh
git add tunes/server/application/guestVisibility.ts tunes/server/admin/publicView.ts tunes/server/admin/visibility.ts tunes/shared/admin/contracts.ts tunes/server/admin/router.ts tunes/server/test/admin/S4.integration.test.ts explorers-earth/src/admin/VisibilityPanel.tsx explorers-earth/src/admin/accounts/ItemDetail.tsx
git commit -m "Explain public eligibility at the selected account item"
```

### Task S5. Enforce restrictions across every public reader

**Depends on** S4. Switch the shared predicate for M1, M2 and all guest readers together. Repeat R4 and M1–M2 after changing eligibility.

**Files and interfaces**

The implemented S4 evaluator runs in PostgreSQL. Migration `0077_super_admin_visibility` uses the same restricted views for individual diagnostics and bulk guest reads before pagination and aggregation. See the [local checks and rollout criteria](../../operations/super-admin-moderation.md). Change the existing files listed below under `tunes/server`. Each existing category has its own projection.

- [x] Add `tunes/server/test/admin/S5.integration.test.ts`. Seed applied holds directly through fixtures. Check A07–A09 against warmed and fresh readers, including anonymous conditional requests, shared media, two replicas, old QR links, a deleted parent and a disabled admin service.

```ts
expect(heldMedia.status).toBe(404)
expect(sharedMedia.status).toBe(200)
expect(sitemapAfterHide).not.toContain(profilePath)
expect(newHiddenEvent.status).toBe(404)
```

- [x] Reproduce the pre-enforcement failure with `npm --prefix tunes run test:admin-db -- server/test/admin/S5.integration.test.ts`. The old alias still resolved and analytics accepted a fresh event. Run `npm --prefix tunes run test:admin-visibility` for the complete guest suite and `npm --prefix tunes run test:admin-visibility-browser` for delayed browser responses.
- [x] Apply the same account, collection and recommendation gates to search, direct details, profile shell, aliases, category projections, taxonomy, counts, pins, Guide stops, feeds and both linked-card ends. Require one eligible parent for a recommendation. Exclude held targets before sorting or counting. Keep creator reads independent.
- [x] Recheck eligible attachments before bytes or a 304. Retain public access through another eligible attachment only. Reject fresh analytics for hidden targets within the ingestion transaction. Suppress stale share metadata and remove the sitemap’s one-hour freshness window. Revalidate on each request against current eligibility across replicas.
- [x] Check the current Places count, fingerprint and continuation path in `tunes/server/application/placePinsRead.ts`. Update `tunes/server/repositories/placeCatalogRepository.ts` and `explorersRecommendationRepository.ts` for their guest reads. At `tunes/server/publicProfile/publicProfileService.ts` revalidate coalesced in-flight responses against current eligibility before returning them. Compare a held page with page two read before the hold. Require the old cursor to restart safely.
- [x] In `explorers-earth/src/features/PublicHome/api/` cover `publicProfileGatewayClient.ts`, `usePublicRecommendationCategory.ts` and `usePublicPagedResource.ts`. Reject stale prefetch, previous entity tags, delayed pages and cached fallback on denial or failed eligibility. Recheck on Back, focus and page navigation. Public withdrawals cannot recall bytes already downloaded. Require a fresh server response for another display. Run `npm --prefix explorers-earth run test:unit -- src/features/PublicHome/api/__tests__`.
- [x] Repeat S5 and the S4 diagnostic and inventory tests on isolated PostgreSQL. Check guest reads with the admin service stopped.
- [ ] Confirm all routes across deployed replicas and nginx on the release candidate. Retain the founder acceptance and command gates until reviewed.
- [x] Commit enforcement before enabling any hold commands.

```sh
git add tunes/server/application/placePinsRead.ts tunes/server/repositories/placeCatalogRepository.ts tunes/server/repositories/explorersRecommendationRepository.ts tunes/server/publicProfile/publicProfileService.ts explorers-earth/src/features/PublicHome/api/publicProfileGatewayClient.ts explorers-earth/src/features/PublicHome/api/usePublicRecommendationCategory.ts explorers-earth/src/features/PublicHome/api/usePublicPagedResource.ts tunes/server/application/guestVisibility.ts tunes/server/application/searchQuery.ts tunes/server/application/publicContent.ts tunes/server/publicProfile/postgresPublicProfileGateway.ts tunes/server/publicProfile/publicAppsProjection.ts tunes/server/publicProfile/publicBooksProjection.ts tunes/server/publicProfile/publicGamesProjection.ts tunes/server/publicProfile/publicGuidesProjection.ts tunes/server/publicProfile/publicListLinkProjection.ts tunes/server/publicProfile/publicMoviesProjection.ts tunes/server/publicProfile/publicPeopleProjection.ts tunes/server/publicProfile/publicPlacesProjection.ts tunes/server/publicProfile/publicProductsProjection.ts tunes/server/publicProfile/publicTaxonomyProjection.ts tunes/server/repositories/mediaRepository.ts tunes/server/routes/explorersMediaRoutes.ts tunes/server/repositories/explorersAnalyticsEventRepository.ts tunes/server/routes/explorersSharePageRoutes.ts tunes/server/routes/explorersSeoRoutes.ts tunes/server/test/admin/S5.integration.test.ts
git commit -m "Enforce active holds on public reads and event intake"
```

### Task S6. Hide, check and release one restriction

**Implementation checkpoint for 0080.** The [automated U09 rehearsal](./2026-12-15-super-admin-uat.md#u09-automated-moderation-rehearsal) exercises the test-only command path. Reuse the R5 request digest, proof and receipt handlers in `decisions.ts` and endpoint registration in `workspace.ts`. The UI lives in `ModerationPanel.tsx` and `RenewReview.tsx`. PostgreSQL enforces linked ticket resolution and records guest checks separately from decisions. Only the exact record can resume an interrupted check. The existing reader and the manual pilot remain read-only for moderation. Keep release tasks open pending independent public checks and founder acceptance.

**Read-only portion.** The records capability uses `POST /holds/query` in `tunes/server/admin/lookup.ts`. The existing founder reader checks the session and records each successful page in the same transaction. See `S6.integration.test.ts`, the dashboard's `__tests__/S6.test.tsx` and the [U02 walkthrough](./2026-12-15-super-admin-uat.md#restriction-review-rehearsal). The command implementation depends on R5b. Release requires the combined founder acceptance. Keep all command routes absent during the pilot.

**Post-pilot files and interfaces**

Create `tunes/server/admin/moderation.ts` with `moderate(ctx: AdminContext, request: DecisionRequest): Promise<DecisionReceipt>` and `verifyModeration(ctx: AdminContext, actionId: string): Promise<VisibilityReport>`. Register hide and restore through R5’s existing action handlers. Mount the post-commit check `POST /moderation/verify` and `POST /holds/{id}/review` in `tunes/server/admin/router.ts`. Extend S4’s panel and S3’s resolution check. Render account-level actions using the same panel with a profile target. Keep the due count in `explorers-earth/src/admin/metrics/Today.tsx` consistent after each decision. Expose neutral owner notices in S2’s Help panel through the normal application’s restricted reader.

- [ ] Create `tunes/server/test/admin/S6.integration.test.ts` and `explorers-earth/src/admin/VisibilityPanel.test.tsx`. Exercise A01, A07–A11 and §18’s failure drill. Include changed ownership, canceled confirmation, expired proof, failed audit write, replay after timeout, overlapping holds, owner edits and recovery, unresolved checks and appeal.

```ts
expect(replay).toEqual(applied)
expect(activeHoldIds).toEqual([otherHold.id])
expect(afterRelease.guestVisible).toBe(false)
expect(closeAfterFailedCheck.status).toBe(409)
```

- [ ] Run `npm --prefix tunes run test:integration -- server/test/admin/S6.integration.test.ts` and `npm --prefix explorers-earth run test:unit -- src/admin/VisibilityPanel.test.tsx`. Expect missing moderation commands and preview.
- [x] Mount the read-only restriction summary on account and nested item records. Link Today to the due queue and Analytics to active restrictions in `Content.tsx` and `HoldReviews.tsx`. Confirm each overlapping hold counts once and released decisions disappear. Preserve filters and focus when returning. Keep private titles behind an explicit inspection.
- [ ] Allow Hide and Restore from the exact record with optional ticket context. Preview profile descendants, list or Guide destinations, recommendation occurrences, unaffected authors, existing restrictions and representative URLs. Block unresolved scope. Require environment, reason, approved neutral notice and fresh founder confirmation. Keep reporter identity private.
- [x] Recheck target, owner, version and founder in the transaction. Commit hold, receipt and audit together. On a lost response, reconcile by the original key before resubmitting. Restore references one active hold and its original decision. Never mutate publication, membership, shared People suppression or creator content. Schedule seven-day reviews. Surface overdue holds independently in Today and Content, even after ticket closure. For renewal validate an active hold ID, version, founder, reason, new deadline and request key. Update only its review schedule and append a scoped audit event in one transaction. Reject stale renewal after restore. A renewal never lifts protection or issues a second hide.
- [ ] Compare fresh guest checks against expected eligibility. Append a sanitized verification audit event keyed by action ID. Resolve only after each linked intervention has a successful latest check. On disagreement show **Verification failed**, block related resolution and retry only verification. Explain external cache limits. Return approved notice codes and appeal references at `GET /api/explorers/v1/support/notices` under current owner authorization. Link to Contact. Test a former manager and guest see neither. A creator edit or appeal leaves restrictions intact.
- [x] Repeat both commands plus S3 and S5. Expect a single committed decision, separate reversal and no partial effects. Retain synthetic test results and revision for release review.
- [x] Commit the reversible controls.

```sh
git add tunes/server/admin/content.ts explorers-earth/src/admin/Content.tsx explorers-earth/src/admin/accounts/Account.tsx tunes/server/admin/moderation.ts tunes/server/admin/inbox.ts tunes/server/admin/router.ts tunes/server/routes/support.ts tunes/server/application/support.ts tunes/server/test/admin/S6.integration.test.ts explorers-earth/src/admin/reports/Today.tsx explorers-earth/src/admin/VisibilityPanel.tsx explorers-earth/src/admin/VisibilityPanel.test.tsx explorers-earth/src/features/Support/HelpPanel.tsx
git commit -m "Verify reversible moderation independently of ticket state"
```

## Ownership and lifecycle

### Task H1. Show who can manage an account (08–09, 32)

**Prerequisites.** Complete the isolated founder pilot, read-only directories, logged inspection, effective visibility and the shared preview, commit and receipt service. Use `AdminContext` from `tunes/server/admin/context.ts` and `DecisionRequest`, `DecisionReceipt` from `tunes/shared/admin/contracts.ts`. Apply the reviewed ops migrations 0072–0074. Keep each write family disabled until its gates pass. New migration numbers below assume main `24d3b2c8`. Never change a shipped migration.

**Wiring for every H task.** Update `tunes/server/admin/router.ts`, `decisions.ts` and `tunes/shared/admin/contracts.ts` as each handler lands. Register a guarded reader or typed R5b handler with an individual, default-off switch. Mount its screen through `explorers-earth/src/admin/routes.tsx` and the relevant Account, User or Directory entry. Reuse the session client. Invalidate both records, activity, search and affected report results after a verified receipt. Test using the real entry and a direct API request with the switch off. H6 is worker-only. Apply F3 role checks to H2a, H5 and H6 and include permission tests in each commit.

**Files and checks for H1–H7.** Paths start at repository root. Each H task creates the first two test files below, plus the third for tasks with UI. Substitute that task ID for H1 in all three commands. Use disposable PostgreSQL through `DATABASE_URL_TEST`. Each scoped commit includes only its listed implementation and test changes.

```sh
npm --prefix tunes test -- server/test/admin/H1.test.ts
npm --prefix tunes run test:integration -- server/test/admin/H1.integration.test.ts
npm --prefix explorers-earth run test:unit -- src/admin/H1.test.tsx
```

**Files.** Create `tunes/shared/admin/ownership.ts`, `tunes/server/admin/ownership.ts` and `explorers-earth/src/admin/ManageLogin.tsx`. Use the existing account and user workspace entry points.

- [ ] **Test.** Mount Overview and Account with River Club, a blank signup, a reserved pair, an unowned account and a missing membership. Assert `expect(disconnected.actions).toEqual(['reconnect','replace_login'])`. Assert zero provisioning, samples, grants or analytics writes.
- [ ] **Fail.** Run H1. The manager-state projection is absent.
- [ ] **Build.** Export `readAccess(ctx: AdminContext, accountId: string): Promise<AccessView>`. Return current and previous managers separately, end time, verified provider, name, avatar, email, affected IDs, versions, blockers and eligible actions. Distinguish active, reserved, explicitly public and unclaimed, private, terminal and inconsistent records. Cross-check membership and initial binding per `tunes/migrations/0022_explorers_identity.sql`. Never derive claimability from an empty join.
- [ ] **Render.** Show one **Manage login** entry per surface. Show Account controls for restrictions. Offer a support review for inconsistent rows and block unsafe repair. In Users, open active, pending or historical relationships separately. Search existing users by name, exact email or ID, prioritizing verified candidates for this account. Show why a row is unavailable. Pilot actions remain disabled.
- [ ] **Pass.** Rerun H1. Confirm P01–P02 with the directory and private-inspection suites. Lock clears sensitive views.
- [ ] **Commit.** `git commit -m "Show current, reserved and historical login access"` after staging H1 only.

### Task H2. Integrate ownership changes after Identity approval (08–09, 32–35)

**Founder update on 15 December 2026.** The username and Instagram claim plan is still in progress. Live ownership changes stay off. A search result or matching email never proves a claim.

**Review proposal for a claimant who has another account.** Maya signs in to manage `@maya` and asks to claim a seeded `@maya_travels`. A login can manage only one account today. Show the profiles side by side for review and leave both records and all content unchanged. Compare current managers, names, handles and inventory. A duplicate, a separate business, and a disputed identity require different decisions. Do not detach the existing login, merge records, create a new account or transfer content. A founder decision on the conflict policy and the approved Identity contract are still required for a change. Keep the private inspection scope separate from the comparison.

**Gate.** Before integration agree with the founder and Identity what the username identifies, what Instagram establishes, how existing profiles are handled and when to escalate. Identity owns the independent claim experience, proofs and final decision. Use fixtures until Identity supplies eligibility, provisioning protection, atomic handover, revocation and a retryable receipt. No Instagram client, credentials, new managers, merge or impersonation here.

**Files.** Add `tunes/migrations/NNNN_explorers_ownership.sql`, `tunes/server/application/accountAccess.ts` and `explorers-earth/src/admin/ConfirmAccess.tsx`. Extend H1 files and the creator boundaries below.

- [ ] **Test.** Run A02–A06 and L04–L07 against both replacement origins. Race two founder tabs and a self-service completion. Assert `expect(appliedReceipts).toHaveLength(1)`. Try expired proofs, identical names, wrong handle, cancelled Google, founder self-action, stale membership, retained recovery proof, missing reply and failed receipt persistence.
- [ ] **Fail.** Run H2. Demonstrate that `/me` can create a fresh profile for an unbound user and an old session still reaches a protected operation without the new guard.
- [ ] **H2a, guarded access.** In the ownership migration add the Identity-approved effective-link revision, reservations, retirement history and narrow transition permissions. Quarantine conflicts. Enforce one effective manager per account and one managed account per user. Preserve proof retention per `tunes/migrations/0028_explorers_recovery_proof_retention.sql`. Block unsafe transitions.
- [ ] **Preserve proof relationships.** The initial binding and every retained recovery proof reference the membership with restrictive foreign keys. Preserve each historical membership pair and introduce an explicit active state and monotonically increasing assignment generation, with a unique live owner per account and a unique live managed account per user. Reconcile memberships, bindings, existing restrictions and conflicts before enforcing uniqueness. Lock both parties, revoke current and consumed observation rights, remove or repoint the active initial binding and deactivate the old pair before activating the new one. Bind recovery to the assignment generation. Reconnecting the same pair must not revive earlier proofs. Preserve expired rows through their retention window. Test unexpired, consumed and revoked proofs through replacement and cleanup.
- [ ] **Inventory active joins.** Include every consumer of `account_memberships` and `initial_account_bindings`, especially authorization, principals, signup, recovery, lifecycle and worker code. Retired pairs never authorize access. Deny lookup via old session, proof or OAuth scope. Under the same lock, recheck the writer’s generation inside each committing repository, including profile, recommendation, media and Guide writes. Test pausing an owner update between initial authorization and commit, transferring access and resuming the update. Require denial with zero side effects.
- [ ] **Protect sign-in.** Under `tunes/server/`, update `auth/canonicalApp.ts`, `auth/initialAccount.ts`, `middleware/explorersPrincipal.ts`, `application/authorization.ts` and `auth/recoveryProof.ts`. Consult Identity before provisioning and on protected reads, writes and recovery. Preserve ordinary first signup. In `explorers-earth/src/lib/authClient.ts` distinguish voluntary recovery from disconnected, retired and restricted outcomes. Provide neutral support. Clear stale tabs through `explorers-earth/src/components/AccountGenerationCacheReset.tsx`.
- [ ] **Checkpoint.** Test and land H2a independently with the migration checklist. Verify disconnected and deleted users never trigger provisioning. Keep all access commands off. H5 can then consume the stable guard. H2b can run with fixtures until the actual authority is integrated and H6 has qualified cleanup. Commit the scoped guard and migration with `git commit -m "Protect account provisioning and retire obsolete access safely"`.
- [ ] **H2b, verified changes.** Add `commitAccess(ctx: AdminContext, request: DecisionRequest): Promise<DecisionReceipt>` to the H1 adapter. Call the domain service. Connect only a verified unbound user to an explicitly assignable public profile. Disconnect a known active pair even during dispute, reserve it and schedule review within 24 hours. Reconnect only that same pair. Replace directly from active or reserved with a different verified user. Block grants during disputes, recovery, lifecycle restrictions or conflicting bindings, including incomplete profiles. Private personal data must stay separate.
- [ ] **Confirm.** Compare both logins, URL, content counts, holds and affected sessions. Require reason and exact handle. Request Google only when founder verification is at least five minutes old or explicitly required. Return to confirmation without submitting. Under lock recheck account, publication when applicable, binding revision, users, provider subjects, entitlement, purpose and expiry. Use server proofs only. Never trust a verification checkbox or ticket. Consume grant proof once. Commit relationship, claim outcome, history, recovery invalidation, session revocations and receipt atomically. Under Users, **Sign out everywhere** revokes only that user’s sessions and recovery authority, preserving all links.
- [ ] **Pass.** Rerun H2 and `npm --prefix tunes run test:integration -- server/test/explorers-account-provision.integration.test.ts server/test/explorers-authorization.integration.test.ts server/test/explorers-recovery-callback.integration.test.ts`. Lose a response and reconcile by key. Return Already connected for an unchanged pair. Require fresh sign-in on both devices. Only the new manager opens the original account. Preserve URLs, attribution, holds and open conversations. Refresh both directories and the separate user and account histories. Discard a stale preview after a competing claim and show the current manager. Rehearse real integrated identities before enabling writes.
- [ ] **Commit.** Stage H2 only. `git commit -m "Guard account access and apply verified manager changes once"`

### Task H3. Edit profiles, account type, username and internal verification (26, 29, 34–35)

**Files.** Create `tunes/server/admin/profileActions.ts` and `explorers-earth/src/admin/ProfileActions.tsx`. Extend `tunes/server/application/profiles.ts` and `tunes/server/repositories/explorersAccountRepository.ts`.

- [ ] **Test.** P03–P05, P10 and L01–L02. Assert `expect(stale.status).toBe(409)` after an owner edit. Reject foreign images, reserved, taken and cooling-down names, incomplete conversions and unchanged saves.
- [ ] **Fail.** Run H3. The founder has no revision-checked field update.
- [ ] **Build.** Implement `commitProfile(ctx: AdminContext, request: DecisionRequest): Promise<DecisionReceipt>`. Reuse `tunes/shared/explorersContract.ts` field and media validation without invoking owner reads or seeding. Allow name, bio, contact, addresses, business details, images, links, theme, language and ordering. Show changed fields and public effect. Preserve login, privacy, onboarding and content. Route unclaimed edits through H4 or block.
- [ ] **Use one transaction.** Extract a transaction-taking profile writer in `tunes/server/repositories/explorersAccountRepository.ts`. Keep media ownership, handle conflict, hold and revision checks inside the transaction. The creator entry retains creator authorization. The founder entry passes an explicit command capability, never an impersonated user. Inject receipt and audit failures after writing. Require complete rollback, including media and holds.
- [ ] **Separate commands.** Show Personal, Creator and Business together, marking the current choice. Preserve inactive details. Recheck internal verification after type or ownership changes. Never expose a public badge. Require reason, evidence reference and date for Creator or Business verification. Revoke explicitly or on ineligibility. Apply normal 30-day handle cooldown and holds. Preview old and new category, list, Guide, share and QR destinations. Disable Save username until the name changes. Show redirect expiry and keep historical lookup. Recheck every destination after commit and surface failures.
- [ ] **Pass.** Rerun H3 and `npm --prefix tunes run test:integration -- server/test/explorers-handle-change.integration.test.ts server/test/explorers-profile.integration.test.ts`. Confirm stale comparisons, guest results and separate ticket receipts.
- [ ] **Commit.** Stage H3 only. `git commit -m "Apply scoped profile changes without changing creator access"`

### Task H4. Publish one reviewed profile and support claims (27, 29, 33, 35)

**Phase two extension.** Follow the [external seeding plan](2026-12-15-super-admin-seeding.md) for SEED1–7. Its draft intake, source matching and category preparation extend the original single-profile scope. Keep all H4 release gates. The scheduled agent cannot publish. Use H5 for reversible deactivation and H7 for the separate 720-hour deletion schedule. Require exact username when available and fresh founder authentication. Preserve the login. Track login restriction and session revocation with Identity separately from permanent user deletion, which remains deferred.

**Files.** Create `tunes/server/application/unclaimedProfiles.ts`, `tunes/server/admin/publication.ts` and `explorers-earth/src/admin/ReviewProfile.tsx`. Extend `tunes/server/publicProfile/postgresPublicProfileGateway.ts`, `tunes/server/publicProfile/publicProfileContract.ts` and `explorers-earth/src/features/PublicHome/components/PublicProfile.tsx`. Requires H2a, H3, Help intake and reader parity. Test draft/review with fakes. Require H2b authority and H6 qualification before live publication. Keep self-service controls off until verified, with claim help and correction available through S1–S3.

- [ ] **Test.** P08–P09, L03 and L08. Assert `expect(oldEdition.status).toBe(409)` after republication. Check zero collections, duplicate source, missing rights, claim during review, guest correction, private samples and cached media.
- [ ] **Fail.** Run H4. The existing gateway requires completed onboarding.
- [ ] **Build.** Implement `commitPublication(ctx: AdminContext, request: DecisionRequest): Promise<DecisionReceipt>`. Require an explicit type, source, purpose and attribution. Search names, handles, provider IDs, People and source links. Create privately with presentation and private category defaults. No login, onboarding simulation, welcome data, imports or email. Review rights, approved fields and guest preview. Under lock verify revision, source, eligibility, holds and disputes. Publish explicitly with a fresh publication ID and provenance receipt.
- [ ] **Expose.** Keep existing username route and eligibility checks. Show **Unclaimed · Added by Explorers**, **Claim this profile** and **Request correction or removal**. Hand **Claim this profile** to Identity when enabled. Otherwise open a clearly labeled claim-help form. No founder approval or ticket on self-service success. Help requests for claim assistance, correction or removal create separate tickets bound to the original account and publication. Never infer requester rights. A completed claim retires claim controls once. Preserve the page, QR, attribution and independent recommendations. Disconnect never reopens claims.
- [ ] **Handle first ownership.** Implement the same approved-edition check for guest routes, SEO, media and all S5 projections. On first successful claim atomically convert the reviewed public edition into an owned account with required fields, category defaults and dashboard readiness. Preserve public identity without treating a seeded profile as an organic onboarding completion. Prevent the sample seeder in `tunes/server/application/profiles.ts` from running on handover. Exercise `explorers-earth/src/components/ProtectedRoute.tsx` after a fresh sign-in. The original dashboard opens with no duplicate or sample data. Test old claim links and caches after both claim routes, after disconnect and after a username change.
- [ ] **Withdraw.** Correcting a published profile or unpublishing it immediately removes it from guest readers. Invalidate previews and media caches. Require fresh review and a new publication ID. Keep old tickets attached to their original edition.
- [ ] **Pass.** Rerun H4. Verify terminal removal, empty profiles, guest links, previews, discovery, media and unchanged visitor counts on admin preview.
- [ ] **Commit.** Stage H4 only. `git commit -m "Publish reviewed unclaimed profiles and retain request context"`

### Task H5. Separate account restrictions and owner recovery (26, 29–30, 32)

**16 December 2026 · Read-only preparation.** Run [the account lifecycle inventory](../../../tunes/deployment/account-lifecycle-inventory.sql) in a read-only transaction on a restored snapshot. Run `npm --prefix tunes run test:admin-db -- server/test/admin/lifecycleInventory.integration.test.ts` for the synthetic cases. The check returns aggregate counts only. It does not stop jobs, migrate records, decide ownership or clear blocks.

Counts can overlap. Review running or failed operations, missing owner evidence, unmatched pending accounts, shared logins, media deletion signals and Music links or retirements before cutover. The retirement ledger does not cover every historical release. A deleted media row can predate the operation. A blocked login may reflect an independent security decision. No count proves that an account can safely be purged. The legacy worker still changes login credentials and email. Keep founder deletion disabled.

**Depends on** H2a’s approved guard, S3 and S5. Land H5 and H6 together for deployment. The independent claim UI can still be under development.

**Files.** Add `tunes/migrations/NNNN_explorers_lifecycle.sql`, `tunes/server/admin/restrictions.ts` and `explorers-earth/src/admin/AccountControls.tsx`. Update `tunes/server/application/accountLifecycle.ts`, `tunes/server/auth/accountRecovery.ts`, H2 guards, `explorers-earth/src/features/Settings/Settings.tsx` and `explorers-earth/src/pages/ReactivateAccount.tsx`.

- [ ] **Test.** P06. Suspend and deactivate, lift only suspension and assert `expect(account.canManage).toBe(false)`. Exercise owner recovery, a separate security block, held content, prior privacy, a sibling account and no timer. Check sign-in remains possible.
- [ ] **Fail.** Run H5. Reproduce the existing user-wide block and recovery that clears it.
- [ ] **Migrate.** Pause legacy cleanup and scheduling before cutover. Inventory pending and running operations, prior Music releases, deleted media and legacy user blocks. Migrate only proven state, preserving deadlines. Quarantine ambiguous or partly finalized records for reconciliation. Never automatically clear a security block. In the lifecycle migration add immutable owner/founder origin, account scope, authority receipt, eligibility and irreversible claim time. Replace the delete-feedback check in `tunes/migrations/0027_explorers_lifecycle.sql` by forward migration. Require real owner feedback only on owner deletion. In this same migration constrain the Music release and purge functions named in H6 to the exact durable claim. Keep workers paused until H6.
- [ ] **Build.** Implement `commitRestriction(ctx: AdminContext, request: DecisionRequest): Promise<DecisionReceipt>`. Store independent founder suspension and indefinite deactivation. Require reason, private explanation and fresh action check. Suspension adds a review date and neutral appeal route. Enforce both across public readers, session access and recovery. Hide only the account. Keep login, sibling access and saved choices. Reinstate or reactivate separately, rechecking all restrictions.
- [ ] **Bind each request.** In the lifecycle migration keep the existing owner command receipt mandatory for owner operations. Introduce a mutually exclusive founder reference to an authorized action and account for founder operations, with a single receipt for either path. Allow owner feedback only for a matching user, effective assignment and single operation. Never synthesize an owner ID. Tie approval, scheduled operation, cancellation, claim and completion to one immutable schedule ID. A reschedule gets a new ID. Reject mismatched prior IDs in the domain and schema.
- [ ] **Close alternate recovery paths.** Update `tunes/server/routes/explorersLifecycleRoutes.ts`, `tunes/server/auth/recoveryProof.ts`, `tunes/shared/explorersLifecycleObservation.ts`, `explorers-earth/src/pages/ReactivateConfirm.tsx` and `explorers-earth/src/store/store.ts`. Issue, read, consume and observe a proof only for its voluntary operation and generation. Never resolve against the latest account operation. Clear only that operation’s block. After a lost reply then transfer or founder schedule an old consumed proof must reveal no new status.
- [ ] **Isolate owner recovery.** Retain Settings’ username, reason and CONFIRM DELETE. End affected account access. Bind owner recovery to the exact voluntary operation, login and revision. Lock before cancelling. Prevent stale owner proof from lifting founder controls. Permit appeals through support.
- [ ] **Pass.** Rerun H5 and `npm --prefix tunes run test:integration -- server/test/account-recovery.test.ts`. Verify the normal owner journey and blocked founder overrides. Keep scheduling off until H6.
- [ ] **Commit.** Stage H5 only. `git commit -m "Separate founder restrictions from owner recovery and user security"`

### Task H6. Finalize account-only cleanup safely for owner requests first (29–30)

**Files.** Modify `tunes/server/application/accountLifecycleMaintenance.ts`, `tunes/server/application/accountDeletionGrace.ts` and `tunes/server/test/explorers-lifecycle.integration.test.ts`. Consume the H5 lifecycle migration. No UI changes.

- [ ] **Test.** With fake storage and disposable PostgreSQL, race cancellation against worker claim at 720 hours. Try 719 hours 59 minutes, a stale worker, account reassignment, missing owner, linked Music, active uploads and storage failure after one object. Assert `expect(beforeClaim.storageDeletes).toBe(0)`. Compare complete login, sibling, shared facts and independent author fixtures before and after.
- [ ] **Fail.** Run both H6 server commands. Demonstrate the pre-claim Music call and terminal `auth_user` or `auth_account` mutation with synthetic records only.
- [ ] **Separate worker ownership.** Move lifecycle execution from `tunes/server/auth/canonicalStartup.ts` to a proposed `tunes/server/application/lifecycleWorker.ts` with its own role, storage access, health and shutdown. Package it through `tunes/package.json` and `deploy/production.compose.yml` independently of the optional admin service. Keep media sweep, proof expiry and analytics retention separately assigned without duplicate jobs. Honor the existing recovery pause. Drain previous processes and quiesce storage requests before cutover. Check the database mode, operation, lease and increasing worker generation before every effect. An old worker with preloaded object keys cannot resume. Rehearse old and new processes side by side using fake storage.
- [ ] **Build.** Update `runAccountLifecycleMaintenance(pool: Pool, storage: ObjectStorage, batchSize = 25): Promise<number>`. Lock the operation and account. Recheck initiator, eligibility, binding revision, scope, disputes, recovery, uploads, storage environment and Music mapping. Accept an absent manager only for a proven never-owned profile. Stop on uncertainty. Persist irreversible start and freeze transfers before any external effects. A recovered lease resumes the same operation. Never return it to cancellable pending.
- [ ] **Purge.** Keep canonical Music release behind the resource-bound capability in `tunes/migrations/0052_canonical_music_numeric_retirement.sql`. Require the matching claim there and in the guarded purge from `tunes/migrations/0071_explorers_samples.sql` through the H5 lifecycle migration. Protect the 0052 trigger, retirement ledger insert, numeric user deletion, execution grants and guarded purge as a unit. Block preclaim calls from both web roles. Stop on legacy or shared ownership. Keep upload locks, per-object checkpoints and taxonomy lock order. Remove only owned data. Retire links, redact personal history and preserve the login, provider data, other accounts and a minimal account tombstone.
- [ ] **Replace obsolete fixtures.** In `tunes/server/test/explorers-lifecycle.integration.test.ts` age the authoritative operation. Reverse old expectations for pre-claim Music finalization and live initial binding retention. Assert retired links, preserved login and zero public runtime purge capability. Deny a stale worker or cancellation after rescheduling.
- [ ] **Pass.** Rerun both H6 commands and `npm --prefix tunes run test:integration -- server/test/explorers-lifecycle.integration.test.ts`. Confirm retry after partial loss, no blank replacement and an unchanged Google identity. Resume owner-only scheduling and the replacement worker after the migration rehearsal.
- [ ] **Commit.** Stage H6 only. `git commit -m "Claim and purge one account without deleting its login"`

### Task H7. Schedule or withdraw founder deletion (26, 29–30, 34)

**Gate and files.** Require recorded H5–H6 owner-path success. Extend H5 AccountControls, accountLifecycle and H6 maintenance. Add `tunes/server/admin/deletion.ts`.

- [ ] **Test.** P07. Try no deactivation, open dispute, active recovery, unknown binding, ongoing cleanup, wrong founder, stale preview and replayed approval. Assert `expect(cancelled.state).toBe('deactivated')`. Race withdrawal before and after claim. Reschedule and compare eligibility.
- [ ] **Fail.** Run H7. Current owner deletion cannot authorize a founder schedule.
- [ ] **Build.** Implement `commitDeletion(ctx: AdminContext, request: DecisionRequest): Promise<DecisionReceipt>`. Under Account, preview only a separately founder-deactivated target, manager or never-owned status, irreversible scope, retained login, content, links and earliest date. Require reason, private explanation, exact username (stable ID only when no username exists) and new Google confirmation bound to founder, session, operation, target and preview. Consume once within five minutes. Explicitly confirm after return. No owner assent, fabricated feedback, local PIN or immediate purge.
- [ ] **Serialize.** Schedule from database acceptance time plus 720 hours. Require the immutable schedule ID and version on both cancellation and worker claim. Test cancel then reschedule followed by a delayed response for the earlier operation. Freeze grants. Record the operation and linked reviews. Cancellation requires its own fresh action-bound check, reason and explanation. Founder cancellation can win even after eligibility until worker claim. It leaves deactivation intact. Restart the full wait on rescheduling. After claim deny cancellation and reactivation. Record start, retry status and completion by operation reference.
- [ ] **Pass.** Rerun H7 and H6. Verify owner recovery cannot cancel founder work. Reconcile lost responses by key. Disabling new schedules must preserve restrictions, existing cancellation rights, in-flight cleanup and audit history.
- [ ] **Commit.** Stage H7 only. `git commit -m "Schedule and withdraw account-only founder deletion"`

## Release qualification

### Task Q1. Qualify the founder read pilot on the release artifact

- [ ] Run [U01–U05](./2026-12-15-super-admin-uat.md#founder-walkthrough) with the founder. Attach the read-pilot decision.

**Depends on** F1–F7, R1–R4, S4, R5a and M1–M6. Ticket intake, all account and moderation writes and public seeding remain disabled. Enable pilot flags on an isolated candidate to prove them before release. Require the same image digest, schema and role manifests at promotion.

**Files.** Create `explorers-earth/playwright.admin.config.ts`, `explorers-earth/e2e/admin/read-pilot.spec.ts`, `tunes/server/test/admin/pilotMatrix.ts` and `docs/replatform/super-admin-runbook.md`. Extend `.github/workflows/ci.yml`, `deploy/rehearsal/rehearse.sh` and the existing nginx offline validation. Record pilot evidence per the test matrix. F02 uses an account link until S3. F06, F09 and S10 require a later repeat with real actions or holds. Rehearse sample Inbox, restricted replies and messages in a fixture-only build outside the release bundle. No public intake.

**Contract.** `pilotMatrix(origin: URL, env: "test"): Promise<GateResult[]>` runs only against an isolated test deployment. Define `GateResult` with check name, pass flag, counts and a sanitized evidence reference. `runPilotMatrix` is the fixture wrapper that sums those counts. The Playwright config requires the configured rehearsal origin and fake identity issuer. Refuse any product hostname. Seed only with a test harness outside production routes.

- [ ] **Write the failing cases** in `tunes/server/test/admin/Q1.test.ts` and `explorers-earth/src/admin/__tests__/Q1.test.tsx`. Use these assertions in the respective suites.

```ts
it('denies disabled commands before effect dispatch', async () => {
  expect(await runPilotMatrix()).toMatchObject({creatorWrites:0, domainWrites:0, dataLeaks:0})
})
// Playwright
await expect(creatorTab.getByRole('heading',{name:'River Club'})).toBeVisible()
await expect(founderTab.getByRole('heading',{name:'Super Admin'})).toBeVisible()
```

- [ ] **Run red.** Run the focused npm test commands below. Confirm failure at the missing behavior or export for Q1.

- [ ] Add `deploy/rehearsal/admin-smoke.mjs` and extend `deploy/rehearsal/spa-smoke.mjs`. Use a test-only deployment with an isolated database, an externally served synthetic issuer and creator fixture setup outside production routes. The present smoke script blocks the ordinary Google redirect. Verify that a production configuration rejects a synthetic issuer and test authority. Run real sign-in acceptance separately with the authorized founder in the intended environment.
- [x] **Prepare and verify the forward migration fixture locally.** `deploy/rehearsal/forward-probe.mjs` derives the extra migration from the current chain, updates the two contract arrays in the archive and extends the private manifest without changing its approved fingerprint. Test the exact older-build refusal in PostgreSQL. Build fresh public and private bundles, check the entire file set and exclude the private entry from the ordinary release.
- [ ] **Run the complete host rehearsal against the release candidate.** Require a one-row advance, the exact marker, the correct refusal from the host and the prior migration gate, an unchanged journal and the expected serving image. Record the approved test host, artifact digests and outcome. The isolated database test does not qualify the host.
- [ ] Configure two contexts plus two tabs sharing a creator and founder browser. Check cross-cookie isolation, wrong identity, service error, stale callback, expiry, deep links, reloading, history navigation, denial of unregistered methods and zero service-worker leaks. Test no raw addresses or ticket inputs in URLs, analytics, logs or shared caches. Record all abort and retry states.
- [ ] Include the new check in `.github/workflows/ci.yml` and `.github/workflows/tunes.yml` under the existing workflow classification and required-job aggregation. Test `tunes/server/test/contracts/replatform-workflow-authority.test.ts`. Keep the PR job self-contained. After publication, verify the exact attested API digest and both static checksums in an isolated release rehearsal without rebuilding or using a stale dist directory.
- [ ] Build the actual API image and both static entries with CI using the pinned dependencies. Rehearse on PostgreSQL 15 with nginx and selected feature flags. Test no privileged bytes before authorization. Smoke the same public URLs and signed-in flows with admin up and stopped. Test the configured redirect once with dedicated operator-controlled test identities before founder access.
- [ ] Exercise the first demonstration using keyboard and phone widths. Fail on private cross-tab data, blank bootstrap, duplicate provisioning, missing audit or public fallback. Save sanitized build digest, schema head, authorization outcomes, trace IDs and rollback result. Do not publish traces containing real account data.

- [ ] **Run green.** Execute the full block. Require exit 0 for every command, including the new assertions.

```sh
npm --prefix tunes test -- server/test/admin/Q1.test.ts
npm --prefix explorers-earth run test:unit -- src/admin/__tests__/Q1.test.tsx
npm --prefix explorers-earth run test:e2e -- --config playwright.admin.config.ts e2e/admin/read-pilot.spec.ts
```

- [ ] **Commit** the scoped change with `git commit -m "Qualify separate founder reads and public app continuity"`.

### Task Q2. Rehearse rollout, interruptions and reversal

- [ ] Repeat [U01–U11](./2026-12-15-super-admin-uat.md#founder-walkthrough) for enabled features on the release candidate. Record the final decision and unresolved issues.

**Depends on** Q1 plus S1–S6, R5, H1–H7. Execute the relevant subset at each rollout.

**Files.** Create `explorers-earth/e2e/admin/actions.spec.ts` and `tunes/server/test/admin/releaseDrill.ts`. Extend the Q1 runbook, CI workflow and rehearsal script. Run the [linked test matrix](./2026-12-14-super-admin-v1-tests.md) and existing non-admin regression suites.

**Contract.** `exerciseReleaseDrill(db: PoolClient, switches: FeatureSet): Promise<DrillEvidence>` records enabled versions, read isolation, one-result counts, job ownership, residual restrictions and a restore result. Define `DrillEvidence` with those fields plus `newAdminWrites`, `liveHolds`, `oldSessionsAccepted` and `duplicateJobs` counters. Use test environments only.

- [ ] **Write the failing cases** in `tunes/server/test/admin/Q2.integration.test.ts` and `explorers-earth/src/admin/__tests__/Q2.test.tsx`. Use these assertions in the respective suites.

```ts
it('preserves protections after admin is disabled', async () => {
  expect(await disableDuringRecovery()).toMatchObject({
    newAdminWrites:0, liveHolds:1, oldSessionsAccepted:0, duplicateJobs:0
  })
})
expect(await cancelAfterWorkerClaim()).toHaveProperty('status',409)
```

- [ ] **Run red.** Run the focused npm test commands below. Confirm failure at the missing behavior or export for Q2.

- [ ] Test a failure after each stage of an action, including an audit insertion failure and a committed domain change whose acknowledgement is lost. Use barriers with two real database connections for claim/replace, grouping/reopen, suspension/recovery and cancel/cleanup races. Require one final effect, no duplicate notifications and explicit pending status for uncertainty.
- [ ] Prove a base release can run with missing private configuration, the admin service unavailable, a reporting worker stopped and a deployment in recovery mode. Exercise clean install, prior-head upgrade, backup with new ACLs, isolated restore, invalidated credentials, one same-schema fallback and refusal of an older image. Restore access only after key and ownership reconciliation. Verify the private origin never becomes a creator page.
- [ ] Run the performance and release matrix in the companion test plan with app traffic. Compare fresh install, upgrade, release image smoke, restored backup, expired grant, activation, rollback and reactivation. Keep holds and revocations active with the admin service stopped. Recheck public metadata and worker compatibility before removing any gate.
- [ ] Collect the release owner’s sign-off against each named PRD case. Abort on an unresolved critical failure. Enable in dependency order. Exercise a second deployment from the same source with independent grant data. Keep automatic outreach, team management and legacy account purging disabled.

- [ ] **Run green.** Execute the full block. Require exit 0 for every command, including the new assertions.

```sh
npm --prefix tunes run test:integration -- server/test/admin/Q2.integration.test.ts
npm --prefix explorers-earth run test:unit -- src/admin/__tests__/Q2.test.tsx
npm --prefix explorers-earth run test:e2e -- --config playwright.admin.config.ts e2e/admin/actions.spec.ts
npm --prefix tunes test -- server/test/admin
npm --prefix tunes run test:integration -- server/test/admin
npm --prefix explorers-earth run test:unit -- src/admin src/features/Support
```

- [ ] **Commit** the scoped change with `git commit -m "Rehearse admin rollout reversal and account protection"`.

## Engineering review

**Scope challenge.** The smallest useful release lets the founder reach a record, explain a visibility issue, see coverage and lock the workspace. It crosses the host, API, web build, permissions and release checks. Splitting it into PRs protects the public site while allowing a single integrated rehearsal. Use one database, the existing deployment tooling and one admin process. No additional queue, identity provider for creators or independent account store is needed for the pilot. A reader failure can be isolated. A failed authority, audit write or ownership check must stop the affected action.

### Architecture and code quality

- One implementation of eligibility serves public readers, diagnostic explanations and metrics. The named owner for each public projection tests its actual entry path. Maintain a typed registry of actions and deliberate rejections for unknown cases. A generic unrestricted update endpoint would bypass these checks.
- App session separation reduces accidental cross-use. Same-origin code still shares the site’s trust boundary. Test public service-worker scope, CSP, script provenance, cookie sending and cache policy through the host. Apply [nginx location selection rules](https://nginx.org/en/docs/http/ngx_http_core_module.html#location) to exact roots, path prefixes, asset regexes and error fallbacks. If public scripts or workers can serve private responses, stop activation and revisit isolation.
- Review the maintained [OpenID client](https://github.com/panva/openid-client) against the [Google ID token checks](https://developers.google.com/identity/openid-connect/openid-connect) before pinning. Use separate clients per environment. Restrict operator provisioning and test revocation from an independent channel. Keep ownership proof distinct from a founder identity check.
- Reconcile runtime privilege expectations after each migration using [PostgreSQL 15 privileges](https://www.postgresql.org/docs/15/ddl-priv.html). Test authorization under the actual roles. Follow one documented [row lock order](https://www.postgresql.org/docs/15/explicit-locking.html) inside each domain, including competing worker paths. Reserve a request key, lock the target and related rows in deterministic order, recheck state and record the result. Never wait on Google, email, a remote authority or object storage while holding a database transaction.
- Require reviewed key custody, encrypted backups and a tested restore for contacts, private explanations and preview payloads. Tag ciphertext with a key version, handle rotation and old-key reads, and fail closed if a key is absent. Keep secrets and raw requests out of error tools. Every audit read receives the same access checks as the underlying record.

```text
Action    previewed -> cancelled / expired / rejected
                    -> pending -> authority receipt -> applied / rejected
                       timeout -> look up original key -> reconcile
Inspection  purpose -> check age -> optional Google return -> open -> expire / close
Deletion    deactivated -> scheduled -> claimed by worker -> checkpoints -> tombstone
                               |         |
                 cancel before claim     +-- resume same job only
                               v
                          deactivated
```

### Performance, scale and maintenance

| Risk | Concrete mitigation and evidence |
|---|---|
| Search across email, handle, alias, URL and full name | Use keyed exact lookup for sensitive fields and normalized identifiers. Batch manager and avatar joins. Inspect actual query plans at representative volume. Add measured indexes through the migration owner. No raw search logging. |
| Live lists and support queues grow | Use stable cursor pagination, an index matching status, deadline and stable ID, and a separate scoped count query. Bound protected text scans. Exercise concurrent inserts between pages and an empty final page. |
| Large date ranges and geographic maps | Apply the same eligibility and filters on every chart and drill-down. Read daily snapshots for completed days. Index event time and stable subject where plans demonstrate need. Cancel obsolete requests. Hold concurrency limits below shared database headroom. |
| Multi-instance expansion | Before a second admin replica, share revocable inspection state, throttling and cross-instance invalidation. Keep database-backed session versions and single-owner jobs. Test restart and node failover. |
| Later teams and multiple accounts | Use stable actor, subject and effective relationship IDs. Change grants, role policy and uniqueness constraints only in a separate reviewed migration. Update selectors, audit, revocation and proof tests together. Avoid assumptions based on email or displayed names. |

**Outside the v1 scope.** Self-service username and Instagram implementation belongs to Identity. No invitations, recommendation notices, automated seed imports, Google Analytics or Clarity sync, extra admin seats, user deletion, account merging, user impersonation, password or PIN login, onboarding reset or editing creator recommendations. Keep the reviewed extensions in the design model. Live outreach schemas and delivery permissions stay absent.

## Implementation Tasks

The first independent review surfaced nine issues. The [15 December review](./2026-12-15-super-admin-review.md) adds the source-level checks, model changes and execution order from the second review. The fixes below are incorporated in the task descriptions. The task checkboxes track future engineering evidence, so they stay open until implementation. P1 blocks the named release. P2 belongs in the same delivery branch. Size reflects coordination and test scope, not a delivery date.

| Priority and size | Finding and affected tasks | Required proof before enabling |
|---|---|---|
| P1 · L | Database reprovision can restore direct authority. F3, H2a, H5 and H6 change `music-runtime-role.ts` and the permission expectations. | Run the F3 role suite after provision, migration and restore. Deny direct writes and confirm normal publishing. |
| P1 · M | Inspection does not fit the existing action-only reauthentication constraint. F2, F4, F5 and R3 add a mutually exclusive inspection intent and freshness guard. | Run R3 at 4:59 and 5:00. Verify no media bytes after expiry, purpose switch or audit failure. |
| P1 · L | Q1 previously assumed later functionality. R4, S4, R5a and M5 split the read dependencies, and Q1 keeps partial results open. | Run the Q1 browser journey without command routes or ticket data and inspect response bodies. |
| P1 · L | Account restrictions depend on Identity guards and cleanup. H2a, H5 and H6 now precede activation of transfers or founder deletion. | Rehearse the H6 two-connection race with shared assets and an existing login. Only then run H7. |
| P2 · L | Isolated helpers lacked event sources and UI registration. R2, M1, M3, M5, M6, S3, S6 and H screens now include wiring. | Run a real edit and one job, observe their events, open the corresponding record through the integrated shell and test missing coverage. |
| P1 · M | The test harness required credentials and an attested database before the first red test. F1 adds a per-HEAD fixture wrapper. Q1 and Q2 use the local npm script. | Verify that the harness refuses unowned databases, stops only its own container and fails a wrong commit. |
| P1 · M | Direct Contact can lack a safe user context. S1 and S2 isolate form authorization from account provisioning. | Submit from an unbound login and switch identities. Check for zero provisioning and zero conversation disclosure. |
| P1 · M | The draft lacked complete acceptance and performance evidence. Q2 now requires the [57-case matrix](./2026-12-14-super-admin-v1-tests.md) and two-week tracking. | Inspect the release ledger for all enabled cases, response times, privacy and recovery results. |
| P1 · L | The server requires a key before preview creation. F2 and R5 now bind the key, digest, grant, session generation and frozen intent before redirect. | Exercise lost preview, duplicate commit, changed payload and a lost authority response across restart. Require one effect. |

**Review completion.** Architecture, interfaces, failure handling, tests, performance and release order were reviewed against the local source snapshot. See the second review for execution prerequisites, unresolved environment checks and delivery ownership. Four external decisions remain staged below. A plan review cannot prove the behavior of future code.

## GSTACK REVIEW REPORT

| Review | Trigger | Why | Runs | Status | Findings |
|---|---|---|---|---|---|
| Engineering | plan-eng-review | Scope, data, implementation and test order | 2 | Revised with prerequisites | Original nine findings plus the second source review. Four later decisions remain open. |
| Independent challenge | Separate reviewer | Read the full draft against source, DBML and PRD | 4 | Incorporated | One original review plus three fresh reviews of deployment, lifecycle and product flows. Independent evidence is in the 15 December record. |
| Design, CEO and DX | Separate reviews | Outside this engineering pass | 0 | Not run | Existing product decisions and walkthrough used as inputs. |

**VERDICT** — The next authorized engineering step would be F1 in an isolated branch. This review authorizes no implementation or release. Prove the clean Linux host baseline, disposable PostgreSQL and route inventory before accepting F1. Live claims, sensitive commands and deletion remain gated.

**UNRESOLVED DECISIONS:**
- Before live founder access, privately confirm the approved Google identity, operator recovery path and per-environment grant configuration. Never place the founder address or provider secrets in this plan.
- Before retaining real data or enabling intake, approve the proposed retention windows, key custody, monitored support mailbox and neutral user notices.
- Before H2a integration, confirm the username meaning, Instagram proof, existing-profile conflict outcomes and manual escalation with the Identity workstream. Prevent accidental first-account creation.
- Before H5–H7 activation, approve the handling of any ambiguous legacy deletion or Music records and the operator recovery procedure. Keep unresolved records quarantined.
