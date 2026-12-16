# Explore rehearsal checkpoint

The gated list reads public recommendations and eligible lists from live sources. It has keyword search, category filters, item and list views, and a searchable public profile filter. Selecting a profile narrows the same search. An item counts once per independent author. Revoking the last public source removes the result. The route availability check keeps an existing Explore handle or active alias reachable.

The map state tests cover independent previews and selection, keeping the named area while panning, restoring the viewport after list view, and ignoring stale responses.

The rehearsal still needs approved geography and region consent, map rendering and clusters, exact details and actions, cursor invalidation, remaining category and scale fixtures, browser UAT, and release qualification. The current query qualifies Worldwide text results with relevance, recommendation count, or recency sorting. Pagination keeps the active filters and rejects a continuation if the visible result set changes. Its default and production setup leave the surface disabled.

### Experience occurrence geography

Explore reads venue and stop points on approved catalog Experiences. A hosted
occurrence also needs a current public date and the existing date, offering,
profile and category eligibility checks. A trusted source reviewer records
approval for Explore as `experience_locations.source_ref =
'explore-approved:<review reference>'` and sets a finite `expires_at` for that
specific point. The review reference should resolve to the provider, permitted
use, accuracy and approval date. Hosted editor saves remove previous point
approvals with the replaced locations. Approval provenance and attendee
logistics stay outside anonymous map payloads. No live points were imported or
approved as part of this work.

Area search and map markers use the same occurrence rules. The existing marker
budget prioritizes distinct results before additional stops on a route. A
viewport above the marker budget still asks the visitor to zoom in. Recommended
from, region consent and Guide/Trip occurrence geometry still need qualification.
