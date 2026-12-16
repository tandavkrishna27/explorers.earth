# Guide, Trip and Explore checkpoint

Guide editing now has dedicated Stay, Transport, Budget and Tips panels. Add day sits outside the scrolling strip. The list picker loads past the first page. Budget totals use exact minor units, and public Guide totals use only entries still visible through their selected source. The upgraded public projection shows v3 entries in saved order with their time labels. The draft editor checks that an itinerary has a mapped stop before publishing when the Guide writer flag is enabled.

Trip rehearsal supports a new private itinerary or a copy of a Guide, a private Trips list, and owner schedule updates. A timed departure uses the same timezone resolver as Experiences and creates a view-only attendance pool. Date-only Trips have no pool. Shortening a schedule leaves later days in the itinerary and labels them unscheduled. A second copy uses a fresh category revision after the first copy changes that revision.

Explore is reserved for new handles in the shared validator. Its query and geometry contract covers the category catalog, explicit region input, valid zero coordinates and date-line viewports. The public Explore route and geographic data qualification remain open.

## Evidence

- Frontend Guide and route regression tests passed 125 cases. PostgreSQL verified that revoking one Guide source removes its recommendation, tip, cost and travel leg even while another list remains public.
- Mobile Chromium T01 passed Theme creation and itineraries of 1, 7, 25 and 60 days, including invalid lengths and reopening.
- Trip integration and schema tests passed 97 cases. Separate deployment and restore contract checks passed 156 cases. Explore query contract passed three cases.
- Still open are cross-day stays and standalone expenses in the complete editor, server-side itinerary publication eligibility and QR parity, Trip export and full Trip participation, public Explore, the remaining end-to-end journeys, manual UAT and release qualification. Approved legal wording is still deferred as agreed.
