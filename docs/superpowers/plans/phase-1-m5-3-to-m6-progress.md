# Guide, Trip and Explore checkpoint

Guide editing now has dedicated Stay, Transport, Budget and Tips panels. Add day sits outside the scrolling strip. The list picker loads past the first page. Budget totals use exact minor units, and public Guide totals use only entries still visible through their selected source. The upgraded public projection shows v3 entries in saved order with their time labels. The draft editor checks that an itinerary has a mapped stop before publishing when the Guide writer flag is enabled.

Trip rehearsal supports a new private itinerary or a copy of a Guide, a private Trips list, and owner schedule updates. A timed departure uses the same timezone resolver as Experiences and creates a view-only attendance pool. Date-only Trips have no pool. Shortening a schedule leaves later days in the itinerary and labels them unscheduled. A second copy uses a fresh category revision after the first copy changes that revision.

Explore is reserved for new handles in the shared validator. Its query and geometry contract covers the category catalog, explicit region input, valid zero coordinates and date-line viewports. The public Explore route and geographic data qualification remain open.

## Evidence

- Frontend Guide and route regression tests passed 125 cases. PostgreSQL verified that revoking one Guide source removes its recommendation, tip, cost and travel leg even while another list remains public.
- Mobile Chromium T01 passed Theme creation and itineraries of 1, 7, 25 and 60 days, including invalid lengths and reopening.
- Trip integration and schema tests passed 97 cases. Separate deployment and restore contract checks passed 156 cases. Explore query contract passed three cases.
## Guide copying and Trip export

- Owners can make an independent, private Guide draft. Replaying a copy request returns the same draft, and the copy gets new section and local entry identifiers. The owner’s planning notes are preserved. A private source cannot be copied by another account.
- A Trip owner can start from a Guide in the Trips form and can export the loaded itinerary as a separate Guide. It preserves planning fields including budget and itinerary order. The Trip's dates, attendance pool and grants stay with the Trip. Trip details load 15 days at a time. Export reads the full itinerary on the server and rejects revision changes or missing pages before writing a draft.
- Chromium passed the Guide creation and phone layout journey, ordered map pins and retry, QR download and scan followed by revocation, and zoned Trip departure followed by export. T02 and T08 cover part of their acceptance rows. The first export browser run logged a category content-snapshot 503 outside the asserted export path. The subsequent run covered both export and creating a second Trip from the exported Guide, with no 503 logged.
- Mobile Chromium verified all 60 Trip days can be loaded and exported from the first page. PostgreSQL checked order, distinct IDs, budget, access and stale revision rejection in the 60-day round trip. These checks used disposable local fixtures.

Copied Guides retain a durable source link. Public credit follows the source Guide’s visibility. Scoped entries require their exact public list and recommendation, including when converting a legacy list item with a confirmed source. Existing copies hide revoked entries. New copies of a plan with inaccessible entries require review. Trip copy and export now retain the exact selected recommendation. A revoked source is unavailable in an existing Trip or exported Guide and a new export requires review. Cross-day stays and standalone expenses, the remaining browser scenarios, manual UAT and release qualification are also open. Legal wording remains deferred as agreed.

Trip departure management now has overview, sharing and people controls, a public route, Timeline entries, owner-configured participation and an attendance pool independent of any Experience. Invitation grants allow editing the title and notes of days on that departure. Owners can confirm a schedule change with participants retained or cancel the departure and queue notices. Trip days now support adding, moving, deleting, and editing ordered content, with shared stay, transport, budget, and tips panels, plus checklists. Public Trip pages load ordered itinerary detail with exact-source redaction. Trip days can search mapped places and add public catalog recommendations from an exact source list. The public picker covers catalog recommendations. Hosted Experiences, private Saved picks, and whole lists still need picker support.


## Acceptance status

The local delivery integration used the real restricted worker and queue with a captured synthetic mailbox. The recipient could use the invitation token, while another signed-in account could not. Delivery through a configured external provider remains open.

The full browser acceptance command stopped before launching because required variants are missing from the registry, including T03–T07, T09, G04 and the remaining cross-journey, Explore and device scenarios listed by preflight. Focused T08 passed in the disposable fixture. Manual release UAT remains open pending a named deployed candidate, an independent tester, real devices and the release integrations.
