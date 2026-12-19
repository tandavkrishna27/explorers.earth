# Super Admin v1 independent review and coordination guide

**15 December 2026 · Explorers.earth · Review only**

[Implementation plan](./2026-12-14-super-admin-v1.md) · [Test matrix](./2026-12-14-super-admin-v1-tests.md) · [PRD](../../product/super-admin-v1-prd.md) · [Walkthrough](../../product/super-admin-v1-walkthrough.html)

## Decision

**Ready to plan the first isolated engineering change. Release readiness is unproven.** Preserve the existing site while adding the founder workspace. The first change after authorization is F1, which verifies and reserves the route without serving a dashboard. The first usable milestone is Q1. The claim experience can continue in its separate project.

The primary reviewer checked all six workstreams against the upstream source, product documents and acceptance cases before involving three additional read-only reviewers. They independently checked release and identity, ownership and deletion, and product data and support. This guide records the material corrections made to the plan. No admin feature, migration, live login, database access, deployment, outbound message or Git push was performed.

### What the founder will see first

Open the private workspace, confirm the approved Google identity in Settings, search by name, email, username or a retained URL and open River Club. See who manages it, inspect saved drafts with fresh authorization, test its public links and QR codes, check platform activity and lock all private views. The creator stays signed in. Disabled ticket and claim sources are labeled as unavailable. No content or account changes are possible in the pilot.

## Review evidence

The verified upstream default branch was `MeteoriteLabs/explorers.earth` main, commit `24d3b2c806867bd20dc4349dad12743f009c9fbe`. The original checkout was an unrelated, modified feature branch at `4cd5ec5a`. Its local plan and product documents were missing from main. This review used Git branch `codex/super-admin-v1-review` in a separate attached checkout based on that verified commit. Only the Super Admin planning files and existing design checks belong in this handoff. Application source citations below refer to that base commit. Proposed paths are labeled in the task files.

| Evidence | Result | Limit |
|---|---|---|
| Existing tests, six nonoverlapping groups | **523 passed, 5 failed out of 528** in 23 test files | Five failures are in the existing production environment suite on Windows. No claim of a clean Linux baseline. |
| Existing PGlite design checks | 91 passed for the 18-table launch projection and 91 for the 22-table extended model. Synthetic query checks passed with 47,680 rows. | The checks exercise the original logical model. They do not test the schema additions proposed below or production PostgreSQL permissions. |
| Acceptance trace | All 57 PRD cases have owning tasks and a first full gate. Eighteen can run completely in the planned read pilot. | Zero future Super Admin cases executed. Early simulations stay separate from full passes. |
| Local prerequisites | Node 24.22.1 and npm 11.9.0 verified in the test process. Temporary Node runtime, isolated locked dependencies and install scripts disabled. | The system npm launcher selected Node 24.14.0 during dependency installation. Reproduce with the pinned runner in CI. The local Docker engine was unavailable. |
| Recovery | The checked-in receipt has marker 0071 and a drill dated 27 October 2026. | At review it exceeded the 30-day limit. A deployment requiring this receipt needs fresh evidence. No conclusion about live backups. |

**Open verification work.** Run the failing host suite on the supported Linux runner using an unmodified main baseline. Failures involved one expected 0600 mode, two install permission operations and two symlink checks. The initial Windows Bash shim could not launch, so the final rerun used Git Bash with a 30-second timeout for the host suite. The four previously slow assertions passed. Never remove a permission check to get a passing run. Use disposable PostgreSQL 15 for actual migrations and privileges. The lack of Docker also leaves the full nginx, image, recovery and concurrent worker rehearsals unexecuted. These gaps are recorded against F1, F2–F3 and Q1–Q2.

## Corrections from this review

Each row is a correction to the written plan. It is still a testable engineering obligation. The original review’s nine findings remain in the plan for context.

| Tasks | What the source shows | Required evidence |
|---|---|---|
| F1 | `tunes/migrations/0062_explorers_handle_holds.sql:18–25` owns old usernames. `0066_explorers_list_redirects_and_delete.sql:11–18` scopes a slug to an account and category. | A private account or unexpired hold blocks cutover. A matching list name alone does not. Repeat after older writers drain. |
| F2–F3 | `tunes/scripts/inventory-runtime-tables.ts:94–117` assumes public names. `tunes/server/db/music-runtime-role.ts:696–706,976–1054` provisions broad defaults then checks the result. | Discover qualified relations separately. Reprovision twice and restore with real roles. Verify no private web access and unchanged creator writes. |
| F2–F3, Q2 | `scripts/platform-restore-drill.ts:108–149` permits five roles. `tunes/shared/platformRecoveryContract.ts:7–8,130–135` checks backup commit, freshness and pre-upgrade marker. | Extend the restore allowlist, keys, counts and ACL verification. Obtain a genuine pre-upgrade receipt and a separate verified restore after upgrade. |
| F4–F5, F7 | The model requires a grant on each ordinary auth attempt. `tunes/server/auth/betterAuth.ts:32–40` uses the creator callback. | Bootstrap out of band on an empty grant store. Reject unrelated Google returns. Preserve original eight-hour expiry across verification. Drop the logout response, restore a tab and confirm it stays locked. |
| F6, Q1 | `deploy/host/explorers-deploy.sh:222–246` waits for Compose. `tunes/server/test/deployment/production-nginx-site.test.ts:168–177` restricts upstreams. | Optional service, separate configuration, narrowly allowed target, no private fallback and successful public deployment with every admin secret absent. |
| F4–F7, S1–S3 | `tunes/server/test/contracts/runtime-surface-inventory.test.ts:48–54` pins 234 routes, 15 events and 41 scheduled callbacks. | Reconcile generated classifications and the authorization matrix with actual mounts. Test every method guard and preserve the old admin tombstone. |
| R1–R4, S4–S6 | `tunes/server/application/profiles.ts:19–22,50–59` can resume samples. `placePinsRead.ts:36–46,62–80` rechecks independent eligibility. `tunes/server/publicProfile/publicProfileService.ts:84–122` can share in-flight responses. | No owner read from the inspection workspace. Inspect raw payloads and media. Hide during a page load, cache reuse and old-URL access. Recheck all eight categories and shared parents. |
| M1–M2, R2 | `tunes/server/repositories/explorersAccountRepository.ts:122–197` and `explorersRecommendationRepository.ts:75–139` own writes and receipt replay. | Commit minimized facts on the actual transaction. Rebuild aggregate projections after interruption. Distinguish signup, first ownership and public inventory. |
| M3–M6 | `tunes/server/application/accountLifecycleMaintenance.ts:157–165`, `mediaCleanupMaintenance.ts:15–34` and `media.ts:77–85` can report attempted work or absorb a per-item error. | Mixed batches show failed, skipped and completed items. Unknown and stale observations remain visible. Prove Today and the Inbox work if reports fail. |
| S1–S3 | `tunes/server/auth/canonicalApp.ts:144–173` can provision on a session read. The original ticket model uses a time watermark. | Two different keys on one form yield at most one ticket. A stale acknowledgement cannot hide a new reply. A transfer cannot transfer a conversation. |
| R5, H1–H3 | `tunes/migrations/0022_explorers_identity.sql:105–119,140–155` retains restrictive binding and proof references. `0028_explorers_recovery_proof_retention.sql:9–15` keeps expired proofs. The current profile writer authorizes before its transaction. | Preserve history but authorize only current assignments. Resume an old write after transfer, reconnect with an old credential and race two distinct decision keys. All stale effects must be denied. |
| H4 | The public gateway requires complete onboarding at `tunes/server/publicProfile/postgresPublicProfileGateway.ts:25–42`. `explorers-earth/src/components/ProtectedRoute.tsx:20–31` redirects incomplete accounts. | First claim must open the original dashboard and keep the guest page, old links and QR working. No seed samples, replacement account or extra user. |
| H5–H7 | `tunes/server/auth/accountRecovery.ts:98–122` can clear a user block. The public pool runs cleanup in `tunes/server/auth/canonicalStartup.ts:81–96`. The current worker updates login records at `accountLifecycleMaintenance.ts:137–147`. | Only voluntary operation-specific recovery. Drain old workers and revoke execution after replacement. Cancel, reschedule and simulate a stale worker. Verify the login and unrelated assets survive. |
| Q1–Q2 | `deploy/rehearsal/rehearse.sh:66,231–240,265,458–466` hardcodes 0057→0058 and can reuse an old frontend. The current contract ends at 0071. | Generate the next probe from the journal. Verify advance first, rollback refusal second. Verify the published digest and both bundles separately from the PR build. |

## Model changes before SQL

The [DBML](../../product/super-admin-v1-schema.dbml) is the original design baseline. Do not deploy its export directly. F2 updates the model and adds constraint tests before installation. The proposed equivalents below keep 18 private launch tables. Public-domain fields and authority changes use separate forward migrations. Any additional table needs a documented count change, restore coverage and an updated test fixture.

| Responsibility | Proposed change and invariant | Negative test |
|---|---|---|
| Session and attempt | Add a generation to the session. Bind an attempt to that generation. For inspection require a separate purpose, account ID and purpose digest with all action fields absent. Preserve the composite FK for action checks. Remove expired attempts without marking them consumed past expiry. | Use an inspection intent to approve a mutation or return after a generation change. |
| Decision | Before preview persist the unique request key, digest, grant version, session generation and encrypted intent. Purge temporary payload when no longer needed. Make the effective authority reserve a pending transfer by account and affected users until reconciled. | Same key with changed payload, different key with same unresolved parties, lost response on either side of dispatch. |
| Support | Bind the opening message to a unique intent digest. Tie actor-scoped change keys and payload digests to ticket events. Keep an internal version and a separate requester-visible sequence with a per-contact acknowledgement. Add preservation reference, actor, release state and audited review date on tickets. | Same intent with two keys, hidden note changing visible history, erasure racing an active preservation decision. |
| Moderation | Give each hold a version. Review uses a checked audit event and idempotent request key. Change the deadline only for the referenced active version. Keep hide and restore receipts separate. | Review a hold concurrently with restoration or apply a stale release to another hold. |
| History and analytics | Use the existing stable event reference with a deterministic source namespace. Add explicit recovery outcome and verified event-time scopes. For new creator accounts persist immutable creation origin in the creator domain. Historical unknowns stay unknown. Store minimized first-party facts once and project milestones asynchronously. | Two sources reuse one numeric ID, a recovery callback is counted as sign-in, or a claim rewrites account creation. |
| Membership | Retain historical pairs for proof integrity. Add effective state, assignment generation and uniqueness on live account and live user. Align initial bindings and current proofs to that generation. Require an authoritative no-provision state for disconnected and retired users. | Reconnect the original pair and present a prior proof. Reject both stale generation and an attempted second owner. |
| Lifecycle | In the creator domain branch the existing non-null application receipt constraint by initiator. Exactly one owner receipt or founder authority link is valid. Match custody, assignment generation and schedule ID for all dependent steps. Check `operation_ref` across cancellation, claim and completion. | A previous owner’s feedback, an old schedule ID against a new deletion or a founder operation masquerading as owner feedback. |

Foreign keys that use RESTRICT still apply to retained rows. See the [PostgreSQL constraint reference](https://www.postgresql.org/docs/15/ddl-constraints.html). Private routines require explicit grants in the migration that creates them, as explained in [PostgreSQL default privileges](https://www.postgresql.org/docs/15/sql-alterdefaultprivileges.html). Validate provider claims with the [Google OpenID Connect guidance](https://developers.google.com/identity/openid-connect/openid-connect) and separately check the private founder grant.

## How this chat will coordinate implementation

This session owns the integration branch, exact starting SHA, migration sequence, shared contracts, generated inventories, required checks and acceptance ledger. A task ID is a scope boundary. Split a task into smaller commits where it owns both a migration and a user journey. The current review branch remains a planning reference.

| Order | Work that can proceed together | Handoff before the next step |
|---|---|---|
| 0 · Source | Coordinator only. Refresh main, compare with the reviewed SHA, carry forward only approved planning documents and check the working tree. | Record the base SHA, Linux test result, isolated PostgreSQL availability and any drift. |
| 1 · Route | F1 alone. Prepare the isolated harness, collision checker and shared route tests. | The first review covers only the harness and reservation. No data access, Google client, migration or private mount in this change. No route activation without verified aggregate inventory. |
| 2 · Schema | One migration owner handles F2 and F3 together. A second reviewer independently checks restoration and authorization against the real role set. | Fresh installation, actual prior-head upgrade, drift and restore evidence. Public behavior must be unchanged. |
| 3 · Entry | F4 then F5 own founder identity. A separate reviewer can prepare F6 deployment checks against an agreed process contract. Merge F6 after F5, then F7. | Unlock read work only after denied creator access, sign-out isolation and disabled-service public deployment pass. |
| 4 · Pilot | R1 → R2 → R3 → R4 → S4. M3 can proceed in parallel. R5a follows R2. After S4 and M1, run M2 alongside M4 when M3 is ready. M5 and M6 follow. | Q1 uses the release artifact. Require all 18 complete pilot cases and negative checks for unavailable actions. |
| 5 · Operations | S1 → S2 → S3, R5b and S5 can proceed in parallel after Q1. S6 waits for all three. Rehearse the internal queue before opening public submission. | True guest rechecks and reporter isolation. No mutation in Inbox. |
| 6 · Accounts | H1 after R5b and S4. H3 can use the read model and H1 with S5. Identity decisions precede H2a. The lifecycle owner serializes H2a → H5 → H6. H2b and H4 may run with fixtures only while those changes are in flight. | Activate live management, editing and seeding only after the replacement worker is qualified. H4 requires H2b, H3, S3 and S5. H7 is last for destructive operations. |
| 7 · Qualification | Repeat Q1 and the relevant Q2 drills per family. Use a separate reviewer for the whole integrated branch. | All 57 cases and the additional engineering checks must pass for full v1. Keep operators informed of any disabled family. |

### Worktree and review process

1. At the start of authorized work, create a fresh integration worktree under the managed Codex worktrees directory. Base it on the approved planning commit if main is unchanged. If upstream has moved, start at the refreshed main, carry the documents forward, rerun the review checks and resolve drift before assigning tasks. Do not repurpose the unrelated checkout.
2. Use the **using-git-worktrees** and **subagent-driven-development** skills for execution. Give each concurrent writer a separate managed worktree and task branch from the same accepted integration commit. Attach the new worktree to its session. Read-only reviewers may share the snapshot. One writer per shared file. The coordinator owns edits to migration journals, route registries, DTOs, generated contracts, package scripts, CI and deploy manifests. Parallel writers return proposed shared changes as separate patches for integration.
3. Each assignment includes its task and PRD IDs, approved file list, explicit exclusions, failing test, expected result, acceptance command, sample inputs, environment, fallback and next dependency. Use **test-driven-development** for red, green and refactor. Prefer one writer and one fresh reviewer for high-risk changes over parallel writers in the same subsystem.
4. Require a separate specification review followed by code and regression review. Run **verification-before-completion** against the integrated revision, inspect the actual diff and test output, and re-attest fixtures whenever HEAD changes. Reject a task if any required case is skipped, sensitive data appears in evidence or unowned files have changed.
5. Keep one ledger entry per task with base, result commit, owner, paths changed, evidence, unresolved risks, enabled switches and reversal procedure. A branch may merge with switches off only when the reviewed inactive behavior passes. No production action, data import or external release is implied by this plan.

**First assignment after approval.** From a clean source snapshot, prove F1 with a private current handle, an active hold whose account is not public, a live alias, an expired hold, a matching list slug only, a mixed-case exact match and an unrelated hyphenated neighbor. Include failure of the data source. Demonstrate that the checker is read-only, the output contains no handles or IDs and no route has been mounted. The coordinator independently repeats both test groups and checks the diff. A missing real inventory prevents activation, never a fabricated zero count.

## Reproducing the baseline

Use the pinned Node version from the Git root. On this Windows host the tests ran via the pinned Node binary and npm CLI directly with Git Bash ahead of the Windows WSL launcher for host checks. The following are the portable equivalents. Do not run database integration tests with arbitrary environment variables.

| Test group | Passed | Failed |
|---|---:|---:|
| Migration, runtime smoke and deployment files | 59 | 0 |
| Reserved browser routes | 39 | 0 |
| Handle rules, redirects and canonical authentication custody | 155 | 0 |
| Public links, redirects, analytics states and map | 16 | 0 |
| Authorization matrix, workflow authority, recovery and route parity | 148 | 0 |
| Runtime inventory, nginx, Compose, assembly, environment and deployment | 106 | 5 |

```sh
npm --prefix tunes test -- server/test/migrations/music-migration-contract.test.ts server/test/contracts/platform-runtime-smoke.test.ts server/test/deployment/music-deployment-files.test.ts
npm --prefix explorers-earth run test:unit -- src/routes/__tests__/reservedHandles.routes.test.ts
npm --prefix tunes test -- server/test/handle-rules.test.ts server/test/publicProfile/handleRedirect.test.ts server/test/contracts/canonical-handler-custody.test.ts server/test/contracts/canonical-session-node-handler.test.ts
npm --prefix explorers-earth run test:unit -- src/utils/__tests__/listShareUrls.test.ts src/features/Analytics/__tests__/WorldMapChart.countries.test.tsx src/features/Analytics/__tests__/AnalyticsDashboard.states.test.tsx src/features/PublicHome/components/__tests__/PublicHandleRedirect.test.tsx
npm --prefix tunes test -- server/test/contracts/music-authorization-matrix.test.ts server/test/contracts/replatform-workflow-authority.test.ts server/test/contracts/platform-recovery.test.ts server/test/contracts/platform-route-parity.test.ts --testTimeout=30000
npm --prefix tunes test -- server/test/contracts/runtime-surface-inventory.test.ts server/test/contracts/runtime-table-manifest.test.ts server/test/deployment/production-compose.test.ts server/test/deployment/production-nginx-site.test.ts server/test/deployment/explorers-production-env.test.ts server/test/deployment/release-assembly.test.ts server/test/deployment/explorers-deploy-workflow.test.ts --testTimeout=30000
```

The [schema check instructions](../../product/super-admin-checks/README.md) cover the separate logical-model checks. The five baseline failures must be rechecked on Linux. No Super Admin code exists to test until execution begins.

## Decisions at the point of use

- **Before founder enrollment** confirm the private approved Google identity and independent recovery operator. Settings can display the authorized address after sign-in. Never add a public enrollment flow.
- **Before real support data** confirm retention, encryption key recovery, the monitored reply channel and public notices. V1 has no automated invitations or recommendation notices.
- **Before live ownership integration** ask what username identifies, what Instagram proves, how an existing profile is handled and which disputes require review. Never merge profiles or provision a second account by default.
- **Before cleanup** classify pending legacy requests and Music ownership, resolve ambiguous evidence and approve recovery. No login deletion or owner confirmation is added to the founder flow.
