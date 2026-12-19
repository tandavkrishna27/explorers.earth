# Explorers.earth | Super Admin Dashboard

**Product requirements · Version 1 · 14 December 2026 · Draft for review**

## 01. The founder’s daily workspace

> Open Super Admin to see what needs attention, find who controls a page, check what visitors can see and understand how Explorers.earth is growing.

**Start with a person or an account.** Search by email or handle. Inspect the profile, its lists and QR links. Make changes on the record, with or without a ticket. Use Inbox for conversations.

**Two separate sign-ins.** The founder uses Google at `/super-admin`. A normal login never starts an admin session. Signing out of Super Admin leaves the creator’s session alone.

### Release brief

| Decision | What v1 delivers |
|---|---|
| Founder only | Settings shows the single approved Google address and admin sessions. No team invites in v1. |
| Daily work first | An Inbox for support and reports, recovery and job exceptions, moderation across eight categories, platform analytics and an audit history. |
| Manage the account | Publish an unclaimed profile, correct access, suspend or deactivate. Delete only the selected account after separate confirmation. Preserve the login. |
| Authentication project | Supplies creator identity, proof and the connection change. Admin owns founder access and review. |

### Reading guide

| Sections | What to review |
|---|---|
| 02–04 | Main URL, sign-in, header and sidebar |
| 05–06 | Morning indicators and a worked example of correcting a login |
| 07–09 | Users, accounts, connection actions and edge cases |
| 10–12 | Content, reports, moderation and appeals |
| 13–15 | Analytics, maintenance, privacy and audit |
| 16–20 | Release decisions, rollout and acceptance tests |
| 21–24 | Settings, requester experience, maps and launch checks |
| 25–31 | Profiles, public seeding, deletion and activity |
| 32–35 | Manage login, visitor claims, confirmations and walkthrough tests |
| 36 | What can start now and when to revisit claims |
| A1–B11 | Application evidence, architecture and [database design](super-admin-v1-architecture.md) |
| M1–M4 | [Metrics and health](super-admin-v1-measurement.md) |

[Try the screen walkthrough](super-admin-v1-walkthrough.html). Explore a fictional founder workspace without changing any accounts.

**Basis.** Main revision `24d3b2c8`, local product notes and signed-out review. Production data and authenticated flows were not inspected. See the [application review](super-admin-v1-application-review.md).

## 02. Enter Super Admin with Google

> Open `explorers.earth/super-admin` directly. The only sign-in choice is Google. No registration, local password or extra Explorers authentication factor is introduced.

### Which email gets in?

Choose one Google account controlled exclusively by the founder, ideally a dedicated company-managed account with Google’s own two-step verification enabled. The production address is intentionally unset. Confirm it privately before launch. Neither the public support mailbox nor any existing Explorers login qualifies automatically.

### What happens on screen

1. **Open Super Admin.** Show a minimal sign-in panel. A signed-in creator sees the same panel. A current admin session may resume the last authorized screen.
2. **Continue with Google.** Choose an account in the separate admin flow. The server verifies Google’s response and checks the approved account ID and verified email against one active founder record.
3. **Enter or stop.** On success create a short-lived admin session and open Today or a safe saved screen. Otherwise show **Access unavailable**, **Try another account** and **Return to Explorers**. Never disclose the approved address or load admin records on failure.

| Situation | Required behavior |
|---|---|
| Two accounts in one browser | A creator can stay signed in while the founder uses a different Google account. Neither flow changes the other’s cookies, sessions, setup, recovery or navigation. |
| Sensitive change | Require a matching Google confirmation within five minutes, a current preview and explicit approval. A Google account chooser cannot prove a fresh password or second factor. Check the creator’s ownership evidence separately. |
| Lock, expiry or sign-out | End this admin session, clear its tabs and invalidate pending previews. Leave Google and the main Explorers session untouched. On failure keep the workspace locked while reconciling. |
| Lost access or changed address | Disable the grant and revoke all admin sessions. Use independent operator verification and rebind through a controlled procedure. No public reset or automatic reassignment. |

See section 21 for Settings and appendix B2 for the authentication contract.

## 03. Header and workspace

> The founder always knows which environment is open, which record is selected and whether the information is current. Keep decisions on the record they affect.

### Header, left to right

| Control | Required behavior |
|---|---|
| Brand and menu | Show **explorers.earth / Super Admin**. The wordmark opens Today. The menu collapses the sidebar on desktop or opens a drawer on small screens. |
| Environment | Show **Production** or **Test** in persistent text. Repeat it on confirmation screens. Changing environment requires leaving this workspace. |
| Global search | Click or use Ctrl/Cmd + K to open a searchable panel. Group results by type and show names and handles first, then IDs. Arrow keys move, Enter opens and Escape restores focus. |
| New ticket | Create a ticket for a support request or something the founder spotted. When opened from a record, prefill its type and ID for confirmation. A ticket can start without a matched record. |
| Founder menu | Show the approved identity, **Settings → Access**, **Lock** and **Sign out of Super Admin**. Explain that ordinary Explorers tabs stay signed in. |

### Shared page layout

Below the header, place the breadcrumb and page title on the left, last successful update and **Refresh** on the right. Use a single primary action per task. Put filters above results, with a clear count and **Reset filters**. Keep the filter state and selected row in memory while navigating. Exclude personal information from URLs and recent-search storage.

Desktop uses a persistent rail and a detail panel where space permits. Collapse to labeled icons on narrower displays. Below 768 pixels, use a drawer, full-screen search and full-page details. Retain an accessible name for every icon. Touch controls are at least 44 pixels. Escape closes only the top layer. Warn before discarding a changed form.

Use a light workspace, dark text, Poppins and a single primary accent. Keep breadcrumb height and navigation fixed. Pair color with status text. Show a content placeholder during loading, a distinct empty state, and a retry with the last successful update for partial failures. Never render an unknown count as zero.

## 04. Sidebar and screen map

> Keep seven permanent destinations in the order below. Each opens a working default view. Other screens are tabs, details or actions inside one of those destinations.

| Destination | Views and relative path | What the founder can decide |
|---|---|---|
| Today | Root · Overview and Operations | What needs attention first? Open a filtered queue, a failed job or a decision awaiting confirmation. |
| Inbox | `/inbox` · Needs review, All open, Follow-ups, Appeals, Resolved | Which support request, report or appeal needs a reply, status update or follow-up? |
| Users & accounts | `/accounts` · Accounts, Users | Who can manage this account? Find the login and its full profile. Act on the record. |
| Content | `/content` · Lists, Guides, Recommendations | Who owns this item? When did it change? Open it under its account to investigate. |
| Analytics | `/analytics` · Overview, Growth, Content, Traffic, Maps, Inbox | Which change is worth investigating? Open an eligible cohort or record list with the same filters. |
| Audit | `/audit` · Decisions, Pending results, Access history | Did an operation finish? Open a receipt, check the current outcome or start a separate reversal decision. |
| Settings | `/settings` · Access, Sessions | Which Google address has access? Review activity or end another admin session. |

### Queue and navigation rules

The Inbox badge counts distinct investigations needing action now. Include new tickets, unreviewed appeals, unresolved urgent tickets and due follow-ups. Selecting the badge opens precisely that list. Three linked tickets count as one investigation. Each requester keeps a private thread. A hold due on a closed ticket appears in Today and the filtered Content library until reviewed.

Selecting a row opens its record. **Back to results** restores tab, filters, sorting, scroll and keyboard focus. A direct link returns to the parent list. If an item disappears while open, keep a neutral unavailable state and offer the parent list. Never silently select the next account.

Keep operational health under Today. Settings covers admin access only. Leave creator settings in the creator dashboard. No team editor, bulk tools or parallel notification inbox.

## 05. Today

> Show Today at the Super Admin root. Lead with growth and system health. Keep the operating queue visible when analytics is slow or unavailable.

### Screen order

| Area | What the founder sees | What selecting it does |
|---|---|---|
| Header | Environment, search, New ticket and founder menu | Look up a URL, record a problem or lock access. |
| Product pulse | New accounts, public profiles now, public lists and Guides now, views and QR views | Open Analytics with the same time range or a current inventory filter for snapshots. |
| Operations | Readiness, delayed jobs, pending cleanup and last checks | Expand diagnostics in place. Show a reference fit for engineering. |
| Needs attention | Urgent tickets, new tickets, access conflicts, holds due for review, lifecycle exceptions and oldest unanswered ticket | Open the exact filtered queue. Flag overlapping counts so they are never summed. |
| Issues to review | Priority, type, target, age, next action and due time for the first ten | Read the message and open its related account. Return to the same filters and position. |
| Recent decisions | Last five changes, actor, target, outcome and time | Open the audit receipt, related ticket and current state. |

### What needs attention now

List urgent unresolved tickets first, then overdue work, then the oldest unreviewed reports. Include due hold reviews, disconnected accounts awaiting resolution and decisions with an unconfirmed outcome. Count each investigation once in the work queue. Explain its separate priority and issue labels on the same row.

Count new tickets before grouping. Label this count explicitly. Open a ticket with its next action visible. Log one only when correspondence or tracking is useful. Acknowledging an alert never changes its source status. A linked ticket can raise urgency. Preserve the earliest deadline.

Refresh visible queues every 60 seconds. Pause when hidden and recheck on focus. Never move the selected row during review. Keep 25 rows per page on full lists with stable sorting and server-side filters. Disable actions when the affected source is stale.

## 06. Three tasks from a founder’s morning

> Use these fictional examples to check that each screen explains who is involved, what happened and where to act.

### Start with Today

Compare 32 new accounts with the previous week. Check what the 4,820 public page views include. Of those views, 914 carry QR tags. A recovery that failed earlier has since succeeded. Open System health or search for River Club directly.

| Starting point | What to do | How to finish |
|---|---|---|
| River Club says its QR code stopped working | Search for River Club. Open the Business account, see the manager’s name and full email, then open Riverside stops. Compare its destination with what a visitor can see. | Open Activity. Confirm the newer recovery succeeded and the QR destination is public. Keep any private lists private. Reply in the original thread if one exists. |
| Maya reports a wrong login | Open her Inbox message, then @mayawalks. The wrong login was disconnected. Compare the previous manager with Maya’s verified identity. | Choose Replace login on the account. Confirm the impact on both users. Verify the new manager, then reply to Maya. |
| A visitor suggests an improvement | Open their message. It has a name, email and suggestion, with no linked account. | Add a private note, reply through the available channel and resolve. No account operation is necessary. |

### What should survive a correction

Maya keeps her public URL, six lists, existing QR destinations, visibility settings and any restrictions. Both logins must sign in again. The retired login cannot recover her account. A pending receipt blocks a second change. A successful correction leaves the conversation available for follow-up.

The breadcrumb always describes the current object. For example, **Users & accounts → Accounts → River Club → Riverside stops**. A separate **Back** action returns to the filtered Inbox.
## 07. Users & accounts

> A user is a person who signs in. An account owns a profile and content. Personal, Creator and Business are account types. A recommended person might have neither a login nor a profile.

### Two directories, one search

Keep **Accounts** and **Users** in the same position. Label the search field “Search name, username, email or link”. Search both kinds of record. Show match counts on each tab, retain the query on switch and explain matches through a linked record. Use the same destinations in global search.

| Screen | Information and behavior |
|---|---|
| Accounts | Photo or initials, name, @username, type, manager name and full email, public state, last change. Filter by type, manager status, onboarding, lifecycle, holds and dates. Show “Type not set” for incomplete profiles. |
| Users | Name, picture if supplied, full sign-in email, provider, verification, joined date and every account managed. Filter by login state, account link and date. Keep people with no account discoverable. |
| User detail | Show login, last activity when known, sessions and blocks. Show each managed account with its profile and content links. Include the sole account’s content by default. Show former associations separately without implying access. |
| Account detail | Keep the photo, name, handle and status above Overview, Content, Links & QR, Account, Messages and Activity. Separate profile corrections, account controls and the manager’s login. See sections 25–26. |

### Search rules

Support exact IDs, normalized email, current and held handles, and names from three characters. Global search also accepts ticket, decision, operation and content references. Parse Explorers URLs locally, remove tracking parameters and resolve only known routes. Never fetch pasted URLs. Keep emails out of URLs and analytics. Sort by relevance then stable ID. Distinguish similar names with handles and manager emails.

Use names in links and IDs in details. **View River Club** opens the account. **Read recovery request** opens a separate conversation. Preserve search, filters, scroll position and focus when returning.
## 08. Manage account access

> The v1 limit is at most one effective owner per account and one managed account per user. A successful change preserves the profile, its content and all existing public links.

### User sessions and account ownership

| Action | When available | Result |
|---|---|---|
| Sign out everywhere | The user reports a lost device or possible compromise | Revoke sessions and stale recovery authority. The link stays active. Fresh sign-in remains possible. |
| Connect | An eligible unbound user has verified entitlement to an explicitly assignable, unmanaged account | Create one owner relationship and binding in place. Revoke prior sessions. Open that account after fresh sign-in. |
| Disconnect | A specific active pair must lose access, for example after a wrong assignment | Revoke sessions and stop management and recovery through that link. Preserve the pairing history and reserve the account for review. |
| Reconnect | Same pair, issue resolved, ownership rechecked and no intervening assignment | Lift only that disconnect. Require a new sign-in. Keep any public hold in force. |
| Replace login | The rightful owner proves entitlement and control of an eligible new login. Also use this after a proven misassignment, directly from Disconnected. | In one change, retire the old connection and grant the new one. Revoke both users’ previous sessions. |

**Disconnect** is reversible. Never reconnect a wrong login to correct it. No one can manage the account until the link is restored or replaced. Schedule a follow-up within 24 hours. Keep the handle reserved and preserve current claim and visibility rules. If content also needs removal, offer a separate moderation decision.

### Confirmation flow

Find the account → select the exact user → retrieve proof status → preview the current and proposed links → recheck the founder if needed → confirm → show the receipt and next step.

Display names, full emails, IDs, public URL, session impact, content counts and outstanding holds. Require a reason and typed confirmation of the target handle or ID. Cancelling changes nothing. Link a ticket only if relevant. Leave it open until the result is verified. Never provide an owner impersonation button.

## 09. Access exceptions and authentication handoff

> Block ambiguous ownership and offer to log a follow-up. Show exactly what is blocking the change and what evidence would allow it to proceed.

| Situation | Founder experience and required result |
|---|---|
| Same request sent twice | Return the original receipt. A new request for an existing pair returns Already connected, with no duplicate grant. |
| Two tabs, intervening edit or competing claim | Invalidate the preview. Show the new state and require a new decision. Only one assignment may succeed. |
| User already manages a different profile | Compare both URLs. Request proof, hold, escalate or decline. Preserve both pages, permissions, links and QR destinations. |
| Empty account created during sign-in | Identify the existing binding even if onboarding is incomplete. Stop automatic replacement. Require an explicit safe resolution from the identity project. |
| Only private personal data exists | A claim can proceed if the identity service proves the data stays personal and there is no competing creator binding. Otherwise hold it for review. |
| Unexpectedly missing owner or conflicting memberships | Only an explicit unclaimed or disconnected state explains a missing manager. Otherwise block linking and open a repair ticket. |
| Wrong link, active dispute or unavailable proof | Allow protective disconnection of a known pair. Block grants, including reconnect, until the dispute is cleared. Names, handles and screenshots alone are insufficient. |
| Deactivated, pending deletion, deleted, blocked or mid-recovery | Route to lifecycle review. Never revive a deleted account or bypass a block. Reject a replacement while retained proofs prevent safe changes. |
| Founder’s own profile | Block sensitive self-actions. Changing a creator link cannot grant or revoke Super Admin. Use independent recovery. |

### Required agreement with authentication

Authentication supplies a stable user ID, current eligibility, account-specific proof decision and expiry, session revocation and a safe sign-in path before automatic account creation. Admin owns the separate founder check, optional ticket, impact preview, reason and receipt. The identity service commits once with an atomic receipt. Admin reconciles unknown outcomes by request key before any retry or reversal. Only an explicit eligibility decision from identity makes a record assignable. If unavailable, block Connect and explain why.

An unlinked login receives a neutral support reference. It must never create a blank replacement account, enter routine reactivation or inherit a different owner’s data.

## 10. Find content across accounts

> Start with the link a visitor used. Resolve it to the current record and explain each decision that determines what a guest sees.

### Content explorer

Find lists, Guides or recommendations by title, URL, @username, ID or category. Filter by owner, category, visibility, publication, hold and date. Sort by last update, creation date, title or size. Show owner, item count, last update and public status. A row opens the item on its account. For private matches, reveal titles and bodies inside logged inspection.

| Category | What the founder must inspect |
|---|---|
| Places | Lists, individual pins, maps, photos and connected lists. Check a map link and its matching list. |
| Guides | The Guide, days, stops, linked places, photos and map. Count the Guide once as a collection. |
| Movies & Shows | List, title, genre, display overrides, poster and creator note. |
| Books | List, work or edition reference where available, subject, cover and creator note. |
| Games | List, game, genre, platform detail and creator note. |
| Apps & Tools | List, store or website reference, screenshots and enrichment state if available. |
| Products | List, product, offer link and images. A seller link grants no access. |
| People | List, sector, public recommendation and shared person suppression. Keep the person distinct from the signed-in owner. |

### Explain visibility

Show each check as passed, blocked, unknown or inapplicable. Evaluate account lifecycle and onboarding, profile visibility, category switch, collection publication and archive, sample status, item publication, qualifying parent links, existing suppression and admin holds. Use the guest reader for the final result.

If a recommendation appears in two public lists, hiding one list leaves the second route eligible. Hiding the recommendation covers every occurrence of that ID. A different creator’s recommendation of the same subject remains independent.

**Guest preview** uses only guest-visible fields and produces no engagement event. **Inspect as founder** shows the actual saved content, including private lists, media and drafts. Keep these views visually distinct. Section 25 covers the access log and sharing rules.

## 11. Inbox and ticket status

> Every request gets one private thread and reference. A visitor, creator or founder can start a ticket. Only the founder can triage, change status, link duplicates or add internal notes.

### One queue

**Entry points.** Offer **Get help** on Contact and in the creator dashboard. Keep the support email as a fallback. **New ticket** records a call, email, founder observation or operational failure. No mailbox synchronization. Section 22 defines what each requester can see.

**Rows.** Lead with subject, sender, full email, source, status, priority and age. Search by these fields, related account, reference and due date. Show the original message, timestamps, reply history and notes. Distinguish sender, submitted link and matched account. Offer **View user** and **View account** when known. No account actions in Inbox. Default to a private note and preview replies.

| Status | Action and next step |
|---|---|
| New | Received once. Put suspected takeover or exposed private information first. Acknowledge with a reference. |
| In review | Founder starts work. Record first review once. Verify the target before acting. Flag engineering escalation separately with a reference and follow-up date. |
| Waiting | Record what is needed, from whom and when to check again. A requester reply returns it to In review and flags it for attention. |
| Resolved | Require a resolution, safe requester summary where applicable and verification of each intervention. An appeal or reply reopens the ticket with a new deadline and intact history. |

### Work that needs attention

Show urgent, then overdue, then oldest first. Proposed internal first-review targets are four hours for urgent requests and 24 hours for routine ones, from original receipt. Do not promise these times to the requester. Show unreviewed replies, due follow-ups and holds independently.

Link duplicates privately to one primary ticket. Keep each requester’s messages, status and replies separate. Do not copy a decision into another thread automatically. A report never changes public visibility. Resolving a ticket never releases a hold. Review holds every seven days and keep overdue holds effective.

## 12. What the founder can change

The [December 16 implementation plan](../superpowers/plans/2026-12-16-super-admin-implementation.md) supersedes this section's hide-only scope for the separately gated content-operations workstream. Creator independence, private inspection, audit and appeal guarantees remain in force. The current pilot covers public list and guide edits, archive and 30-day undo. Broader and production actions require their own qualification. The original v1 policy follows for historical context.

> Creators control their work. The founder may inspect all saved content, hide it and remove that restriction after review. V1 gives the founder no power to create, edit, publish or delete lists, Guides or recommendations.

### Action boundaries

| Situation | Founder decision | What stays unchanged |
|---|---|---|
| Broken link or hidden category | Explain the failing visibility check. Send the creator to the relevant setting. | Publication, privacy and access. The founder cannot force a private page public. |
| One harmful recommendation | Hide that recommendation across its eligible parent lists. Review related reports together. | Shared subject, other authors and unrelated items. |
| Problem confined to a list or Guide | Hide the entire collection. Show which linked cards, previews, maps and QR destinations are affected. | The original records and independently eligible uses elsewhere. |
| Harmful profile, bio or feed | Hide the profile and its public descendants. Review the breadth of the change before committing. | Creator ownership, private data and original publication choices. |
| Suspected account compromise | Revoke sessions. If the link itself is unsafe, disconnect it and schedule review. Hide public material separately when required. | An access change never transfers content, deletes an account or resets a moderation hold. |
| Incorrect shared catalog attribution | Record a correction request and escalate to the responsible operator. | No automatic change for other creators or shared catalog records. |

**Example.** A creator corrects a misleading link while the recommendation is hidden. The hold survives the edit. Show the owner a neutral reason and appeal link. They can send the corrected public link or wording through Contact. Check the submitted correction, lift the hold if appropriate and verify the guest result. If evidence is insufficient, request clarification. Use logged inspection for support.

### Review, verify and reverse

1. Select a stable target. Preview affected public destinations, sample links, other eligible uses and existing holds. Block the action when ownership, target or scope cannot be established.
2. Select the policy reason, enter a neutral owner-facing explanation, confirm the environment and verify the founder. Keep internal notes and reporter details private.
3. Show the saved decision and verify the fresh guest result separately. If a public surface disagrees, keep any related ticket open with **Verification failed** and a retry of the check only. Previously cached third-party copies may persist.
4. For an appeal, revisit the evidence and review date. Release only the selected hold after checking current permissions and publication. Record a linked decision and verify the result again.

## 13. Platform analytics

> Help the founder distinguish growth in accounts, growth in public content and growth in visitor activity. Each number needs a definition, a period and a drill-down.

Default to the last seven complete UTC days. Offer Today so far, 7, 30 or 90 complete days, and custom ranges up to 90 days. Compare equal preceding intervals. For Today compare the same elapsed time yesterday. If the prior value is zero, show the absolute change only. Show an as-of timestamp and label partial coverage.

| Measure | Counting rule | Drill-down |
|---|---|---|
| New users / new accounts | Distinct user IDs and account IDs created in range, separately. Split organic and seeded accounts. Never count handover as signup. | Creation cohort and connection state |
| Onboarding | Of accounts first owned in range, show the share complete now. Split handover from signup. Exclude never-owned and deleted profiles. Empty cohort shows No cohort. | Type and incomplete cohort |
| Public profiles now | Distinct accounts whose public profile is available to a guest. Include profiles with zero lists. Split unclaimed from owned. | Account directory |
| Public lists and Guides now | Distinct eligible non-sample collection IDs. Split Guides from the other seven categories. | Category and creator |
| Public recommendations now | Distinct eligible non-sample recommendation IDs with at least one visible parent. Exclude Guide stops. | Category and creator |
| Visitor activity | Count accepted views, clicks and interactions separately by occurrence time. Deduplicate per account and event key. | Day, category, source and country |
| QR views | Views tagged with both `utm_source=qr_code_scan` and `utm_medium=qr_code`. First-touch attribution can cover multiple views. | Creator, list and category |
| Ticket performance | Tickets received, open investigations now, overdue now and median time to first review for tickets first reviewed in range. Separate linked submissions. | Priority and type |

### Reading the numbers

Maps are defined in section 23. Rank ten currently public creators and lists by attributed views. Separate Guide opens (interactions) from views. Keep missing attribution in Unknown. Group country and source buckets under five events into Other. Show inventory as of now regardless of date filters.

Preserve applicable filters on drill-down. Keep small groups and deleted records aggregate-only. Events cannot establish physical scans, unique people or active creators. See M1–M4 for filters, data gaps and system health.

## 14. Operations and recovery

> The founder needs to distinguish a normal wait from a stuck job and know what reference to give engineering. Keep infrastructure controls outside the dashboard.

### Exception queue

| Signal | Show | Next step |
|---|---|---|
| Account recovery | Latest status, operation ID if available, last transition, reason code and age | Explain completed or normal pending work. Queue failed operations and missing transition records for review. |
| Deletion | Initiator, scope, scheduled time, eligibility, status and retry reason | Keep the 30-day grace period. Flag work still pending 60 minutes after eligibility. Separate retries from unresolved dependencies. No force delete or manual recovery. |
| Media cleanup | Counts and oldest eligible age for pending deletion, uploads older than ten minutes and eligible unreferenced files older than 24 hours | Filter by environment and type. Escalate repeated failures with a reference. Do not display file contents. |
| API and database | Last successful check of process and database/schema readiness | Show Unavailable if the dashboard cannot fetch a fresh result. Refer outages to external monitoring. |
| Maintenance | Last run, last success, duration, recovery pause and safe failure code for lifecycle, media and analytics retention | Add run summaries. With no observation show Unknown. Flag missed checks after five minutes unless paused. |
| External providers | Configured, absent or unknown for supported integrations. Show actual job failures only when available. | Separate an empty search from a failed lookup. Exclude credentials, inferred uptime, quotas and spend. |

### Work a failed recovery

1. Search the operation reference and compare the latest state with the account. A failed older operation may already have a successful successor.
2. Track an unresolved exception in Operations. Link a ticket if needed. Preserve the first-seen time. Label retries separately from terminal failures.
3. Copy an escalation summary containing only environment, reference, time, state and safe error code. Add a follow-up date.
4. Refresh from the source before resolving. An acknowledgment cannot turn an unhealthy signal green.

Keep maintenance warnings separate from visitor reports. Count all eligible work independently of worker batch size. A successful run can leave failed items. Deleted accounts remain terminal and redacted. Unknown state disables dependent actions.

## 15. Founder access, privacy and audit

> A single founder still needs a record of decisions, a way to recover access and protection against an expired session or a second browser tab.

### Access policy

| Actor | Allowed | Always denied |
|---|---|---|
| Signed-out visitor | Public reading, Contact form and email | Admin pages, data, ticket status and commands |
| Signed-in user or owner | Own tickets and replies, notices and appeals | Admin discovery, global analytics, other users’ connections and reporter details |
| Named founder | Full email and profile, logged private inspection, profile corrections and scoped account deletion | Impersonation, editing creator lists, login deletion, immediate purge, credentials, self-elevation, bulk changes and audit edits |
| Jobs and integrations | Only their existing tasks and narrow health reporting | Founder actions and interactive access |

Bind founder authority to one verified stable identity per environment through a controlled deployment process. Deny access by default. Recheck authority, session validity, revocation and action eligibility on every request. Keep founder recovery outside the dashboard. Rehearse grant removal and replacement before production.

Require a matching Google confirmation within five minutes for sensitive inspection and changes. Expire admin access after 15 minutes idle or eight hours total. Automatic refresh never resets idle time. Clear private screen data on expiry, logout, identity change and loss of access. Exclude admin paths and previews from analytics, public previews, indexing and shared caches.

### Receipts and privacy

Record admin sign-ins, revocations, ticket changes, privileged lookups, denied actions and every decision. Include UTC time, actor, environment, optional ticket, target IDs, action, reason code, redacted state change, outcome and request ID. Filter by time, target, action, outcome and ticket. Show a chronological history and link reversals to originals.

Never store raw search strings, credentials, proof material, email bodies or private content in the audit trail. Retain a short redacted excerpt of reported public material in the restricted ticket only when needed. Proposed retention is 30 days after closure for that evidence and 365 days for minimized audit events. Apply deletion and redaction rules to linked records. Confirm these defaults before launch.

Commit each successful change with its append-only receipt. If recording fails, the change fails. A timeout shows **Pending verification** in Today and Audit. Check the original request before any retry. Never issue a second decision with a new key. A reversal is a new checked decision.

## 16. Release decisions and dependencies

> Launch with one founder, Google-only admin access, a simple ticket queue, account operations, content moderation, maps and analytics. Creators retain editorial control.

| Topic | Working decision | What to settle before launch |
|---|---|---|
| Address | `explorers.earth/super-admin` on the main site, entered directly or by bookmark. | Reserve the exact segment after checking current and held profile names. |
| Founder sign-in | Separate admin Google client, callback, session and private approval. Settings shows one identity. | Choose the exact founder-controlled Google account privately. Verify ownership and rehearse revocation and replacement. |
| Creator independence | Hide and restore public content. Handle access separately. Allow profile corrections. Keep editorial decisions with creators. | Approve the notice and appeal wording. Verify that a creator can correct an item during a hold. |
| Support | One ticket form on Contact and the creator dashboard, plus manual entry. Signed-in requesters see their own status. Guests use the reference and email. | Confirm the support mailbox is monitored. Review requester copy, retention, guest privacy and abuse limits. |
| Ownership disputes | Request evidence, hold, decline or escalate. Preserve both profiles during a conflict. | Before ownership changes, agree how Identity handles existing accounts, including empty ones. See section 36. |
| Retention and notices | In-product notices, manual contact for locked-out owners, minimized ticket evidence and audit records. | Approve deletion rules and set an away procedure for urgent requests. |

### Deliberately outside this release

Self-service claims belong to the separate authentication plan. Defer profile merges, multiple owners, team administration, claim invitations, recommendation messages, bulk actions, financial operations, provider credentials and AI workflows. Keep scaled imports, full assisted onboarding, public badges and adding recommendations for others out of v1. See 27–28 for the separate phase two seeding extension and deferred outreach. Add Experiences, Explore, Saved and Trips when their access rules are ready.

### Smallest useful pilot

Start with founder entry, Settings, lookup, visibility checks and read-only metrics. Open intake only once the Inbox is staffed. The full release adds enforcement, reversal and verified account changes. A pilot with disabled actions remains a pilot.

## 17. Delivery plan and release boundaries

> Deliver a usable read-only dashboard first. Keep actions behind independent switches until their effects can be verified. Full v1 includes the account operations in sections 08 and 25–28.

| Order | Deliverable and accountable function | Dependency and exit condition |
|---|---|---|
| 1 · Foundation | Platform and authentication implement isolated Google entry, Settings, session expiry, audit and emergency disable. | Prove non-founder denial and founder recovery. Independent of the public claim flow. |
| 2 · Read-only pilot | Product engineering builds Today, search, account details, content diagnosis and operations. Data engineering builds maps and aggregates in parallel. | Reconcile known fixtures and prove that lookup creates no accounts or samples. |
| 3 · Inbox | Product engineering adds Contact and dashboard forms, manual logging, status, notices, appeals and resolution. | Verify Contact works when signed out. Test missing links, throttling, retry and requester isolation. |
| 4 · Moderation | Backend and frontend implement holds, restoration and impact previews across public readers. | All eight categories must pass guest and owner checks. Test old URLs and cache revalidation. |
| 5 · Access changes | Identity and product engineering deliver the connection commands and disconnected sign-in experience. Use test fixtures until the claim contract is agreed. | Confirm the Identity handoff. Test recovery, conflicting claims and stale changes. A read-only placeholder does not complete v1. |
| 6 · Profile controls | Profile edits, public seeding, history and separate account lifecycle controls. | Prove login isolation and cancellation. Replace the legacy purger before new schedules. |
| 7 · Release | Founder and QA run the acceptance scenarios on a known build. | Save expected and actual results, references, unresolved defects and the disable-drill outcome. |

### Rollback

Disable writes by action family first. Keep holds, disconnected states, session revocations and audit history effective while controls are offline. Disable the UI and founder grant independently if needed. Reconcile in-flight decisions by receipt before reopening. Never roll back to a reader that ignores an active hold.

### Launch record

Capture the release revision, outcome of the handle check, founder recovery drill, current identity contract and the test evidence below. Keep protections active while disabling new writes. Agree a founder escalation path for unconfirmed results and access disputes.

## 18. Acceptance tests for access and moderation

> Run against synthetic identities and content in a production-like environment. Repeat guest checks in a fresh session and after warming caches.

| ID | Scenario | Pass condition |
|---|---|---|
| A01 | Guest, owner, former founder and expired session open a deep link or call a command | No protected data, metadata, action or account provisioning. A revoked founder loses access on the next request. |
| A02 | Connect an eligible user twice | One owner, one effective binding, stable account ID and one applied decision. Fresh sign-in opens the existing dashboard. |
| A03 | Disconnect while two devices are open | Both lose management access. Sign-in and recovery cannot recreate access or provision a blank page. Public visibility is unchanged. |
| A04 | Reconnect the same owner | A fresh session works. Old sessions remain invalid. Existing moderation and category settings survive. |
| A05 | Replace a login during a second pending change | Only one change commits. Repeat from a wrong disconnected login. Only the new login works. URLs survive. Later account deletion preserves both users and all other profiles. |
| A06 | Two populated profiles, disputed proof, incomplete binding, blocked identity or self-action | The preview states the precise blocker. No transfer, merge, redirect, publication or grant occurs. |
| A07 | Hide a list with an item shared into another list | The second list still shows the item. Hiding that recommendation then removes all its occurrences without affecting another author. |
| A08 | Hide a profile across all categories | Guest links, aliases, QR, feed, avatars, search, pins, maps, linked cards, counts, previews and origin sitemap agree. Media requires an eligible attachment. Reject new events for hidden targets. |
| A09 | Owner unpublishes during a hold, then founder restores | The content stays private. Overlapping holds remain effective. Owner recovery cannot clear an admin hold. |
| A10 | Duplicate request, appeal and shared People request | Separate private threads link to one review. An appeal reopens history. Shared person suppression remains a separate operator action. |
| A11 | Founder attempts to edit, publish or delete a recommendation, then the creator edits it | Admin has no such action or permission. The creator can correct it. The hold stays effective until explicitly lifted. |

**Failure drill.** Cancel a confirmation, expire the proof, lose a response and simulate a failed receipt write. Confirm zero partial changes, one result for a replay and a traceable failure for a rejected action.

## 19. Acceptance tests for operations and data

> Success means the founder can resolve a routine support question, trust a number and verify a sensitive decision without database access.

| ID | Fixture or exercise | Expected result |
|---|---|---|
| D01 | Three new accounts, two currently onboarded, one public, one with sample content only | Cohort shows 2 of 3 complete. One public profile. Samples add zero public records. |
| D02 | Two public lists share a recommendation. One public Guide has four stops. | Two lists, one Guide and one distinct public recommendation. The Guide stops do not inflate the count. |
| D03 | Two distinct views, one with both QR tags. Replay the QR event. Add one click and one interaction. | Two views, one QR view, one click and one interaction. An event at the exclusive end belongs to the next interval. |
| D04 | Missing operation during transition, failed transition, deletion in grace and finalization 61 minutes late | First two reach manual review, the third shows its schedule and the fourth appears as overdue work. |
| D05 | Pause maintenance, drop an analytics request and return a genuine empty result | The three states read Paused, Unavailable and zero respectively. Ticket handling remains usable. |
| D06 | Use keyboard and phone to find an old URL, open a ticket, cancel a hold and return | No accidental action. Filters, focus and position survive. No search term appears in a URL, log or tracking event. |

### Proposed launch targets

Measure against a representative staging dataset and record its size. At the 95th percentile, return search within two seconds and usable Today within three. Verify every committed action has exactly one receipt and zero tested cross-account disclosures. Require every access and moderation scenario to pass before enabling that action family.

During the first two weeks measure lookup time, unresolved tickets by age, time to first human review, reopened tickets and changes reversed after an error. No baseline is available. Aim to diagnose nine of ten scripted support tickets within two minutes each.

### Ticket integrity

Retry the same submission with its key. Expect the original reference and deadline. Link a second visitor’s ticket. Expect two private threads and one investigation. Resolve, wait for hold review, then reopen on appeal. Reconcile a lost decision response by the same key.

## 20. Acceptance tests for entry and navigation

> Run these checks with a founder, a different signed-in creator, a signed-out browser, a revoked founder and two open tabs. Verify the visible result and the server decision.

| ID | Exercise | Pass condition |
|---|---|---|
| F01 | Try the proposed route with a current or held matching handle | Launch preflight stops. Existing profile links and QR destinations keep working. A similarly named public handle still opens normally. |
| F02 | Open a ticket link while signed out | Only the private entry page loads. Successful verification returns to that ticket. No profile is created and no action is replayed. |
| F03 | Use an ordinary creator, a cancelled challenge or a stale callback | No account details, counts, founder identifier or session upgrade. Retry is explicit and creator onboarding never runs. |
| F04 | Mix a claim or account recovery with admin entry | The unrelated flow cannot grant founder access. A fresh, valid admin intent is required. |
| F05 | Lock one tab, press Back in another and return after idle expiry | Private data clears across tabs. Polling cannot keep access alive. A locked founder can still use the normal site if the creator session is valid. |
| F06 | Change Google identity or sign out while a preview is open | A late response cannot repopulate the page. Old previews are invalid. Sign-out failure blocks switching until resolved. |
| F07 | Link three tickets to one urgent investigation | The Inbox badge and filtered work queue count one investigation. Submission counts and private threads stay separate. |
| F08 | Start a ticket from a broken link on a 390-pixel phone | A ticket saves without a guessed target. Enforcement stays disabled. The founder can later match a stable ID. |
| F09 | Use keyboard-only search, collapsed navigation and a nested confirmation | Controls have names. Escape dismisses one layer. Focus returns to the trigger. Cancel creates no decision. |
| F10 | Open a deep link during service failure | Private error page only. No public metadata, cached records, analytics calls or redirect to a creator route. |
| F11 | Creator A stays logged in while founder B signs in, signs out and signs in again | A’s session, onboarding and recovery are unchanged. A never becomes B. Logging out A does not sign out B. |
| F12 | Try a matching email with a different Google identity, a changed email or a removed grant | Deny each, revoke affected access and record the failure. No automatic enrollment or replacement. |

**Release evidence.** Record the build, environment, starting identity, expected and observed outcome and sanitized reference for each scenario. Recheck the navigation at desktop, tablet and phone widths.

## 21. Settings and founder access

> Settings answers two questions. Which Google account can open this workspace? Where is that admin account currently signed in?

### Access

| Field | Founder view |
|---|---|
| Approved Google account | Show the verified email in full, Founder, Active, environment, approval date and last successful admin sign-in in UTC. Use a fictional address only in prototypes. |
| How access works | “Only this Google account can open Super Admin. Creator accounts and support tickets cannot grant access.” Show Google as the only provider. |
| Change of address | Explain that replacement needs an independent ownership check. No editable email, self-promotion, domain-wide rule or open signup. Link to the documented recovery steps. |
| Access history | Show sign-in results, revocations and grant changes with times and sanitized references. Never show tokens or a list of rejected addresses. |

### Sessions

Show this session first, then other active admin sessions. Include coarse browser and device type, created time, last activity and expiry. Allow **End session** for another device and **End all other sessions** with confirmation. Invalidate on the server immediately. End the current session through **Sign out of Super Admin**.

A session list failure displays **Unavailable** with Retry. No stale success indicators. Revocation in one tab must blank affected tabs on notification and force a live recheck on focus. A network failure never confirms a revocation.

### Adding people later

The later **Add admin** action belongs here. Require explicit permissions, a one-use invitation to one verified address, expiry, cancellation, separate identity binding, audit and revocation. Protect the last founder. Until that release, show one active founder and no other grant controls. Access to a creator account never counts as an invitation.

## 22. How someone raises a ticket

> Everyone can ask for help. Only authenticated requesters can read their own conversation inside Explorers. The form works without entering Super Admin.

### One short form

Use **Contact → Get help** for visitors and **Dashboard → Help → New ticket** for creators. Reuse the same form, with **My tickets** for signed-in users. Keep the existing Contact email visible for outages and people who cannot sign in.

| Field | Rules and examples |
|---|---|
| Topic | Account access, broken link or QR, incorrect or harmful content, technical issue, complaint, feedback, feature request, appeal or other. Allow “I’m unsure” as Other. |
| Subject and description | Required plain text, 1–100 and 1–2,000 characters after trimming. Explain what went wrong. Warn against sharing passwords or recovery codes. No attachments. |
| Related link or reference | Optional Explorers link, earlier reference or operation ID. Prefill from a record and allow removal. Strip query and fragment. Never fetch a submitted URL or assume ownership. |
| Reply channel | Signed-in requests attach to the verified user who submitted them. Guests give a reply email and optional name. Only use it for follow-up. It cannot establish account ownership. |

### After submission

**Signed in.** Show an opaque reference, status, last update and requester-visible conversation. Allow follow-up and appeal on that thread. A ticket follows the submitting user, never a handle, matching email or subsequent owner of a creator account. Keep access requests inside the separate proof process.

**Guest.** Confirm receipt with a copyable reference. No public status lookup. Give the Contact address for follow-up. The founder replies manually from support email, records when contact was made and logs later correspondence privately. Do not disclose account facts to an unverified address.

**Failure.** Keep fields in memory, show inline errors and retry the same submission safely. Show a wait time if throttled. Offer email on service failure. Never include the message or email in URLs, telemetry or browser history.

## 23. Maps and geographic analytics

> Geography uses four views. Every map has a matching ranked table and a visible denominator. A visitor’s approximate country, a creator’s stated location and a place on a map answer different questions.

| Layer | What it counts | Controls |
|---|---|---|
| Views | Accepted public view events by approximate country, including all eligible page types. | Time range, category and source. |
| QR views | The subset with both QR tags. Show QR share of views for the same base population. | Time range and category. Clear conflicting source filters. |
| Public profiles | Current distinct guest-visible profiles, grouped by country from their explicitly public address when present. | Snapshot time and account type. No registration or residence inference. |
| Public places | Current distinct eligible place entities with a visible Places recommendation. Multiple lists or authors can reference one place. | Current snapshot and country. Show recommendations and distinct authors separately. |

### Explore a country

Use a shaded world map, legend, zoom, reset, rank, count, share and known-country coverage. A country selection by map, keyboard or table opens the same detail. Show the event trend for traffic or current eligible totals for inventory. Keep a table-only alternative for narrow screens and unsupported graphics.

Normalize codes consistently. Show **Unknown** for missing or ambiguous geography and **Other** for countries below five observations. Show unplottable codes in the table. No geographic drill-down for these buckets. Reapply suppression after each filter and combine additional buckets when differences could disclose a small group.

Use a single aggregate for map and table. Each visible country plus Other and Unknown must sum to the layer total. Label the update time and partial coverage. Zero, unavailable and missing geography are different states.

Exclude private addresses, visitor coordinates, inferred home cities, sample lists, hidden places and unpublished profiles. Count a direct Guide open as an interaction. Do not add Guide stops to public Places. No visitor tracking pixels or new precise location collection.

## 24. Ticket, Settings and map acceptance

> These checks cover the new paths between the public site and Super Admin. Run the tests with distinct creator and founder sessions, including two users sharing a browser at different times.

| ID | Scenario | Pass condition |
|---|---|---|
| S01 | Start on Contact while signed out and retry a timeout | One ticket, one opaque reference and no user account. A reference cannot retrieve messages or status. |
| S02 | Submit as creator A, switch to B, then transfer A’s profile | Only original requester A can read and reply. B and the new manager cannot see any thread details. |
| S03 | Link two reports, add a private note and reply to one | One work item. No leak of notes, another reporter, references or conversation. Both references remain usable separately. |
| S04 | Send a follow-up while the founder resolves the ticket | Preserve the reply. Reject a stale close or reopen with a visible unread flag and a new deadline. |
| S05 | Submit invalid input, a repeated key with new content or too many requests | No duplicate, no target lookup leak and no partial save. Email fallback remains available. |
| S06 | View Settings, revoke another session and retry from that device | Only the founder sees the approved address. The revoked device cannot read or write. Creator sessions remain valid. |
| S07 | Load sign-in with missing configuration or unavailable access store | No access, signup, account creation or public fallback. Normal signup and login remain available. |
| S08 | Map 20 views with 10 in one country, 6 in another, 1 in each of two others and 2 missing | Table sums to 20. Small countries are combined, Unknown is 2 and no individual small-country count is returned. |
| S09 | Switch between traffic, QR, public profiles and public places | Totals match the filtered tables. Dates apply to traffic only. Two recommendations of one place count as one place. |
| S10 | Disable the admin UI and stop the metrics worker | Existing holds and revocations still apply. Creator login and publishing work. Stale charts show their timestamp. |

**Go-live evidence.** Keep the result and revision for each check. Confirm the private founder binding, support mailbox, retention choices and recovery rehearsal before enabling production.
## 25. The account workspace

> Keep the name, image, username, type and status above six tabs. Show a public page preview when eligible. Keep individual decisions beside the record they affect.

| Tab | What the founder can see and do |
|---|---|
| Overview | Biography, business details, contact email, location, language, manager and full login email. Expand to see all profile fields, photos, address visibility, links, category order, appearance and feed. Show content counts and three recent events. |
| Content | Search and sort all eight categories by title, status and updated time. Open lists, Guides, recommendations, text, media, parents, samples, archives, private records and saved drafts. Unsaved changes on a device are unavailable. |
| Links & QR | Show canonical destinations for the profile, categories, lists and Guides, guest result and last check. Copy working public links or download their QR codes. For a restricted record, diagnose the cause. |
| Account | Show ownership history, type, creation and update dates, onboarding, holds, suspension, deactivation and deletion separately. Place login assignment with the manager and lifecycle actions in a distinct panel. |
| Messages | Related threads and status, including verified and reported links. Open the conversation in Inbox to reply, add a note or change status. Return to the same account and tab. |
| Activity | Combine founder, user and system events. Filter and inspect the change, actor, time and outcome. See section 31. |

### Private inspection

Give the founder full read access. Choose a purpose once per account visit. Log the actor, time, account and purpose before disclosure, then record each private item read. Include media. Show an inspection indicator and **End inspection**. No ticket or creator approval is required. Stop if authorization or logging fails.

Account changes, expiry and lock clear private data. Guest preview uses actual public eligibility and creates no traffic events. Future support roles start without private inspection.
## 26. Profile and lifecycle actions

> Keep a small set of relevant actions on the right. Group profile actions, login access and restrictions separately. Open lifecycle actions only under Account.

| Action | Permission and effect | Stop or reverse |
|---|---|---|
| Edit profile | Change name, bio, contact and address fields, business details, profile and cover image, links, theme, language and ordering. Show changed fields and public impact. | Preserve login and onboarding. Keep owned profiles’ privacy. Withdraw changed public seeds pending review. Validate media, required fields and revision. Correct with a new edit. |
| Change type | Show Personal, Creator and Business together. Mark the current type. Preview required fields and inactive business details. Preserve ID, login, lists and URLs. | Block incomplete conversions. Never silently drop data. Recheck verification on every change. |
| Username → Edit | Check spelling, availability, reservations and change window. Show old and new profile, category and list destinations and affected QR codes. | Respect the normal 30-day rules. Show any redirect expiry. Returning to an old name requires another valid change. |
| Verify or revoke | For Creator or Business, record a manual decision, reason, evidence reference and date. Display internally in v1. | Never infer from email or claim. Revoke with a reason. Recheck on ownership changes. No login or publishing privileges. |
| Suspend or lift suspension | Restrict management and public access during review. Record a reason, internal explanation and next review. Keep support available. | Independent of deactivation. Lifting this restriction leaves all others intact. |
| Deactivate or reactivate | Deactivation hides the account and blocks management indefinitely. Keep all data. | No countdown. Reactivate separately after cancelling a scheduled deletion. Preserve prior privacy and holds. |
| Schedule or cancel deletion | After deactivation, the founder can schedule permanent account deletion without owner approval. | A distinct confirmation is required. No immediate purge or user deletion. See section 30. |

Open **Manage login** on the account. End user sessions under **Users**. Defer onboarding resets and assisted setup. Never impersonate an owner or replay sample creation.
## 27. Public profiles without a login

> An unclaimed profile is visible to everyone once published. The founder can prepare and publish one profile at a time in v1. The phase two extension below adds externally prepared drafts and sourced recommendations.

| Step | What happens |
|---|---|
| New profile | Choose Personal, Creator or Business. Search names, usernames, source links and existing People or provider records for duplicates. Record the source, purpose and attribution. No login, test user, automatic email or invented manager. |
| Review & publish | Save work privately until ready. Preview exactly what visitors will see. Confirm identity match, approved fields, media permissions, attribution and username. Block unresolved duplicates or competing claims. Record the publication. |
| Public, unclaimed | At `explorers.earth/{username}`, show **Unclaimed**, **Added by Explorers**, **Claim this profile** and **Request correction or removal**. Enable public links, QR and discovery where eligible. No verification badge, implied endorsement or login email. |
| Correct or remove | Accept requests through Help. Allow the founder to correct sourced facts or unpublish immediately. Withdraw from guest readers and refresh previews. Resolve any dispute before republishing. |
| Claim | Self-service is owned by Identity. Super Admin handles assisted cases separately. Compare existing accounts, including blank accounts made at signup. Never silently merge or replace. Connect once if eligible. Preserve URL, QR, saved references, history and original attribution. |
| After handover | Give the owner control over their own profile and content. Keep third-party recommendations with their authors. Recheck verification. A later disconnect never returns the account to public claimability. |

### Phase two · External seeding and founder approval

The [seeding implementation plan](../superpowers/plans/2026-12-15-super-admin-seeding.md) extends §27. It supersedes the earlier deferral of agent-prepared drafts and opportunity matching for this phase only. H4 remains the publication gate.

**Scope.** Start with public adult influencers on Instagram, especially travel creators, and businesses and brands. Use the existing Personal, Creator and Business fields. Exclude minors, private people and uncertain cases. An external agent handles research and scheduling. Explorers supplies an MCP interface, field definitions, agent guidelines, review, settings and history. No in-app scraper, model subscription, scheduler, autonomous publication or automatic outreach.

**Matching.** Keep the public Instagram profile URL on the reviewed profile. Store platform, normalized handle, source URL, observation time and a stable provider ID when available. Support TikTok as a separate namespace when enabled. Similar names and handles on different networks are hints for the ordinary publication review. Keep those people separate. Renamed or recycled handles and conflicting platform IDs require identity review. A suggested match to an existing account prevents duplicate creation until reviewed. A public handle is never proof of ownership. Keep sign-in and claim verification with Identity. Respect suppression and prior removal requests.

**Automatic usernames.** A taken Explorers username alone never creates a separate approval step. Use the preferred username or the social handle, normalize to the app's rules and try the first available numbered alternative starting at -2. If the base is invalid, try the display name and then a neutral fallback. Check existing accounts, unexpired holds and current drafts. Preserve the chosen username on retries. Draft choices do not reserve real URLs. Recheck before the publication preview and again on commit. A changed URL must be visible in the ordinary edition approval. Never rename a published account automatically or change a social handle. Run identity checks first to prevent a duplicate under an alternate URL.

**Submission.** An external routine may send daily drafts and changes for all eight categories, including complete lists, guide sections and references. Collect evidence per recommendation. Show public source links for the profile and each supported recommendation. Link to the relevant post when available. Do not infer endorsement from a visit, photo or mention. Exclude invented opinions, contact details, unlicensed media and copied captions. Keep internal notes private. Require source and rights review before publication.

**Publication.** Preserve the current edition until the founder approves the exact next revision after a guest preview and comparison. MCP may request approval and report the result. Use a one-time link to a founder-only confirmation screen on the main site, with fresh founder authentication, bound to the reviewed revision. A link opens the review and cannot authorize a write. The scheduled agent cannot approve its own submissions. Decline, stale data, a competing claim, account restrictions or changed permissions must leave the public edition untouched. Publish eligible content on the normal URL with the unclaimed label, attribution, claim help, correction and removal options. Include eligible pages in discovery, search and sitemaps. Indexing is outside our control.

**Handover.** A successful claim preserves approved content, links, QR and seeded origin. The new owner may edit or remove inherited content. Freeze all pending seed edits, revoke agent writes and keep recommendations made by others with their authors. A later disconnect never opens seeding or claiming again.

### How opportunities work

Count distinct eligible organic recommending accounts per target across currently public placements. One account counts once regardless of repeats or guide references. Exclude self-recommendations where known, private, removed, restricted, suppressed and seed-generated material, including inherited seed content. Exclude seeded accounts from the initial count. Recompute on eligibility changes. Record the current total, last update and evidence. An existing match routes to account review. A threshold creates one research suggestion only. Dropping below it pauses the suggestion without deleting a draft or changing a live page. Dismissals persist across reruns. An unresolved match goes to manual review.

Proposed configurable defaults below. The first four categories generate opportunities first. Agents may submit content in all eight from day one.

| Category | Initial trigger | What the signal means |
|---|---|---|
| People | 2 | Same platform identity. A name alone is insufficient. |
| Places | 3 | Same Google Place ID for a location. Resolve a Maps link to that ID where supported. Hold ambiguous links or manual locations for review. |
| Apps | 3 | Same verified store listing or canonical app URL. Review the developer independently. |
| Products | 3 | Same identified product. Check brand separately from reseller and listing. |
| Books | 5, later | A book may surface an author for research. Keep editions distinct until reconciled. |
| Games | 5, later | Identify the game first. Separate studio from publisher. |
| Movies & Shows | Later, initially off | Separate the work from cast, director and production company. |
| Guides | Later, initially off | Count explicit direct guide recommendations separately when supported. Deduplicate referenced items across guides and lists. Never infer endorsement of the author. |

**Branches.** One business profile may have several reviewed location links with a branch label, address, Maps destination and optional primary flag. A branch retains its own place ID, count, recommendations and map pin. Example — two accounts recommend the Indiranagar branch and one recommends Koramangala. Neither reaches three. A third distinct recommendation for Indiranagar creates one opportunity for that location. The founder can associate it with an existing brand or propose a business draft. Franchise, relocation and conflicting operator cases require explicit review. Removing a link preserves the place and recommendations. A location link confers no management rights.

**Operations.** Seeding has Review queue, Opportunities and Run history. Settings has Seeding and Integrations → MCP. Show origin, current ownership, publication state, source, created and claim dates in Accounts. Report submissions, retries, duplicate matches, failures, approvals, published profiles, claim conversion and time to claim separately from organic growth. Keep agent access confined to seeding. Broader analytics through MCP is deferred.

## 28. Future invitations and recommendations

> The founder deferred both message types. Design the tables now. V1 has no outreach controls, jobs, emailed claim links or recipient imports. Self-service claims belong to Identity. Help remains available for exceptions. Support replies remain available.

### Later · Manual claim invitations

1. **Find the profile.** Open an explicitly unclaimed account. Review duplicates, ownership history and the source of the intended owner’s contact. Require an approved contact for this purpose.
2. **Review the invitation.** Show the full recipient, profile, sender, expiration and message. Require an explicit send. One active invitation per account. Proposed lifetime is seven days. Invalidate the old invitation before reissuing.
3. **Track delivery.** Show queued, sent, delivered if confirmed, failed or suppressed separately from accepted, declined, expired or revoked. A timeout requires reconciliation. Stop retries after opt-out or a permanent bounce.
4. **Claim safely.** The recipient signs in and proves entitlement through the identity service. Recheck profile, proof, recipient, expiry and competing claims in a single decision. Opening an email changes nothing. A different existing account sends the request to review.

### Later · “Someone recommended you”

Example notice · “Two accounts recommended you on Explorers.” This conveys no ownership. Track which public recommendations mention a confirmed person. Recalculate at send time. One author recommending the same person on three lists counts once. Two independent authors can support “Two people recommended you” only when distinct people are established. Otherwise use “Two accounts recommended you”.

Exclude self-recommendations, samples, private or unpublished items, hidden or deleted records and unresolved identity matches. Never use private mentions as a trigger. Never infer a recipient from a matching name, social handle, place listing or ticket email.

Enable only after contact permission, frequency limits, opt-out, duplicate prevention and approved wording are ready. Record a separate purpose and receipt. No automatic profile creation, owner grant, verification or disclosure of private authors.
## 29. Acceptance checks for account work

> Test with one owner, a different user, an explicitly unclaimed profile, a disconnected account and a visitor without a login.

| ID | Exercise | Required result |
|---|---|---|
| P01 | Search by name, full email, username and old URL. Switch directories and return from an account. | Same matches and filters. Show all linked accounts. Breadcrumb uses names. IDs are secondary. |
| P02 | Open a private draft, its image and a sample. Switch to the guest view, then lock the session. | Founder can read saved originals. Audited once per scope plus individual reads. No public link, event, cached preview or unauthorized media access. |
| P03 | Update a bio while the owner changes their profile. | Stale edit stops with a field comparison. Login, onboarding, privacy and samples stay untouched. |
| P04 | Change type and verify a Business. Change it to Personal. | Check required fields and remove active verification. No public badge or extra privileges. |
| P05 | Correct a username. Try reserved, taken and recently changed values. | Enforce eligibility. Test profile, list, Guide, QR and share metadata on old and new links. Show failed paths. |
| P06 | Suspend and deactivate. Lift the suspension. | Remains deactivated. No deletion clock. Reactivate separately and recheck other holds. |
| P07 | Schedule after deactivation. Try stale confirmation, cancellation and a transfer during cleanup. | No owner approval. Only fresh matching proof works. Cancellation leaves deactivation. Login and sibling profiles survive. |
| P08 | Publish an unclaimed profile. Test a guest QR, an existing claimant account and a later disconnect. | Public label and correction route work. No silent merge, extra user or subsequent re-claim. |
| P09 | Recommend the same person twice. Add a second author, hide the item and opt out. | Count distinct eligible authors in test data. No claim or recommendation mail action, queue entry, provider call or exposed contact in v1. |
| P10 | Resolve an unrelated suggestion and separately correct a profile without a ticket. | No profile action in Inbox. Both outcomes have independent receipts. |
## 30. Delete an account, preserve the user

> The founder can authorize irreversible account deletion without the owner’s approval. Deactivation is reversible and has no timer. Deleting a sign-in user is a separate capability outside v1.

### Existing owner journey

In Settings → Danger zone, the owner confirms their username, enters a reason and types CONFIRM DELETE in English. The account is hidden, sessions end and the linked Google identity can cancel through recovery before cleanup. Today’s worker also anonymizes the login. See A9.

### Founder journey in v1

| Stage | Required behavior |
|---|---|
| Deactivate | Show the exact profile, manager or unclaimed status and affected links. Require a reason and internal explanation. Stop management and public visibility for this account only. Leave it deactivated indefinitely. |
| Schedule | Enable only after a separate deactivation succeeds. Block open disputes, ambiguous ownership, active recovery or cleanup. Show the account, affected content, retained login and earliest finalization date. Owner consent is unnecessary. |
| Extra confirmation | Type the exact username or stable ID. Require fresh founder verification specific to this request. Reject an expired, reused or mismatched approval. Confirm once. A standalone PIN is undecided. |
| Recovery window | Proposed minimum of 30 days from scheduling. Keep the account hidden. A founder can cancel until the worker claims the job. Cancellation leaves the account deactivated. The owner can appeal through support. |
| Finalize | Recheck scope and lock the job before any media removal. Delete account-owned data only. Preserve login, other accounts, shared facts and other authors’ content. Redact personal history. Record the outcome and retry partial failures safely. |

**Release gate.** Separate account cleanup from login cleanup for both paths before enabling founder deletion. Keep owner self-service cancellation scoped to owner requests. Owner recovery cannot lift an admin restriction or cancel a founder schedule. A surviving login with no account must never receive a replacement account silently.
## 31. Activity on an account or user

> Put recent changes on Overview. Use Activity for the full authorized history available for that record. One failed recovery followed by a successful retry should be understandable without opening technical logs.

| Source | Account history | User history |
|---|---|---|
| Founder | Profile corrections, verification, manager changes, private inspection, moderation and lifecycle decisions. Link to the original audit receipt. | Session revocation, sign-in restrictions and access changes affecting this login. |
| User | Profile edits, lists, Guides, recommendations, visibility updates and recovery affecting this account. Identify the actor at the time. | Account memberships, sign-ins, session changes and recovery tied to this user. No sign-in history for other managers. |
| System | Publication checks, handovers, failed recovery, retries and scheduled cleanup. Show the prior failure and latest outcome. | Relevant identity provisioning, access decisions and recovery events. |
| Inbox | Show the time and type of linked support activity. Open the authorized conversation separately. | Show requests by this user. Never infer identity from a guest email. |

### Reading and protecting history

Search summaries or references. Filter by actor, action group, date and outcome. Sort newest or oldest first. Page in groups of 25. Show the start of reliable coverage and distinguish missing history from no activity. A handover must not attribute the former manager’s actions to the new owner.

Each change shows actor, target, time, status, a safe change summary and reference. Store a reason code and a separate restricted explanation of up to 500 characters. Require text for suspension, deactivation, scheduling, cancellation, reversal and Other. Keep the explanation out of audit summaries, public notices and analytics. Proposed expiry is 30 days or earlier on deletion.

Use the [OWASP transaction authorization guidance](https://cheatsheetseries.owasp.org/cheatsheets/Transaction_Authorization_Cheat_Sheet.html) for fresh confirmation and the [OWASP logging guidance](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html) for sensitive fields. Never expose credentials, raw IPs, private draft bodies or internal support notes here.

## 32. What appears under Manage login

> Keep one **Manage login** entry on Overview and Account. Its first screen answers who has access, what the founder can do now and why other actions are unavailable.

| Account state | Show the founder | Next step |
|---|---|---|
| Private draft or unpublished | No active manager. Explain why connection is unavailable. | Review the source and publish first. Archived, removed and deleted records cannot accept a login. |
| Public and never owned | **Connect login**. Show verified candidates for this profile first. | Search existing users. Select one eligible login or leave the account unclaimed. |
| One active manager | Photo, full name, verified login email, provider, **Replace login** and **Disconnect login**. | Replace directly for a proven transfer. Disconnect when access must stop and the next manager is unknown. No second manager in v1. |
| Disconnected | Former manager and the time access ended. Show **Reconnect login** and **Replace login**. | Recheck the same pair for reconnect. For a wrong assignment, keep the previous login blocked and replace it directly. Never reopen public claims. |
| Suspended, deactivated or deletion scheduled | Show the current or previous login with the specific block and **Account controls**. | Resolve the lifecycle block separately. Never clear holds by linking or changing type. See sections 09 and 30. |
| Known abuse or uncertain ownership | Explain which relationship is known, what is disputed and who can still act. | Allow protective disconnection of an identified active pair. Freeze new grants until resolved. If the current pair is inconsistent, escalate for repair. |

### Starting from a user

Open the current account, a verified claim awaiting review or a separately labelled previous relationship. Never suggest a former manager has access. A user without any connection can still be found by name, login email or ID. **Sign out everywhere** acts on that user and preserves all relationships.

A new login starts with the person signing in through the ordinary claim or recovery flow. The founder cannot generate credentials or add a second Google address to someone else’s login.

## 33. Two ways to claim one public profile

> A visitor finds Canopy Studio at `explorers.earth/canopy`. The same address, content and QR codes survive either path. Only one handover can succeed.

| Stage | What the person sees | Product requirement |
|---|---|---|
| Open the profile | The usual avatar, name and location. Underneath, **Unclaimed · Added by Explorers**, **Claim this profile** and **Request correction or removal**. | Show these even with zero collections. Never display claimant details, the login or disputes. Exclude admin previews from traffic. |
| Self-service | **Claim this profile** enters the independent claim flow. The working proposal uses a username and Instagram sign-in. | Identity owns the screens, proof, conflicts, automatic account creation rules and final outcome. An eligible self-service success needs no founder approval or ticket. |
| Ask for help | When someone needs assistance, open Help with this profile attached. Corrections and removal requests remain available to guests. | Only this support path creates a ticket. Keep the requester separate from the subject. Never infer ownership from a name, email or handle. |
| Founder review | Open the related account from Inbox or search. Check claim status and the current manager under **Manage login**. | Require current Identity evidence before a grant. Pause on another binding, including an empty account, a dispute, expired evidence or stale data. A reply never changes ownership. |
| Completion | The verified manager signs in to the original account. The public claim action disappears. | Record the authoritative result once. Keep attribution, holds, links, lists and independent recommendations. A later disconnect reserves the profile for review. |

**Concurrent changes.** Bind both paths to the account ID, published version and current ownership revision. If a self-service claim finishes while the founder is reviewing a change, discard the old preview, show the new manager and keep any conversation open.

**Corrections.** Withdraw inaccurate details. A new publication requires fresh review. Old tickets retain their context and confer no rights over the revised profile. Permanent removal is terminal.

## 34. Confirm the right change

> Give each action a clear final button. Show consequences before asking the founder to approve. The founder’s identity check and the claimant’s ownership check answer different questions.

| Action | Show before saving | Completion or interruption |
|---|---|---|
| **Username → Edit** | Current value, proposed profile URL and impact on lists and printed QR codes. Apply the shared handle rules, availability check and cooldown. | **Save username** stays disabled until changed. Preserve previous handles for lookup. Verify working destinations separately. Never promise a permanent redirect. |
| **Change account type** | Keep Personal, Creator and Business visible. Mark the current choice. Explain verification changes and fields that will stop displaying. | Block unchanged or incomplete choices. Retain the account and owner. Reassess verification. A public seed needs review again. |
| **Connect, Reconnect or Replace** | Search verified existing users by name, full email or ID. Explain ineligible rows. Compare manager before and after, affected sessions, holds, profile, content and links. | Require a reason and exact handle. Disable on stale data. End affected sessions and require fresh user sign-in. Check login, public result and receipt. |
| **Disconnect** | Name the manager who will lose access. Explain that recovery through this login stops. Show visibility separately. | Require a reason and exact handle. Reserve the pair, revoke sessions and schedule review within 24 hours. A disconnected profile never becomes an unclaimed seed. |

### When to show Google

A valid founder session is enough for routine field edits. For login changes, check the last matching verification. If it is five minutes old or older, show **Continue with Google** and explain why. Always obtain a new action-specific check where required, including deletion. Returning from Google only unlocks the named action. Cancel, wrong identity, expiry or a changed preview leaves access unchanged.

Use the provider subject as the stable identity per [Google OpenID Connect](https://developers.google.com/identity/openid-connect). Display the email for review. Bind approval to the exact operation and target following [OWASP transaction authorization](https://cheatsheetseries.owasp.org/cheatsheets/Transaction_Authorization_Cheat_Sheet.html).

## 35. Walkthrough and launch tests

> Use the fictional records below in the walkthrough. Run equivalent tests with isolated identities and the real services before enabling writes. A simulated Google response does not test authentication.

| Test | Walk through | Pass condition |
|---|---|---|
| L01 | Open River Club → Account → Change account type. Select Personal, then Business again. Repeat on creation. | All three choices appear. Business starts selected for River Club. Returning to the original disables save. A new profile requires an explicit choice. |
| L02 | Open Username → Edit. Try a reserved route, a taken name and a valid hyphenated name. Find the old URL. | Only the available name saves. The old name still finds the same record. Every subsequent review uses the current username. |
| L03 | Open Canopy Studio’s public preview. Request claim help and submit a correction separately. | Each help ticket opens the right profile. No verified requester by email match. Guest view reveals no manager, private activity or ticket controls. |
| L04 | Search for Esha under Connect login. Compare a user who already manages an account. Confirm the eligible connection. | Same profile and URL. Claim controls disappear. Both directories and activity agree. Reopening the ticket grants nothing. |
| L05 | Replace River Club’s login directly. Compare both Ravi Menon emails. Try an incorrect handle, then cancel. | Unchanged after cancellation. On success only the proposed login can manage the account. Old sign-ins stay with their original user. |
| L06 | Disconnect a valid manager. Recheck ownership and reconnect. Try a disputed former manager on Maya Walks. | Reconnect requires the original pair and fresh proof. Only a verified replacement can take over Maya Walks while Alex remains blocked. |
| L07 | Expire proof, change the profile in another tab, swap founder identity, repeat a request or lose the response. | No stale or duplicate grant. Unknown results block further changes until reconciled. One receipt and a single effective manager after success. |
| L08 | Withdraw, correct and republish. Replay an earlier claim. Test a suspended or disconnected account. | Reject the old publication reference. Never restore ownership, visibility or recovery through the wrong workflow. |
## 36. Start the founder pilot

> Proceed with founder access and a read-only workspace. The separate claim plan can evolve in parallel. The next product decision belongs just before integrating live ownership changes.

| Work | Deliver now | What must pass |
|---|---|---|
| 1. Isolate the workspace | Check active and held names for `/super-admin`. Add the separate app entry, private API, Google callback, founder Settings, lock and audit. | No access from a regular user session. Denied responses disclose no founder or customer data. Confirm sign-out leaves the other app session intact. |
| 2. Find an account | Start Today and search with Accounts and Users. Open River Club or an unclaimed profile. Read manager status, links, lists, publication state, activity and related messages. | A read creates no user, membership, blank profile, starter content or analytics event. Test Personal, Creator, Business, disconnected and unclaimed examples. |
| 3. Measure and support | Add health, coverage and bounded analytics. Rehearse Inbox with fictional records. Include private inspection only after auditing is proven. | Use separate permissions and query limits. Verify private notes, reporter isolation, missing data and rollback. Enable public intake separately. |
| 4. Integrate claims later | Keep the independent username and Instagram path in the authentication plan. Super Admin handles support and reviewed exceptions under Manage login. | Agree a single ownership decision, safe conflict handling, session revocation and a retryable receipt. Until then, disable connection writes. |

### When to check back with the founder

Before connecting to the identity service, confirm what the username identifies, what Instagram sign-in establishes and what happens when a claimant already has a profile. Confirm which outcomes need manual review. The current application can create an initial account on sign-in. The integration must prevent accidental duplicates or prove another safe resolution.

### Release boundary

Founder sign-in remains Google-only. No new creator authentication flow, invitations or additional admins ship with this pilot. Account deletion stays disabled until cleanup can preserve the login. See B8 for deployment checks and B11 for future extensions.
