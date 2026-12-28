# Public Trips Presentation Implementation Plan

**Goal** Keep public Guide and Trip controls readable while scrolling, show the organizer's public photo in a true circle, and make the Trips listing easier to browse.

**Scope** Public Guide and Trip readers, the public Trips listing, and disposable review data. Preserve existing public access, profile media eligibility, canonical URLs, and organizer workflows. Use the same current theme tokens and native browser history.

**Architecture** `PublicProfileThemeProvider` controls the fixed header surface on the relevant routes. `PublicBranding.css` and `PublicJourneyReader` share the dock background. `PublicJourneyHost` keeps the photo separate from its tap target, while `PublicTrips` owns the listing's history entry and uses the same authorized listing API for fresh and Back navigation.

**Verification tools** Vitest and client TypeScript for the React surfaces. Playwright against the app and an owned disposable PostgreSQL database for the preview. The [previous follow-up](2026-12-28-trip-discovery-and-reader-follow-up.md) covers the underlying publication, participation, and privacy contracts.

## 1. Public header and avatar

- [x] Measure the fixed header and sticky section/day rail at the top and while scrolling. Add a theme-backed header surface covering the full reserved space on the relevant public routes once they scroll. At the top, restore the current transparent header and artwork contrast.
- [x] Keep the avatar's colored circle on the square photo crop only. Preserve a 44px keyboard and touch target, the host profile link, and the initials fallback. Exercise both a real public photo in the preview and a host with no usable photo.
- [x] Verify desktop and phone scroll, top reset, light and dark theme ink, day and section selection, and opening and closing stop details.

## 2. Trips listing

- [x] Give each card a taller, consistently sized cover, a descriptive title, a distinct date treatment, and a quieter route. Keep the whole card as one link, one column on phones, and two on larger screens. Reserve the image area for missing or stale covers.
- [x] Record a card's viewport position on normal navigation from the listing. On browser Back, re-read the current public data, reload the needed pages, then restore the card position and focus. A fresh visit starts at the top. If the card is no longer public, leave the updated listing available without restoring the removed card.
- [x] Test the Back interaction after loading beyond page one and ensure the other public back, map and section behavior still works.

## 3. Local review

- [x] Set up an isolated seeded preview with distinct authorized covers and a sample organizer profile photo. Label the local entry Open test organizer dashboard and explain that edits are local.
- [x] Run focused client tests and client typecheck. Verify the real routes at desktop and phone widths and record the checks and limitations. Keep the current preview available until the new one is verified.

The 189 focused client tests passed across ten files, and client typecheck passed. The Back regression reloaded page two and verified restored focus. The disposable browser preview reached ready at `ab5641521` after checking the sample organizer's actual attached photo, three distinct published covers, one and two column layouts, phone listing position and focus after Back, both shared header states at 390px and 1360px, and Minimal Light header ink. Viewport screenshots confirmed that content no longer shows through behind the logo while docked. The Guide map pin, overlay and retry case UAT-001 passed with the local renderer. Live map tiles and physical phones were outside this fixture.

The in-app browser confirmed that the Trip hero and the organizer's profile show the same attached photo, that its outer touch target is 44px wide, and that the local preview entry uses the new label. The M5 Guide and Trip suite passed all 16 browser variants across Chromium, Firefox, WebKit and configured touch projects. Both automated browser fixtures reported clean disposal. The separate loopback preview is available for review.
