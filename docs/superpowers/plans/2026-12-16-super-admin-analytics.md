# Super Admin analytics · 16 December 2026

## Founder decisions
Plan all nine reports. Measure signed-in users and anonymous visitors under consent and retention controls. Support meaningful drill-downs. Protect the main application even during report outages. This document specifies future work.

## Delivery order
1. Overview and Growth. Plot daily new login users separately from accounts created. Split accounts by organic, seeded and unknown origin. Claims are handovers and never new account creation. Separate draft inventory from accounts. Compare equivalent UTC periods, identify partial days and show freshness. Include daily, weekly and monthly granularity.
2. Activation & Retention, Content and Traffic. Capture onboarding, first original save, first publication and subsequent meaningful activity. Only include mature cohorts in day 1, 7 and 30 retention. Separate active creators from engaged visitors. Separate unique entities from recommendations across all eight product categories. Report accepted views, clicks and interactions by source. Define one account-scoped view using the same metrics.
3. Discovery, Geography, Seeding & Claims and QR Analytics. Report searches, zero-result rates and result clicks without raw query text by default. Separate visitor geography, profile locations and recommended places. Separate seed runs, published editions and verified ownership changes. Label QR-tagged views accurately. Physical scans and unique people cannot be inferred from page views.

## Instrumentation and privacy
- Define event owner, trigger, timestamp, deduplication key, eligible population, attribution, retention period and deletion behavior before enabling each stream. Capture essential milestones early. Exclude test, admin preview, automation and known bot traffic from organic demand.
- Keep anonymous traffic aggregate by default. Gate visitor identifiers on approved consent and retention settings. Avoid fingerprinting, identity stitching, precise location, raw URLs and contact details. Report anonymous and signed-in populations separately when overlap is unknown.
- Drill into authorized records with dates, filters and sort preserved. Use aggregate breakdowns for anonymous traffic and suppress small groups, including across filter combinations. Never expose private titles from a count. Check permissions again on each request. Label missing evidence and unsupported filters explicitly.

## Isolation and release tests
- The admin process currently configures separate reader pools, four interactive and one aggregate connection per instance. Reports still read shared PostgreSQL tables. Existing daily snapshots cover inventory and operations. Verify actual routing and total connection budget across instances, commands and workers.
- Keep optional tracking asynchronous and bounded. Never wait for reporting or third-party services on sign-in, publication, search or guest reads. Use committed application facts for critical milestones. Bound retries and deduplicate replay. Monitor dropped events and processing lag.
- Build high-volume summaries incrementally in a reporting worker. Serve bounded, indexed queries with pagination and timeouts. Return the last successful summary with its timestamp or an unavailable state on failure. Do not fall back to an unbounded scan. Support independent shutdown of tracking, workers and reports.
- Before release compare identical seeded workloads with reporting off, peak reporting on, and worker or report storage unavailable. Measure public p95/p99 latency, error rate, lock waits, database CPU and connection headroom during login, save, publication, search and profile reads. Require agreed production latency and capacity budgets, no user-facing failures attributable to analytics, bounded backlog and verified recovery without double counting. Move heavy reads to dedicated reporting storage if shared capacity cannot meet the budget.
- UAT cases include two new users with different account counts, seeded profile later claimed, repeated QR views, consent refusal, unavailable data, scoped detail navigation and returning to the same chart. Verify phone, tablet and desktop.

## Geography · founder walkthrough
- Lead with a shaded interactive world map and a sortable country table. Keep map and table controls accessible at phone and tablet widths. At 700px and below the existing stylesheet hides both the map and switch. Verify at 390, 700, 701 and 1440px. Test touch zoom, keyboard selection, reset and map load failure.
- Select a country from either view to see its total, share, trend where available and ranked cities. Selecting a city narrows the detail. Preserve filters when going back. Show missing location and withheld groups separately. Explain empty results. Use aggregate cities only, never individual user pins.
- Keep views, QR-tagged views, public profiles and distinct recommended places. Add new users in period and all registered users as of the displayed snapshot, counted by distinct authentication user ID. Proposed additional layers include active users and new accounts by origin. Label date-sensitive layers and inventory snapshots explicitly.
- Use one defined, permitted coarse location per user per metric. A sign-up region describes where registration occurred, not residence. Do not infer a user's location from a managed profile, a place recommendation or a visitor event. Mark unsupported historic dimensions unavailable until trustworthy data exists. Avoid scanning raw events on pan or zoom. Verify one user with multiple profiles counts once and that small city groups remain protected across filters.


## Measurement sources and coverage

The metric timestamp is the committed event time in UTC. A daily report groups that time into UTC days and identifies today's bucket as incomplete. Read a missing stream or a day before coverage as unavailable. A zero requires a completed capture for that stream and date.

| Metric | Authoritative trigger | Dimensions and deduplication | Historical coverage |
| --- | --- | --- | --- |
| New logins | Authentication user created | Distinct auth user ID and UTC date | Registration time on retained users. Erased registrations cannot be reconstructed from current rows. |
| New accounts | Canonical creator account created | Distinct account ID, account type and proven origin at creation | Retained accounts with a creation time. An initial binding can support organic provisioning evidence. Missing or ambiguous evidence is Unknown. Seed drafts are separate inventory. |
| Handovers | A canonical first claim or transfer commits | Immutable ownership event ID, account ID and event date. Separate the first seeded claim from subsequent transfers. | Canonical provenance when available. Current memberships and pilot publication receipts cannot establish a historical handover. |
| Onboarding completed | An account first completes creator onboarding | First valid completion per account | Start at the recording transaction. Current onboarding status is a separate inventory metric. |
| First original save | An owned, original recommendation first commits | First eligible save per account. Exclude samples, inherited content, seeding and system imports. | Start at the audited producer. A sample adopted later can still be inherited material. |
| First publication | First qualifying original item is available in the canonical guest projection after an eligible owner write | First eligible guest-visible publication per account. A draft or private parent does not qualify. | Start at the eligible producer. Track which operations can establish the first event and when each becomes covered. |
| Views and clicks | Public analytics accepts an eligible event and resolves the canonical target | Unique account and client event ID. Report the event type, page, approved source and coarse geography only where available. Receipt replay preserves the first accepted event. | Anonymous and consented bases have separate coverage. The public collector does not establish signed-in viewer identity. |
| QR-tagged views | An accepted view carries the approved QR source and medium pair | Apply the same event receipt key as other traffic. A new accepted event ID for the same QR link is another view. | Counts accepted tagged views. The events do not identify unique scanners. |

Refused consent records no event under the consented workflow. The separate anonymous basis omits stored viewer identity. Signed-in activity requires authority from a verified server session before it can be reported. Admin previews, test events and seeding helpers stay outside organic traffic. Retention follows the current policy for each raw source until a replacement policy is approved. Deletion can remove raw inputs, so a scheduled rebuild should report its coverage before replacing a previously complete aggregate. Use a bounded late-arrival window and explicit backfill for older days.
