# Guide and Trip demo alignment implementation plan

> Use the approved Guide editor and public reader demo as the visual reference and the existing application contracts as the authority for writes and access.

**Goal** Bring the organizer Guide and Trip screens, creation flows, and public readers into agreement with the reviewed demo and qualify the resulting application at desktop and phone widths.

**Reference** [Guide editor review](../../product/guide-editor-review.md), the demo in `docs/product/ux/guide-editor-demo`, and the tab-by-tab comparison of app revision `567cbb95`.

**Working baseline** The isolated `codex/guide-trip-design-parity` branch starts at `fc650157`. Keep the completed listing, app navigation, access projections, public routing, and owner workflows. Use local disposable fixtures. No production activation, merge, or push.

## 1. Guide creation and workspace

- [x] Use `components/NewGuideDialog.tsx` and its current route picker. Itinerary needs a named single destination or at least two valid ordered stops. Theme permits no destination. Remove the new Guide start-date field and create undated Guides. Preserve stored legacy dates on edits. Verify title, empty or whitespace destination, manual/search/coordinates, route reorder, Theme, cancel, and successful draft navigation.
- [x] Unify title, description, route, categories, tags and months in Edit Guide details using the existing Guide/collection actions. Keep URL and lifecycle in Manage. A split save must show failure clearly and preserve inputs. Keep related post only where a supported persisted field exists.
- [x] In `GuideEditorPage`, `DayList`, `PlanDetails` and their helpers, use a connected timeline, a single day heading with adjacent Day options, a right-side Add to Day action, entry count and short item rows. Verify photos/fallback, types, time, menu and touch placement. Preserve exact day/entry identity, stable reorder and confirmation, add/edit/delete, and item-to-day moves.
- [x] Show Stay, Transport, Budget, Tips in day groups on their respective panels. Provide day-scoped add/edit controls. Preserve estimate currency/basis, explicit public Guide estimate consent, private underlying expenses, tips and connected-list behaviors. Review proposal-only multi-day checkout and day-only tips against actual contracts before exposing writes.
- [x] Preserve source-linked departures in Trips, canonical/link-only/invited sharing in Share, and existing archive, restore, slug, and exact-title deletion controls in Manage. Align headers/actions and verify view, share/copy/QR, revoke, and archive/delete cancel.

## 2. Trip creation and workspace

- [x] Use `TripsPage` and its existing source commands to choose blank, own Guide, eligible public Guide or Saved. With a start date and no explicit end, derive inclusive end from the effective copied itinerary. Preserve explicit end, date-only local-calendar semantics, undated private drafts, copy independence, and source-access checks. Verify source changes, invalid dates, cancel, and persisted plan dates.
- [x] Use one Trip details entry for name, overview summary, destinations and optional post. Keep departure, timezone, meeting and audience, expectations, and participation in their own focused forms. Preserve revision-based conflict handling and ensure unauthorized meeting details stay projected out.
- [x] Align Trip Plan to the Guide timeline with local calendar dates, compact rows, focused Add to Day, day options, private practical sections and Related lists after the itinerary. Retain day identity, reorder, day-one reschedule previews, fixed hosted-session review, pagination and audience-safe related lists.
- [x] Align Trip Share, Manage and Guests with the demo without conflating guest attendance, organizer access grants, lifecycle actions, and Trip participation. Verify role constraints before adding Team controls. Reuse an existing authorized owner/invitation contract if it supports the intended scope. Do not simulate check-in or paid booking in production UI.

## 3. Shared owner map

- [x] Use the existing owner map and route normalization for both types. Put filter, fit, zoom and selection on the canvas with phone-sized controls. Put the persistent stop list behind an explicit accessible control or expose it as the map-unavailable fallback. Keep repeat visits, exact View in Plan, retained selection, pagination, bounded coordinates and failure retry.

## 4. Public readers

- [x] Introduce a small shared visual cover, section rail and day rail. Match demo hierarchy, width, contrast and spacing. Put authorized host controls at top left, actions at top right, title, destinations and duration over the image, and Trip dates above its title. Keep accessible names, keyboard focus, signed-out allowances and fallback cover treatment.
- [x] Use `PublicGuideDetailPage`, `PublicTrip`, `DayNavigationView` and `ReaderMapPreview` to place the compact map before the section/day rails. Add or align the Details panel for authorized summary, logistics or consented estimate. Preserve URL day/section, practical navigation, source credit, selected map visit, Escape and focus restoration.
- [x] Surface only authorized map locations and Experience destinations. Keep private Trip budgets, hidden sections, revoked references and restricted meeting instructions out of the public payload. Preserve guest sign-in → same Trip → explicit join/request confirmation and Guide save/copy return through the existing auth path.

## 5. Review and UAT

- [x] Review independent edits before integration. Trace normal entry points, preserve UI labels and stable deep links, and verify no authorizations changed accidentally. Run the client typecheck and targeted tests for modified controls. Run the real SQL suites if changing an authoritative contract.
- [x] Start a loopback disposable candidate with seeded owner, Guide, Trip and public links. Compare the exact approved demo and candidate at 1440 px and 390 px. Capture Guide Plan, Map, Trips, Share, Manage and Trip Trip, Plan, Map, Share, Manage, Guests, both create dialogs, both readers, places, and map entry and return. Inspect text hierarchy, article widths, quiet borders, scrolling, keyboard focus, mobile hit targets, and spacing in the resulting screenshots.
- [x] Exercise create/edit/reload, day move and swap, repeat map visits, cancel/no-write, typed destructive-action confirmations in disposable records, linked-copy recovery, sharing/revocation, roles, joining and permission states. Run the registered M5 browser suite plus UAT-001, A01 and A04 on the exact code, using supported Node. Record actual failures and retries and verify fixture cleanup. Monitor no horizontal document overflow at 390 px and run any relevant touch variants. Physical phones, live OAuth/Maps, native sharing and real delivery remain distinct from local fixture evidence.

## Review before implementation

- The newest privacy rule governs older prototype examples. Trip budget data stays organizer-only. Preserve viewer permission gates; never invent an Experience destination or co-host grant.
- A Guide itinerary destination gate applies to new creation, not existing untitled destinations. Existing Guide dates stay stored. An implicit Trip end follows the selected source until the organizer explicitly supplies an end. Keep a manual end when switching source or editing start.
- The public demo uses an illustrative map. Use the application map and accessible fallback while matching its placement; layout fixtures do not certify live Maps, location permission or actual tiles.
- The demo includes sample check-in, a multi-day stay span and some sample Team actions. Align UI that has a verified contract. Where the desired action lacks a safe domain contract, document its precise missing capability and verify the supported app alternative.
- Accept the plan for implementation now. Record scope rulings and code/test receipts here as they become available.

## Acceptance matrix

Check each row in the real app. Use a seeded mapped Itinerary Guide, an empty Theme Guide, an independent copied Trip, a dated Trip with an eligible linked Experience, and an invited or confirmed guest. Include unpublished, inaccessible, and partially populated records. Compare the demo at the same viewport and scroll position where it has a corresponding screen.

| Surface | Exercise | Expected evidence |
| --- | --- | --- |
| Guides and Trips listing | Go to each center tab using pointer and keyboard. Reload each deep link. Change a topic and open a card. Open New Guide and Create Trip from their intended entry points. | Each tab keeps its own hero, topics and listing. App-level navigation stays intact. Correct cards and actions are reachable without overflow or a hidden focus target. |
| New Guide | Switch Itinerary and Theme. Try blank and incomplete destinations. Use named manual, search and coordinates, plus current-location success and denial where mocked. Reorder route stops, cancel, create, then reload. | Only valid itinerary destinations create a draft. Theme may omit its destination. Cancel does no write. A new Guide is undated, route identity and order survive reload, and the dashboard opens the new draft. |
| Guide header and Plan | Edit name, description, route, categories, tags and months. Preview and change cover. Open a day menu and Add to Day. Add, edit and move a mapped Place, item or linked Experience. Open the appropriate practical panel and switch days. Cancel a dirty dialog and inspect focus. | Photo-backed header and predictable actions. Connected timeline and day actions at both widths. Correct date-independent day and visit identities, attribution, privacy, and readback. Failed writes keep inputs and authoritative state recoverable. |
| Guide Map and Trips | Filter a day, hide and reopen the stop list, select coincident visits, use View in Plan, and revisit Map. Open Trips and follow a source-linked Trip. | Shared map chrome and usable fallback. Correct day/visit and focus return. Trips reflects persisted source links and owner access. |
| Guide Share and Manage | Switch audience in disposable data, copy and show QR, revoke old access, cancel slug and archive/delete confirmations, archive/restore a disposable Guide. | Audience and publication changes obey existing authorization. Private budgets remain projected out. Old links stop working. Buttons and dialogs are reachable and focus returns on cancel. |
| New Trip | Create blank without dates. Pick an owned or Saved Guide. Follow Create Trip from a public Guide. Change source, apply start-only and manual range, cancel and reload. | Explicit source identity, Day 1 and inclusive derived end where applicable, no silent explicit-end changes, private independent copy and valid authorization. |
| Trip header and Trip tab | Edit cover and clear override. Edit details and route. Edit departure, group origin, meeting and audience, expectations and participation. Cancel, save and reload each applicable form. | Clear separate cards and action placement. One logical Trip details entry. Revoked image and hidden meetup data stay unavailable. Reload reads saved values and dates in the selected Trip time zone. |
| Trip Plan and Map | Open day controls and Add to Day. Search/add/edit a mapped Place with attribution, add an eligible linked Experience, drag or move/swap/duplicate a day, and preview Change Day 1 and hosted conflict. Choose cancel and confirm routes. Filter Map and return to the same visit. | Stable IDs and correct local calendar slots. Automatic shift never mutates the independent Experience. Private Stay/Transport/Budget/Tips projections follow policy. Related lists remain scoped. Bounded map continuation and fallback still work. |
| Trip Share, Manage and Guests | Inspect public, link-only and invited sharing. Send or inspect an editor invitation and access the editor entry via the authorized account. Join/request as guest and check roster and cancellation. Exercise archived history and revoked access where the browser case provides a fixture. | Editor grants and participant attendance are separate. Owner, editor, guest, and signed-out actions obey existing scope. Cancel keeps prior state. Archive and restore preserve the established Timeline policy. |
| Both public readers | Inspect photo cover and action/host placement with long text and no image. Use Overview, day/date, Details and permitted practical sections. Open Place and Experience. Expand map, open nested Place, close each with Escape, and verify selection, URL and focus. Try using touch and via keyboard. | Desktop and phone hierarchy and legibility. Controls act on the projected records. No horizontal page overflow. No private Trip budget or unauthorized meetup, contact, section, or linked-route detail. No synthetic invitation or join write after an auth return. |

Run viewport comparisons at 1440 and 390 CSS pixels. Use 768 and 320 pixels to check layout transitions and constrained content. For every failure, record the exact route, viewport, role, steps, expected behavior, observed behavior, and verified rerun. Keep fixture limitations separate from verified behavior.

## Implementation review and first receipts

- Owner Guide edits reuse the versioned writer. Legacy Guide identity and plan edits use existing separate writes, compare the prior identity for conflict, keep unsaved data on a recoverable partial save and leave existing dates intact.
- Trip copy resolves the effective itinerary within the create transaction and computes the inclusive civil end from it when omitted. The Trip details form skips unchanged writes, uses the revision returned from the preceding write, and keeps an unfinished route editable after a partial save. The Team card uses the existing invited-editor policy. Co-host credit and the guest roster have their own projections.
- Both owner maps stay mounted after the Map tab is first opened for the current record. Their selected visit and the stop list remain available when returning from Plan. Public readers reuse the existing eligible Place viewer, retain day/section in the URL, and display Trip dates as local-calendar labels.
- Guide estimate basis is projected with the amount and currency only when consent is active. The legacy planning tier and itemized budget fields remain private. The Trip reader renders expectations and audience-authorized meetup in Details.
- The local SQL fixture passed 21 tests in five suites and cleaned its owned PostgreSQL environment. This run exercised the integrated server edits in the working copy at base fc650157, including start-only copy dates, inherited-cover revocation, public Guide estimate consent and basis, final mapped stop protection, and public Trip section privacy.
- Existing contracts still do not persist a Guide related-post URL, a separate multi-day checkout boundary, or an independent day-level tip. A publicly visible catalog Experience with an eligible title but no projected destination remains readable as text; the UI opens only a server-projected route. Real email, live provider behavior and physical-device validation remain separate from local qualification.

## Qualification of 67b55d6f

- Latest client typecheck passed. The combined client suite passed 1,431 tests in 157 files across the Guide and Trip workspace, public routes, sharing, Saved, participation, and sign-in return.
- The exact committed code passed M5 with 16 of 16 registered browser variants. Chromium covered the core organizer, owner-editor and guest interactions. The 25-day copy recovery journey also passed in Chromium touch, Firefox, WebKit, and WebKit touch. [M5 receipt](../../../.artifacts/phase1/43aa9ae15bf7793594b14fa191b5142b.json)
- Eight additional Chromium variants passed, covering [Guide map pin identity, fullscreen return and retry](../../../.artifacts/phase1/dbe37df30e2affcdd31944ac1049b5e2.json), [sign-in return and cancellation](../../../.artifacts/phase1/f6cbbdbddd058b34a5ea50fd60d62834.json), [restricted QR rotation](../../../.artifacts/phase1/e78bf567cd651cd649b1ea9faa0bdc2a.json), [individual invitations](../../../.artifacts/phase1/4c66fde4387a5ca7e440d6c294db57e9.json), and [profile appearance and visibility](../../../.artifacts/phase1/436e40d850c641a4da78a4e2858531c1.json). All browser fixtures reported clean disposal.
- Seven disposable PostgreSQL suites passed 29 tests on the exact committed code. The run includes Guide publication and budget redaction, public plan filtering, independent Trip copies, authorized source-cover inheritance, Trip section privacy, cutoff and daylight-saving rules, and archive/restore with guest history. The fixture reported clean disposal.
- The independent review caught a legacy intermediate-place edit that lost the stored route date and an outdated Guide Details form that could reuse a newer saved revision. A place change now keeps the stop ID and date, and the Guide writer rejects the outdated form before a second write. Browser verification also caught a Trip day menu that covered the next action, an ambiguous time-zone label, and Windows loopback proxy connection failures. The release fixture reuses loopback connections and passed with its normal authority and result checks in place.

## Final responsive comparison on 2fdc3ac0

- The last visual pass corrected the desktop reader width. An application CSS rule had stretched both public covers to 1,392 px at a 1,440 px viewport. The shared reader now puts both covers and map previews at the demo's centered 1,140 px content width. The change is confined to the two reader containers.
- Captured 244 demo and application screenshots at 320, 390, 768, and 1,440 CSS pixels. The comparison covered each Guide and Trip owner tab, the existing two-tab listing, creation and edit forms, public Journey and Details, selected days, expandable maps, and Place viewer keyboard return. All measured application surfaces had zero horizontal page overflow. The two primary review widths, 390 and 1,440, include the focused edit forms. The fixture map provides interactive markers and fallback lists, with live tiles outside this evidence.
- Tested permanent deletion on a disposable Guide at 390 px and a disposable Trip at 1,440 px. An incorrect name disabled confirmation, cancel caused zero writes, the Trip dialog returned focus on Escape, and exact-name confirmation returned a successful write followed by a 404 readback from each record. The seeded review Guide and Trip remained available.
- The final reader-width change passed client typecheck and 86 focused public reader and theme tests. Remaining release verification covers physical iOS and Android devices, live Google sign-in and maps, native sharing, and real invitation delivery.

- The exact reader build passed all 16 [M5 browser variants](../../../.artifacts/phase1/0f687760e247538cbba6d550fd888458.json), the [Guide map and retry case](../../../.artifacts/phase1/54782f03e1b392eaaadbf91073d585ee.json), and four [sign-in return and cancellation cases](../../../.artifacts/phase1/ced603b6b47ebc75d025d6cfa50bf2d1.json). All three fixtures reported clean disposal.

With the project's supported Node runtime, the browser entry point is:

```powershell
node --import tsx scripts/phase1-browser-fixture.ts --ack TASK4_FIXTURE_OWNED_DISPOSABLE_PG15 --stage M5
node --import tsx scripts/phase1-browser-fixture.ts --ack TASK4_FIXTURE_OWNED_DISPOSABLE_PG15 --case UAT-001
```

Run these from the isolated checkout's `tunes` directory. Select `A01`, `A04`, `A05`, or `G05` through the same single-case argument for the supplemental browser checks.
