# Super Admin release and CI recovery implementation plan

**Goal** Restore reliable validation on main and draft PR #235, preserve production merge and deployment checks, and retire confirmed legacy Music dependencies in a separate change.

**Starting point** Draft `c02d667a`, main `24d3b2c8`. Use the existing release worktree and a separate worktree for main CI repairs. Refresh GitHub heads before publishing. The audit evidence is in [PR #235](https://github.com/tandavkrishna27/explorers.earth/pull/235), [main backend nightly](https://github.com/tandavkrishna27/explorers.earth/actions/runs/50014083614) and [main frontend nightly](https://github.com/tandavkrishna27/explorers.earth/actions/runs/50027535934).

## 1. Release draft

- [ ] In `tunes/server/test/migrations/music-migration.integration.test.ts`, count content-revision triggers by their actual revision functions. Verify the two Super Admin history triggers separately. Run the disposable PostgreSQL migration suite, including the populated upgrade and repeat no-op.
- [ ] In `tunes/server/test/explorers-handle-change.integration.test.ts`, use a published Places fixture for category and list redirects. Exercise missing and restricted destinations independently and preserve query strings on published redirects. Run the PostgreSQL handle integration suite and existing guest visibility contracts.
- [ ] Trace duplicate Apps requests and cold shell frames from `PublicAccountIdentityProvider`, `usePublicProfileShell`, `publicProfileGatewayClient` and `usePublicRevalidation`. Keep the shell stable on same-profile tab changes within a confirmed visibility revision. Recheck authority on identity changes and owner visibility changes. Verify partial-data notices, retry, history navigation, redirect, request budgets and 320px/1440px layout with Category A and Public Shell Playwright. Run the full guest visibility, profile and dashboard tests before changing the draft head.
- [ ] Investigate Windows process ownership probe under the actual runner. Preserve stable process identity and cleanup. Repair retained fixture coverage with a deterministic test or rerun the exact failed hosted job once and record evidence of an intermittent runner fault. Do not turn a failed check into a skip.
- [ ] Verify the image job reaches build, scan and report validation on the corrected commit. Keep the signer and release evidence tied to the exact commit.

## 2. Main nightly repair

- [ ] Review and port #228 in `tunes/scripts/music-cli.ts` and its qualification contract. Use distinct isolated npm configs, clean them up, and run the runner contract with Node 24. Validate the four previously failing nightly tasks before classifying any remaining failures.
- [ ] Repair the retired Strapi upstream and Chromium-only CDP call in the contained and cross-browser suites. Port the minimal reviewed changes from #232/#233, update browser assertions for supported equivalent behavior, and keep negative assertions for disallowed upstream traffic.
- [ ] Repair fixture setup in Games and No Strapi. Compare #234 for route coverage, bounded reads and fixture isolation. Protect Apps artifact custody and fail clearly if its prerequisites are unavailable. Then triage analytics identifiers and duplicate counts, public themes, profile tabs, owner controls and reactivation using #230–234 where relevant. Carry the Games publication change independently from analytics changes.
- [ ] Rerun targeted checks on a main-based branch, then the complete frontend and backend workflow matrices. Use current, reproducible evidence before replacing older PRs. Assess #113 as a separate TipTap upgrade.

## 3. Legacy workflow cleanup

- [ ] Inventory each job, script, image, secret name and deployment consumer. Keep account lifecycle, canonical API publishing, migration attestations, Socket.IO support and no-Strapi/no-Music regression guards. Rename labels that have no external consumers first. Expand Strapi closure checks to current production entry points once the legacy dispatch is decoupled.
- [ ] Coordinate any replacement of `music-required` with classic main protection, release preflight and deployment evidence. Prove equivalent green coverage before switching required contexts. Keep the API signer workflow path through the handoff.
- [ ] Verify standalone Tunes deployment is unused before removing its reusable deploy and host-preflight workflows, genuinely Music-only lanes and selectable legacy API mode. Preserve applied migration history and handle any proposed data drop as a separately reviewed migration with fresh/upgrade/recovery tests.

## 4. Maintenance and release gate

- [ ] Independently review every diff for coverage, test evidence, public visibility, archival history and branch-scope leakage. Reconcile changes to main with the draft at its current head.
- [ ] Run database, public app and Super Admin UAT against disposable PostgreSQL. Check founder and regular account isolation, Support HTTP synchronization and the rehearse-only realtime path, mobile and desktop navigation, moderation visibility, and rollback evidence.
- [ ] Proceed to production qualification after all required jobs and the image scan are green. Verify the current restore rehearsal in an isolated destination. After deployment, verify hosted founder sign-in, guest/ordinary-user denial and main-site smoke tests. Keep live ownership changes disabled while the claim design is pending.

## Execution record

- The release database and handle suites passed 35 tests against disposable PostgreSQL. The Windows contracts passed 429 tests with the workflow flags enabled. The latest hosted Node version still needs verification.
- Public-route unit tests passed 102 cases. Guest visibility and handle routing passed 28 unit cases. The three formerly failing public-shell browser tests passed locally. The visual matrix also covers a failed initial profile check and recovery.
- The Strapi dependency scan now includes the production Super Admin service and metrics worker. It passed across 230 modules. The outer shared API entry remains a follow-up after legacy dispatch is removed. Five display-only installation labels were updated. The account lifecycle job name remains part of the archived candidate evidence contract.
- [Draft PR #236](https://github.com/tandavkrishna27/explorers.earth/pull/236) covers isolated npm configuration, canonical Vite routing, cross-browser loader assertions and canonical rate limits. The existing route floor remains enforced. Games, analytics and Apps custody still need separate evidence before stale pull requests are superseded.
- The last successful standalone Tunes environment event was a read-only preflight. The later image-publish workflow skipped a Tunes deployment. Public DNS checks returned no record for the legacy hostname. Private host usage and data retention require confirmation before removing the deployment.

### Hosted follow-up

- The first repaired draft reached the exact API image scan. Its disposable PostgreSQL rehearsal passed 18 UAT cases, and the scanner found current dependencies that required patches on both drafts.
- The runtime now uses Node 24.24.0 and the patched dependency graph. The pinned base-image mirror finished successfully. Keep the image scan and release attestation required.
- Restored the original transport cancellation behavior after full unit CI detected Guide and People regressions. The complete frontend unit suite then passed 5,821 tests locally. The warm-return tests passed repeated desktop and mobile trials with bounded development request replay and fresh eligibility checks.
- The main CI draft includes the profile-tabs fixture, Games admission budget, public analytics identity assertions and timer teardown repairs. Games owner UI qualification and authenticated-owner views after a full public reload still need separate work.
