# Explorers.earth · M2.1 implementation and review

**15 December 2026 · Local engineering candidate · Release checks remain open**

This checkout is on `codex/phase1-m2-1`, based on M1 at `113b7f0c`. No live account, customer content, production database, rollout setting or remote branch was changed.

## Behavior

- Visitors can open a public profile and sign in with Google. They return to the same safe local route. The visitor menu belongs to the visitor. It links to the dashboard and sign-out. A failed or cancelled sign-in gives no publishing access. The dashboard also works for someone who has never created a profile.
- A login, session refresh or legacy `GET /me` request creates no workspace for a new viewer. The private dashboard offers **Start publishing**. That deliberate action creates a single private Personal workspace, including presentation and category settings. Repeated attempts are safe. The owner can defer profile setup, continue later, or change account type. All three types share the same publishing rules.
- A public profile requires an explicit audience choice, a valid available handle, a display name and an account type. Saving privately keeps the profile out of public results. A creator with an existing workspace retains it. People with a pending claim, conflicting binding or recovery state cannot bypass it by making another workspace.
- A return intent lasts ten minutes in the current tab. Only an allowed local route and constrained action metadata can be restored. An expired, invalid or unavailable intent falls back to the dashboard. No automatic Join, Accept or Save occurs in M2.1. Saved and Timeline destinations wait for their actual screens.

## Identity and migration

[Viewer resolution](../../../tunes/server/middleware/viewer.ts) checks the Google link, session expiry and version, lifecycle, binding and owner membership. [Identity routes](../../../tunes/server/routes/phase1Identity.ts) return a private, non-cacheable `GET /api/explorers/v1/viewer` response and accept the explicit `POST /api/explorers/v1/publisher` command. The latter checks origin, the current session proof and the idempotency key, then checks eligibility again under lock. A viewer calling the old `GET /me` receives `409 PUBLISHER_REQUIRED`. Active owners keep the account response.

[Migration 0074](../../../tunes/migrations/0074_phase1_viewer.sql) adds a claim lookup index and a bounded session-aware function. The runtime cannot read the underlying claims directly. Future claim and binding writers must use the same login lock order. Role provisioning, the schema journal, startup checks, route inventories, authentication fixtures and CI were updated together.

## Independent review and corrections

- A previously verified tab could submit its profile change under a different browser cookie when the two workspaces had the same revision. The regression reproduced a 200 response on the wrong profile. [Account edits](../../../tunes/server/routes/explorersAccountRoutes.ts) now require `X-Expected-Profile` from the viewed workspace. The credential determines the actor. A missing or different precondition returns 409 before mutation. The revision check still applies. Old clients must reload before saving.
- A tab could stay on the sign-in loader after another tab changed the session. The superseded callback now drops the stale destination and follows current session state. A definitive 401 or 403 also clears private data. Temporary outages preserve edits. The three new browser-state tests failed before the fix and passed afterward. A second read confirmed all three review findings were addressed.
- The fixture build now copies the shared viewer schema. The generated context and underlying Guide journey checks retain their prior constraints. Automatic approval review declined an agent's out-of-scope Profile edit. The lead applied and checked that change in the authorized checkout.
- At 1365 px a bottom-center success toast intercepted the next **Save & Publish** click. The profile success message now appears at the top. The older sign-in fixture also needed to forward the session proof from its own viewer read. No waits, forced clicks or relaxed response checks were introduced.

## Evidence

The backend and full test baseline are at `0cb68eee092531a07904082da46c1bd9f61b8eac`. The final application revision `cf3f34d6578392ba444606f963b494906b30db13` changes only the toast position, its assertion and the legacy auth fixture. The production server and SQL content are identical between these revisions. Local runs used Node 24.22.1 and Playwright's Chromium 149.0.7827.55, build 1228.

| Check | Result |
|---|---|
| Frontend | 5,620 passed across 539 files. The integration script found and passed 16 tests in 3 files. The final profile and viewer rerun passed 58 tests. Category navigation passed 19 checks from the frontend working directory. |
| Server and deployment | Windows Git checkout with Git Bash on PATH passed 7,174 tests in 352 files. 29 tests were skipped. Two OS-specific suites ran on Linux instead. The Linux archive passed 561 tests in 15 suites. The migration Git-blob test requires Git history and ran in the checkout after the archive lacked Git. These counts overlap. |
| SQL | 625 tests passed in 44 files on isolated PostgreSQL 15. Explicit creation, races, revocation, claims, deletion recovery, stale tabs, profile settings, visibility, media, migrations and runtime privileges were exercised. Cleanup was verified. |
| Production builds | The frontend, its TypeScript build and transport check passed. The API built successfully. Existing bundle-size and dynamic import warnings remain. |
| Browser A01 and A02 | All 6 variants passed on both commits. Public profile return, cancellation, account changes, private save, public release, account type changes and cross-tab logout were exercised. |
| Legacy Chromium auth and profile suites | 6 auth and 6 profile tests passed on the final revision. At 1365 px and 390 px the profile could save twice and handle a stale editor. A concurrent first rerun failed to fetch a Vite module. The isolated rerun passed without a code change. |
| G01 | All 12 variants passed at `0cb68eee`, including current and former handles, protected routes and private lists. |
| M0 | 18 of 19 passed at `0cb68eee`. UAT-006 remains red for the operator-approved Privacy, Terms and Cookies text. The assertions remain enabled. |

These are local engineering checks. The phase-one fixture uses synthetic accounts and a real local Better Auth session with simulated Google exchange and preview responses. No external sign-in took place. The A01 and A02 paths use the `guest-viewer-other-owner` fixture from the tested source revision. Interactive UAT remains open in [the coverage tracker](phase-1-coverage.csv).

### Local evidence references

Receipts live under `.artifacts/phase1/<run ID>.json`. SHA-256 values preserve the distinction between the tested code and this write-up.

| Case | Run ID | SHA-256 |
|---|---|---|
| A01 | `fe013f7e6fc809a92e2b7789206b7d6a` | `401baefe104332d860f2d1d3c27330a78e6398c2ff7a129467a4104fd3f8412e` |
| A02 | `ff4c27c5ba2d97f1696d11ab98ab21d9` | `e2ffd594c942a3fd0a6d32287da21f6b4c25507a60be1c694104122db91d6954` |
| G01 | `5aa6c146993e8cb15d5581f084ff9cb3` | `8404720e3e16a82313f7483e3d8d3578e523ee54e85bcfc3b3062bb002069014` |
| M0 | `7180970c34772b1ba1c4450dcf1c81c6` | `ba9d2d3a86bb8efb5ea1f5dc6e85d5671a36de0d784fff9c26ad910a47e8035d` |

### Production image and upgrade rehearsal

The [rehearsal log](../../../.tmp/m2-074-check/43150ff8e03fed/results.txt) has SHA-256 `7051f73fc801856823b171da5fe40a5144d4bcb45ab79c80efc73615b46fbd1a`. Image `ee-m21-verify:43150ff8e03fed` was built locally from the server archive at `0cb68eee` with image ID `sha256:75e1f1c22b0b403b4fda6e43f23de9be2e611a853bf2642e8a7651bb58c4158e`. All 74 migrations matched. The production module check, compiled profile precondition, fresh migration, repeat provisioning, signed attestation and readiness passed. The gate refused a stale marker and unexpected privileges. Re-provisioning after repair passed 14 denial probes and ten claim-state cases. Owner maintenance retired one expired record then zero. The schema checksum was `08f23f549d724e6bb73eb2b6e75437f80292364c4106751e48659e94d1e6f4e9`.

PostgreSQL 15.19 upgraded from 0073 with 20,000 synthetic users, 10,000 publishers and bindings, 10,000 claims and 101 releases. Under a conflicting lock the transaction timed out after 5.20 seconds with 73 journal rows and no new index, function or attestation. Retry completed in 519 ms including a 0.050 ms lock and 8.56 ms index build. All ten populated tables matched before and after. These are local timings. The temporary databases, containers and networks were removed.

## Remaining work

1. Proceed to **M2.2** for consistent visibility on every read and write, including linked content, cached pages and revocation. The six rollout controls for writes, exposure, automatic claims, invitations, dispatch and discovery remain off. The explicit publisher entry point is a change to the existing account flow and takes effect with the new server.
2. Coordinate the client and server change. Retire tabs relying on implicit `GET /me` creation, refresh clients before account edits and drain incompatible servers before enabling claims. Follow the [M1 release holds](phase-1-m1-progress.md) for backup, compatible fallback, real routes and rollback.
3. Before release, verify real Google callback and account switching on qualified staging (G06), run manual UAT and physical device checks, and retest A01 and A02 as Saved and Timeline arrive. Leave UAT-006 for the owner's approved wording at the end.
4. The broader `tunes` type check still reports 137 legacy `tunes/client` diagnostics at the same locations and codes as M1. The localization check reports 46 incomplete locale files. The new visitor text uses English fallbacks. A standalone whole Apps browser-spec type check reached the 4 GB heap limit. The changed bootstrap region and edited browser blocks received focused checks. The production dependency install reported five high-severity findings requiring separate triage. No lockfiles changed in this milestone.

## Local reproduction

Use the isolated checkout, matching Node and Chromium versions, Git Bash on the Windows PATH and disposable PostgreSQL 15 via local Docker. Run browser suites serially to avoid Vite optimizer contention. The final command still reports the intentionally deferred UAT-006.

```powershell
npm.cmd --prefix explorers-earth run test:unit -- --maxWorkers=4
npm.cmd --prefix explorers-earth run test:integration
npm.cmd --prefix explorers-earth run build
npm.cmd --prefix tunes run build:api
npm.cmd --prefix tunes run check
npm.cmd --prefix tunes test -- --maxWorkers=3 --hookTimeout=120000 --testTimeout=60000 --exclude server/test/deployment/music-deploy-executable.test.ts --exclude server/test/deployment/explorers-production-env.test.ts
npm.cmd --prefix tunes run test:phase1:sql -- server/test/phase1/ server/test/migrations/music-migration.integration.test.ts server/test/music-runtime-role.integration.test.ts server/test/migrations/s3-guides-links-samples.integration.test.ts server/test/explorers-authorization.integration.test.ts server/test/explorers-owner-content.integration.test.ts server/test/explorers/publicVisibility.integration.test.ts server/test/phase1-existing-writes.integration.test.ts server/test/explorers/guides.integration.test.ts server/test/explorers/games.integration.test.ts server/test/explorers-auth.integration.test.ts server/test/book-catalog.integration.test.ts server/test/book-cover-import.integration.test.ts server/test/books-public-gateway.integration.test.ts server/test/canonical-music-public-lifecycle.integration.test.ts server/test/explorers-account-provision.integration.test.ts server/test/explorers-analytics-owner-read.integration.test.ts server/test/explorers-content-revision.integration.test.ts server/test/explorers-handle-change.integration.test.ts server/test/explorers-lifecycle.integration.test.ts server/test/explorers-manual-overrides.integration.test.ts server/test/explorers-media-cover.integration.test.ts server/test/explorers-media.integration.test.ts server/test/explorers-owner-read-burst.integration.test.ts server/test/explorers-profile.integration.test.ts server/test/explorers-recommendation-api.integration.test.ts server/test/explorers-recovery-callback.integration.test.ts server/test/explorers-recovery.integration.test.ts server/test/explorers-reorder.integration.test.ts server/test/explorers-search.integration.test.ts server/test/explorers/category-data-shape.integration.test.ts server/test/explorers/collection-manage.integration.test.ts server/test/explorers/collection-slug.integration.test.ts server/test/explorers/collectionCoverVisibility.integration.test.ts server/test/explorers/curated-taxonomy.integration.test.ts server/test/explorers/game-details.integration.test.ts server/test/explorers/guideMediaVisibility.integration.test.ts server/test/explorers/link-preview.integration.test.ts server/test/explorers/movies.integration.test.ts server/test/explorers/places-nearby.integration.test.ts server/test/movie-media-import.integration.test.ts
npm.cmd --prefix tunes run test:phase1:e2e -- --case A01
npm.cmd --prefix tunes run test:phase1:e2e -- --case A02
npm.cmd --prefix tunes run explorers:test:auth-browser -- --ack TASK4_FIXTURE_OWNED_DISPOSABLE_PG15
npm.cmd --prefix tunes run explorers:test:profile-browser -- --ack TASK4_FIXTURE_OWNED_DISPOSABLE_PG15
npm.cmd --prefix tunes run test:phase1:e2e -- --stage M1
npm.cmd --prefix tunes run test:phase1:e2e -- --stage M0
```
