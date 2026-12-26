# Guide and Trip dashboard visual follow-up implementation plan

> Execute against the approved demo and the owner parity re-review. Track each independently verifiable slice below.

**Goal** Bring the real Guide and Trip organizer screens and interactions into agreement with the reviewed demo and qualify the result in the running app.

**Architecture** Keep the existing dashboard and public application shells. Reuse the active Plan writers, owner map, Place search/editor, audience controls, roster and confirmation flows. Use shared workspace presentation only where both organizer surfaces have the same jobs.

**Baseline** Local code at `4233b40f`. The previous preview remains available for comparison. Reference `docs/product/ux/guide-editor-demo`, `docs/product/guide-editor-review.md`, and the browser re-review artifact `guide-trip-parity/demo-alignment-acceptance/owner-parity-recheck/review.html`.

## Constraints

- Retain listing Guides/Trips tabs, real search/Place integrations, application navigation and profile theme tokens.
- Reuse authorized reads and revisioned writes. Trip budgets and nonpublic meetup data remain private. Source Guide copies remain independent. Keep distinct editor, credited host and guest roles.
- Use disposable preview and test databases only. No external mail, production actions, push, merge or deployment.
- Distinguish a prototype field with no persistence from a layout difference. Guide related-post storage, separate stay checkout day, independent day tips and a distinct Trip extra-cost statement are outside the presentation change unless an established authoritative mapping is found. Never place a private Trip budget amount into What to expect.
- Compare equivalent states where data permits. The previous owner sample used a public two-day Trip and the demo a draft three-day Trip. Keep domain differences during the visual comparison and record them.

## Review focus

1. At 320 px, a long Guide heading previously fit into 29 px. Verify title width, line count, no clipped actions, menu placement and the actual viewport at 320, 390, 768 and 1440.
2. Preserve mapped visit identity and focus when opening the day, when changing tabs, and when canceling a focused editor. Two stops may have the same coordinates.
3. Draft, public, invited and link-only visibility have different actions. Qualify projected URLs, QR, cover and counts by actual role. Avoid inferring counts from one roster page.
4. Audit Guide add/search/edit against real sources and reject a duplicate write or changed local state on Escape. Preserve v2 and versioned writer paths.
5. Compare source and empty states, long titles, missing photos and local civil dates. A passing interaction or overflow check is separate from visual sign-off.

## 1. Guide and Trip Plan

- [x] Replace the competing header lanes in `GuideEditor/DayList.tsx` and the owner section header in `TripsPage.tsx`. Stack Add to Day below the heading at constrained widths and use an auto-width action lane on desktop. Keep Grip, menu, date and entry identity accessible. Use a complete day heading with the title and Trip local date, and ensure long words can wrap.
- [x] Simplify Guide itinerary rows and align the Trip stop rows without discarding timed entries, place attribution/media, editor links, keyboard reorder or explicit confirmation. Present time as supporting metadata beside the proper title. Keep keyboard day jumps, but render them as a compact strip outside the leading timeline where they do not compete with the main controls. Make the timeline marker and panel boundary visible in both themes.
- [x] Reuse the existing SmartAddBox inputs and scope the typed Add to Day entry point to a focused dialog. Preserve Place, Experience, My lists, Manual place and Note behaviors, the correct day and Cancel/Escape focus. Keep existing supported edit controls and retain authorization.
- [x] Verify `DayList.test.tsx`, `GuideEditorPage.test.tsx`, `SmartAddBox.test.tsx`, `TripsPage.dayOrder.test.tsx`, and the real browser Plan journeys.

## 2. Trip overview and shared owner presentation

- [x] Tune `TripWorkspacePresentation.tsx` and `GuideTripWorkspaceCover.tsx` for title, dividers, action contrast and photo hierarchy with the existing theme tokens. At phone widths wrap the cover tools before they squeeze the title.
- [x] In `TripsPage.tsx` align the five overview cards and row headings, normal action order and responsive card grid. Keep real route and source credit, group-local and viewer-local dates, exact meetup restrictions and participation modes. If guest totals have an authoritative owner-scoped read, surface them with the roster link. Keep roster navigation if counts are not authoritative.
- [x] Align the layout and labels of summary, departure, meeting, expectations and participation editors with the reviewed order, preserving real commands and validation. Verify open, cancel, focus restoration and saved reload through normal entry.
- [x] Verify `TripsPage.dayOrder.test.tsx`, `TripDestinationsEditor.test.tsx`, and Trip browser edit and date journeys.

## 3. Owner Map, Trips, Share, Manage and Guests

- [x] Add consistent map framing, 44 px icon-based controls and visible/accessibly named stop-list toggle in `TripOwnerMap.tsx` and its Guide wrapper. Keep the current provider, fallback, selected visit and exact View in Plan path.
- [x] In `GuideEditorPage.tsx` give Trips from this Guide a readable date and status row with an explicit Open action, and a clear Create Trip affordance. Preserve the exact source.
- [x] Align the Guide-specific Share and Manage branch of shared list UI and the Trip access cards around audience, grouped URL and QR, lifecycle controls, team and guest actions. Keep dependent actions in their correct permission state. Use same-state screenshots and exercise direct, role-scoped and revoked access with existing fixtures. Keep actual invitations through the current authority.
- [x] Verify owner map tests, Guide owner tests, sharing/participation unit tests, focused browser map, access and lifecycle journeys.

## 4. Creation and public review

- [x] Bring New Guide and Edit Guide details into a consistent visual/form system. Align label order, destination mode and selected state. Keep the existing typed destination search, coordinates, explicit location, manual fallbacks and mode validation. Align Trip creation source and date grouping while preserving exact source, implicit end and explicit end.
- [x] Compare public covers and tab strips after the owner work. Reduce narrow cover control crowding and decorative borders where demonstrated. Preserve public theme wrappers, reader map, Place/Experience overlays, Trip access, Guide estimate consent and civil dates. Repeat signed-out Guide/Trip Place open/Escape/focus return and day/section checks.
- [x] Verify Guide/Trip creation, owner route, public Trip and Guide reader/theme suites. Recheck listing split and entry points.

## 5. Fresh qualification

- [x] Run client typecheck and combined focused owner/reader/participation tests. Run applicable disposable SQL and the ordered M5 browser fixture, then targeted map/auth and any new acceptance cases. Capture exits and exact source revision. Do not mutate the candidate during attested fixture runs.
- [x] Start a disposable loopback candidate, keep the previous preview, and produce matched screenshots at 320, 390, 768 and 1440. Check actual control bounds and title width, scrolling, keyboard and touch-equivalent behavior, and accessible labels. Compare Guide Plan/Map/Trips/Share/Manage, Trip Trip/Plan/Map/Share/Manage/Guests, both create flows and public readers.
- [x] Record visual differences that still matter, actual scenarios passed and what could not be exercised. Browser viewport and touch emulation do not certify physical devices. Live OAuth, Maps tiles, native sharing and invitation delivery must be reported separately.

## Plan review

- Owner fixes cover each named tab and leave the app-level navigation and listing reference in their existing roles.
- Shared presentational controls use existing source IDs, authorization and title action callbacks. New owner counts require a scoped source of truth.
- Guide quick day navigation and legacy editing need an explicit check even when their presentation differs from the prototype. Mobile layout should keep the title readable and allow existing reorder and time paths.
- Browser captures should wait for authoritative loading and show the same audience/state where the fixtures permit. A prior zero-overflow result missed a long broken title. Measure the title itself in this pass.

## Execution evidence

- The candidate gives day titles a separate responsive lane, places Guide Add to Day in a focused dialog with typed sources, and keeps existing Guide and Trip revisioned writes. Guide quick navigation remains available without the old sticky bar.
- Trip guest counts are computed over the complete active roster through the existing summary endpoint. Migration 0123, the runtime manifest, and the migration contract limit the aggregate to the organizer path. Pending counts mean actual requests. Pending invitations are separate.
- Client typecheck passed. The combined selection passed 690 tests in 97 files. Migration and fixture restore checks passed 31 tests in two files. Disposable PostgreSQL passed nine Trip lifecycle, overview, and section access tests, including guest counts on the organizer route and omission for confirmed and signed-out readers. The fixture reported clean disposal.

## Final review and qualification

- The browser re-review narrowed the first Guide day heading from 188 px tall to 50 px at a 320 px viewport. It has 153 px of width, up from 29 px on the matched prior fixture. The Add to Day dialog cancels without changing the plan revision and restores focus to its trigger.
- The visual follow-up found and fixed Trips content appearing under the Guide Plan and visible stray punctuation beside Edit departure. The independent review found and verified the fixes for the transparent Guest invite panel and guest decisions resetting loaded Trip pages. The new regression approves a guest, refreshes authoritative counts, and retains the second itinerary page.
- The exact candidate `9169e2e0` passed 691 client tests across 97 files and client typecheck. The migration contract and fixture restore checks passed 31 tests. The nine disposable PostgreSQL tests exercised the same server and migration code as the candidate, including guest and public projections, with clean disposal.
- The full [M5 browser suite](../../../.artifacts/phase1/a5d71a467c7f0db00273a850f1f9e4f6.json) passed all 16 variants. Eight additional browser variants passed for [Guide map visit identity and retry](../../../.artifacts/phase1/457cc0d00b2c3e76c48bbd0f6642fc92.json), [restricted QR and link rotation](../../../.artifacts/phase1/78455389e649d94c5345299ee3da232d.json), [individual invitation access](../../../.artifacts/phase1/e10f2cd7afd5dbf548a5faa7566cddf1.json), [profile appearance and visibility](../../../.artifacts/phase1/42142f8d7767432894321e474c08eebd.json), [sign-in return, cancellation and logout](../../../.artifacts/phase1/485323212ed6970448f2c0b38c4b723a.json). All six browser fixtures reported clean disposal.
- Re-captured 244 comparison screenshots at 320, 390, 768 and 1440 CSS pixels and two additional Guest invite dialog screenshots. The browser observed 220 comparisons and interactions and recorded four sample-specific Details states as inapplicable. The checked application surfaces had no horizontal page overflow or unavailable comparison interactions. The review gallery includes 39 comparisons and links to the earlier app and demo.
- The paper prototype fields still missing an authoritative data mapping are a Guide related post, a separate checkout day, day-only tips, and the Trip's separate extra-cost statement. Physical devices, live OAuth and Maps, native sharing and real invitation delivery remain release checks. The final seeded organizer and public preview runs only on loopback.
