# Qualification checkpoint

## Current implementation evidence

- The Trip editor can add a mapped Place or select an existing public recommendation from a specific source list. The focused PostgreSQL and mobile Chromium tests exercise provenance, source revocation and persistence. The picker also accepts public hosted dates, public lists and eligible direct saves, including private lists the editor owns. A public Trip omits a private list. Date links leave the Experience’s RSVP and capacity independent. Source-only saves, linked-date warnings and the full Trip acceptance journeys remain open.
- Explore has paged and sortable worldwide results, category and profile filters, and a headerless desktop split view with a floating visitor menu. On phones, Map view keeps a collapsible results sheet with drag and keyboard controls. List view restores the previous camera when returning to the map. The first detail panel shows public recommendation notes and the selected profile’s opinion first, with expandable additional recommenders. Category-specific metadata, map origin, and action flows remain open. The initial detail view caps opinions at 25 while preserving the full recommender count.
- The local delivery suite passed all 16 integration cases against isolated PostgreSQL. A real provider send and receipt on the release candidate remain to be verified.
- The strict browser preflight stopped before execution because required variants for 57 case IDs are missing. The focused Chromium T08 and X01 rehearsals only qualify the paths they exercise. Run the complete automated matrix and independent manual UAT on an identified release candidate. Retest all 16 original UAT findings there. Approved legal copy stays deferred.


The mobile Chromium Trip rehearsal creates a private Trip, adds a timed Bali departure, and verifies the resolved start after loading the owner workspace. Its accepted test is a subset of T08. The complete T08 journey still includes linked Experience conflict handling, public date views and cutoff behavior.

Explore grouping uses a zoom-dependent grid, distinct targets per cell, and a stable eligible point within the current bounds. Grouping tests cover repeated recommendations, city separation, narrow bounds and the date line. The gated Explore map uses this helper for public Places, with a worldwide list fallback. PostgreSQL coverage includes zero latitude and public source revocation. Other categories, profile-origin consent, full detail navigation and release-map qualification remain open.

The qualification report validator requires complete metrics and checks build identity, age, supported scale, independent processes, permission and seat invariants, retries and latency. It is a report contract. The seeded scale runner, independent performance evidence, manual UAT and release qualification remain open.
