# Guide and Trip implementation checkpoint

**Worktree:** `guide-trip-implementation`  
**Branch:** `codex/guide-trip-public-implementation`  
**Baseline:** `2052519eeeac92e0caa00aa8fb7b9481666fdd1b`  
**Scope:** Local implementation only; no merge, push, deployment, or production database changes.

## Implemented candidate slices

- Added persisted Guide estimate consent and public section settings; new Guide defaults keep estimate private.
- Added persisted Trip Transport, Stay, and Tips visibility settings and owner section controls. Trip budgets remain organizer-only in owner reads and are removed from public Trip projections.
- Added Guide public projection changes for estimate consent and section visibility, and removed per-stop/itemized budget output from the public Guide reader.
- Added Trip reader Journey/day navigation, theme-token no-image cover with dates, provider-backed shared Place viewer, and visible-content Transport/Stay/Tips tabs filtered by selected day.- Added one shared Guides/Trips dashboard action row with category visibility, New Guide and Create Trip on both listing tabs. Guides keeps its existing creation dialog; Trips opens it through the same route.
- Added a Guide cover image action that reads the latest revision, uploads through the existing media ownership path and attaches with the existing revisioned command.
- New Guide destination supports the existing Google place search, selected provider identity and coordinates, pasted bounded coordinates, and the existing manual text fallback.
- Pasted coordinates are parsed locally and bypass Google text search. Existing Guide creation persists manual or selected place metadata through the current Guide writer contract.\n- Trip create and reschedule now use IANA timezone choices; new Trip creation defaults to the browser timezone, while a current legacy timezone remains selectable.\n- Reviewed the date-only cutoff path against the access contract: date-only Trips have no participation target; an explicit local start resolves to an instant used as the database cutoff. Existing `tripCutoff.integration.test.ts` checks Asia/Makassar midnight resolution and closed actions after the cutoff. This suite still needs a fresh Docker run in this candidate.
- Added post-Google Trip participation resume for Join/Request with revision and eligibility recheck followed by an explicit confirmation; it does not auto-submit.
- Existing profile settings, themes, and the shared Places overlay remain in use.

## Verification evidence

- Client relevant groups: `npm.cmd --prefix explorers-earth run test:unit -- src/features/Guides src/features/PublicHome src/features/Participation src/features/Saved` — **108 files, 982 tests passed**.
- Focused Trip public reader: `npm.cmd --prefix explorers-earth run test:unit -- src/features/Guides/__tests__/PublicTrip.test.tsx` — **5 tests passed**.
- Client TypeScript: `node explorers-earth/node_modules/typescript/bin/tsc -p explorers-earth/tsconfig.app.json --noEmit --pretty false` — **passed** after the final Trip section edit.
- Trip timezone, reader and PlanDetails focused suites — **3 files, 14 tests passed** after the timezone update.- Dashboard action row, Guide editor cover, timezone and Trip reader focused suites — **4 files, 13 tests passed** after the dashboard changes.
- Trip URL restoration, Google reauthorization and participation suites — **3 files, 18 tests passed**.
- New Guide destination, coordinate parser and Plan SmartAdd focused suites — **3 files, 21 tests passed**.
- Combined dashboard, creation, coordinate, editor, archive and Trip reader regression — **8 files, 44 tests passed** after the latest Guide destination work.
- Client TypeScript check passed after the dashboard and Guide cover changes; whitespace check passed with CRLF-aware Git whitespace handling for the repository CategoryPage file.\n- Client TypeScript check and whitespace check passed after the timezone update.\n- `git diff --check` — **passed**.
- Prior disposable PostgreSQL run covered Trip budget privacy and visibility; two cases passed. Broader SQL verification remains blocked by Docker Desktop daemon pipe access in this environment.


The next Guide authoring dependency review found no typed Experience item in the Guide v3 day-item contract; adding one safely requires coordinated shared schema, projection, link access and command work. The smaller existing destination search and coordinate pathways were completed first. Typed Experience authoring remains open.

Trip lifecycle audit found server commands only for schedule updates, participation settings and confirmed cancellation. The database-backed cancellation command checks owner, Trip revision and access revision, revokes pending participant invitations, preserves cancelled participation history and queues notifications. No server command exists for end early, archive or restore, so no client-only version was added.

The Trip reader now stores selected day and visible section in validated URL query state. Google return keeps this query, and the existing explicit confirmation flow still rechecks participation status/revision before any write.

## Latest checkpoint: originating Trips in Guide editor

- Added migration `0103_trip_source_list_projection.sql`, replacing the existing owner-only `phase1_list_trips` projection while retaining `phase1_trip_principal`, the 50-row bound, and runtime-only execute grant. It exposes only `sourceGuideId` and a boolean cancellation marker in addition to existing list fields.
- Added a Trips tab to Guide editor. It reads the existing authenticated owner `/trips` endpoint, filters by the current Guide ID, and links to the existing owner Trip route. It reports planned/cancelled state and date range.
- Focused GuideEditorPage UI suite: **6 tests passed**.
- Migration contract suite: **17 tests passed**, including ordered-chain and projection/auth assertions.
- Client `npx tsc -b --pretty false`: **passed**.
- `git diff --check`: **passed**.
- `npm --prefix tunes run test:phase1:sql -- server/test/phase1/trips.integration.test.ts`: blocked before fixture execution because read-only Docker image attestation failed with permission denied on `npipe:////./pipe/dockerDesktopLinuxEngine`. This migration still requires disposable PostgreSQL verification before release.

## Latest SQL correction and verification

- Rebased the `phase1_update_trip` definition in migration 0102 on the 0096 implementation. Preserved active participation detection, explicit schedule confirmation, access revision check, commitment revision bump, pending invite expiry, and participant notifications. Added public section validation and persistence without changing those schedule semantics.
- Public Guide projection now strips nested per-stop budget keys after normalization. The publication fixture uses non-null private cost values and asserts that public JSON contains neither those keys nor values; the independently consented Guide estimate remains covered separately.
- Added an integration assertion that an owner Trip list returns source Guide ID and cancellation state, and that another owner sees no Trip rows.
- Disposable PostgreSQL command (escalated Docker access): `npm.cmd run test:phase1:sql -- server/test/phase1/trips.integration.test.ts server/test/phase1/tripCopy.integration.test.ts server/test/phase1/trip-public-sections.integration.test.ts server/test/phase1/guidePublication.integration.test.ts` — **4 files, 14 tests passed; fixture cleaned**.
- Migration contract test — **17 passed**. Guide editor UI test — **6 passed**. `git diff --check` — **passed**.

## Latest shared-reader slice

- Public Trip mapped manual stops now open an accessible detail panel with their available name, tips, and coordinates. The panel opens the existing map search URL and does not fabricate or send a provider place ID. Provider-backed stops continue using the existing GooglePlaceModal.
- `PublicTrip.test.tsx` — **6 tests passed**, including manual mapped detail open/close and provider ID isolation.
- Client TypeScript build `npx tsc -b --pretty false` — **passed** after the reader edit. `git diff --check` — **passed**.

## Browser qualification and Trip workspace follow-up

- Fixed registered Trip and host Phase 1 journey interactions to use `selectOption` for the Time zone `<select>` instead of `.fill()`.
- Added an owner-only Trip title editor using the existing revisioned Trip PATCH. It resends the current schedule with a title change and reloads the authoritative owner Trip plan after save.
- T08 now verifies title persistence across reload and that the resolved departure instant is unchanged by renaming.
- Focused disposable browser runs passed and cleaned their fixtures: T02, T03, T04, T05, T06, T07, T08, T09. T01 passed in the parent session. Each individual case used the repository-owned PostgreSQL 15 + loopback browser harness.
- T08 required two iterations: the first exposed ambiguous duplicate controls and the second exposed a selector mismatch. The final `.last()` title textbox path passed.
- Historical inventory audit (before G04 registration): 80 of 106 IDs were registered and G04 was missing. G04 was subsequently registered, and the later full M5 receipt passed G04 plus T01–T09. The wider browser/device inventory remains incomplete.
- Full inventory and manual candidate UAT are still open. Other existing registered cases beyond T01–T09 and T02–T04 are not covered by these focused runs.

## Latest Trip workspace and mapped-stop return slice

- Owner Trip workspace now has query-backed Trip, Plan, Share, Manage and Guests tabs. Each uses the existing owner-gated workspace data and authorized Share/Manage/participant-roster controls. Map is intentionally absent from the owner tab strip because there is not yet a full owner map surface; public readers have a separate mapped-stop map panel.
- Tabbed owner journeys: T09 passed against the new tabs; T08 passed after the title edit and schedule preservation checks. T06 and T07 explicitly select Plan after reload/default-route transitions. T07 passed after Map pagination and View in Plan were added, and was later included in the full M5 pass. It verifies first-page reload and source-independent 25-day edits after selecting Plan.
- Public Trip now opens a real Google map for mapped stops in the selected day using the existing `@vis.gl/react-google-maps` provider and browser key. Camera bounds fit all selected-day coordinates; each stop has a stable day/item marker key so repeated coordinates remain independently selectable. The mapped-stop list remains below the map as an unavailable-map fallback. Both pin and list “View details” actions close the map, select the stop's day and open the existing Place viewer.
- `PublicTrip.test.tsx`: **8 tests passed**, including the shared map pin handoff and list return path. Client `tsc -b --pretty false`: **passed**. `git diff --check`: **passed**.
- Remaining public reader map UAT includes actual Google API rendering/key behavior, full-screen/map sizing on device, repeated/overlapping marker interaction in the live renderer, back/forward and scroll restoration, keyboard Escape/focus return, map failure/rotation and public reader visual parity. T06 and T07 post-tab E2E passed in parent disposable fixtures; T07 also exercised owner Map selection and return to Plan.
- Owner Trip workspace now includes the reviewed Map tab, restricted to existing `canManage` Trip access. It uses the same provider and authorized owner plan coordinates, fits those coordinates, distinguishes repeated visits by day plus local ID, and shows a mapped-stop fallback list. It pages through the same revisioned Trip continuation to include all 60 days. “View in Plan” switches the query tab, opens the relevant itinerary details and scrolls to that exact entry. `TripOwnerMap.test.tsx` covers repeated visits, exact return targeting and continuation. Focused map and reader suites: **2 files, 10 tests passed**; client typecheck and `git diff --check` passed. Parent reran T07 after adding Map and View in Plan assertions: **passed (8.3s), fixture cleaned**; the subsequent continuation button was unit-tested but has not been browser-rerun yet.
- Typed Guide Experience audit: shared v3 blocks, `guide_entry_refs`, plan writer and public visibility projection already exist. `storeSection` verifies hosted Experience availability with `readHosted`, replaces client-supplied titles with the authoritative title and records the reference binding. Public Guide projection requires the reference target to remain independently public; existing Guide editor deliberately marks v3 plans read-only because its older day/item commands only accept v2. Added and ran a disposable SQL regression for typed hosted Experience authoring, authoritative title, public rendering and hiding after target access revocation while retaining the owner's reference. Full client authoring UX remains a distinct gap because activating edit mode for v3 requires routing all day/item writes through the revisioned plan writer, not selectively enabling legacy commands.
- Typed Experience SQL verification: `npm.cmd run test:phase1:sql -- server/test/phase1/guidePublication.integration.test.ts server/test/phase1/planWriter.integration.test.ts` — **2 files, 14 tests passed; fixture cleaned**. The first two attempts exposed test setup issues (missing `get` destructuring, then use of a nonexistent audience route for the hosted target); the final regression uses the disposable database to revoke `resource_access` directly, matching the neighboring projection test pattern.

## Remaining work mapped to reviewed Tasks 0–6

- **Task 0 (authority/baseline):** Candidate changes are isolated and receipts are here. Final cross-file review and migration rollback/restore receipt remain.
- **Task 1 (privacy/contracts):** Trip estimate privacy, section visibility and Guide estimate opt-in have focused and SQL evidence. Full role matrix, stale cache/CDN/profile/SEO/QR parity and broader media visibility suite qualification remain.
- **Task 2 (Guide dashboard):** Common Guides/Trips actions, Guide creation/search/coordinates, cover, sections, related lists, originating Trips tab, and Guide archive/delete/restore are implemented. Archive/delete run through the normal Guide Manage tab and its existing owner revisioned collection commands; restore uses the archived category view and the existing revisioned restore command. Mocked confirmation/cancel and archived-list UI tests pass. Full tab/theme/mobile journeys, final mapped-stop enforcement across every edit path, typed Experience editing, and complete registered dashboard qualification remain.
- **Task 3 (Trip workspace/lifecycle):** Create/copy, title and schedule editing, section visibility, day editing, Share/Guests/Manage, confirmed cancellation, and the distinct revisioned End early command are implemented. Owner tabs include Trip, Plan, Map, Share, Manage and Guests; T05–T09 passed against tab changes, including reload and map-return checks. Archive/restore/delete remain unimplemented: archive needs a recorded outcome and a policy for invitations/access and history. Full role/cutoff/concurrency and invited-account browser journeys remain.
- **Task 4 (readers):** Public Trip day/section URL state, mapped-stop details, provider-backed map and nested viewer focus return are implemented. Public map live-provider/device sizing, back/forward and scroll behavior, browser project matrix, Guide/Trip visual and cross-role projection parity, and remaining registered browser UAT remain.
- **Task 5 (auth/participation):** Trip OAuth return rechecks and explicit confirmation are implemented and unit-covered; public Trip request status now refreshes and links to the exact Timeline target. Invitation preview failure for the wrong account and no-decision-before-confirmation have client coverage. OAuth provider cancellation and live account-switch, race/cutoff, and registered auth/privacy/participation browser journeys remain.
- **Task 6 (verification/rollout):** SQL batches, publicPlan, migration contract, relevant unit suites, client typecheck, T01–T09, G04 and full M5 have evidence. The wider inventory still has unregistered scenarios; browser project matrix and manual/device UAT remain open. No deployment/rollout/production work was performed.
## Remaining acceptance work

This is a checkpoint, not plan completion. Dashboard and lifecycle work remains substantial: complete Guide/Trip tabs and management actions, shared normalized reader shell and map-state behavior, invitation/access lifecycle, full cross-role projection oracle and SQL suites, browser journeys and device UAT. The plan's complete E2E inventory, release qualification, rollback/migration recovery receipt, and manual candidate evidence have not been run. `npm.cmd --prefix tunes run check` also reports pre-existing repository-wide TypeScript issues, including an untouched `server/routes/trips.ts` offset type mismatch.

## Local environment

The current client dependencies were copied into this isolated checkout from a sibling checkout only after verifying identical `explorers-earth/package-lock.json` SHA256. An offline install was unavailable because required packages were not cached. The sibling checkout was not modified.

## Verified follow-up receipts

- Guide v3 authoring/settings SQL checkpoint: `npm.cmd run test:phase1:sql -- server/test/phase1/planWriter.integration.test.ts server/test/phase1/guidePublication.integration.test.ts server/test/phase1/publicPlan.integration.test.ts` — **3 files, 22 tests passed**, disposable PostgreSQL fixture cleaned. This supersedes the pending SQL note below.
- Owner Map T07 after pagination: **passed in 8.8 seconds** against the disposable browser fixture; fixture cleaned. This supersedes the pending T07 note above.
- Registered G04 inventory journey: added a faithful owner-only Guide removal/recovery flow and registered it in `explorers-earth/e2e/phase1/inventory.json`. It tests cancellation of permanent deletion, link detach/undo/final detach while retaining the linked collection, note removal/undo/final removal, day delete/undo/final delete with stable IDs, and archive/restore of the same Guide. `npm.cmd run test:phase1:e2e -- --case G04` — **passed (10.6 seconds)**; disposable PostgreSQL/browser fixture cleaned. G04 is no longer an unregistered M5 case.
- Full M5 stage: `npm.cmd run test:phase1:e2e -- --stage M5` — **10 of 10 passed** (G04 and T01–T09; Chromium, 1.5 minutes); disposable PostgreSQL/browser fixture cleaned. The M5 inventory is now registered and qualified for these Chromium cases.
- Additional client regressions: Guide editor/dashboard/map group — **5 files, 29 tests passed**; Guide settings/creation group — **3 files, 25 tests passed**. `npx.cmd tsc -b --pretty false` exited without diagnostics. `git diff --check` passed.
- `git diff --check` passed after the G04 additions. The old inventory count and “G04 blocks M5” statements above are historical snapshots; the remaining full inventory and browser matrix are still incomplete.

## Trip cancellation lifecycle follow-up

- Contract audit confirmed the existing Trip cancellation command in migration 0096 is the supported lifecycle operation. It requires owner authority and current Trip/access revisions, cancels requested and confirmed participation, revokes pending invitations, queues cancellation notices, and retains Trip/roster history. Trip archive/restore, end-early and delete have no Trip-specific persisted lifecycle state or command; collection archive is not a safe substitute while commitments and Timeline history exist.
- Added `trip-cancellation.integration.test.ts`: an owner-only authorization check, stale Trip revision rejection, two requested participants transitioning to cancelled, Timeline retention, one canonical cancellation event with four bell/email deliveries, and cancelled owner-list metadata. Disposable SQL run passed: **1 file, 1 test**, fixture cleaned.
- Extended registered T09 to verify cancellation warning, “Keep trip” with no state change, owner confirmation, public cancelled state, and preservation of an independent hosted Experience attendance. Focused disposable browser run passed (**15.4 seconds**), fixture cleaned. `git diff --check` passed.
- Historical lifecycle note: archive/restore remains unimplemented pending the recorded-outcome prerequisite described below. End early was subsequently implemented with preserved confirmed status, distinct Timeline flag and event, `starts_at <= database clock` eligibility, and idempotent command replay.
- Guide public entry return: added a Google callback regression showing `/recommendations/guides/trips?source=<Guide ID>` resumes to the same Trips source and does not create a Trip on callback. Participation/auth focused client suite: **2 files, 13 tests passed**.
- Extended T05 through the real Trip page and disposable API: resumed to the public Guide source after callback, asserted zero Trip POSTs before explicit confirmation, then created and read back the private source-based Trip copy. Updated T05 passed in Chromium (**13.7 seconds**), fixture cleaned. This supplements the callback unit regression with an end-to-end creation path.

## End Trip early slice

- Added a separate owner-only, idempotent `trip.end_early` command and migration state `trips.ended_early_at`. The database checks both revisions and requires the scheduled departure instant to have passed. It closes admissions and revokes pending invitation tokens while leaving participation rows and their confirmed state intact; it queues a distinct bell/email event for participants. Trip summary/list and authorized owner and participant Timeline projections expose the ended-early flag. Public itinerary remains readable and participation UI is hidden.
- Owner Manage exposes a confirmation after departure, with the retained-confirmation/history and guest-notice behavior explained. Owner, public reader and Guide-origin Trip list show the ended-early state. Trips already ended early reject schedule/title/visibility mutations through a database guard.
- Historical initial status: the first SQL fixture attempts preceded Docker recovery and could not start; later fixture receipts below supersede that blocker.
- PublicTrip UI regression passed: **1 file, 9 tests**, including the new ended-early public status. The Timeline UI suite passed **5/5**, retaining confirmed attendee status while adding its ended-early note. `git diff --check` passed. Tunes `npm run check` remains nonzero on existing repository-wide errors; client `npx.cmd tsc -b --pretty false` passed.
- No merge, push, deployment, or production database change was performed.

### End Trip early verification update

- Registered `0104_trip_end_early` in the canonical and deployable migration chains. Added the bounded security-definer Timeline projection so runtime access does not require direct Trip table reads. Added a dedicated `ended_early` bell/email event and dispatch authorization for still-requested or confirmed participants while admissions are paused; the NotificationBell now labels this lifecycle event directly.
- Focused disposable SQL: `trip-end-early.integration.test.ts` **1/1 passed**. It exercises owner-only access, stale revisions, replay, database-clock eligibility, retained confirmation, public projection, owner Timeline, closed admissions, and both bell/email deliveries. Existing Trip integration suite: **4/4 passed**, fixture cleaned.
- Migration contract test: **18/18 passed**. T09 Chromium rerun with the End early Manage journey: **passed (15.7s)**, disposable fixture cleaned. `PublicTrip.test.tsx`: **9/9 passed**. `git diff --check`: passed.
- Previous note that SQL and T09 were pending is superseded by these receipts. Device UAT and broader release qualification remain open.
- Added a delivery-worker assertion after the first SQL receipt: the dedicated End early email is authorized and reaches `delivered` for a still-confirmed guest. The final `trip-end-early.integration.test.ts` run passed **1/1** with disposable fixture cleanup.
- Full registered M5 rerun after the migration and T09 updates: **10/10 passed** (G04 and T01–T09, Chromium; 1.6 minutes), disposable fixture cleaned. Client `npx.cmd tsc -b --pretty false` and repository `git diff --check` passed.
- Trip archive/restore is not implemented. The reviewed access contract requires resolving active commitments before an owner-only transition removes guest access, and the latest instruction requires a recorded outcome before archiving confirmed history. Trips currently persist cancellation and ended-early state, but no completed/occurred outcome. Reusing collection archive would hide the Trip and participant Timeline without that outcome, so no Trip archive mutation was added. Product choices needed: allowed outcome values and when/by whom they are recorded; how pending requests and invitation tokens are handled at archive; and whether restore preserves the prior audience while keeping revoked links/invitations revoked.
- The independent participant Timeline gap is resolved: the disposable SQL regression verifies that owners and their own confirmed participant see `endedEarly: true` while the participant remains `confirmed`; guest email delivery is also verified. This receipt supersedes the earlier owner-only Timeline description above.

## Follow-up: Guide v3 authoring and settings

- The v3 owner editor now routes section, day, item, visibility and estimate-consent mutations through the revisioned Guide plan writer; v2 remains on the legacy command path. The Experience picker uses the authenticated `intent=recommend` catalog only for v3 Guides. The writer revalidates the target and replaces submitted titles with authoritative titles. Typed references can be moved, reordered and removed. Budget rows move with their item; cross-day moves are blocked when they would break a transport segment reference.
- The revisioned writer accepts Guide detail changes and rejects a full section-set replacement mixed with other changes. Section copy bindings require matching local ID, target ID and kind. Focused client regression suite: **3 files, 26 tests passed**. Filtered client TypeScript output contained no errors in the edited editor/API files. `git diff --check` passed. The Tunes repository-wide check still exits nonzero on existing errors; filtered output contained no errors in the changed plan-writer files.
- Historical checkpoint: the Guide v3 SQL integration case had not yet run and owner Map T07 was pending when this entry was first recorded. Both blockers were resolved by the later 22-test Guide writer/publication batch and the passing post-pagination T07 receipt; the v3 SQL batch was rerun as part of the later full implementation verification.
- Remaining full-plan gates: broader inventory registrations beyond the M5 set, browser project/device UAT, the Trip archive outcome decisions above, migration rollback/restore evidence and release qualification. G04 is registered and full M5 passed. Guide v3 authoring/settings and End early have server contracts and verified fixtures. No merge, push, deployment or production database change was performed.







## Public Trip stop-card and focus-return parity

- Eligible public Trip Place stops now open the shared Place viewer from the full stop card, including its time, tips and title. Non-place stops keep their existing presentation and do not gain a fabricated detail action.
- Closing the Place viewer restores keyboard focus to the initiating stop. The same stable day/item key is used when opening from the public map pin or mapped-stop list, so the selected-day context and return target stay aligned.
- `PublicTrip.test.tsx`: **1 file, 10 tests passed**, including whole-card activation and focus return from direct and map entry points.
- T09 Chromium browser journey was extended to add a mapped stop, open its shared Place viewer from the public Trip route and verify focus returns to that stop after closing. `npm.cmd run test:phase1:e2e -- --case T09` — **1 passed (20.0 seconds), disposable PostgreSQL/browser fixture cleaned**.
- Client `npx.cmd tsc -b --pretty false` exited without diagnostics; `git diff --check` passed.
- Archive/restore remains untouched pending the recorded-outcome and audience/invitation policy decisions above. Broader browser inventory, device UAT and release qualification remain open.

## Public Trip cover and day navigation parity

- The public Trip cover now shows a public profile link for its credited host, styled with the existing dashboard/category theme variables. The existing Guide source credit remains on the itinerary with its original public Guide destination.
- Selected-day navigation continues to use the existing `day` query parameter and returns to Overview without changing unrelated URL state. Existing participation actions and authorization remain in their existing components.
- `PublicTrip.test.tsx`: **1 file, 11 tests passed**, including host attribution and Guide source credit links. Client TypeScript build completed without diagnostics; `git diff --check` passed.
- T09 Chromium journey verified the host profile link, selected-day URL state and return to Overview alongside the public Place-card open/close path: **1 passed (19.4 seconds), disposable fixture cleaned**.
- Archive/restore product choices, broader registered browser matrix, real-device UAT, migration rollback evidence and release qualification remain open.

## Public Guide and Trip navigation parity

- Public Guide icon navigation is now a row of semantic buttons with explicit `aria-pressed` state and visible keyboard focus. Its centered horizontal overflow layout and category theme variables remain in use. The Guide day strip has a named navigation landmark and explicit Overview/day selection state; selection continues to update only the existing `day` URL parameter while preserving unrelated query state.
- Public Trip section navigation now uses the same Journey, Transport, Stay and Tips icons as the Guide reader, with centered responsive horizontal overflow. Existing public section visibility still controls which sections render, and Journey/section/day selections remain explicit and URL-backed.
- Focused Guide and Trip client tests: **2 files, 15 tests passed**. Client typecheck completed without diagnostics; `git diff --check` passed.
- Chromium checks passed against clean disposable fixtures: T05 verified Guide icon/day selection and Overview URL reset (**17.2 seconds**); T09 verified public Trip selected-day navigation together with host credit and mapped Place return (**20.1 seconds**).
- Existing Guide source attribution, section visibility, theme portal, public access behavior and participation actions remain unchanged. Broader browser/device UAT and the recorded Trip archive decisions remain open.

## Public Trip map and nested Place dialog accessibility

- The Trip map and manual Place overlay now use the shared `DialogPanel` behavior for initial focus, Tab containment, Escape dismissal and opener focus restoration. The provider-backed Place viewer continues to use its existing DialogPanel implementation; its close handler restores focus to the exact originating day/item stop, including when entered from the mapped-stop list.
- `PublicTrip.test.tsx`: **1 file, 13 tests passed**, including Escape and focus restoration for the Trip map and manual Place detail. Client typecheck completed without diagnostics; `git diff --check` passed.
- T09 Chromium public reader path passed (**19.8 seconds**, clean disposable fixture): Escape closes the map and restores its opener; selecting a map stop opens the shared Place viewer; Escape closes it and focuses the exact originating stop card.
- Full Guide map remains on its existing full-screen portal and URL-backed selected day/entry state. Device-specific map sizing and live Google renderer checks remain UAT gates. Trip archive/restore decisions remain open as recorded above.

## Public Guide map Place viewer and repeated visits

- Initial browser runs exposed a reader projection mismatch: the public API returned two coordinate-backed visits, but the public Guide client rejected them because private per-stop budget fields were omitted from otherwise valid canonical Place JSON. The public conversion boundary now normalizes only absent private cost keys to null before strict validation, then lets the display view model omit those keys again. Explicit partial or invalid cost pairs and all unrelated invalid fields remain rejected.
- GuideMapView map-pin activation opens the existing shared GooglePlaceModal. DialogPanel handles Escape and restores focus to the exact pin. Closing details retains the selected day/visit in the Guide URL while clearing the info window. Unit coverage uses the same provider Place in two different day visits and verifies the second visit (`day-2`, `return-visit`).
- Focused public Guide projection and map suites: **2 files, 26 tests passed**. Client typecheck completed without diagnostics; `git diff --check` passed.
- The UAT-001 seed projection assertion confirmed both coordinate pairs, including longitude zero. The full registered Chromium journey passed with pin order and day filtering, Place viewer open/close on Escape, selected-visit persistence after reload and the map unavailable/retry path: **1 passed (7.6 seconds), disposable fixture cleaned**. This supersedes the earlier “Guide map browser gate” note.
- Public Trip map Escape and nested Place focus return remain verified by the passing T09 fixture. Trip archive/restore decisions and device map UAT remain open.

## Guide full-screen map continuity

- Added an explicit Exit fullscreen map control. Moving between the embedded and body-portal map keeps its selected day and visit, and focus returns to the corresponding fullscreen toggle. Leaving Map View still uses the existing List View action.
- Focused Guide map portal and visit suites: **2 files, 7 tests passed**. Client typecheck completed without diagnostics; `git diff --check` passed.
- Registered UAT-001 rerun verified the selected Day 2 stop and selected pin survive entering and exiting full-screen, then survive returning to the list/reopening map and the map-unavailable/retry flow: **1 passed (7.9 seconds), disposable fixture cleaned**.
- Guide/Trip cover continues to show the credited public handle from the authorized public Trip summary; avatar artwork is not projected for Trip hosts and was not inferred from invitation/team state. Broader device visual UAT and pending Trip archive decisions remain.

## Shared public Guide and Trip cover byline

- Added `PublicJourneyHost`, a shared cover byline that links to the already authorized public handle supplied by each reader. Public Guide now identifies its route owner on the cover; Public Trip uses the same presentation. Guide source credit remains distinct and keeps its existing source Guide destination. No avatar or new identity/media projection was added.
- Focused reader tests: `PublicGuideDetailPage.photos.test.tsx` and `PublicTrip.test.tsx`, **2 files, 18 tests passed**. Coverage verifies the Guide owner link and source credit, plus Trip host link and credited source. Client typecheck completed without diagnostics; `git diff --check` passed.
- Chromium T05 passed (**16.5 seconds**, fixture cleaned) with a new public Guide host link assertion. T09 passed (**17.7 seconds**, fixture cleaned) through its public Trip cover assertion. The first T09 attempt timed out before public navigation while opening a separate owner Trip page; a rerun passed without source changes.
- Host profile avatar authorization was not expanded because the cover parity was completed from the existing public handles. Broader responsive device UAT and the previously recorded archive/restore product choices remain open.

## Trip participation action in the public cover

- Moved the existing server-authorized `ParticipationPanel` into the Trip cover so the eligible Join/Request action and current participation status share the cover with the host and dates. The existing `openForParticipation`, view-only mode, cancellation and ended-early guards remain in place; sign-in return context still uses the current Trip route and revision.
- Focused Trip reader and ParticipationPanel suites: **2 files, 25 tests passed**. New cases verify an eligible Join action is inside the cover with the current return URL, view-only mode emits no join/request action, and cancelled/ended Trips do not mount the panel. Client typecheck completed without diagnostics; `git diff --check` passed.
- T09 Chromium passed (**17.4 seconds**, fixture cleaned) with an explicit assertion that the active Participation region is a descendant of the Trip cover. The journey also confirmed Join, retained the confirmed state, and verified cancellation hides further participation while preserving its status.
- The Guide cover continues to expose its existing Save and eligible Create Trip actions. Broader responsive device UAT, missing browser matrix registrations, and the previously recorded archive/restore product choices remain open.

## Guide Journey transport disclosure and visit identity

- Public Guide projections now include the explicit `publicSections` disclosure policy. Journey receives that policy and suppresses both saved and coordinate-inferred transport connectors when Transport is hidden. The existing Transport tab remains absent when the projection strips its segments.
- Journey segments now normalize the revisioned writer's `fromLocalId`/`toLocalId` shape and match connector endpoints against visit local IDs. Repeat visits to the same provider remain distinct. Ordered v3 Guide visits also render connectors only between consecutive visible place visits.
- Client regressions cover repeated-provider visits keyed by local ID, inferred connector suppression while hidden, v3 connector rendering, and public reader propagation of `publicSections.transport=false`: **4 files, 17 tests passed**. Client typecheck completed without diagnostics; `git diff --check` passed.
- Guide publication SQL suite passed: **1 file, 5 tests**, including a non-null stored segment retained in the public projection when enabled and omitted when Transport is hidden, with the disclosure flag returned. Disposable fixture cleaned.
- Chromium T05 passed (**17.4 seconds**, fixture cleaned) with two connected Guide visits and Transport hidden; the public Guide shows no Transport tab or inferred distance/time connector, while Guide-to-Trip copy and OAuth return assertions retain the two stops.
- Broader Firefox/WebKit/touch and physical-device UAT remain open, as do the previously recorded archive/restore product choices.

## Trip Journey transport connectors and cross-role projection

- Added an inline Trip Journey connector between consecutive public place visits when the authoritative public Transport setting is enabled and a saved segment joins those exact local IDs. Repeated visits with the same provider remain distinct; mismatched/nonconsecutive IDs do not draw a connector. The existing server projection filters hidden or unauthorized endpoints, and the reader also suppresses connectors when `publicSections.transport` is false.
- `PublicTrip.test.tsx`: **1 file, 18 tests passed**, including visible same-provider repeat visits, hidden Transport, and mismatched visit IDs. Client typecheck completed without diagnostics; `git diff --check` passed.
- Disposable PostgreSQL: Trip public-section plus cross-role public-plan suites **2 files, 7 tests passed**. A public Trip retains its exact connector and repeated visit IDs while visible; after Transport is disabled, the same visits remain but the segment is absent. Fixture cleaned.
- T09 Chromium public Trip journey passed (**19.1 seconds**, fixture cleaned) after the reader change, including the owner/invited-editor lifecycle path, public reader, participation confirmation, and cancellation. The trip fixture does not contain a saved transport segment, so actual connector rendering is covered by the focused client test and the SQL projection test.
- Existing Guide hidden-Transport T05 receipt remains passing (**17.4 seconds**, fixture cleaned). Broader cross-browser/mobile UAT and the recorded Trip archive/restore decisions remain open.

## Trip budget disclosure across supported audiences

- Traced actual read contracts before adding coverage: public Trip plans use `phase1_public_trip_plan`, which removes budget objects; invited/confirmed participants use participation and target-summary routes, while full `/trips/:id/plan` reads are owner/editor scoped; link visitors use the restricted target view after link exchange and do not receive the owner plan projection. No participant plan route is currently exposed.
- Strengthened the non-null private-cost regression to check raw public JSON omits the entire budget and private fields while public access is enabled, then verify the public plan returns 404 after audience revocation and the owner still reads the original `Secret fee` amount/currency. The existing invited-participant integration case verifies pre-acceptance denial, authorized summary after acceptance, public-plan denial, and denial after withdrawal.
- Disposable PostgreSQL batch: `trip-budget-privacy.integration.test.ts` + `trips.integration.test.ts`, **2 files, 5 tests passed**, fixture cleaned. `git diff --check` passed.
- The normal T09 browser fixture has no saved transport segment, so a connector assertion is not currently straightforward without seeding server-owned itinerary data. Connector rendering and exact visit identity remain verified by the focused client regression and SQL projection test; public route behavior is covered by T09. Archive/restore semantics and broader device UAT remain open.

## Guide estimate consent and itemized budget disclosure

- Audited the supported projections: public profile Guide cards/details use `publicGuidesProjection`; restricted link visitors use the target shared-view route, which returns day titles only; owner/editor plan reads use the authorized Guide plan endpoint. There is no restricted-link endpoint that returns the full Guide plan.
- Extended the existing disposable publication case with real non-null itemized Place costs and a zero-valued estimate. It verifies the public estimate is hidden by default and appears only after explicit consent, while itemized budget keys and values remain absent from the public raw JSON. The restricted link view contains no Place title or budget. Owner/editor plan retains both the estimate and itemized costs while public, and still retains them after the Guide access is revoked.
- Disposable PostgreSQL Guide publication + public plan batch: **2 files, 11 tests passed**, fixture cleaned. `git diff --check` passed.
- The first run exposed the authorized owner plan’s decimal estimate is represented as text (`"0"`) while public profile output is numeric (`0`); assertions now follow those route-specific contracts. No projection defect was found.

## Ordered multi-destination Guide route workflow

- The Guide snapshot contract already supported a `starting` stop, ordered `intermediateCities`, and `ending`, but the New Guide dialog only persisted one destination and the owner editor had no route action. Added ordered route creation and editing using the existing destination search, manual names and pasted-coordinate parser, with move/remove controls and minimum named-stop validation. Both creation and edits persist the canonical snapshot through the existing Guide details writer; the editor opens persisted stops after reload.
- Frontend focused tests: New Guide dialog + route editor, **2 files, 7 tests passed**. `npx.cmd tsc -b --pretty false` passed.
- Disposable SQL plan-writer suite: **1 file, 12 tests passed**. The new case creates a route, reorders an intermediate destination through the revisioned details writer, reloads and checks order, and rejects out-of-range coordinates. Fixture cleaned.
- Registered Chromium T05 now creates the route from the Guide dashboard, opens the editor after reload, reorders stops, saves, reloads again, and checks the authorized persisted plan: **1 passed (19.6 seconds), disposable fixture cleaned**. `git diff --check` passed.
- The route flow does not add dates to Guide details; Trip departure scheduling remains separate. Archive choices and broader Firefox/WebKit/touch UAT remain open.

## Trip overview summary and expectation cards

- Added a revisioned `overview` object to owner Trip updates for a public-safe summary, optional HTTPS related-post link, and included/excluded/optional lists. The schema caps lengths and item counts; the editor explicitly warns owners to keep guest-private logistics out of these fields.
- Migration `0105_trip_public_overview` adds an empty default for old Trip rows and extends the current owner writer and public summary projection. The writer retains owner and revision checks, schedule confirmation, notice/event behavior, public-section validation and ended-Trip guards. Existing updates that omit `overview` preserve its stored value.
- Owner UI saves through the existing Trip PATCH and reloads the authoritative summary. Public Trip renders the projected summary/link and expectation cards only through the existing public-summary access path.
- Disposable PostgreSQL `trip-overview.integration.test.ts`: **1 file, 1 test passed**, covering defaults, owner write, public projection, unauthorized write denial, legacy update preservation and URL validation. Migration contract suite: **19 tests passed**. PublicTrip client suite: **1 file, 19 tests passed**. Client TypeScript build and `git diff --check` passed.
- Registered Chromium T09 verified owner save, reload, and persisted overview values: **1 passed (22.4 seconds), disposable fixture cleaned**. Its nested mapped-stop Place action originally failed an ordinary click because the public footer intercepted pointer events. Both the map and nested Place overlay now render through body portals outside the page shell. The updated T09 uses an ordinary click after scrolling and passed (**24.1 seconds**); the disposable fixture was cleaned. PublicTrip focused suite remains **19/19**, typecheck passed.
- Archive/restore policy decisions, broader browser matrix, live provider/device UAT and release qualification remain open.

## Meeting and exact location follow-up

- Added typed, bounded Trip meeting data in migration `0106_trip_meeting_access`: public-safe general area plus a separately selectable `viewers` or `confirmed` audience for place name, coordinates and instructions. It is separate from the public overview schema. Owner writes use the existing expected Trip/collection revisions and idempotent PATCH command. Old Trips receive a “to be announced” shape through a safe empty default.
- `phase1_trip_summary` returns general area while nulling exact fields unless the caller is the owner, accepted editor, eligible Trip viewer when `detailAudience=viewers`, or currently confirmed participant when `detailAudience=confirmed`. Confirmed participant summary access also requires the target to remain published; withdrawal or an audience change removes that access. Public map/plan and public hosting projections do not receive meeting data.
- The owner Trip editor now saves meeting audience, place, optional coordinate pair and instructions through the revisioned writer. PublicTrip renders only fields supplied by the authorized summary. Its ordinary public view retains the general area and displays no restricted name, map link or instructions.
- Disposable SQL `trip-overview.integration.test.ts`: **1 file, 2 tests passed**, covering public `viewers` projection, confirmed-only hiding, owner read/write, nonconfirmed denial, confirmed access, withdrawal denial, private audience revocation and unauthorized writes; fixture cleaned. PublicTrip suite: **1 file, 21 tests passed**. Migration contract suite: **20 tests passed**. TypeScript build and `git diff --check` passed.
- T09 Chromium passed **1/1** with the map footer pointer fix and owner save/reload assertions for confirmed-only meeting details (**22.7 seconds**, fixture cleaned). The earlier ordinary-pointer portal fix also passed T09 at **24.1 seconds** before the owner meeting fields were added.

## Date-only Change Day 1 workflow

- Added a date-only Day 1 dialog under the first Trip day’s options. It previews consecutive calendar dates for all itinerary days and preserves the existing time zone, departure time and at least the existing schedule length. Before allowing a save it loads every paginated day/hosted-date page at the current Trip and collection revisions, then flags fixed hosted sessions that would fall outside the Trip or on a different itinerary day. Changing Trip dates does not alter hosted event time or independent attendance.
- Save uses the existing revisioned Trip schedule command. When the Trip has an authoritative departure instant, the UI requires an explicit confirmation and reads the current access revision before saving; the database command continues to enforce current access/revision, retains commitments and emits schedule notices. The command also re-resolves local departure time through the existing server timezone logic.
- T09 Chromium verified adding a second day, opening the date dialog, previewing Day 1 and Day 2, shifting Day 1, saving, and reading back the updated date range (**1 passed, 19.6 seconds**, disposable fixture cleaned). An attempted extra active-guest browser round-trip pushed the longer T09 journey into a later fixture setup failure; that redundant browser block was removed. Existing SQL evidence covers the active commitment path instead.
- Disposable SQL `trips.integration.test.ts` + `tripCutoff.integration.test.ts`: **2 files, 5 tests passed**, including an existing accepted commitment surviving a confirmed schedule change, schedule event creation, cutoff behavior, and a linked fixed hosted date projected as an outside-Trip conflict while independent Experience attendance remains unchanged; fixture cleaned. Client TypeScript build and `git diff --check` passed.
- The Trip itinerary now surfaces fixed hosted-session conflicts on affected linked items. An owner can explicitly keep the Trip item as a plain idea or remove the Trip link; both actions use the existing revisioned day-block writer, remove stale budget/transport references, and leave the Experience event and participation untouched. Moving a day with fixed hosted references also requires confirmation.
- Added a scoped atomic replacement command in migration `0107_trip_replace_hosted_link`. It rechecks owner/editor eligibility, Trip and plan revisions, the existing live hosted reference and the selected eligible public Experience within one transaction. It requires an explicit move confirmation, keeps visit position/time, creates a new stable visit ID required by the existing registry guard, and removes budget/transport associations to the old visit. It never writes to either Experience or participation state.
- Disposable SQL: replacement plus core Trips suites **2 files, 5 tests passed**, including wrong-role denial, stale revision conflict, ineligible target denial, source Experience availability, unchanged participation rows and unchanged sibling Trip reference. Migration contract suite **20 tests passed**. T09 Chromium passed **1/1, 23.0 seconds**, exercising the regular picker, explicit replacement confirmation and the “keep as idea” follow-up; disposable fixture cleaned. Client TypeScript build and `git diff --check` passed.
- DST ambiguity/fold and device UAT remain release checks.

## Trip day ordering and DST write checks

- Added a `Move day down` action that reuses the server's revisioned adjacent `up` swap on the following day. When either day contains a fixed hosted Experience, it asks for confirmation and warns that the Trip may show a conflict; the Experience time and attendance stay unchanged. The client typecheck passed.
- Extracted the move target and revision payload into `tripDayOrder.ts`; focused tests verify the adjacent day ID, both revision tokens, confirmation on fixed sessions, no move target after cancellation, and no move past the last day (**1 file, 3 tests passed**). Client TypeScript build and `git diff --check` passed.
- Added an actual Trip schedule-write SQL regression for a New York spring gap (rejected), fall fold without offset (rejected), and fold with explicit `-05:00` offset (accepted as `2027-11-07T06:30:00.000Z`). Existing resolver unit tests passed **22/22** across DST, cross-zone offsets and calendar dates.
- Docker Desktop was absent and no local service was available to start, so SQL and browser T07 verification remain pending. `Move to`, arbitrary swap, and duplicate day operations are not supported by the current command contract; only adjacent up/down and removal exist. Re-run `tripCutoff.integration.test.ts` and browser T07 when the disposable PostgreSQL fixture is available.

## Shared public cover host byline

- Guide and Trip public readers currently provide one authorized host handle each, with no credited host list, display-name set, or avatar media URLs. Kept the single-host fallback and added a monogram derived only from the credited handle, a link label, and visible keyboard focus. No additional identity fetch or role inference was added. A multi-host overlap/overflow treatment remains blocked on an approved public host-list projection.
- `PublicJourneyHost.test.tsx` and `tripDayOrder.test.ts`: **2 files, 4 tests passed**. Client TypeScript build and `git diff --check` passed.

## Public day rail selection and viewer return

- Added a horizontal-only selected-item reveal for Guide and Trip day rails. On initial URL selection and later selection it adjusts the rail's `scrollLeft` without calling `scrollIntoView`, so it does not move vertical page position or focus. Trip's Place viewer close continues to restore focus to the exact stop button while retaining the selected day query; the regression now asserts the day remains selected after close.
- Focused client suites: horizontal reveal, Trip reader viewer return, shared host byline and day-order tests **4 files, 29 tests passed**; repeat of reveal plus Trip reader after the selection assertion **2 files, 23 tests passed**. Client typecheck and `git diff --check` passed.
- Multi-host avatar list still needs a safe reader projection. Docker-dependent SQL and browser T07 remain pending.

## Trip hosted Experience reader navigation

- Verified the public Trip projection supplies an Experience path only for an eligible public target; the reader renders a link only when that path exists and otherwise keeps the hosted snapshot as plain text.
- Added reader regressions for navigating from an eligible Journey item to the public Experience route and back while retaining `day` and `section` URL state, and for a missing path remaining noninteractive. `PublicTrip.test.tsx`: **1 file, 23 tests passed**. Client TypeScript build and `git diff --check` passed.

## Repeated map stops and nested Place return

- Added a Trip reader regression with two different visit IDs at identical coordinates. It selects the second map marker, opens that stop's Place details, closes the nested viewer, then verifies focus returns to that exact itinerary stop and the selected Trip day remains in the URL. The map closes when entering details by current design; the focused return is to the selected day content.
- `PublicTrip.test.tsx`: **1 file, 24 tests passed**. Existing exact-stop map identity and Guide map tests remain in place. Docker-dependent browser fixture remains pending.
- Updated map-invoked Place details to keep the full-screen Trip map mounted behind the topmost Place viewer. The map's dialog focus trap is suspended while nested details are open, and the Place layer is stacked above it. Closing nested details returns focus to the invoking map `View details` control; map-pin open returns focus to the selected itinerary stop. Closing the map still restores its opener. `PublicTrip.test.tsx`: **1 file, 24 tests passed**; client typecheck passed.

## Guide repeated-coordinate map visits

- Expanded the existing Guide map regression to render two distinct visit IDs at the same coordinates, select each marker, verify the correct visit-specific details and selection callback, and confirm Escape returns focus to the exact marker that opened the viewer.
- `GuideMapView.photos.test.tsx`: **1 file, 3 tests passed**. Client TypeScript build and `git diff --check` passed.

## Guide Edit Details form

- Replaced the editor’s destinations-only entry with an Edit Guide details form. It now supports the existing single-destination search/input as well as ordered route stops, plus searchable categories, tags, and best-time-to-visit metadata from the accepted Guide details contract. Metadata is saved through the existing revision-checked details writer.
- Added a form regression covering single destination and metadata save plus cancel without a write. `GuideRouteDetailsEditor.test.tsx`: **1 file, 2 tests passed**. Client TypeScript build and `git diff --check` passed.

## Explicit Guide current-location destination

- Reused the existing explicit browser-geolocation pattern for New Guide and Edit Guide details, including the shared ordered route-stop editor. A location click fills validated coordinate text and snapshot fields in the form; no server write occurs until Create or Save. Denied or unavailable location displays an inline message and leaves manual place/coordinate entry usable.
- `NewGuideDialog.test.tsx` and `GuideRouteDetailsEditor.test.tsx`: **2 files, 11 tests passed**, including success, denial, draft-only behavior, and Save/Create. Client TypeScript build and `git diff --check` passed.

## Guide Add to Day manual Place and edit

- Smart Add now offers a no-results manual Place form with optional address and validated coordinates, plus an explicit current-location action. Denial leaves manual entry available; Cancel performs no add. Manual entries use a stable generated identity required by the Guide item contract. Google picks continue to use their existing provider identity, source, coordinates, and unmodified photo/provenance fields.
- Versioned Guide place rows now expose Edit place and reopen the same form. The revisioned write keeps the existing visit ID and merges edited name/address/location while preserving provider ID, attribution, types, and photos. V2 place editing remains unavailable because the legacy command surface has no safe place-update operation; add/search/manual entry remains available.
- `SmartAddBox.test.tsx`, `useGuidePlan.test.tsx`, and `DayList.test.tsx`: **3 files, 36 tests passed**. Client TypeScript build and `git diff --check` passed.

## Trip day Place search, manual entry, and edit

- The Trip Plan already had Google mapped-place search and save through the revision-checked day-block writer. Added manual Place entry with optional validated coordinates and explicit current-location lookup, plus Edit place for existing Trip stops. Save retains the local visit identity; editing merges only name, address, and geometry so provider identity, source, types, and photos remain intact. Cancel does not invoke the write callback. The Google search/add path remains unchanged.
- `TripManualPlaceForm.test.tsx`: **1 file, 2 tests passed** (cancel/no-write, revision payload callback, provider/photo preservation, and manual coordinates). Client TypeScript build and `git diff --check` passed. The real T09 disposable browser rerun for the new owner UI remains pending.

## Trip Meeting place search and coordinate fallback

- Added the authenticated Google place search results to the owner Meeting details form and a local pasted-coordinate option validated against latitude/longitude bounds. Selection only fills the meeting name and coordinate fields in the open owner form; it does not call the server. The existing Save Trip overview path still supplies Trip and plan revisions, and exact-detail audience and public general-area fields remain independently controlled.
- `TripMeetingPlacePicker.test.tsx` plus `TripManualPlaceForm.test.tsx`: **2 files, 3 tests passed**, covering selected-place draft callback, valid boundary coordinates, incomplete/out-of-range rejection, and no-write-on-cancel in the related editor. Client TypeScript build and `git diff --check` passed. Disposable PostgreSQL and T09 owner-browser rechecks remain pending.

## Public Guide Save sign-in return

- Verified and covered the existing Save flow end to end at the client-contract seams: signed-out Guide collection Save issues an identifier-only `save` intent to `/recommendations/saved`; Google auth redirect returns the exact target in route state; Saved shows an explicit confirmation, Cancel performs no write, and Confirm POSTs only the original Guide ID. A `410` after return displays unavailable and does not switch targets or retry automatically, which rechecks current server eligibility at confirmation time.
- `SaveAction.intent.test.tsx`, `SavedPage.test.tsx`, and `GoogleAuthRedirect.trip.test.tsx`: **3 files, 17 tests passed**. Client TypeScript build and `git diff --check` passed. The public Guide CTA and return confirmation were previously exercised together in T05 while authenticated; signed-out browser/UAT remains pending.

## Public Guide Create Trip and copy boundary

- Confirmed the supported public path is **Create Trip from Guide**: it returns with the exact source ID, loads the currently eligible public source, and submits its expected collection and legacy revisions. A 404/409 invalidates the attempt and reloads source eligibility. Google return only reopens the source form; it does not submit or create a Trip. Existing clean T05 fixture evidence covers the public source handoff and Trip creation, while `GoogleAuthRedirect.trip.test.tsx` covers no-write return.
- No general public Guide-to-private-Guide clone command exists. The `POST copies` operation shown in Guide editor is owner-scoped and reads the owner’s editable plan; it is not an eligible public clone API. Kept this boundary explicit instead of routing a public reader through an owner-only command. The independent public Save-to-Saved flow covers bookmarking and requires confirmation after sign-in.
- Re-ran Save/auth return suites: **3 files, 17 tests passed**; client typecheck passed. Full disposable source-revocation browser coverage remains pending.

## Guide and Trip general share URL gating

- `ShareTab` now receives the current owner access projection before rendering the generic canonical URL, copy/share buttons, or QR. Those actions render only when the Guide is public, published, and publicly visible. Invited, link-only, private, and draft states leave generic actions/URL hidden; the separate authorized link flow remains in `CollectionAccess`. Public Guide Copy and QR use the same canonical `publicUrl`.
- Trip Share’s generic canonical link, Copy link, and QR remain gated to public + published and are additionally gated on the owner’s public Guides category visibility. All three use the same Trip URL; invited and draft audiences do not render the child generic URL actions.
- `ShareTab.test.tsx` and `TripPublicShare.test.tsx`: **2 files, 8 tests passed**, covering invited-only and draft hiding plus exact Copy/QR URL equality. Client typecheck and `git diff --check` passed. Real Trip profile-level public visibility and browser UAT remain release gates; this checkout’s Trip summary contract does not expose that separate projection field.

## Link-only authorized share URLs

- Verified that Guide and Trip both use the shared owner `SharePanel` for Link-only sharing. It issues a link through the authorized target link endpoint, validates the returned opaque access URL against the expected origin/path/fragment shape, and uses that exact URL in Copy and QR. The Guide ShareTab's generic canonical URL gate remains closed for Link-only visibility; it does not fall back to the public URL. Named invitations remain a separate invited-only flow.
- Added Guide ShareTab coverage for Link-only issuance and exact restricted URL equality across the input, Copy, and QR; the shared panel test covers the same Trip path. Existing tests cover public canonical Copy/QR, invited-only and draft hiding.
- Focused suites: `ShareTab.test.tsx`, `sharing.test.tsx`, and `TripPublicShare.test.tsx`: **3 files, 22 tests passed**. Client TypeScript build and `git diff --check` passed. Live browser UAT and disposable PostgreSQL are still pending; no additional server contract was needed for Link-only URL issuance.

## Participation request status and invitation safety

- Existing invitation return coverage verifies a signed-out recipient only exchanges the invitation, then returns with an opaque short-lived reference. A signed-in wrong-account preview failure reveals no invitation details and makes no accept/decline request; acceptance still requires an explicit click after server preview. Existing Trip OAuth return coverage also verifies Join and Request return to an explicit confirmation and Back performs no write.
- Added a public Trip Request regression that confirms the request, reloads participation status from the server, shows “Your request is pending,” and links to `/timeline?target=<same Trip ID>`. It asserts the revisioned request body and exactly one decision write.
- `ParticipationPanel.test.tsx` and `sharing.test.tsx`: **2 files, 22 tests passed**. Client TypeScript build and `git diff --check` passed. OAuth provider cancellation and live browser/wrong-account account-switch journeys remain unverified.

## Browser inventory discovery checkpoint

- Current `e2e/phase1/inventory.json` has **81 registered rows across 68 distinct IDs**. All Guide/Trip IDs T01–T09 are registered; G04 is registered. UAT-001–010 and UAT-013–018 are registered. The inventory does not contain UAT-011/012 or UAT-019 onward, and the existing UAT-006 is a generic share/policy-copy case rather than a Trip Link-only or public-section case.
- The general `npx playwright test --list` from the client root does not produce a discovery list: unrelated suites load eagerly and fail on absent owned fixture environment variables and descriptors. The Phase 1 config also refuses standalone discovery without the disposable runner's descriptor. These are discovery failures, not test execution. The repository's `phase1-runner.test.ts` passes **35/35**; it checks selection and strict missing-variant behavior but does not qualify the browser suite.
- Did not add inventory rows: no exact ledger ID/definition was found for the suggested participant-reschedule/Timeline or hidden-section/QR variants, and pointing those new semantics at unrelated A04/UAT IDs would misstate coverage. Register them only with reviewed scenario identifiers/specs and matching fixture coverage. No browser case was executed in this checkpoint; all prior T01–T09/G04/M5 receipts remain as recorded above.

## Guide Manage lifecycle entry

- Confirmed that the normal Guide Manage tab already routes Archive to `archiveGuide` with the current branded owner collection observation, and permanent deletion to the existing owner `purgeMyCollection` command after exact-title confirmation. The category Archived view already reads/restores through the revision-checked owner collection API, including slug-conflict recovery. No lifecycle API was added.
- Added Guide-path UI regressions proving archive and permanent deletion require explicit confirmation and Cancel performs no write. Existing Manage coverage checks exact-title gating and stale-delete error display; archived category coverage checks Restore and refresh.
- `ManageTab.test.tsx`, `archivedFilter.test.tsx`, and `GuideEditorPage.test.tsx`: **3 files, 21 tests passed**. Updated the GuideEditorPage fixture to include the newly required Guide details fields after its focused suite exposed stale test input. Client TypeScript build and `git diff --check` passed. No real archive or delete action was executed.

## Final mapped-stop removal acceptance

- Added a v3 `useGuidePlan` regression for a rejected place-removal write: the last saved mapped stop remains in the authoritative client snapshot and the editor surfaces its existing Retry action. `useGuidePlan.test.tsx` and `DayList.test.tsx`: **2 files, 28 tests passed**; client typecheck and `git diff --check` passed.
- The plan writer currently accepts a validated revisioned section set but has no observed invariant that rejects a published itinerary becoming devoid of mapped places. The Guide editor's existing mapped-stop check only blocks switching a draft itinerary to public; it does not protect already-published plans when a place is removed or its geometry is cleared. The new test simulates the required authoritative rejection and proves client reconciliation, but does not claim the server currently returns it. Implementing that invariant needs server writer enforcement plus disposable SQL coverage before release; no production-only client guard was added.

## Public Guide/Trip category theme parity

- The existing PublicLayout `PublicProfileThemeProvider` supplies `PublicCategoryThemeProvider` styles on owned public category routes. The Guide public reader already uses category CSS variables for its cover, day selection and full-screen map portal. Added a reader regression for the actual Guide route content with a supplied category palette, asserting cover, selected day and focus tokens; the existing Guide map portal suite proves palette tokens are copied onto the body portal.
- Found a Trip reader mismatch: the Trip cover used the category-card variable, but its section/day rails, participation card, map dialog and manual Place dialog still used dashboard colors. Replaced those surfaces with the existing category page/card/panel/text/muted/accent/border tokens. No account visibility or content-access policy was coupled to theme selection.
- Focused suites: `PublicTrip.test.tsx`, `GuideMapView.portal.test.tsx`, and `PublicGuideDetailPage.photos.test.tsx`: **3 files, 36 tests passed**, including Trip cover/day rail/map/nested Place token checks and Guide cover/day selection checks. Client TypeScript build and `git diff --check` passed. Full visual UAT across real public profile presets, wallpapers and devices remains pending.

## Shared public cover metadata formatting

- Added shared normalization for projected Guide destinations, Guide duration labels, and Trip departure ranges. Guide destination order is retained, blanks are omitted, and duplicate place labels are collapsed; sparse legacy Place_Details remains supported. Duration appears only for positive whole-day values. Migration 0114 below extends the Trip summary with explicit destination names and duration.
- Focused suites: `publicJourneyCoverMetadata.test.ts`, `PublicGuideDetailPage.photos.test.tsx`, and `PublicTrip.test.tsx`: **3 files, 35 tests passed**. `npx tsc -b --pretty false` and `git diff --check` passed. Browser visual qualification remains part of pending public-route UAT.

## Combined Guide/Trip client regression aggregate

- Re-ran the exact combined client selection after updating the stale `GuideEditorSample.test.tsx` details fixture: **33 files, 206 tests passed**. The run covers Guide editor and owner reader suites, public Guide/Trip readers, Saved, Participation, sharing and Trip auth return.
- No Docker-backed SQL or disposable browser fixture was run in this checkpoint; those remain separate qualification gates.

## Revisioned Guide visibility retry

- Added a `useGuidePlan` failure-and-retry regression for v3 Guide public section visibility. It verifies a rejected save keeps the prior authoritative details, Retry submits only the requested details change, and unrelated section flags and budget-estimate consent remain intact.
- `useGuidePlan.test.tsx`: **16 tests passed**. The mapped-stop rejection test passed both alone and in the complete suite; the earlier mismatch was transient and did not reproduce. T09 Day 1 dialog focus/cancel assertions were added to the browser journey but remain unexecuted without the disposable fixture.

## Trip reader interactive stop controls

- Added category-themed focus-visible, pressed, and motion-safe hover feedback to eligible public Trip Place buttons and linked Experience controls. Plain entries remain noninteractive.
- `PublicTrip.test.tsx`: **25 tests passed**. TypeScript build and `git diff --check` passed. Browser visual verification remains pending.

## Trip Move to day and recent SQL receipts

- Trip Plan now offers **Move to day** from the day options. The dialog loads all required pages at the current revisions, previews the affected calendar slots, and shows fixed Experience conflicts before confirmation. Cancel performs no write. On confirmation, the revisioned order command shifts intervening days in one transaction, preserving section identities, content, Trip dates, and independent Experience dates and attendance.
- Migration 0108 is registered in both ordered chains. The migration contract suite passed **20/20**. The isolated day-order regression and the existing Trip suite passed **5/5** against disposable PostgreSQL with cleanup. Tests cover shifts in both directions, stable IDs and day content, invalid destination, unauthorized access, both stale revision paths, and retention of the linked Experience and attendance.
- The day-order helper and actual owner route client tests passed **5/5**, including paginated preview and cancel with focus return. Chromium T06 passed (**14.3 seconds**, fixture cleaned), exercising the owner dialog, cancellation, saved order after reload, unchanged sibling Trip, and unchanged independent Experience attendance. Client TypeScript and `git diff --check` passed. Arbitrary swap, duplicate, and drag preview remain open.
- Recent disposable PostgreSQL receipts also supersede earlier checkpoint notes. Trip cutoff passed **2/2**, including the DST gap, unresolved fold, and explicit-offset write. Guide publication passed **6/6**, including rollback when the revisioned writer removes or clears coordinates on the final mapped stop, stale rejection, and draft editing. Both fixtures cleaned up. This verifies the revisioned Guide path. Separate legacy mutation paths still need coverage.

## Trip Swap with another day

- Trip Plan day options now offer **Swap with another day**. The shared preview shows the two exchanged days and their calendar slots, warns about fixed Experience conflicts, and returns focus to the opener on Cancel without writing.
- Migration 0109 extends the revisioned day order command. Swapping the first and third days leaves the middle day in place. Stable IDs, contents, calendar slots, fixed Experience dates and confirmed attendance are preserved. Stale and out-of-range swaps leave the stored order and revision intact.
- Migration contract **20/20**, disposable Trip SQL **5/5**, and focused client **7/7** passed. The strengthened SQL rerun with an actual confirmed Experience attendee passed **1/1**. Chromium T06 passed **1/1** in **12.8 seconds**, including preview, cancel, persisted swap, unchanged sibling Trip, and independently confirmed attendance. Disposable fixtures cleaned up. TypeScript and `git diff --check` passed. Trip Duplicate day and drag preview remain open.

## Trip day drag preview

- Trip Plan day cards now have a drag handle and highlight valid drop targets. Dropping selects the destination in the existing Move to day dialog with the affected calendar slots and fixed Experience warnings. Only confirming the preview writes the order through migration 0108's revisioned Move command. Activating the handle without dragging opens the destination picker, alongside the existing options menu.
- The Trip order helper and owner route suites passed **10/10**, including drag in both directions, return focus on Cancel, zero writes before confirmation, and a simulated touch tap opening the picker. TypeScript and `git diff --check` passed.
- Chromium T06 passed **1/1** in **13.9 seconds** with real dragging in both directions, cancellation without a revision change, reload persistence, an unchanged sibling Trip, and confirmed independent Experience attendance. The disposable fixture cleaned up. Touch behavior has component coverage, and physical-device UAT remains open. Trip Duplicate day is the next day-card operation.

## Trip Duplicate day and full M5 verification

- Trip Plan now previews a duplicate immediately after its source day, including shifted dates and fixed Experience conflicts. Cancel makes no write. Migration 0110 copies the day in one revisioned transaction, with fresh day and item IDs, remapped transport and budget links, and the original access bindings and photo ownership. Detached reference bindings require review before copying. A duplicate past the Trip date range stays unscheduled.
- Migration contract **20/20**, disposable Trip SQL **6/6**, and combined Guide/Trip client **218/218 across 35 files** passed. The SQL regression proves idempotent replay, stale and wrong-role rejection, untouched source data, preserved budget and transport links, and a confirmed Experience attendee retaining their place. TypeScript and `git diff --check` passed.
- Chromium T06 verified cancellation, save, reload and independent attendance. The full M5 rerun passed **10/10** in **2.7 minutes** (G04 and T01–T09), disposable fixture cleaned. T05 uses the current Guide details editor. T09 measures actual Day 1 schedule writes, checks both levels of map focus return, and observes the server's read-limit reset before its independent End early scenario when needed. Production rate limits are unchanged.
- The reviewed Trip day order actions now have local implementation and test evidence. Physical-device and cross-browser qualification, remaining Trip overview and lifecycle work, and release recovery evidence are still open.

## Independent Trip cover

- Owners can add, replace, or remove a Trip cover from its workspace header. The upload uses the existing owned collection-image flow. Migration 0111 attaches the asset to the Trip's hidden itinerary under both revisions and the existing idempotency convention. The owner can cancel removal, and a Trip with no eligible image uses the default cover.
- Public projection and media serving both check current Trip access. Making the Trip private removes public access to the bytes, including conditional requests with a previous ETag. Migration 0111 added the independently editable cover. Migration 0113 below adds the Guide fallback for new copies. Restricted readers are not given an unscoped private media URL.
- **35 client tests, 23 migration/media contract tests, and 6 disposable PostgreSQL integration tests passed.** SQL covered owner and stale checks, foreign and wrong-purpose assets, replay, public-to-link revocation, attachment retention, and source Guide independence. Chromium T06 passed in **26.6 seconds** with real upload and image decode, publication, revocation, cancellation and removal. The fixtures cleaned up. Client TypeScript and `git diff --check` passed.

## Trip group departure area

- The owner’s **Edit schedule** form now supports an optional group departure area. The text label is separate from itinerary destinations and exact meeting details. Saving and clearing use the existing Trip and plan revisions. Cancel discards the edit. Blank values and older Trips show no label.
- Migration 0112 projects the label on the authorized Trip summary. The public cover shows it when present. The SQL regression verified owner-only edits, stale and invalid input rejection, preservation on unrelated updates, no exact meetup disclosure, and no changes to the departure instant, time zone, confirmed guest status, or schedule notices when editing the label.
- **35 client tests, 20 migration contract tests, and 6 disposable PostgreSQL tests passed.** TypeScript and `git diff --check` passed. Chromium T06 passed in **23.5 seconds**, verifying owner save and reload, unchanged dates, plan and sibling Trip, then the published cover label. Both disposable fixtures cleaned up.

## Eligible Guide cover on Trip copies

- Migration 0113 remembers the eligible source asset at copy time. It keeps the existing Guide attachment and checks the current Guide and Trip access policies on each Trip read. A private source cover can appear in the same owner's workspace. A public Trip shows the inherited cover only while the same image is still attached to a publicly eligible Guide. Changing the Guide cover or withdrawing access clears that projection. Copies predating 0113 and Trips without an eligible source use the default cover when no override is set.
- A Trip upload overrides the inherited image independently. Removing the override restores the inherited cover when eligible. Removing the inherited cover itself switches that Trip to its default. The source Guide and sibling Trips retain their own cover state.
- Fixed Guide creation with both an owned cover and versioned days by attaching the cover before writing days in the same transaction. Chromium T06 exercised this route and passed in **22.2 seconds** with image decoding, override and restoration, revoked media access, and an unchanged sibling cover.
- **38 focused client tests, 20 migration contract tests, and 14 disposable PostgreSQL tests passed.** SQL verified cross-account copy, source and Trip access changes, source image replacement, blank Trip fallback, and override revision and replay behavior. The preceding Trip copy suite also passed **5/5**. TypeScript and `git diff --check` passed, and the SQL and Chromium fixtures cleaned up. Cross-browser and physical-device qualification remain open.

## Trip public cover itinerary metadata

- Migration 0114 projects names from the Trip's persisted destination snapshot. A copied route keeps its order and remains independent of later Guide edits. The public reader uses the shared label formatter, with the departure dates above the title and the destination list and duration shown once. Blank snapshots and legacy address-only data produce no destination label.
- Scheduled Trips show inclusive calendar days in the organizer's stored date range. Undated Trips show the total active itinerary days across all pages. The summary exposes destination names only. Group departure, exact meetup access, and section visibility keep their existing fields and policies.
- **40 focused client tests, 20 migration contract tests, and 4 disposable PostgreSQL tests passed.** SQL covered rejected access to drafts, raw-response omission of destination addresses and coordinates, 25-day counting through the pagination boundary, day removal, calendar duration, and meetup privacy. Chromium T06 passed in **25.4 seconds**, including the published route showing both copied destinations and the scheduled duration. TypeScript and `git diff --check` passed. Both local fixtures cleaned up.
- Trip Summary still needs an owner editor for setting or replacing an ordered destination route independently. Public cover metadata already supports the persisted copy shape. Cross-browser and physical-device qualification remain open.
