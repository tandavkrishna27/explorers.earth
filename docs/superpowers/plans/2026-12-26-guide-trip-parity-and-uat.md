# Guide and Trip layout parity and UAT

**Goal** Restore one consistent organizer listing for Guides and Trips, then bring the owner workspaces and public readers into line with their reviewed interactions.

**Baseline** The design parity worktree at `2d3a8eec`. The organizer listing follows the existing application and the user’s clarification about the centered tabs. Use the reviewed demos and `docs/product/guide-editor-review.md` for the Guide and Trip workspaces and public readers. The current public profile keeps its established access and theming.

## 1. Organizer Guides and Trips listing

- [x] Extend the common dashboard actions test to cover a separate centered Guides/Trips row below the creation and visibility actions, a persistent active state, and readable controls in the dark dashboard.
- [x] Give Guides and Trips the same listing width, hero treatment, topics region and card grid. Keep Guide pins, archive, ordering, visibility and creation behavior. Move the existing Guide location filter into its own Topics region. Use persisted Trip destination labels for Trip topics.
- [x] Add the minimum authorized Trip list metadata for topics, cover and audience. Keep the existing owner filter, limits, source Guide linkage and lifecycle outcomes. Reuse the established Trip cover authorization. Verify drafts, archived rows, no-image fallbacks and another owner.
- [x] Start the Trip hero from the nearest eligible upcoming public Trip, fall back to a clear empty state and keep all owned Trips in the listing. Keep the existing creation flow and deep links working from the header, listing card, Guide and Saved paths.
- [x] Verify switching views, filtering topics, opening a card, reloading, empty and archived states, and normal creation on desktop and phone widths.

## 2. Guide and Trip owner workspaces

- [x] In the Guide Plan replace the persistent My lists and mapped-stops sidebar and phone sheet with the full-width itinerary and the existing Add-to-Day search. Show the day rail in Itinerary, use a single Add day action and put the entry count and Add to Day within each day card. Keep all existing day and item mutations and related lists.
- [x] Restore exact selected stop and day when the organizer returns to Map from Plan. Keep a usable alternate list and the no-coordinate and provider-failure paths.
- [x] Review Guide Trips, Share and Manage against the demo, using the existing source-copy, access and lifecycle commands. Use Guide-specific labels and the authoritative visibility projection.
- [x] Close verified Trip workspace gaps in cover and date/place presentation, tab keyboard navigation, focus during departure cancel and readability of the inline Place form. Keep audience and guest eligibility, date-zone validation and related Experience independence.
- [x] Verify the normal owner route, existing Guide and Trip rows, cancellation without writes, lifecycle confirmations and privacy.

## 3. Public Guide and Trip readers

- [x] Use real keyboard-activatable controls for eligible Guide places and return focus to the originating visit after closing. Preserve the existing Place viewer, distinct repeated visit identities, theme portal and public section access.
- [x] Check public map launch, active day, close and reload on both routes. Reconcile the known deep-link visibility test with actual animation timing using a browser check as evidence.
- [x] Keep organizer-only information and controls outside public payloads and maintain Trip budget privacy across all audiences. Verify direct public, link and independently restricted records without widening discovery.

## 4. Qualification and review

- [x] Run focused client tests, typecheck, scoped SQL for changed owner and reader paths, registered M5 browser journeys, and the Guide map regression on the candidate. Report first-run failures and isolated retries separately.
- [x] Exercise the reviewed desktop and phone paths with disposable fixtures, record which cases used the test map adapter and flag physical device, live map, native share and real Google checks separately.
- [x] Compare the final candidate to the original app listing and the approved workspace and reader demos. Report gaps against the Guide and Trip interaction checklists with evidence. Keep deployment and rollout separate from this local implementation.

## Plan review

The listing owns presentation and owner-authorized listing metadata only. Public readers own the interaction and focus fixes. Schedule, access and lifecycle writes remain the existing authoritative commands. Review scenarios include empty listings, terminal Trips, old rows with no route or image, repeated visits, cancel without writes, audience changes during sharing and independent Guide and Trip copies.

## Review record

- The organizer listing follows the existing app layout. The centered Guides and Trips links keep the common visibility and creation actions. Both render inside the same dashboard column and keep independent hero, topics and card content. Guide keeps its existing pinned Top Picks and sample fallback. Trip Top Picks selects up to three nearest upcoming, effectively public owned Trips. Public readers retain their category and profile theme and public listing scope.
- Guide review covered create, Edit Details, Plan, Map, originating Trips, Share and Manage. The Plan uses full-width day cards, one Add day action and per-day Add to Day. Guide reorder uses the existing revisioned writer for each storage version. Drag and menu actions preview the new order. Cancelling leaves the itinerary unchanged. Versioned Place cards and map stops share the public Place viewer, with per-visit identity and authorized photos.
- Trip review covered listing, creation, cover and all six workspace tabs, departure/date confirmation, day order and fixed-session independence, public reader and the invited participant lifecycle. The audience tests verify that a profile-hidden Trip is excluded from Top Picks while still available to its owner, and that restricted meeting details and Trip costs stay outside public data.
- The 1440 px and 390 px preview walkthrough exercised both listings, normal creation cancel, each owner tab, public profile listing, both public readers, keyboard focus and selected-day return. The preview uses fixture sign-in, a map adapter and disposable PostgreSQL. No Guide or Trip writes occurred in the read-only visual walkthrough.

## Qualification boundary

- The full app-wide Phase 1 discovery guard still reports 25 unregistered case IDs. The required Guide/Trip M5 inventory is independently executable. Real iOS/Android, live Maps and Google OAuth, native share, screen-reader and external delivery are outside the local receipt.
- Public Guide Experience entries show their authorized titles. Linking the full Experience still requires a public destination in the Guide projection. Place detail actions and media are covered here.
- All work remains on the isolated local candidate. The preview uses loopback and disposable fixture identities/data. Production, deployment, merge and rollout are outside this change.

## Verification

Candidate `567cbb95` on `codex/guide-trip-design-parity`, through migration `0122_trip_listing_cards`. This report documents that code snapshot.

| Check | Evidence |
| --- | --- |
| Client and types | 636 passing tests in 90 files across Guide and Trip editors, public readers, sharing, Authentication, Saved and Participation. Client typecheck and diff check passed. |
| Disposable PostgreSQL | 19 passing tests across Trip copies and audience and section disclosure, Guide publication, and public plan projection. The server and migration diff is unchanged since this SQL run. |
| Migration and restore contracts | 31 passing checks. |
| Browser M5 | 16/16 passed in one run on the supported Node executable, covering Chromium, Chromium touch, Firefox, WebKit and WebKit touch. Run `c386008687db5560b282d0f20faf04c1`, with clean fixture teardown. |
| Public map, authentication and QR | UAT-001 1/1 (`94839acc52225322d5269db1714f58ea`), A01 4/4 (`eacbdb4ca9445353d5c28fbdd1b68fe0`), A04 1/1 (`ad57f0f3c434e1fd78f21cd5fbe1d7bf`). Disposable fixtures cleaned. |
| Visual browser walkthrough | Screenshots at 1440 px and 390 px on the same candidate. Both listing heroes matched in width and position. Guide Share, Map filter and day-order controls passed dark-theme contrast checks. |

The first final-candidate matrix run `87a124902ed7fb4af196e6c0171a41a9` passed 12/16. The remaining four variants encountered Vite loopback `EADDRINUSE` and HTTP 502 responses. Each passed in isolated retries on the same code revision. T01 `9e32d4d8e2757785a074207e5d449b4e`, T02 `c120f2372d3dde02c9b8b4ba5f281c0e`, T04 `313a1c7ecea2580972ce58cbe45facbf` and T05 `4be061dad907069e9c8326f512bb18d7`. The final full run used the installed Node 24.22.3 executable, within the project’s supported range. Earlier runs used Node 24.14.0.

The browser receipts are under `.artifacts/phase1`. The loopback preview was verified with organizer and signed-out visitor contexts. Its optional teardown is `.artifacts/preview-runtime-parity-release-review/stop-preview.ps1`.
