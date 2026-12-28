# Public Guide and Trip Top Picks Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans for the implementation and verification below.

**Goal** Organizers choose and order Top Picks. Public Guides and Trips show those picks above their full listings using one responsive presentation.

**Architecture** Guides reuse the existing published collection pins. Trips store an independent ordered selection per organizer, write through an authenticated compare-and-set command, and read through the existing public discovery policy. Both pages keep their existing card links and pagination.

**Scope** The approved discussion calls for dashboard-controlled Top Picks, the same public placement as Movies and Games, and removal of the Guides heading, count, and search/filter panel. The profile navigation, visibility, theme, and full cards stay available. Work is local against disposable fixtures.

## Plan and review

- [x] Add migration `0130_trip_top_picks.sql` and register it in the ordered migration inventory. Store five ordered picks per owner account with cascading Trip deletion. Export narrowly scoped owner and public queries. Lock each owner's account for writes, compare the submitted previous order, and recheck eligibility for new pins. Reads suppress unpublished, restricted, cancelled, ended, completed, archived or profile-hidden Trips. An owner can remove a previously selected Trip whose eligibility changed. Empty saved order clears the showcase.
- [x] Wire `PATCH /trips/top-picks`, `GET /trips` and the first public Trip listing page. Keep existing list cursor semantics and shape. Select public picks from all eligible Trips, including outside the first listing page. Add disposable SQL coverage for auth, duplicates, foreign records, stale order, retries, reorder, clear, and visibility changes. Reuse the dashboard Top Picks manager for staging, moving, saving, failure and cancellation.
- [x] Add a shared responsive public Top Picks component with desktop thumbnail controls, swipeable slides, accessible links, and existing card focus restoration. Use authorized covers and titles, retaining Trip dates and Guide itinerary duration. Hide the section when empty. Replace the Guides Featured variant and remove the redundant listing controls. Keep both full grids and native detail routes.
- [x] Review the final diff and run the migration, disposable SQL, client typecheck and focused client suites. Exercise organizer selection, cancel, reorder, reload, public visibility, full list, mobile/desktop navigation, and no-picks with a registered browser fixture. Record pass counts separately from physical device or manual sign-off.

## Review focus

- A previously public pick may become ineligible; the public response must suppress it in the same database read as the listing.
- Guide pins, Trip picks and profile-tab pinning must remain independent.
- A stale dialog must preserve a concurrent save and a retried identical save must leave the same order.
- A selected Trip can sit beyond the first public listing page or the fifty most recent owner cards.
- Browser Back must restore the exact hero or grid link. Empty picks must leave ordinary cards and status messages available.

## Acceptance matrix

| Surface | Scenarios |
| --- | --- |
| Guide dashboard and public listing | Empty showcase, organizer pins a published Guide, public link opens the exact Guide, existing cards stay reachable, old search and count are gone |
| Trip dashboard | Public candidates, disabled draft, close without saving, save and reload ordered picks, handle a stale order after a concurrent save |
| Trip public listing | Empty showcase, placed above the full listing, dates and cover fallback, thumbnail selection, correct Trip route, Back restores the selected link, privacy change removes the Trip |
| Trip API and database | Anonymous write rejected, another owner's and private Trips rejected, duplicate and over-limit writes rejected, retry and stale order, clear all, profile visibility, link access, picks beyond page one |
| Browser environments | Desktop Chromium, Firefox and WebKit. Emulated Android Chromium and iPhone WebKit. Physical phone and manual visual sign-off remain separate. |

## Verification receipts

- Phase 1 M5 passed all 21 browser variants and cleaned its disposable database. Receipt `6429bff5dffff99b732eef99d2c39bad`. This run preceded the final stale-order recovery message and its added assertion.
- The final focused client run passed 41 tests across nine files, including the stale-order recovery, public navigation, cover fallback and shared manager.
- The migration contract passed 20 tests. Eleven disposable PostgreSQL tests passed across the Top Picks and profile discovery suites and the Guide publication, Trip section and Trip budget privacy suites. Both SQL runs cleaned their fixtures.
- The whole Tunes typecheck reported existing diagnostics in its legacy client. It reported zero diagnostics in the changed runtime files.
- The final T07 rerun passed all 10 browser variants after checking the real concurrent save in each browser profile. Receipt `ead5b8146392d3462a4a009b15864238`. The fixture cleaned up. The final Explorers client typecheck and Git whitespace check passed.
