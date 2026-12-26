# Guide and Trip layout parity and UAT

**Goal** Restore one consistent organizer listing for Guides and Trips, then bring the owner workspaces and public readers into line with their reviewed interactions.

**Baseline** The design parity worktree at `2d3a8eec`. The organizer listing follows the existing application and the user’s clarification about the centered tabs. Use the reviewed demos and `docs/product/guide-editor-review.md` for the Guide and Trip workspaces and public readers. The current public profile keeps its established access and theming.

## 1. Organizer Guides and Trips listing

- [ ] Extend the common dashboard actions test to cover a separate centered Guides/Trips row below the creation and visibility actions, a persistent active state, and readable controls in the dark dashboard.
- [ ] Give Guides and Trips the same listing width, hero treatment, topics region and card grid. Keep Guide pins, archive, ordering, visibility and creation behavior. Move the existing Guide location filter into its own Topics region. Use persisted Trip destination labels for Trip topics.
- [ ] Add the minimum authorized Trip list metadata for topics, cover and audience. Keep the existing owner filter, limits, source Guide linkage and lifecycle outcomes. Reuse the established Trip cover authorization. Verify drafts, archived rows, no-image fallbacks and another owner.
- [ ] Start the Trip hero from the nearest eligible upcoming public Trip, fall back to a clear empty state and keep all owned Trips in the listing. Keep the existing creation flow and deep links working from the header, listing card, Guide and Saved paths.
- [ ] Verify switching views, filtering topics, opening a card, reloading, empty and archived states, and normal creation on desktop and phone widths.

## 2. Guide and Trip owner workspaces

- [ ] In the Guide Plan replace the persistent My lists and mapped-stops sidebar and phone sheet with the full-width itinerary and the existing Add-to-Day search. Show the day rail in Itinerary, use a single Add day action and put the entry count and Add to Day within each day card. Keep all existing day and item mutations and related lists.
- [ ] Restore exact selected stop and day when the organizer returns to Map from Plan. Keep a usable alternate list and the no-coordinate and provider-failure paths.
- [ ] Review Guide Trips, Share and Manage against the demo, using the existing source-copy, access and lifecycle commands. Use Guide-specific labels and the authoritative visibility projection.
- [ ] Close verified Trip workspace gaps in cover and date/place presentation, tab keyboard navigation, focus during departure cancel and readability of the inline Place form. Keep audience and guest eligibility, date-zone validation and related Experience independence.
- [ ] Verify the normal owner route, existing Guide and Trip rows, cancellation without writes, lifecycle confirmations and privacy.

## 3. Public Guide and Trip readers

- [ ] Use real keyboard-activatable controls for eligible Guide places and return focus to the originating visit after closing. Preserve the existing Place viewer, distinct repeated visit identities, theme portal and public section access.
- [ ] Check public map launch, active day, close and reload on both routes. Reconcile the known deep-link visibility test with actual animation timing using a browser check as evidence.
- [ ] Keep organizer-only information and controls outside public payloads and maintain Trip budget privacy across all audiences. Verify direct public, link and independently restricted records without widening discovery.

## 4. Qualification and review

- [ ] Run focused client tests, typecheck, scoped SQL for changed owner and reader paths, registered M5 browser journeys, and the Guide map regression on the candidate. Report first-run failures and isolated retries separately.
- [ ] Exercise the reviewed desktop and phone paths with disposable fixtures, record which cases used the test map adapter and flag physical device, live map, native share and real Google checks separately.
- [ ] Compare the final candidate to the original app listing and the approved workspace and reader demos. Report gaps against the Guide and Trip interaction checklists with evidence. Keep deployment and rollout separate from this local implementation.

## Plan review

The listing owns presentation and owner-authorized listing metadata only. Public readers own the interaction and focus fixes. Schedule, access and lifecycle writes remain the existing authoritative commands. Review scenarios include empty listings, terminal Trips, old rows with no route or image, repeated visits, cancel without writes, audience changes during sharing and independent Guide and Trip copies.
