# Explorers.earth | Super Admin v1 architecture and database design

**Companion to the [product requirements](super-admin-v1-prd.md) and [application review](super-admin-v1-application-review.md) · 14 December 2026**

## B1. System boundaries

> Keep the main URL and deploy a small, independent admin web service behind the existing reverse proxy. Reuse the PostgreSQL database with separate access roles, limited queries and one authoritative owner for each change.

### Request paths

| Caller and surface | Server boundary | Allowed result |
|---|---|---|
| Founder at `/super-admin` and its children | Dedicated admin shell and Google flow. `/api/explorers/v1/admin` goes to the private service. | Deny by default. Only an active founder session can receive workspace data. |
| Visitor on Contact | Main application support route. Rate-limited insert command. | Neutral receipt and reference only. No public list, search or status lookup. |
| Creator on Help | Main application checks the ordinary user session without provisioning an account. | Own support threads and safe notices. No proxy into the admin API. |
| Existing guest and creator readers | Apply account state, suspension, publication and hold checks to every page and attachment. | Expose only eligible fields and label published unclaimed profiles. Keep ticket details private. |
| Founder initiating a change | The identity service manages links. The profile service manages fields and publication. The lifecycle service manages account status. | Each service returns a receipt. No founder editing of lists, Guides or recommendations. |

### Isolation and limits

Route exact prefixes and descendants ahead of the public fallback in `deploy/nginx/explorers.conf:103–105,181–204`. Reject unexpected methods and ambiguous paths. Do not expose the new service port externally. Disable public share metadata, cached shells, framing, referrer leakage and third-party scripts on admin pages.

The common origin still shares browser trust. A malicious same-origin script could act through a browser even if the cookie is inaccessible to JavaScript. Review both bundles, dependency loading, injection protections and service-worker scope. If independent browser isolation is required, keep the main URL as a redirect to a dedicated admin origin and re-register the callback before launch.

## B2. Google-only founder authentication

> A private setup step approves exactly one founder account per environment. No browser visitor can enroll. The approved address is displayed only in authenticated Settings.

### Before traffic

Use a separate Google web client, redirect URI, session secrets and encryption keys per environment. Configure the production callback exactly as `https://explorers.earth/api/explorers/v1/admin/auth/callback/google`. Retain existing Google client credentials for creator flows. Request only OpenID and email. No mailbox permission, password database or application-specific second factor.

An authorized operator independently verifies the founder and intended address. In a controlled, short-lived enrollment flow verify the Google response for that account, review the exact address and issuer/subject pair, then record the approval before opening admin entry. No first-visitor rule or promotion by matching a creator email. Prefer a founder-controlled Gmail or Workspace account. Decline unmanaged third-party addresses in v1.

### Normal sign-in

1. **Start.** Validate origin, create a five-minute, single-use browser-bound attempt with state, nonce and PKCE S256. Store only approved return paths. Let the founder select an account.
2. **Callback.** Consume the attempt once. Validate state and browser binding, exchange the code server-side, check signature, canonical Google issuer, admin audience, authorized party when present, expiry, nonce and verified email. Reject creator tokens, retries and mismatches. Discard provider tokens.
3. **Approve.** Match the issuer, keyed subject and verified address against the same live grant and environment. No alias expansion, partial match or domain-wide access. Issue a new random session secret. Store its digest only.
4. **Protect.** Use a unique host-only Secure, HttpOnly, SameSite=Lax cookie scoped to the admin API. Bind attempts to a separate short-lived cookie. Check CSRF token and exact origin on writes. Rotate sessions on confirmation. Never accept a creator cookie as authority.

Recheck the founder grant and session on every request and at commit. Expire after 15 idle minutes or eight hours total. For an ordinary connection change, use the current founder verification if less than five minutes old. Ask Google again only if stale or explicitly required. A new deletion schedule always requires a fresh check after preview.

Bind each new check to the same founder, session, action, target and preview. Consume it once. A different Google account, cancellation or expiry changes nothing. Return to the preview for explicit confirmation. Never auto-submit on return. The server verifies identity. No local credential or verification checkbox is needed.

## B3. From Contact to the founder Inbox

> The public application has a small support API. It never reads a founder session, opens an admin route or trusts an account ID supplied by a requester.

The current Contact route is shared by guests and signed-in users in `explorers-earth/src/routes/AuthRoutes.tsx:22–34`. Keep its email option. Add the form there and under dashboard Help. Keep normal session loading independent of the form. Existing account support stays accessible when the ticket system is disabled.

| Proposed route under `/api/explorers/v1/support` | Authorization and result |
|---|---|
| `POST /context` | Issue an opaque, single-submission intent scoped to a verified user session or guest. Never provision a profile. |
| `POST /tickets` | Accept validated form and submission key. Resolve guest or verified user on the server. Return reference and receipt time only. If a signed-in session expires mid-form, offer explicit retry or guest submission. |
| `GET /tickets` | Signed-in requester only. Cursor page of their own reference, redacted title, status, last update and unread reply state. |
| `GET /tickets/{ref}` | Check the requester on the server before fetching a minimal thread. Same unavailable response for absent and unowned references. No lookup for guests. |
| `POST /tickets/{ref}/ack` | Advance the authenticated requester’s visible reply cursor only through the last displayed message. |
| `POST /tickets/{ref}/messages` | Same requester, bounded text, version and delivery key. Add reply or appeal. No status, priority, target or audience supplied by the requester. |

### Storage and retries

Validate lengths, exact origin and CSRF as appropriate. Apply burst and sustained limits by session and short-lived keyed network bucket. Cap request size, treat content as plain text and keep attachments disabled. Never log submitted text, query strings or full addresses.

Write the ticket, optional contact, first message, opening event and audit entry together. Scope a delivery key to a verified user or a random guest submission context. A retry with the same fingerprint returns the original receipt. Reject changed input under the same key. A failed transaction returns no reference.

For replies, lock the thread, check sender and version and append once. Reopen on a new reply or reject a stale close. A guest’s email stays unverified. Open a matched record for account changes. A message, reply or status change grants no access and starts no lifecycle action.

## B4. Proposed PostgreSQL model

The DBML records the 14 December baseline. Apply the [15 December design changes](../superpowers/plans/2026-12-15-super-admin-review.md#model-changes-before-sql) and rerun the model checks in F2 before writing production migrations.

> The [logical schema](super-admin-v1-schema.dbml) proposes 22 tables in `ops`. Eleven core tables are below. B9 adds seven v1 records and reserves four for later. Production changes require a separate migration.

| Table in ops | Data and cardinality | Critical rule |
|---|---|---|
| `admin_grants` | One current founder per environment. Encrypted email, identity digests, approval reference and version. | Operator-only changes. Revocation wins immediately. |
| `admin_sessions` | Many per grant. Token digest, coarse device, clocks, version and revocation. | No raw cookie or Google token. |
| `auth_attempts` | Browser attempt, purpose, state and nonce digests, encrypted verifier. | Bind to the exact session, grant version, action, preview and target. Consume once. |
| `tickets` | One per independent submission. Private key, opaque public reference, type, status, target, due times, revision and optional primary ticket. | Allow unresolved targets. Block chains and cycles. |
| `ticket_contacts` | Zero or one per ticket. Verified user ID or protected guest reply address. | Contact is separate from the reported account. |
| `ticket_messages` | Many per ticket. Author, audience, encrypted body, deduplication key and fingerprint. | Private by default. Only explicit replies leave the Inbox. |
| `ticket_events` | One per committed ticket version. Actor, transition and clock. | Sanitized state history. No message bodies. |
| `actions` | Founder, account, affected user IDs, link version, preview, proof and optional fresh Google check. | One result per key. Distinguish founder identity from the user’s right to manage the profile. |
| `visibility_holds` | One per imposed restriction, optional release and next review. | Match the applied decision, exact resource and hold. Other holds survive. |
| `audit_events` | Time, actor, request, target reference, decision, result and reason codes. | Append only for application roles. No sensitive content. |
| `job_runs` | Environment, job, state, clock, counts and safe error code. | No observations means unknown health. |

Use UUIDs for new record keys, UTC instants for clocks and typed references for existing text or UUID identities. Do not add a foreign key that blocks deletion in the main app.

## B5. What stays in Explorers

> A founder can assign an existing, verified login. Identity must enforce at most one effective manager per account and one managed account per user. No new credentials, extra manager, merge or impersonation.

| Current data | Reuse | New work |
|---|---|---|
| `auth_user`, `auth_account`, `auth_session` and `user_security_state` | Show the sign-in provider, verification status, blocks and sessions. | Identify by user ID and provider subject. Never create, edit or delete a login. |
| `creator_accounts`, `account_memberships`, `initial_account_bindings` and `account_recovery_proofs` | Determine the current pair, account state and recovery restrictions. | Identity owns eligibility, binding history and the check before automatic account creation. |
| Profiles, lists, Guides, recommendations and media | Retain IDs, attribution, links, QR destinations and privacy. | Never republish content, clear a hold or grant internal verification during handover. |
| `analytics_events` and event receipts | Preserve accepted events by account. | Keep visitor traffic separate from login activity. |
| Lifecycle operations and cleanup | Show state and pending changes. | Stop transfers during recovery, deactivation, suspension or deletion. |

### A connection change

From either record, show the current manager, IDs and any reserved link. Search existing logins and explain blockers. An incomplete profile still counts as a binding. For a missing login, stop. Use Identity’s verified sign-in path for claims or recovery. Do not create an extra profile.

- **Connect** pairs an eligible user with an explicitly assignable account. Remove Unclaimed only on success.
- **Disconnect** denies management and recovery for the current pair. Reserve it for review. Leave public visibility unchanged. Protective disconnection needs no replacement user.
- **Reconnect** requires the same reserved pair, renewed proof and no intervening assignment.
- **Replace login** retires the connected or reserved pair and grants a different eligible user control in one transaction. Never reconnect the wrong user first.

Before any grant, identity must verify control of the proposed login and entitlement to this exact profile. Check the proof’s user, account, purpose, expiry and dispute state. A ticket, email match or founder sign-in cannot supply that evidence. See B10 for the commit and handover.

## B6. Geography and measurement design

> Use the same filtered server result for the KPI, map and table. The current owner dashboard has different country filters across two charts. Combining their totals would be misleading.

| Source in the reviewed revision | Design decision |
|---|---|
| `explorers-earth/src/features/Analytics/components/charts/WorldMapChart.tsx:1–13,71–100` and `explorers-earth/src/features/Analytics/components/charts/TopCountriesChart.tsx:41–57` | The map selects home and profile views. The ranking uses a wider set. Reuse geography and drawing components with one aggregate for all eligible view pages. |
| `tunes/server/services/explorers-analytics-adapters.ts:27–36` and `tunes/server/repositories/explorersAnalyticsEventRepository.ts:89–95` | IP-derived country is approximate and nullable. Accept the stored country code, group unknowns and retain no extra device or location data. |
| `tunes/shared/explorersContract.ts:202–216` and `tunes/migrations/0046_explorers_places_catalog.sql:24–39` | Normalize only explicitly public profile country and eligible Places geography. Ambiguous values stay Unknown. Exclude Guide stops and private addresses. |
| `explorers-earth/src/services/analyticsService.ts:14–23,163–176,222–254` and `tunes/server/application/analytics.ts:95–122` | Preserve first-touch attribution and the owner API. Use a new bounded admin aggregate with a read timeout. No client download of raw events. |

### Response and performance

Return layer, effective filters, interval or snapshot, as-of time, total, mapped country counts, unplotted eligible rows, Other, Unknown, coverage and comparison. Calculate share against the selected total and coverage as known country divided by total. Return no percentages when empty. For non-geographic views keep missing attribution explicit.

Start with parameterized aggregates on a read-limited pool and short-lived private server cache keyed by scope, filters and version. Invalidate after removal, privacy changes and purges. Measure representative plans before adding a time-leading index. Capture daily inventory snapshots. Add traffic summaries only if measured load warrants them. Rebuild late or purged windows and surface stale status. No tracking calls from admin previews.

## B7. Permissions, history and retention

> Use separate credentials and explicit privileges. The deployed application currently grants broad access in the public schema. Putting private admin tables there would require extensive changes to permission provisioning.

| Principal | Grant only | Explicitly exclude |
|---|---|---|
| Deployment operator | Schema changes, founder approval, emergency revocation, audited recovery and key rotation. | Interactive web login through deployment credentials. |
| Admin service | Approved access checks, session and ticket commands, narrow projections, holds and decision writes. | Grant creation, general creator-table updates, credentials and audit edits. |
| Public and creator service | Bounded ticket intake, requester-scoped support functions, effective visibility and owner notices. | Direct reads of founder records, other threads, internal notes or arbitrary admin actions. |
| Identity and lifecycle services | Execute versioned connection and account operations within their own scopes. | Removing a login through account cleanup, granting admin rights or reading correspondence. |
| Jobs and analytics | Purpose-specific observations, aggregate views and scheduled redaction functions. | Arbitrary reads of addresses, ticket text or authentication materials. |

Revoke public defaults for new tables and functions. Use fixed schema-qualified object names, controlled search paths and explicit grants. Test effective permissions after reprovisioning and after a restore. Protect the admin connection pool and cap expensive reads. Never make ordinary sign-in call the admin service.

### What is logged

Log entry, denials, grant and session changes, sensitive reads, ticket events, decisions, retries and reversals. Store actor, target, request, time, environment, reason code and result. Never log credentials, callback data, search terms, ticket bodies, raw proof or precise locations. Record access to private contacts.

Proposed limits are five minutes for login attempts, 30 days after resolution for correspondence and contacts, 30 days for ended sessions and job observations, and 365 days for minimized history. On account deletion redact account details while keeping unrelated user records. Preserve active restrictions and opaque receipts. Test expiry, reopened tickets and retention holds. Erase payloads separately from minimal decision references. Never cascade through linked publication or lifecycle history.

## B8. Migration and launch review

> Separate the ability to open the dashboard from the ability to make a change. Keep public enforcement and previous decisions working during a rollback.

### Database and deployment gates

1. **Inventory.** At the reviewed revision the last SQL migration is 0071. Recheck the merged head with the identity project. Append reviewed migrations through the existing manifest. Never rewrite a shipped checksum. Confirm that reserving the URL would not displace a handle, held alias or QR link.
2. **Validate both schemas.** `tunes/server/db/migrate.ts:120–152,155–205` fingerprints public objects. Add a separate versioned check for ops objects, routines and grants. Preserve the public checksum path. Test a clean install, upgrade, backup and restore with revoked sessions.
3. **Rehearse permissions.** `tunes/server/db/music-runtime-role.ts:696–716,967–985` provisions broad public grants and checks its inventory. Include independent negative tests for ops. Reconcile the table manifest, runtime role checks, deployment readiness, release fixtures and CI with the actual new head.
4. **Deploy in order.** Start with founder checks and audit. Require identity and guest checks before their dependent actions. Enable founder reads, ticket intake, profile publication and other writes independently. Migrate or quarantine pending deletions. Qualify account-only self-service cleanup before enabling founder deletion.

### Stop conditions

Block rollout on unauthorized access, unexpected signup, leaked content, lost history or cross-ticket disclosure. Test deactivation and both deletion paths with unrelated data under the same login. Stop if the login, another profile or shared records change. On rollback retain restrictions and pending operations. Never restart a legacy worker against new schedules.

### Evidence from this design review

In isolated PGlite the full design loaded 22 tables, 39 foreign keys and 151 checks. The launch version loaded 18 tables, 31 foreign keys and 122 checks. Both passed 91 [schema checks](super-admin-checks/README.md). Test migrations, real privileges, sign-in, revocation, cleanup and concurrent workloads separately.

## B9. Additional records and ownership

> Seven additional v1 tables record the evidence behind a decision. The main application remains authoritative for creator data, ownership and cleanup.

| Record | Purpose | Invariant |
|---|---|---|
| `account_verifications` | Internal Creator or Business review with an erasable evidence reference. | Invalidate on ownership or type change. Retain the decision without the evidence. A claim grants no badge. |
| `account_suspensions` | Protective restriction, reason, review deadline and reinstatement. | Preserve the owner link. Releasing a suspension removes only that restriction. |
| `account_lifecycle_reviews` | Deactivate, reactivate, schedule or cancel. Reference the lifecycle operation and worker claim. | The lifecycle service controls deadlines and finalization. No owner approval stage. |
| `profile_provenance` | Source, review, publication ID, corrections, withdrawal, permanent removal and handover. | Withdrawn records need fresh review. Each republication gets a new ID. Preserve attribution on claim. |
| `account_history` | Bounded user or system activity with actor, scope, source, target and time. | Sign-ins belong to the user. Combine with founder audit on read. Never invent missing history. |
| `creator_milestones` | Record ownership start, onboarding, first genuine save and first guest publication. | Use authoritative transitions. Distinguish inherited and original activity. |
| `daily_snapshots` | Versioned inventory, health and backlog counts with coverage and timestamp. | Aggregate dimensions only. No guessed history. |

### History coverage and deferred delivery

Show 25 events per page by timestamp and stable ID. Show coverage start and gaps. Derive ownership periods from recorded transitions. Separate sign-ins, account edits and visitor traffic. Preserve original attribution after a handover. See the [measurement plan](super-admin-v1-measurement.md).

Reserve `recommendation_mentions`, `outreach_recipients`, `invites` and `delivery_attempts` for future outreach. V1 has no mail triggers, recipient collection, invitations or delivery jobs. Support replies remain separate. Bulk preparation and imports belong to phase 2.

## B10. Account commands and inspection

> Use a versioned preview. Derive the founder from the admin session. Bind the preview to that founder, action, account, previous and proposed users and revisions. Confirm once with a reason. Tickets are optional.

| Service owner | Proposed contract |
|---|---|
| Admin reads | Scope private inspection to a purpose, account and session. Log access before disclosure. Recheck on each list, item and media read. Return no cached private data. Guest previews use public readers without recording engagement. |
| Profile service | Validate permitted fields, media rights, revision and public impact. Handle type and username changes separately. Preserve privacy, content and onboarding. Check for duplicate profiles before creating a private, explicitly unclaimed account with no login or samples. |
| Identity service | Lock the affected users, account and links in consistent order. Recheck founder authority, proof and current state. Block inconsistent or competing assignments. Change binding and membership together. Protective suspension separately blocks management, public visibility and recovery bypass. |
| Lifecycle service | Deactivate only this account, hiding it and blocking management. Preserve the login and saved data. Reactivation lifts only deactivation. Reinstatement lifts only suspension. Recheck every other restriction before restoring access. |
| Cleanup worker | Atomically claim after at least 30 days. Verify scope, resolve conflicts and freeze reassignment before touching media. Purge only the target and retire its binding. Preserve unrelated data, shared records and login. Prevent automatic replacement. Retry the same operation. |

**Commit and handover.** Match the users and account to the preview. For a grant, consume the proof once and reject changed or expired evidence.

Commit connection, history and receipt together. Increment affected creator session versions, invalidate their sessions and revoke recovery authority in the same transaction. For replacement, cover both users. A retained proof that prevents a safe change blocks the entire write. Resolve timeouts by the same key before retrying.

Require fresh creator sign-in. Reload the authorized profile by ID and clear stale account data in all affected tabs. A disconnected or replaced login gets a neutral support reference. Never provision a blank profile, redirect to owner recovery or transfer private support threads. Admin sign-in stays separate.

### Two separate decisions

**Publish an unclaimed profile.** Review source, rights, public fields, duplicate checks and guest preview. Require explicit publication of that version. Check guest pages, media and QR links. Bind profile Help requests to the account and public edition. Recheck both at submission. A ticket grants no rights. Show Unclaimed and a correction or claim route. On mismatch withhold the page and flag it for review. A claim or profile edit never publishes a draft.

**Schedule permanent account deletion.** Require prior founder deactivation and a new action-bound Google confirmation. No owner assent. Start the 30-day minimum at scheduling. Freeze grants and transfers. Founder withdrawal before the worker claim returns to deactivated. After the claim, deny cancellation and reactivation. Never restore a deleted account.
## B11. Growth and future changes

> Keep one source for each fact. Identity owns logins and memberships. The profile service owns public presentation. Super Admin owns founder decisions, support and oversight.

| Change | What v1 preserves | What must change later |
|---|---|---|
| Other sign-in methods | Stable user and account IDs, current edition, access revision and one-use proof references. | Identity validates each provider. Record its completion once in provenance and history. A username is a lookup aid. Keep tokens and evidence out of admin. |
| More managers or accounts | Address membership separately from account type. Preserve previous and next user references on changes. | Migrate the current one-to-one binding, owner-only authorization, switching, recovery and session scope. Allow several role assignments per account and enforce a last-owner rule. |
| More administrators | One active Google founder grant per deployment. Record the actor on decisions. | Add independent principal and permission records. Preserve a single founder, backfill existing grants and recheck permissions per object on every request. Team access starts denied. |
| More reporting | Versioned daily counts and coverage. Keep product traffic and user activity separate. | A single dimension cannot reconstruct combinations such as account type by country. Add only approved aggregate dimensions. Define source, freshness and deletion behavior for GA or Clarity. |
| Outreach | Four future tables remain outside the launch database. Sending is disabled. | Add purpose-specific permissions, consent, suppression, deduplication and delivery checks before turning on jobs. Support correspondence stays separate. |

### What the tests establish

Four queries used indexes with 47,680 synthetic rows. Three returned two distinct ordered pages. A fourth returned 90 daily totals. These [query plans](https://www.postgresql.org/docs/current/using-explain.html) describe this fixture only. Test mixed Inbox queues, merged histories, 7/30/90-day global traffic and cleanup alongside normal application traffic.

A database constraint limits duplicate receipts. It cannot force the service to write one. Commit each decision with its receipt, test rollback and deny unauthorized changes to audit records. Verify [object permissions](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html) after migration and restore.
