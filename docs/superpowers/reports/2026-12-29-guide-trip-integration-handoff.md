# Guide and Trip integration handoff

Use the `codex/guide-trip-modal-parity-review` branch as an input to the combined Guide, Trip and Experiences integration branch. This branch contains the earlier dashboard, public-reader, privacy and lifecycle implementation plus the later listing, modal, Top Picks and appearance review changes. The original Guide and Trip baseline `2052519eeeac92e0caa00aa8fb7b9481666fdd1b` and `codex/guide-trip-integration` are already in its history.

## Organizer dashboard

| Area | Current behavior |
| --- | --- |
| Listings | Centered Guides and Trips tabs share the dashboard action row and organizer card pattern. Each has independent Top Picks. Destinations appear as item metadata. Owners manage publication and audience using the existing permission checks and confirmations. |
| Guide | Plan, Map, Trips, Share and Manage tabs use the Guide's own plan and access. The editor supports day and visit actions, Places, eligible Experience references, related lists and practical sections. Versioned and legacy writes retain their applicable revision and publication rules. Published itineraries must retain a mapped stop. The undated format is labeled **Collection**. Earlier records keep their existing stored type. |
| Trip | Trip, Plan, Map, Share, Manage and Guests tabs cover summary, itinerary, cover, departure, destination labels, meeting details and participation. Creation supports blank Trips and eligible Guide or Saved sources. A Trip is a separate plan. Its changes and date conflicts do not rewrite its source Guide or a linked Experience's attendance. |
| Practical details | Stay, Transport and Tips have publication controls. A Guide estimate is hidden by default and can show its summary with explicit consent. Trip estimates and itemized expenses are organizer-only. A Trip can separately publish an extra-cost expectation as plain text. Guide related-post URLs can still be edited in the dashboard. |
| Access and lifecycle | Share and visibility use the current audience. Generic copy and QR actions use the eligible share URL. Named invitations follow their own flow. Cancel and End early preserve history. Archive closes pending requests and invitations, and confirmed guests keep redacted Timeline history. Restore returns the Trip as a private draft with old invitations revoked. |

## Public profile and readers

- The public profile controls visibility and navigation pinning for both categories. The profile's **First view** and recommendation layout include Guides. Trips has its own public listing and pinning setting.
- Guide and Trip listings use the same card and Top Picks treatments. The owner sequences the eligible picks. A pick that becomes private leaves the public listing. Top Picks uses one responsive stack at phone, tablet and desktop widths. It advances every four seconds, supports swipe and selection, pauses on interaction, and honors reduced motion. Opening a card and going Back restores the eligible selection and focus.
- The public readers share the cover, day/section navigation and Place viewer patterns. Published media, destination, date and itinerary information come from public projections. The reader keeps stable visit identity and returns focus after map and Place interactions. With a valid browser key the map surfaces use Google Maps. The fixture uses a map adapter, and the reader has a stop-list fallback.
- The profile wallpaper stays on profile home. The public Guides and Trips listings and readers inherit the profile palette and use their own photos. The Guide/Trip cover and map preview have no decorative outline. Button borders and visible focus indicators remain. Guide and Trip surfaces fall back to readable preset text when a custom color cannot be safely displayed. This does not rewrite the account's saved color.
- Guide Save and Trip participation resume the exact eligible target after fixture sign-in and ask the visitor to confirm. Guide related posts are hidden on public Guides. Trip budgets and audience-restricted meeting details remain outside public projections. Guest status is authoritative in Participation and Timeline.

## Integration checklist

1. Use the published branch from a separate Experiences integration branch. Review shared hosting and attendance contracts and keep Guide/Trip copies independent of the source Experience schedule.
2. Reconcile the migration chain before any merge to `main`. The last migration here is `0130_trip_top_picks.sql`. Against GitHub `main` at `d177c6477`, this branch and the Super Admin migrations both use prefixes `0072`–`0111` for different files. Review the Experiences migration inventory too. Update `tunes/shared/music-migration-contract.ts`, its tests and the apply/restore sequences together, preserving migration identities on already-migrated databases. Re-run disposable fresh, upgrade and populated restore checks after reconciliation.
3. Review shared access, route and feature-flag wiring in the combined branch. The browser fixture selects the relevant Trips, Guide writer, standalone expenses, Saved and Timeline client flags by test case. Use combined disposable fixtures to verify unauthorized readers, public/link/invited/confirmed/owner views, revoked links, and independent hosted attendance. Keep public projections free of private Trip costs.
4. Re-run the registered Guide/Trip journeys and the affected Experiences cases on the combined commit. Verify live Google Maps, real Google OAuth, native sharing, and physical-phone gestures on an authorized test environment before rollout. Trips as **First view** or a profile recommendation section remains a separate design decision.

## Verification before the handoff

- The final appearance review exercised both listings and readers at 390px and 1360px across five preset/custom-color combinations. It measured borderless covers and map previews, verified the expected text fallback, and checked keyboard map opening and exact focus return. The earlier carousel walkthrough verified both listings at 360px, 768px and 1360px.
- The registered M5 stage passed 21/21 on the reviewed working copy (receipt `a0cc0c3f90b2e5355da42df8952b4c57`). The appearance, map fixture, auth return and restricted-QR cases passed 7/7 between them. The focused client selection passed 319 tests and TypeScript.
- UAT-005's current Guide Add-to-Day picker passed (receipt `db8e6599c47a67d1a857f599d7b92500`). UAT-006 passed its draft QR, publish, public QR and visitor link checks. Its combined result is red for existing placeholder text in the separate Privacy, Terms and Cookies pages (receipt `0f898f8b33da7c83b8bba69eef45fcaf`). The policy assertions remain active. The Guide and Trip implementation supplies no policy copy.
- The three latest Top Picks control strings use the English fallback outside English. The repository-wide translation checker already reports unrelated missing and stale keys.

The integration application snapshot is `06b222e0738e32bad761a6feb08555f79cbb56b6`. TypeScript and 201 focused client tests passed on that commit, including the Trips preload, contained Guide expense flag, shared listing switch, and keyboard/dialog checks. The Guide and Trip server selection passed 99 unit and migration-contract tests. The earlier application commit `06cb2d971c9297f91e7501f96c7871fa51fe1b34` passed 42 PostgreSQL tests across nine files with clean disposal. Its server runtime and migrations are identical to the integration snapshot.

The final M5 run at `06b222e07` passed all 21 registered variants in Chromium, Firefox and WebKit, including the Chromium and WebKit touch projects (receipt `99fb98454ccadbaae93adddd3f3de7cb`). The disposable fixture cleaned up.

An earlier M5 run at `06cb2d971` passed 20/21. Chromium lost the response body during T06's reload (receipt `46c913ca6a8448e3944cd3b5721927ef`). The browser case now verifies the reloaded UI and reads cover persistence through the authenticated HTTP endpoint. The corrected T06 passed in isolation (receipt `127514af0d99ededa63a4416e4d81af5`) and in the final M5 run.

The broad frontend run passed 6,090 tests. After aligning the final synthetic-environment assertion with the Guide expense flag, a targeted rerun reproduced exactly the earlier baseline failures: three Windows contained-runner tests, one legacy navigation scope assertion, and two Analytics suites blocked while loading a dependency through the linked worktree. The broad Tunes unit run stalled and was stopped without a final result. The focused server and PostgreSQL results above cover the Guide and Trip contracts for this handoff.

From `tunes`, run `npm run test:phase1:e2e -- --stage M5`, or run the same command with `--case G05`, `--case UAT-001`, `--case A01`, `--case A04`, `--case UAT-005` or `--case UAT-006`. Use `npm run test:phase1:sql -- <spec paths>` for scoped database tests. The fixture creates disposable PostgreSQL and seeded identities. Local preview URLs and test accounts are temporary.

## Review history

- [Approved dashboard and public-page plan](../plans/2026-12-21-guides-trips-dashboard-public.md)
- [Guide editor product review and demo references](../../product/guide-editor-review.md)
- [Guide and Trip implementation checkpoint](2026-12-21-guide-trip-implementation-checkpoint.md)
- [Lifecycle, Guide Save and earlier SQL/restore evidence](2026-12-24-guide-trip-execution-status.md)
- [Modal parity](../plans/2026-12-27-guide-trip-modal-parity.md), [variant follow-up](../plans/2026-12-27-guide-trip-variant-parity.md), and [public listing cards](../plans/2026-12-28-public-guide-trip-listing-cards.md)
