# Qualification checkpoint

## Current implementation evidence

- Focused Chromium acceptance passed for a Guide estimate and standalone charges across currencies (T04), plus Trip-scoped editor access and separate lesson attendance (T09). T04 also exposed a whole-yen PostgreSQL readback error. The Guide and Trip readers now normalize database scale to the currency precision. The guarded legacy Guide SQL suite passed all 50 cases after the fix.
- The Trip editor can add a mapped Place or select an existing public recommendation from a specific source list. The focused PostgreSQL and mobile Chromium tests exercise provenance, source revocation and persistence. The picker also accepts public hosted dates, public lists and eligible direct saves, including private lists the editor owns. A public Trip omits a private list. Date links leave the Experience’s RSVP and capacity independent. Source-only saves from public recommendation paths preserve their selected list. Linked hosted dates are compared in the Trip time zone. The owner sees a warning when editing a conflicting date range, and readers see warnings on affected itinerary days. The full Trip acceptance journeys remain open.
- Explore has paged and sortable worldwide results, category and profile filters, and a headerless desktop split view with a floating visitor menu. On phones, Map view keeps a collapsible results sheet with drag and keyboard controls. List view restores the previous camera when returning to the map. The first detail panel shows public recommendation notes and the selected profile’s opinion first, with expandable additional recommenders. Cards and details show available category facts and icons. Visitors can save an item or list from its detail panel. Google sign-in returns to the selection for confirmation. Profile-origin geography, category imagery, and remaining action flows are open. The initial detail view caps opinions at 25 while preserving the full recommender count.
- The local delivery suite passed all 19 integration cases against isolated PostgreSQL. A real provider send and receipt on the release candidate remain to be verified.
- The strict browser preflight still stops before execution. The latest strict preflight identified 26 case IDs without registered automated coverage. Registration and a passing focused variant do not complete a case’s device or audience matrix. New Chromium cases cover the recommender preview count and keyboard focus, public profile preview and return navigation, explicit Save confirmation after a local Google callback, and revalidation after a profile goes private. X22 now covers fresh Request sign-in after cancellation. The broader X23 variants still include direct date revocation and stale invites. X27 still needs independent replica revocation and device coverage. Chromium cases cover desktop layout, mobile sheet controls, Place marker preview and coincident pins, map area changes, zoom grouping, category and author search, stale and revoked profile suggestions, unique opinions, explicit widening, and independent map and detail retries. The zoom and pan tests drive a local provider fixture. Device variants and scenarios outside these focused runs remain open. Run the complete automated matrix and independent manual UAT on an identified release candidate. Retest all 16 original UAT findings there. Approved legal copy stays deferred.


The mobile Chromium Trip rehearsal creates a private Trip, adds a timed Bali departure, and verifies the resolved start after loading the owner workspace. Its accepted test is a subset of T08. A guarded API and PostgreSQL test now verifies that a public date-only Trip has no join action, a deliberate local midnight resolves to the expected previous UTC date, and after cutoff new requests and approvals close while confirmed participants can still withdraw. The complete T08 browser and device journey remains open.

Explore grouping uses a zoom-dependent grid, distinct targets per cell, and a stable eligible point within the current bounds. Grouping tests cover repeated recommendations, city separation, narrow bounds and the date line. The gated Explore map uses this helper for public Places, with a worldwide list fallback and an explicit Search this area action for mapped Places. PostgreSQL coverage includes zero latitude and public source revocation. Other categories, profile-origin consent, full detail navigation and release-map qualification remain open.

The checked-in production startup rejects enabled Phase 1 flags and the active delivery sender is fixture-only. Production activation needs a guarded capability path, a qualified sender, and candidate-specific recovery evidence. The existing production recovery receipt predates the current schema and release freshness window. A local synthetic restore is useful rehearsal evidence.

The offline M7 workload plan specifies supported scenarios, traffic stages, and evidence requirements. The qualification report validator requires complete metrics and checks build identity, age, supported scale, independent processes, permission and seat invariants, retries and latency. It is a report contract. The seeded scale runner, independent performance evidence, manual UAT and release qualification remain open.

## Current Guide, Trip and Explore acceptance

The focused T03 Chromium journey saves separate Guide advice and a place tip, counts a stay expense once, moves and removes a stop, and checks the replacement leg through a fresh Guide read. Stay spans, structured leg fares, orphan review, and same-day adjacency rules still need implementation or acceptance.

T06 passed a focused Chromium journey for independent January and February Trip copies. It covers a linked Experience, a zero-value expense, private source details, separate attendance, and exporting the edited Trip to a Guide. Versioned Guides can be read and copied from the dashboard. Their older itinerary editor stays read-only. A mixed Trip export stores every day of the new Guide as v3, preserving the itinerary order, so the legacy write guard cannot interrupt it.

T07 passed the focused Chromium walkthrough for stale-source refusal, lost-response replay creating one Trip, and 25-day continuation recovery after a concurrent edit. The Trip keeps its private source Guide ID. Dedicated reuse-event evidence remains open.

X12 exercises public Books list search by member, the ordered list detail, the list-to-item round trip, and returning to the same category, author and query. Guarded API coverage checks that draft or revoked entries are excluded from card counts and list-to-item access. Large list continuation and cross-browser coverage are still open.

## Latest acceptance batch

T05 exercises private Trip creation from a blank plan, owned Guide, public Guide by another author, Theme, and Saved. The independent copies retain allowed planning fields and omit private source material. Theme still needs item-level scheduling. Saved selection is permission-checked at read and write, with bounded pages.

X16 exercises where an Experience happens using reviewed, unexpired catalog or hosted stops. Hosted anchors require an eligible public date. The focused tests cover public and unreviewed coordinates, map and list selection, and stale or withdrawn sources. Profile-origin consent and regional hierarchy, Guides and Trips geography, and full map qualification remain open.

X22 exercises Save and exact hosted-date Join after a local Google callback, with the same instant shown in the organizer and changed visitor time zones. The visitor explicitly confirms Join. Signed-in Request remains pending on the correct date. X23 covers a spot filled during sign-in, a moved date that requires a fresh confirmation, and an organizer who hides their profile before the visitor returns. The tests verify exact date and Timeline outcomes.

A focused M7 integration race exercised two independently composed API instances and database pools. Only one request won the last seat. Replaying it returned the same outcome with one event and two delivery intents. Independent processes and representative load are still required.

D01 checked Explore search and item detail at 320, 390, 768 and 1360 pixels. D03 checked keyboard search and focus restoration in desktop Chromium and Chromium with an emulated touch viewport. Browser-engine and physical-device acceptance remain open.

X14 verified stable ordering across 30 Books results and restored focus after opening a later result. A delayed response from an abandoned search is discarded even when the visitor returns to the same search before it resolves. Browser Back scroll restoration and additional device variants remain open.

X17 passed for repeated reviewed route stops, zero coordinates, distinct zoomed viewports, an area-only fallback, and private meeting instructions staying hidden. D05 passed for resizing and switching layouts during an interrupted detail read, retrying the same item, and keeping the unsubmitted search draft. These are focused Chromium variants. Native devices and full geometry and draft acceptance remain open.

X08 verified Places and Experiences together in a selected map area, keeping the area and author when switching to Experiences alone, and clearing the area when switching to Books. Changes across multiple map areas with another recommender remain open for that case.

X21 exercised five hosts on one shared Experience, kept the sole recommender distinct, opened the exact date through both category and profile discovery, and restored focus. X23 also exercised cancellation during sign-in and verified that a sibling date remains selectable.

The Recommended from count reference tests cover distinct items, lists and authors for Delhi, India and Sweden. They validate country-only and withdrawn consent behavior. Persisted consent, a qualified region catalog, and wiring origin into the Explore API and UI remain open. X15 remains unregistered.

## Remaining execution order

1. Extend the focused Guide budget and Trip attendance checks to release acceptance. Exercise independent copied itineraries, scoped collaboration, date and time zone policy, and separate capacity for linked Experiences across the required audiences and devices. The Guide budget readers must roll out before writers. See [Guide budget rollout](../../architecture/phase1-guide-budget-rollout.md).
2. Complete Explore geography and action continuity. Qualify public profile-origin geography, Experience and Guide map results, organizer selection, and exact save, join and request targets through sign-in. Run the agreed desktop, phone and browser variants.
3. Finish the earlier coverage gaps alongside the Guide and Explore work. Prioritize P0 access, participation and write cases in the [acceptance ledger](phase-1-coverage.csv). Keep manual and automated outcomes tied to the same candidate.
4. Prepare a qualified production capability path and delivery adapter. Verify real provider receipt for each essential message. Freeze the candidate and compatible fallback, restore the current schema on an isolated prior-version database, and qualify the two-replica workload, seat allocation, revocation, retries, and recovery.
5. Run strict browser acceptance, independent manual UAT and the original 16 finding retests against the frozen candidate. Record any deferred legal copy separately and use the release checklist for staged activation and rollback.
