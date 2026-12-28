# Trip discovery and reader follow-up implementation plan

The public Trip listing and its pin belong to the profile. A Trip's audience still belongs to the Trip. Both public readers use the same stop-card width and sticky itinerary controls. The signed-out participation action describes what the visitor wants to do and gives a clear sign-in step.

This follow-up implements the product review against the [Guide and Trip review](../../product/guide-editor-review.md). The existing preview, Guide publication, and Trip sharing remain available while a new isolated preview is qualified.

## Review focus

- Changing a profile tab or its pin must avoid changing a Trip's audience. Previously hidden public Trips must stay hidden until an organizer explicitly republishes them.
- Draft, invite-only, unlisted, and archived Trips must stay out of the public Trips list. Existing canonical Trip URLs must continue to work for eligible viewers.
- Sticky controls must follow the scroll root that actually moves, occupy their original layout space, and avoid covering content at the top. Preserve optional sections, selected dates, and phone overflow.
- Search must use the public itinerary only. Repeated place names on different days need distinct results and must open the correct day and card. Notes and names from hidden or private records are outside this control.
- A failed sign-in launch must leave a visible retry. Successful sign-in returns to the exact Trip and still requires participation confirmation.

## Reader presentation and search

- [x] Add a shared in-flow sticky block in `PublicJourneyReader.tsx` and mount it for Guide and Trip. Place the section row over the Overview/day row, beneath the public header's reserved offset. Remove the Guide's route-local fixed positioning.
- [x] Use the Trip's single-column full-width Journey card layout in `DayNavigationView.tsx`. Keep the current links, photos and details behavior. Remove the avatar outline on public covers and strengthen the departure date in the shared cover.
- [x] Add a compact Find a stop control to the Journey block. Search the available public stop names and identify the day. Select Journey and the target day, then focus the matching visit. Keep the phone day row swipeable.
- [x] Verify both public routes at desktop and phone widths with scroll down and return, mixed image/text cards, distinct repeated stops, and optional sections.

## Public Trip participation

- [x] Show Request to join and Join as the primary public Trip actions. Use a sign-in confirmation for signed-out visitors. Keep failure feedback above the auth-generation remount in `ParticipationPanel.tsx`.
- [x] Test dismissed and failed sign-in, retained return intent, and explicit confirmation after return. The review fixture may simulate a provider, while any disabled sign-in must explain itself.

## Trips profile category

- [x] Add a revisioned Trips profile setting to the existing account contract and use the existing pinning limit. Keep Trip discovery fields separate from the recommendation content enum and existing Guide settings.
- [x] Expose a bounded public Trips list and count by handle, filtered through the actual Trip audience, profile visibility, and lifecycle checks. Wire the public Trips tab to a dedicated listing with the existing Trip metadata. Keep the organizer Guides and Trips entry points together and leave topic filters out.
- [x] Separate direct Trip publishing from the Guides tab with a compatibility guard for previously hidden public Trips. Verify old and new accounts, direct links after a profile tab is hidden, Settings save and pin ordering, private and archived omissions, and unrelated category preservation.

## Final verification

- [x] Run focused reader, Settings and navigation tests, client typecheck, migration contract checks and disposable PostgreSQL coverage. Review a fresh seeded browser build and exercise organizer Settings, public listings, both readers, and sign-in feedback. Record the exact scope and any provider limitations. Deployments and production data are outside this review.

The focused client run passed 141 tests in nine suites, and client typecheck passed. The migration contract passed 20 checks. Ten integration tests passed against disposable PostgreSQL across discovery, content visibility, stop photos, lifecycle and budget privacy. A01 passed four browser cases using a simulated local Google provider, including cancelled and retried sign-in for the same Trip and explicit confirmation after return.

The local Chromium preview ran against disposable PostgreSQL at 390px and 1360px. The organizer enabled Trips visibility, switched to manual pinning, pinned Trips, and read back both changes without changing Guides visibility. In a signed-out session both article rails stayed in place during scroll and returned to their original positions at the top, both sets of stops filled the content column, and searching for Amed selected the correct day and focused its stop. The public Trip decoded both seeded stop photos, and the disabled preview Google endpoint left a visible retry. Real Google, the live maps renderer, and physical phones were outside the local fixture.

The first broad browser run exposed an HTTP 429 on the organizer's Trip summary after a reload and a cross-browser harness race where a GET could consume a POST interception. Settings now uses a separate authorized count of eligible Trips, and the original Trip read and write limits are unchanged. The count tests exercise anonymous denial, owner scope, and the independence of the profile setting. After the change, three focused database tests, 118 Settings and navigation tests, client typecheck, and 20 migration checks passed. The final preview build `3f9690107` passed A01 (four cases) and the Guide full-screen map pin, overlay, and retry regression UAT-001 with the fixture renderer.

The final build passed all 16 registered M5 Guide and Trip browser variants across Chromium, Firefox, WebKit and their configured touch projects. The run included Guide creation and removal, copy and link revocation, private Trip creation, schedule editing, cover removal and reload, confirmed guest history, and the 25-day retry flow. The A01, UAT-001, and M5 test databases all reported clean disposal. The separate loopback preview remains available for organizer and signed-out review.
