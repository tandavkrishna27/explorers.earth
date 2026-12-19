# Explorers.earth | Super Admin measurement plan

## M1. Who joins, takes ownership and publishes?

> Creating an account, publishing its profile and handing it to an owner are separate events.

| Measure | Source | Counting rule |
|---|---|---|
| Growth | `auth_user`, `creator_accounts`, new origin field | Count distinct users and accounts created in range separately. Break down accounts by organic signup, founder seeding or other/unknown origin. A seed creates no login. Handover preserves origin and account count. Split current accounts by type, lifecycle and connection. Include retained deletion records only in aggregates. |
| Ownership and claims | New identity feed | Count pending claims by age, disputed profiles and disconnected accounts separately. Missing managers never imply unclaimed status. Divide claims granted within seven days by distinct claims submitted in range. Show rejected and unresolved separately. |
| Verification | New `ops.account_verifications` | Show current status and decisions by effective date. Claims confer no verification. |
| Onboarding | Account status and first ownership | Among nondeleted accounts first owned in range, show the share complete now. Start at organic signup or first handover. Compare these cohorts separately. Exclude never-owned profiles. |
| Activation | New `ops.creator_milestones` | From first ownership, require completed setup, first original recommendation saved and first guest-visible publication in order within seven days. Divide publishers by starters. Exclude samples, seeded content and inherited activity. |
| Inventory now | Accounts, `collections`, `collection_items`, `recommendations` | Apply guest access and holds. Split public profiles into unclaimed, owned and other eligible states, including profiles with zero lists. Count distinct published collections by category, Guides separately, and distinct recommendations with a visible parent. Exclude archived items, samples and Guide stops. |
| Recommended people | `entities`, `person_entity_details`, new identity links | Separate visible People subjects, endorsements and distinct authors. Exclude suppressed subjects. Split confirmed profile links from unresolved matches. |

Seven-day rates require full observation. Show younger cohorts separately. Capture qualifying server timestamps from rollout. Current rows cannot establish historical order.


### Daily growth source dictionary

The reporting worker records version 2 rows in `ops.daily_snapshots` for the previous 14 closed UTC dates. Each row represents the half-open interval from midnight UTC to the next midnight. Its unique key includes the date, definition, metric, dimension and bucket. An equal retry preserves the original capture time. The worker corrects recent dates when new retained evidence changes a count. Older dates retain their last captured totals.

| Metric keys | Occurrence and unit | Coverage |
|---|---|---|
| `users` | One retained login identity by `auth_user.created_at` | Partial because identity removal can change retained counts. |
| `accounts` | One creator account by `creator_accounts.created_at`, including retained account tombstones | Uses the account source rollout. |
| `organicCreated`, `seededCreated`, `unknownOrigin` | Split created accounts by an original binding or founder draft provenance. Founder draft provenance takes precedence. | Partial because origin evidence can be missing or erased. |
| `firstOwned`, `handovers` | The earliest binding, first-ownership fact or completed claim for first ownership. Count distinct claimant accounts on the day of the recorded handover independently. | First ownership uses retained evidence. Handovers use covered claim receipts. |
| `onboardingCompleted`, `firstOriginalSaves` | One committed first onboarding transition or original recommendation save per account and milestone | Capture begins with 0089. Partial because account erasure can remove source facts. |
| `firstPublications` | One owner-origin list, guide or recommendation becomes newly guest-visible in the committed transaction | Capture begins with 0090. Partial because account erasure can remove source facts. |

A day before a source started has no value. The source rollout day uses its covered interval. A covered day without an event can show zero. Growth derives from account and creator operations. Visitor views and QR activity continue to use accepted, consented traffic events with account-and-client-event deduplication. Daily growth counts do not yield an activation or retention rate.

## M2. What brings visitors in and what needs attention?

> Compare visitor activity across accounts. Measure incoming support requests separately from the work they generate.

| Measure | Source | Counting rule |
|---|---|---|
| Traffic | Existing `analytics_events` | Count accepted views, clicks and interactions by occurrence time and category. Deduplicate by account and client event ID. Attribute by UTM source, then referrer domain, then direct. Guide opens are interactions. Rank ten currently public creators and lists by attributed views. |
| QR share | Same events | Views with both `utm_source=qr_code_scan` and `utm_medium=qr_code` divided by all comparable views. Repeat views can share attribution. Unique visitors and physical scans remain unknown. |
| Geography | Events, public profiles, `place_entity_details` | Map views and QR views by approximate country, current profiles by public country and distinct eligible Places by known country. Show known-country coverage and an Unknown bucket. Separate authors and endorsements. |
| Outreach later | Deferred `ops.recommendation_mentions`, `outreach_recipients`, `invites`, `delivery_attempts` | No v1 collection or delivery. Later count eligible mentions, reachable recipients and suppressions. Divide invitations accepted within seven days by those first sent in range with full observation. Split attempts by time and outcome. Require independent delivery confirmation. |
| Queue | New `ops.tickets`, `ticket_contacts` | Count submissions by receipt time, source, priority and requester type. Group unresolved tickets by primary ID or their own ID for backlog. Flag groups with any overdue review. Show median wait from receipt for first reviews in range. |
| Responses | New `ticket_messages`, `ticket_events` | Count first requester-visible founder replies, resolutions, reopenings and appeals by event time. Exclude private notes. |
| Decisions | New `actions`, `visibility_holds`, `audit_events` | Count requests once by completion time, outcome and type, reversals separately. Show pending actions, open holds and overdue reviews now. Count private inspections by scope, outcome and audit time. |
| Access | New `admin_grants`, `admin_sessions`, `auth_attempts` | Show current grants, valid sessions and unconsumed live attempts. Count sign-in decisions by audit time. |

## M3. Is the service working?

> Each check shows affected records, last observation, last success and next safe action. Run external checks independently.

| Layer | Available today | Proposed checks |
|---|---|---|
| Availability | `/health/live` and `/health/ready` check process and application database/schema | Probe DNS, TLS, public pages, dashboard, API, founder sign-in and database separately. Check private schema and grants. Track request volume, 5xx share, p95 latency, pool saturation and storage headroom. |
| Maintenance | Lifecycle, media and analytics retention workers | Add `ops.job_runs` with starts, last success, duration, processed and failed counts. Flag missed minute runs after five minutes unless paused. Count eligible work beyond batch limits. |
| Account lifecycle | `account_lifecycle_operations` and account state | Count deactivations and reactivations separately from suspensions. Group deletion schedules, cancellations and completions by original initiator, founder or owner. Count each transition once across retries. Show pending accounts and deadlines. Check successors and blockers. Flag work pending 60 minutes beyond the proposed 30-day grace period. |
| Media | `media_assets` by environment | Count pending deletes, uploads older than ten minutes and eligible unreferenced files older than 24 hours. Show oldest eligible age and cleanup errors. |
| Dependencies | Configuration and selected request errors | Instrument provider failures, timeouts, future mail attempts, ingestion lag and snapshot freshness. Distinguish empty results from failed calls. Leave unavailable quotas and costs unknown. |
| Deployment | Deployment script and backup steps | Collect sanitized environment, revision, schema version, rollout result, post-release probes, backup age and last verified restore drill from deployment tooling. |

Use **Healthy** for fresh passing checks, **Warning** for partial work or delay, **Critical** for confirmed outages, **Paused** for deliberate stops and **Unknown** for missing or stale observations.

User deletion is a separate future action. Track account cleanup separately from login removal. Preserve terminal redaction.

Preview allowed corrections, verify and retain the reason and receipt. Escalate incidents with environment, timestamp, reference and safe error code. Recheck before clearing. No deployment, restore or forced deletion controls.

## M4. How will we trust the numbers?

> Proposed reporting contract for one environment at a time. Keep individual analytics and inspection records inside restricted first-party systems.

1. **Set the clock.** Default to seven complete UTC days. Offer Today, 30 or 90 complete days and custom ranges through 90 days. Include the start and exclude the end. Compare the preceding equal interval or yesterday through the same time. Show absolute change alone against zero. Label missing data, empty cohorts and genuine zero separately.
2. **Preserve history.** Timestamp current inventory and backlog. Store daily aggregates in `ops.daily_snapshots` with definition version, coverage and capture time. Flag gaps, late events, the 366-day retention limit and deletion effects. Keep filters, denominator and timestamp on drill-down.
3. **Protect individuals.** Combine country and source buckets below five observations into Other after each filter. Suppress additional cells where subtraction could reveal a small group. Keep Other, Unknown and deleted records aggregate-only. Exclude messages, private content, addresses and raw identifiers from reports.
4. **Show event coverage.** Restricted user and account histories show recorded sign-ins, ownership, profile, content, support and lifecycle changes alongside founder actions. Label source, actor, UTC time, outcome and earliest coverage. Deduplicate by source and event ID. Never infer missing history from public views or current state.
5. **Validate integrations later.** Existing Google Analytics and Clarity coverage is unverified. Keep integrations off until consent, revocation and public navigation pass isolation tests. Exclude founder, owner, authentication, private, preview and test traffic. Block identifying URLs, queries, coordinates, IDs and form contents. Check permissions, sampling, retention and freshness. Label aggregate sources separately. Never match visitors or embed recordings.

### Acceptance checks

A retried QR event counts once. One recommendation on two lists counts once. A claim moves one public profile between ownership groups without increasing inventory. Three linked submissions yield one investigation. Holds preserve earlier snapshots. Map totals reconcile with tables. Missing telemetry shows Unknown. Excluded journeys send no provider requests.
