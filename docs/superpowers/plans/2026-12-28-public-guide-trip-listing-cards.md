# Public Guide and Trip Listing Cards Implementation Plan

The search and featured behavior below describe this historical slice. The [current integration handoff](../reports/2026-12-29-guide-trip-integration-handoff.md) records the public Top Picks carousel and the later removal of the Guides search header and filters.

**Goal** Give both public listings the same photo-led cards and let visitors reopen the exact listing state after reading a Guide or Trip.

**Scope** Public listing cards and return navigation. Keep the existing Guides search, filters and featured carousel, Trip date order, and the current public URLs and permissions.

**Architecture** Extract the Trip listing's card layout into a shared native link. Feed it authorized cover, title and destination data from the two existing projections. Remember the originating history entry and reload its public data before restoring the approved card position.

## Tasks

- [x] Build a shared card with a 16:9 cover, intentional missing-image treatment, prominent title and one destination line. Use the same heading scale and one/two-column grid on both listing pages.
- [x] Present dated Trips with calendar dates. Present itinerary Guides with their available duration and theme Guides with their Guide type. Keep legitimate ratings, omit empty metadata, and avoid a fake zero-day label.
- [x] Turn Guide result cards into native links and keep their analytics. Browser Back and the Guide's own Close control return to the original search, filters, card and scroll position when opened from the listing. Direct Guide links still close to their listing.
- [x] Keep loading, retry, and pagination paths available. Restore from current public results and stop cleanly when the original card has been removed.
- [x] Run focused unit tests and client typecheck, then review the isolated preview at desktop and phone widths. Exercise dark/light themes, photo and missing-photo cards, listing search and filters, card entry and Back behavior. Record the new links and evidence.

The 86 focused client tests passed across eight files, and client typecheck passed. Both listing return tests restored a card from a later page. The Guide test also verified search, location filtering, and card analytics.

The disposable browser preview passed at 390px and 1360px. It verified matching grid columns and cover proportions, metadata alignment with optional fields, a no-photo Theme Guide, both dark and light themes, and Guide search and filter readback after browser Back and Close. Trip Back restored the card's viewport position and focus. The final preview is available over loopback. Theme checks used phone-width browser emulation.

All 16 M5 Guide and Trip browser variants passed on `8a6147a3d`, and the disposable database cleaned up. The last card adjustment aligned metadata vertically when adjacent cards have different amounts of information. The full listing review and light-theme photo checks passed on the final application snapshot `acfca2601`.
