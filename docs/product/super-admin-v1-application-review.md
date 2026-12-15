# Explorers.earth | Application review and implementation notes

**Companion to the [Super Admin v1 PRD](super-admin-v1-prd.md) · 14 December 2026**

## A1. What the current application supports

> Evidence comes from the main branch at 24d3b2c806867bd20dc4349dad12743f009c9fbe, verified against both remotes. Paths and line ranges below refer to that revision unless marked local.

### What was reviewed

The active workspace was an older August branch with local changes. Main uses the Express and PostgreSQL application under `tunes/` for Explorers. The old folder name and older Strapi documentation can mislead an implementer. Read the following paths with `git show 24d3b2c8:<path>`.

| Evidence on main | Finding and implication |
|---|---|
| `deploy/production.compose.yml:81–86` and `tunes/server/auth/canonicalApp.ts:68–179` | The production configuration selects the canonical application. It mounts account, analytics, content, catalog, Places, media, lifecycle, public, share and SEO routes. There is no active Explorers admin workspace here. |
| `tunes/server/policies/musicRetirementPolicy.ts:21–36`, `tunes/server/policies/canonicalRetiredSurfaces.ts:35–38` and `tunes/server/routes/canonicalRetiredSurfaceRoutes.ts:23–31` | The old admin API returns 410. Leave it retired alongside legacy payment, subscription, Gemini and email surfaces. Reusing the Tunes dashboard or bootstrap script would target the wrong permission model. |
| `explorers-earth/src/routes/ProtectedRoutes.tsx:47–106` and `explorers-earth/src/routes/PublicRoutes.tsx:39–199` | Eight categories, profiles, settings, analytics, onboarding and public pages are in scope. Music redirects. There is no dedicated global Explore route here. |
| `explorers-earth/src/pages/Contact.tsx:151–169` and `explorers-earth/src/pages/ReactivateConfirm.tsx:151–157` | Contact uses email. Recovery can lack a reference. A support form, requester history and a general ticket queue would be new. Preserve the email fallback and account lookup. |

### Live and local context

Signed-out checks of [Home](https://explorers.earth/), [Contact](https://explorers.earth/contact), [Terms](https://explorers.earth/terms) and [Privacy](https://explorers.earth/privacy) showed a QR-first product, email support with a 24–48 hour expectation and public account policies. Landing copy still mentions Music. Confirm product copy before release.

The local December product draft (outside this branch) describes claims and attribution. V1 lets the founder prepare, review and publish individual unclaimed profiles. Imports and high-volume creation belong to phase 2. The Phase 1 UX review (outside this branch) records two high-severity issues on an unknown build. Recreate the guest and owner regression cases on the release build. This review used no production login or database.

## A2. Identity constraints and control states

> A user signs in with Google. An account holds the profile and content. A founder changes who manages that account. The founder never creates credentials, changes a Google address or adds another manager.

### Evidence on main

| Source under tunes | Consequence |
|---|---|
| `server/auth/betterAuth.ts:68–96` and `migrations/0022_explorers_identity.sql:3–43` | Google sign-in is enabled. Passwords and implicit linking are disabled. `auth_user.id` identifies the user. `auth_account.account_id` is the provider subject. The provider and subject form a unique pair. Neither is the creator account UUID. |
| `migrations/0022_explorers_identity.sql:105–119` and `server/middleware/explorersPrincipal.ts:10–34` | The session resolves one user, binding and owner membership. The binding is unique on both sides. Membership is unique only per pair. Check for extra rows before making changes. |
| `server/auth/canonicalApp.ts:144–173` and `server/auth/initialAccount.ts:9–41` | `/me` checks for a Google link, then can create a profile for an unbound user. Decide claim, reassignment and retired-link status before provisioning. A Google link alone proves no claim. |
| `migrations/0022_explorers_identity.sql:140–164` and `migrations/0028_explorers_recovery_proof_retention.sql:1–19` | Revoked proofs can still prevent membership removal until cleanup, at least 24 hours after expiry. The runtime cannot delete bindings or proofs directly. Block an unsafe handover. |
| `migrations/0023_explorers_authorization.sql:1–12` and `server/application/authorization.ts:15–41` | Each session records its revocation version. Operations recheck membership and account state. Add an effective connection check to each protected operation, including recovery. |

### Proposed connection states

**Unbound** describes a user with no competing account. **Unclaimed** describes an explicitly prepared, never-managed account. **Connected** requires one effective manager. **Disconnected** reserves that exact pair with no access. **Replaced** retires the previous pair. Unexpected gaps or conflicts require repair.

Use Connect for an eligible existing user and an assignable profile. Reconnect restores only the same pair. Replace login can change a connected or disconnected pair directly. Keep both login records and the original profile, URL, ownership history and attribution.

`explorers-earth/src/lib/authClient.ts:25–49` currently treats every forbidden account as a recovery case. Return specific disconnected, restricted and no-account outcomes. See B5 for handover.

## A3. Public content and moderation coverage

> Public visibility is computed in multiple places. A hold is complete only when every affected guest path honors it.

| Source under tunes | Implementation requirement |
|---|---|
| `migrations/0029_explorers_recommendations.sql:2–58` and `migrations/0071_explorers_samples.sql:8–28` | Separate shared subjects, creator recommendations, collections and membership rows. Samples are private drafts. Never use sample seeding to create real content on someone’s behalf. |
| `server/application/searchQuery.ts:11–14`, `server/application/publicContent.ts:135–141` and `server/publicProfile/postgresPublicProfileGateway.ts:25–96` | Apply restrictions to search, details, profiles, category readers, counts, feed and pins. The profile reader joins presentation and checks active, complete and public status. It does not require an owner. Add an explicit publication check for unclaimed profiles. |
| `server/publicProfile/publicListLinkProjection.ts:4–27` and `shared/explorersListLinkContract.ts:4–19` | Both ends of a one-level linked card must remain eligible. Recompute cards and visible counts when either end changes. |
| `migrations/0062_explorers_handle_holds.sql:1–25` and `migrations/0066_explorers_list_redirects_and_delete.sql:1–20` | Resolve held handles and list aliases using existing rules. A renamed or reused URL never changes the ID on a ticket. Verify old QR paths against the current target. |
| `server/repositories/mediaRepository.ts:94–140` and `server/routes/explorersMediaRoutes.ts:13–20` | Recheck public attachments before serving bytes or a cached response. Keep a shared asset available only through another eligible attachment. Treat an asset-wide complaint as a separate escalation. |
| `server/routes/explorersSharePageRoutes.ts:154–173` and `server/routes/explorersSeoRoutes.ts:68–141` | Refresh titles, images and descriptions. Invalidate the sitemap across replicas and address its one-hour HTTP cache. Distinguish fresh origin results from already shared or externally cached copies. |
| `migrations/0059_explorers_person_suppression_audit.sql:1–37` and `server/services/personSuppression.ts:45–83` | The current audited operator action affects a person entity. Keep it separate from hiding one endorsement or a creator profile. Never grant migration access to the web app. |

### Test data

Test two authors sharing a subject, a reused image, linked lists, a hidden category, an alias and a sample. For a founder-prepared profile, prove no guest access before publication. After review and publication, check the actual guest page, image, QR link, share metadata and sitemap. Repeat after hiding, correcting and claiming it.

## A4. Numbers and operational signals

> Keep business reporting reproducible. Record the time range, timezone, filters, data freshness and any missing inputs with every result.

### Analytics sources

| Source | Impact on v1 |
|---|---|
| `tunes/server/routes/explorersCanonicalAnalyticsRoutes.ts:20–41` and `tunes/server/application/analytics.ts:55–122` | Existing reads authorize one creator and raw reads are capped at 20,000 events. Build a dedicated aggregate. Never loop over creator sessions or sum truncated client charts. |
| `tunes/migrations/0036_explorers_analytics_events.sql:2–50` and `tunes/migrations/0071_explorers_samples.sql:55–56` | Event types, per-account deduplication, a 366-day window and account purges constrain historical comparisons. Evaluate a time-leading index on production-scale synthetic data. |
| `tunes/server/repositories/explorersAnalyticsEventRepository.ts:34–95` | Preserve target validation, consent and anonymous-event rules. Extend eligibility to holds. Count accepted rows by occurrence time from the inclusive start to the exclusive end. Late arrivals and purges may revise history. |
| `explorers-earth/src/features/Analytics/components/AnalyticsDashboard.tsx:256–265` and `explorers-earth/src/features/PublicHome/components/PublicGuideDetailPage.tsx:129–150` | Count both QR tags on views only. A Guide detail emits a guide-open interaction. Do not add those opens to views. Verify actual list attribution before showing rankings. |

### History and operations under tunes

`migrations/0022_explorers_identity.sql:13–25,105–119` records sessions and current links. `migrations/0029_explorers_recommendations.sql:23–48` stores the latest content state. Neither reconstructs a full history. Start recording sign-ins, ownership changes and account edits explicitly. Visitor events never establish who edited an account.

- `shared/explorersLifecycleObservation.ts:128–163` distinguishes a missing transition from a normal active or deleted account.
- `server/application/accountDeletionGrace.ts:4–26` and `server/application/accountLifecycleMaintenance.ts:48–65,157–162` separate grace, retries and blocked dependencies. Measure from eligibility.
- `server/auth/canonicalApp.ts:91–108` checks readiness. `server/auth/canonicalStartup.ts:80–96` runs maintenance unless paused. Capture its last success.
- `server/repositories/mediaRepository.ts:9–21,184–192` defines cleanup eligibility. Count the whole backlog.
- `server/config/app-provider-configuration.ts:8–12` permits no configured sources. Retain unsubscribe in `server/routes/explorersPublicContentRoutes.ts:80–98`.

## A5. Proposed service contract

> New interfaces for engineering review. Keep the current creator API owner-scoped. Use separate founder authentication. Reuse validation and revision conventions.

The 15 December revision aligns these proposed names with the implementation plan. The UI route `/inbox` uses the private tickets API. Use `/super-admin/*` for the private browser workspace and `/api/explorers/v1/admin` for founder requests. Check existing handles and redirects before enabling the route. The old `/api/admin` stays retired. Add explicit founder classification to the route inventory and test the separate access checks.

| Relative request | Response or effect |
|---|---|
| `POST /auth/start` and `GET /auth/callback/google` | Limited entry protocol only. No public admin data or membership lookup. See B2. |
| `GET /session` | Founder eligibility, environment, expiry and allowed actions. No creator provisioning. |
| `GET /today` and `GET /operations` | Timestamped work counts, oldest age, references, job observations and freshness per section. |
| `POST /lookup` | Search existing users by user ID or exact login email. Show name, full email, verification, current account and blockers. Never save search text. |
| `GET /accounts/{id}` and `GET /users/{id}` | Separate current and past links, account IDs, versions, eligible actions and paged history with coverage dates. |
| `POST /content/visibility` and `POST /public-view` | Stable target, current destination, checks, affected parents and public-only preview. |
| `POST /tickets/query` and `POST /tickets` | Filtered Inbox or manual issue. Requester routes live outside this API. See B3. |
| `GET /tickets/{id}`, `PATCH /tickets/{id}` and `POST /tickets/{id}/messages` | Private detail, versioned status and target updates, note or scoped reply. |
| `GET /access`, `POST /sessions/revoke` and `POST /logout` | One approved identity and admin sessions. Revoke selected admin sessions only. |
| `POST /actions/preview` | Resolve account, current and proposed users, proof status, session impact, eligibility, required Google check and expiring preview ID. |
| `POST /actions/commit` | The request key is created before preview. Commit the frozen preview with its key and required confirmation. Recheck actor, relationship, proof, revisions, Google freshness and any linked ticket. |
| `GET /actions/{requestKey}` and `GET /audit` | Reconcile uncertain outcomes or search sanitized receipts. Tickets and audit records reference the authoritative decision ID. |
| `GET /analytics` and `GET /analytics/geo` | Return range, comparison, snapshot time, totals, daily series, coverage, Unknown and Other. |

Reject unauthenticated requests with 401 and unauthorized requests with 403. Use 409 for stale state or changed input under an existing key, 422 for invalid data, 429 for throttling and 503 when a dependency is unavailable. An uncertain outcome stays pending until reconciled.

## A6. Implementation checklist and evidence

> Keep a record of each decision and its effect. Permanent deletion has no reversal. See B4 and B9 for the proposed records and B10 for command ownership.

### New or extended records

| Record | Minimum information and constraints |
|---|---|
| Founder grant | Approved Google identity, protected email, environment, validity, revocation and version. Only one active grant per environment. No in-app role editor. |
| Ticket and thread | Ticket ID, channel, priority, reason, typed stable target, state, received, first reviewed, due, next follow-up and closed times. Deduplicate email references. Target may be absent until matched. |
| Access decision | Founder grant, operation, account UUID, prior and proposed user IDs, link version, proof reference and expiry when granting control, optional ticket, request key and identity receipt. |
| Restrictions and lifecycle | Store public holds, protective suspensions and account deactivation separately. Keep each reason, decision, review deadline and release. Scheduling adds eligibility and worker state. |
| Action and audit | Unique request key and input fingerprint, command state, redacted decision, actor and time. No editable history. Separate restricted evidence from durable receipts. |
| Job observation | Environment, job, last start, finish, success, pause, counts and safe error code. Unknown until instrumented. |

### Release checks

1. Reserve the chosen route and test public routing in `tunes/shared/explorersReservedHandles.ts:22–38,102–110` and `tunes/server/routes/explorersSharePageRoutes.ts:40–53,92–94`. Bypass page tracking in `explorers-earth/src/routes/AppRoutes.tsx:16–17` and `explorers-earth/src/hooks/usePageTracking.ts:15–23`.
2. Extend release checks for new records, privileges, upgrade and emergency disable. Prove self-service deletion preserves the login and unrelated data before enabling founder deletion. See A9.
3. Extend `tunes/server/test/explorers-account-provision.integration.test.ts:14–42`. Race provisioning with a claim. Test direct replacement from connected and disconnected states, revoked sessions, old recovery proofs, competing claims and lost receipts. Verify the new owner signs in to the original profile.
4. Retest December issues involving blank notes in Apps, Products and People, Guide map loading, stale form values and exact item links. Do not diagnose data loss from an empty form alone.

The proposed access and logging checks follow the [OWASP Authorization Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html) and [OWASP Logging Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html). The project must confirm its own retention, access recovery and support procedures.

## A7. Main-domain routing and sign-in

> Keep the main domain. Route Super Admin to its own application entry and Google callback. Creator login, signup, recovery, cookies and analytics remain independent.

| Evidence in the reviewed revision | Required change |
|---|---|
| `tunes/shared/explorersReservedHandles.ts:13–38,73–78,102–110` and `tunes/server/application/publicContent.ts:64–81` | The admin name is reserved. The hyphenated super-admin name is currently eligible. Check active and private handles, held aliases and redirects, then reserve the exact chosen segment. Stop cutover if it would displace a real page. |
| `deploy/nginx/explorers.conf:181–204` and `tunes/server/routes/explorersSharePageRoutes.ts:40–53,92–99,130–147` | Route the exact root and its descendants to a private shell, including fallback errors. Suppress public share tags and indexing. Use no-store. Test reloads, deep links, unknown paths and a similar public name. |
| `tunes/server/auth/betterAuth.ts:18–51,86–103` and `tunes/server/auth/recoveryCallback.ts:36–86` | Preserve `/api/auth/callback/google` for creators. Use a separate Google client, callback, cookies and state for Super Admin. Reject mixed intents. |
| `explorers-earth/src/pages/GoogleAuthRedirect.tsx:8–19` and `explorers-earth/src/lib/authClient.ts:23–43,64–78` | The ordinary return refreshes the creator session. An admin-specific completion route must check founder eligibility without calling the creator provisioning flow. |
| `explorers-earth/src/hooks/useLogout.ts:22–51` and `explorers-earth/src/store/store.ts:180–212` | Do not call creator logout, clear shared stores or reuse its tab channel. Notify only affected admin tabs and recheck on focus. |

### Required isolation

Serve a dedicated HTML shell and bundle. Keep public scripts, tracking and creator state out of that shell. Ensure any service worker skips these paths. No admin list, email, configuration secret or user detail in client assets. Block indexing and caching even on errors.

Google’s [OpenID Connect guidance](https://developers.google.com/identity/openid-connect/openid-connect) and [ID token checks](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token) inform the identity contract. Use an explicitly verified account and stable Google subject. Never accept email alone or infer that the chooser required a password. See B2 for bootstrap and recovery.

Apply [OWASP authorization checks](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html) and [session guidance](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html). The timeout values are product proposals. The common web origin remains a shared trust boundary. See B1 for launch conditions.

## A8. Profile, QR and claim evidence

> Founder review and publication of individual unclaimed profiles are new. Current guest readers remain the test of what a visitor can see.

| Source | Design implication |
|---|---|
| `explorers-earth/src/routes/PublicRoutes.tsx:38–55` and `explorers-earth/src/features/PublicHome/components/PublicProfile.tsx:639–655` | Keep the existing username route. Add the claim and correction controls under the identity on eligible public pages, including empty profiles. |
| `tunes/shared/explorersContract.ts:256–313` and `tunes/server/application/profiles.ts:18–52,67–71` | Owner reads can resume samples. Use a separate inspection path. Validate each edit against its revision. Keep login, ownership, visibility and onboarding untouched. Never grant internal verification from a type change or login. |
| `tunes/server/repositories/explorersAccountRepository.ts:92–136,194–200` and `tunes/shared/explorersContract.ts:178–179` | Retain handle validation, locks and 30-day cooldown and hold. A public redirect requires a live hold. Recheck guest and share URLs independently. |
| `explorers-earth/src/pages/Home.tsx:398–410,878–884` and `explorers-earth/src/utils/listShareUrls.ts:10–16` | Derive profile and category destinations and list URLs from the current origin, handle and slugs. Encode tracked QR destinations separately. No permanent QR image table needed. |
| `explorers-earth/src/features/Guides/GuideEditor/guideListAdapter.ts:34` and `explorers-earth/src/utils/qrCodeService.ts:63–67` | Guides use their own path. A Places list link cannot supply a universal individual recommendation URL. Show the exact supported route or its parent. |
| `tunes/shared/explorersPersonContract.ts:2–12,36–65` and `tunes/shared/explorersPlaceContract.ts:61–110` | A name, handle or public contact establishes neither ownership nor permission to send messages. Record and review the source, duplicate checks and approved public fields before publishing. |
| `tunes/server/application/accountLifecycle.ts:108–139` and `tunes/server/auth/accountRecovery.ts:98–122` | Owner recovery can lift voluntary deactivation. It must never clear a founder suspension, founder deactivation or founder deletion schedule. |
| `tunes/server/application/accountLifecycleMaintenance.ts:86–96,107–149` and `tunes/server/application/accountDeletionGrace.ts:4–26` | Validate the target and freeze reassignment before any storage cleanup. Preserve at least 30 days from scheduling. |

### Publication without a login

`tunes/server/publicProfile/postgresPublicProfileGateway.ts:35–45` currently requires complete onboarding. Add a separate reviewed-publication path with required profile fields, presentation and private category defaults. Preserve active, public, privacy and hold checks. Never mark owner onboarding complete to make an unclaimed page appear. Verify handover keeps the page and URL intact without publishing additional fields.

## A9. Owner deletion evidence

> The reviewed self-service flow affects both the account and the user. V1 requires account-only removal for both self-service and founder actions. No destructive login deletion is included.

| Source | What the code establishes |
|---|---|
| `explorers-earth/src/features/Settings/Settings.tsx:812–846,1075–1105,1124–1146` | Settings separates deactivation and deletion. The Google path omits the legacy password fields. Keep owner initiation independent of founder tools. |
| `explorers-earth/src/features/Settings/Settings.tsx:337–396` and `tunes/migrations/0027_explorers_lifecycle.sql:31–49` | Owner confirmation supplies feedback. The operation currently requires it for every deletion. Add an explicit initiator and separate founder reason. Never invent feedback or require owner assent for founder scheduling. |
| `tunes/server/application/accountLifecycle.ts:108–145` and `tunes/server/auth/initialAccount.ts:9–32` | Today the service blocks the user and deletes sessions. Change both paths to block only the target account. Preserve the login and other accounts. Prevent a blank replacement on the next sign-in. |
| `explorers-earth/src/pages/ReactivateAccount.tsx:32–42` and `tunes/server/auth/accountRecovery.ts:98–122` | Separate owner recovery from founder withdrawal. Only the founder may cancel a founder schedule, until the worker claims it. Cancellation leaves the account deactivated. |
| `tunes/server/application/accountDeletionGrace.ts:4–26` and `tunes/server/application/accountLifecycleMaintenance.ts:58–65,86–96` | Start the 30-day minimum at scheduling. Serialize cancellation against the worker claim. Validate and freeze ownership and scope before the first irreversible storage operation. |
| `tunes/server/application/accountLifecycleMaintenance.ts:107–149` and `tunes/migrations/0071_explorers_samples.sql:34–65` | Today cleanup also clears stored provider tokens and replaces the user’s email. Remove that coupling. Purge only target-owned data. Keep shared facts, other authors’ work, the user and a minimal account tombstone. |

**Launch gate.** Migrate or quarantine existing pending operations. Test self-service first, including a user with another account. Prove no login loss. Then test founder deactivation, fresh confirmation, retries, concurrent withdrawal, disputed ownership, a never-owned profile and interrupted cleanup. No manual purge or restoration after finalization.
