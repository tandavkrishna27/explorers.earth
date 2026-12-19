# Public moderation enforcement and release checks

**Release status — blocked.** The canonical public readers and dashboard now use shared database views. Local regression tests exercise synthetic holds. Founder acceptance, deployed proxy and replica verification, and write authorization remain open. Keep moderation and visibility-changing lifecycle commands disabled until the checks below pass. Running these checks requires a disposable environment with synthetic fixtures. Never create production holds as a test.

Use the [runtime route inventory](../architecture/music-runtime-surface-inventory.json), [moderation cases A07–A09, S10 and Gate I](../superpowers/plans/2026-12-14-super-admin-v1-tests.md) and [implementation sequence S4–S6](../superpowers/plans/2026-12-14-super-admin-v1.md). This is a release checklist. It records no deployment or test approval.

## Local command rehearsal

Follow [U09](../superpowers/plans/2026-12-15-super-admin-uat.md#u09-automated-moderation-rehearsal) on schema 0080. The moderation capability requires the test environment, loopback origin and decisions, records and audit capabilities. The current authenticated owner can see active notices in test Help with support enabled. An appeal creates no automatic release.

If verification fails, reopen the exact account or item and choose **Retry verification**. Check the guest result before resolving any related complaint. The check reads the guest database projection. Proxy caches, downloaded files, search indexes and replicas require separate checks. Keep the complaint open on disagreement and retain the original receipt.

## Repeatable acceptance checks

Use a disposable PostgreSQL 15 database and synthetic records. Keep the founder walkthrough separate from the database tests. Run the commands in order from the repository root on Node 24 with locked dependencies installed in the root, `tunes`, its auth runtime and `explorers-earth`. The browser commands use a local Chromium install.

```sh
npm --prefix tunes run test:admin-visibility
npm --prefix tunes run test:admin-visibility-browser
npm --prefix explorers-earth run test:admin:e2e
npm --prefix tunes run test:admin-uat
```

The first command uses a fixed list of tests and passes the category flags only to its own disposable child process. Confirm that the People, Places and Games cases actually ran. A filtered run without those flags can report success with skipped files. The browser command exercises real React hooks with synthetic HTTP responses. The last two commands exercise the private dashboard. Only the final command connects the built dashboard to the disposable database. None uses a live Google account.

### Runtime behavior

Migration `0077_super_admin_visibility` adds three read-only views. The normal provisioning step grants the public service SELECT on these views. No public role needs access to the private operations schema. The migration checks active hold ownership before installing the rules. Investigate an inconsistent hold instead of editing an old migration.

| View | Public eligibility |
| --- | --- |
| `public.guest_creator_accounts` | Active, public, complete profile with presentation and handle. Check suspension, latest lifecycle and publication decisions and any active profile hold. |
| `public.guest_collections` | A public category on an eligible account and a published, unarchived, non-sample list or Guide without a hold. The reserved Places map is excluded. |
| `public.guest_recommendations` | A published, unarchived, non-sample recommendation with an eligible parent on the same account and in the same category. Exclude holds and suppressed people. A detail route must also match its specific parent. |

The public API and current dashboard inventory read the same views. The account row lock orders moderation writes and analytics. Owner editing and previously recorded events remain separate. A due date by itself never lifts a hold. Releasing one hold leaves other holds and current owner settings intact.

Legacy offset links still work. The web client compares the opaque `X-Explorers-Revision` header before combining pages. If it changes or disappears during a traversal, throw away the retained rows and restart. Clients that ignore this header can skip a surviving item when earlier rows are withdrawn. Revalidation cannot remove files already downloaded or previews cached by third parties.

### Reviewing existing restrictions

Migration `0078_super_admin_reviews` adds one private helper and extends the audited founder reader. It requires no new tables or role grants. The normal application cannot read the queue. The service exposes only the query under the records capability. No browser request can hide, renew or release content in this pilot.

Open **Due restrictions** on Today for every active deadline at or before the observation time. Open **All active** in Content for upcoming reviews too. Each active decision has its own row, even when multiple decisions concern one record. Results use the review deadline and a stable tie breaker. The count covers every match. The list shows up to 25 per page. Account and item summaries show the first three. A deleted or mismatched target remains counted and has no item link. A released page boundary stays valid. A changed deadline requires a fresh page.

The query returns account and restriction metadata. The founder must separately authorize and audit private inspection to open a hidden record. No private title, reason, ticket or reporter identity appears in queue results. See the [founder rehearsal](../superpowers/plans/2026-12-15-super-admin-uat.md#restriction-review-rehearsal).

### Walkthrough for founder review

1. Open a synthetic Business account. Check its profile, associated user, email, list links and QR destinations. Compare private inspection with the public preview in a second browser.
2. From the test fixture, hide one of two lists sharing a recommendation and a cover. Confirm the hidden URL gives no title or image. Confirm the second URL still works. Hide the remaining list and retry the old cover URL, including a cached request.
3. Return to a previously loaded profile through Back and after losing connectivity. Confirm old content is cleared on denial. On a long list, check that an unchanged refresh keeps the scroll position.
4. Edit the visibility as the owner while a test hold is active, then release it. Verify that a private list stays private. Verify a rejected analytics event creates no new count. Confirm the founder review shows the same public result.

The read-only dashboard does not expose a hold toggle. Steps involving holds run through test fixtures. No moderator should attempt to reproduce them with live records.

## Read-only queue checks on 15 December 2026

The isolated branch used Node 24.22.1, migration `0078_super_admin_reviews`, Chromium and disposable PostgreSQL 15 databases. No live founder or creator data was used.

| Check | Local result |
| --- | --- |
| Integrated | 54 checks passed across the queue, schema, roles, records, metrics and two HTTPS browser rehearsals plus fixture verification. The synthetic founder opened the held list from Today and saw the draft only during explicit inspection. Lock denied the next queue request and preserved the ordinary session. |
| Pagination and access | With 27 overlapping decisions the second page still contained both remaining records after release of the first page boundary. Renewing the boundary of a 26-record list required a refresh. Invalid authority, direct table reads and a suppressed audit insert all failed closed. |
| Database | 57 migration and runtime role checks passed. A separate 25 checks covered recovery, lock waits, public enforcement and upgrade fixtures. No new private table or additional reader grant was required. |
| Web and API | 5,628 web tests, 929 focused server tests and 20 standalone Chromium journeys passed. The local screen review loaded 59 captures at both tested widths. Web type checking passed and the server baseline retained its 137 existing diagnostics. |
| Release limits | The private bundle check and a targeted historical upgrade fixture passed. Founder acceptance, the deployed proxy and replica drill, fresh host recovery and the real Google flow remain open. Keep moderation and ownership commands unavailable. |

## Earlier public enforcement checks on 15 December 2026

This record covers the changes in `78a37ee3271f` on `codex/super-admin-visibility`, based on the read-only founder pilot at `4adf8fcd`. Test data was synthetic. The broader suites ran on the working files before checkpointing. Suites overlap, so the rows below should be read independently.

| Check | Observed result |
| --- | --- |
| Committed build | All 11 S5 tests and all three dashboard UAT scenarios passed again on the committed implementation. The rerun used `npm --prefix tunes run test:admin-db -- server/test/admin/S5.integration.test.ts server/test/uat` after building the dashboard. |
| Guest eligibility | 435 checks passed across 26 PostgreSQL suites, including all 11 S5 cases. The profile hold blocked both API families across eight categories. A second author retained access to its independently published recommendation. |
| Public browser | Seven Chromium checks passed with intercepted responses. A delayed second page was dropped. A matching 304 preserved 24 rows and scroll position. A changed revision replaced retained rows. Back, lost connectivity and focus changes rechecked access. No page errors. |
| Private dashboard | All 16 standalone Chromium journeys passed across desktop and mobile widths. An HTTPS rehearsal using the built dashboard and local PostgreSQL denied the wrong synthetic Google subject, displayed the authorized Business profile and locked across tabs. |
| Database and dashboard | The 55-test run covered the initial eight guest scenarios, schema drift, permission boundaries, private diagnostics, metrics and the built dashboard. Another 57 checks covered migrations and the public role. A separate 12 passed for recovery, pilot data, the guided walkthrough and upgrades. |
| Regression suites | 5,619 public and private web tests and 908 focused backend tests passed. The targeted deployment fixture accepted the upgrade from its historical marker. The full deployment suite was not run. |
| Build and types | Private dashboard, API and public site bundles built. Public bundle verification and web TypeScript passed. The server baseline check found no new diagnostics. The full compiler still reports 137 existing diagnostics. |

### What remains open

The synthetic Google verifier cannot establish a real Google callback or founder identity. The local checks used separate API instances against one PostgreSQL database and a separate React harness. Deployed nginx, the production replica fleet, CDN behavior, real provider sign-in and founder U01–U05 acceptance remain unverified. No real login, ownership, publication or moderation command was enabled. This is not approval to deploy.

## Local acceptance sequence

Use a separate worktree and a fresh disposable database for this suite so the running founder walkthrough keeps its original build and data. Record the commit of each run. Never reuse the walkthrough database.

* First prove an ordinary visitor can read a synthetic public profile, then impose a fixture hold without a running founder service. Check the same requests through a second reader. Include the last public parent, a second public parent, expired review dates, concurrent analytics writes and an owner edit before release.
* Verify the database role used by the public API can only read the guest projections and has no access to operator records. Check an upgrade from the workspace migration, repeat startup and detection of a changed projection.
* Run the browser checks below separately from database checks. A passing local test does not grant founder acceptance, authorize ownership changes or enable moderation commands.

## Enforcement order

1. Establish the guest baseline with every category and both API families. Compare current handles, live aliases, expired handles, direct links and QR paths separately. Record any current difference between the private diagnostic result and an anonymous response before changing behavior.
2. Derive eligibility in the database from the canonical account, category, collection, recommendation and membership rows. Read current lifecycle, suspensions, publication, archived state, sample status, catalog suppression and unreleased holds. A review deadline never lifts a hold. A recommendation needs an eligible parent for the same account and category. A query scoped to one list must require that particular parent.
3. Give the public runtime only the minimal predicate or eligible projection it needs. Pin function search paths, revoke execution from PUBLIC, qualify every relation and verify the runtime and private permission matrices. Exclude held records before joins that produce counts, sorting, pagination, maps and analytics. Keep ticket content, reasons, internal identifiers and operator permissions inaccessible to the public service. Public eligibility must work when the entire founder service and metrics workers are stopped.
4. Apply the policy to every route below and to current public inventory in metrics in the same release. Keep owner editing independent. Recheck the result at response time, including responses resumed from work shared with another request. If using a visibility revision, advance it atomically with all relevant changes and verify the revision against the authoritative database before any reuse. On a failed required check, return an unavailable response without data. Never serve an old successful response on that path.
5. Roll out enforcement to every replica, drain older readers, invalidate stale responses and verify both direct-origin and proxy behavior. Leave writes disabled during the entire rollout. Enable moderation commands only after the independent guest verification and receipt checks also pass.

## Request matrix

In this table `V` stands for `/api/explorers/v1`. Check each applicable path with a cold read, a warmed read and an old `If-None-Match` value on two independent API instances. Verify both HTTP status and actual body. The application paths below are relative to `tunes/server`.

| Request | Expected result after the relevant hold | Code to check |
| --- | --- | --- |
| `GET V/profiles/:username` | Hidden profile returns 404. No name, avatar, feed, redirects or category counts remain. A still-public profile with zero lists remains readable. A live alias may redirect only while the original destination is eligible. | `routes/explorersPublicProfileRoutes.ts`, `publicProfile/postgresPublicProfileGateway.ts`, `publicProfile/handleRedirect.ts` |
| `GET V/profiles/:username/recommendations/:category` and `GET V/profiles/:username/recommendations/:category/:slug` | Remove the held list or Guide before pagination. Direct hidden detail returns 404. Exclude held children, counts and associated cover URLs, pins, stops and links. Test visible cards linking to hidden lists and hidden cards linking to visible lists. | `publicProfile/publicProfileService.ts`, the eight category projections, `publicListLinkProjection.ts` and `publicTaxonomyProjection.ts` |
| `GET V/profiles/:username/recommendations/movies/genres/:genreSlug` and `GET V/profiles/:username/recommendations/people/sectors/:sectorSlug` | No held records in taxonomy membership, counts or pages. Existing catalog suppression still takes precedence. | `publicProfile/publicMoviesProjection.ts`, `publicProfile/publicPeopleProjection.ts` |
| `GET V/public/profiles/:username/collections/:category` and `GET V/public/profiles/:username/collections/:category/:slug/recommendations` | Match the other API's eligible lists and recommendations. An obsolete cursor restarts without exposing a stale page. | `routes/explorersPublicContentRoutes.ts`, `application/publicContent.ts`, `repositories/explorersRecommendationRepository.ts` |
| `GET V/public/profiles/:username/collections/:category/:slug/recommendations/:id` | Return 404 on a hidden parent even when the same recommendation is valid in another parent. A recommendation hold blocks both. | `application/publicContent.ts`, `repositories/explorersRecommendationRepository.ts` |
| `GET V/public/recommendations/search` | No hits, names, thumbnails, counts or pagination hints attributable to hidden items. Test exact entity filters and broad searches. Distinguish the authenticated creator search path. | `application/searchQuery.ts`, `repositories/placeCatalogRepository.ts` |
| `GET V/media/:id/content` and `HEAD V/media/:id/content` | A hidden last public attachment returns 404, including range requests and matching ETags. One independently eligible attachment still permits anonymous access. Check profile, background, feed, cover, Guide and recommendation media. | `routes/explorersMediaRoutes.ts`, `repositories/mediaRepository.ts` |
| `GET V/share-page` with `x-explorers-path`, plus the actual browser URL through nginx | A hidden destination yields safe generic metadata. Check both a list map ending in `/map` and legacy `/placesmap` paths by title and slug. Check HTML and Open Graph title, description, canonical URL and image. Test both the current and old handle. The alias shell and share metadata have different routing rules. | `routes/explorersSharePageRoutes.ts`, `deploy/nginx/explorers.conf` |
| `GET /sitemap.xml` and `GET /api/explorers-sitemap.xml` | Exclude hidden profiles and their categories immediately on both instances. The API no longer retains a one-hour sitemap. Verify no proxy adds freshness to the no-store response. | `routes/explorersSeoRoutes.ts` |
| `POST /api/explorers/analytics/events` | New consented events for a hidden target return 404 without incrementing counts. Serialize the eligibility check with ingestion. Preserve historical aggregates and duplicate receipts. | `routes/explorersAnalyticsRoutes.ts`, `repositories/explorersAnalyticsEventRepository.ts` |

Run category cases for Places, Guides, Movies, Books, Games, Apps, Products and People. Check the Places count, ordered pins, fingerprint and continuation in `application/placePinsRead.ts`. Test a hold committed after page one and during the page-two query. The old cursor must restart safely with no old pin or row. Preserve the existing 409 restart semantics where supported.

## Independent proof and rollback

* Seed two authors sharing an entity, two parent lists for one recommendation, one shared attachment, an old printed link and a public profile without lists. Exercise list-only, recommendation-only, profile-wide and overlapping restrictions. A second author's entry survives. Archive or unpublish as the owner during the hold. Releasing the selected hold must leave every other restriction and the owner's current publication choice intact.
* In the browser, warm each page, prefetch another, delay a response, apply a hold and then release the delayed response. Test page navigation, Back, returning focus, lost connectivity and a failed eligibility query. Reject stale results in `publicProfileGatewayClient.ts`, `usePublicRecommendationCategory.ts` and `usePublicPagedResource.ts` under `explorers-earth/src/features/PublicHome/api`. Downloaded bytes and third-party previews cannot be recalled.
* Repeat the matrix with the founder UI and service stopped. Check ordinary sign-in, owner edits and public reads of unrelated records. Compare the current public inventory with the diagnostic results. For every row record the fixture name, build, migration, UTC time, replica, request form, expected and observed result, redacted response evidence and reviewer. Keep credentials, private messages and personal data out of the record.
* On any disagreement disable new commands, retain active restrictions and keep the investigation open. Quarantine readers that cannot enforce active holds. Revert only to a build that can enforce all existing restrictions. Preserve audit receipts and retry the independent guest check without repeating the original command.
