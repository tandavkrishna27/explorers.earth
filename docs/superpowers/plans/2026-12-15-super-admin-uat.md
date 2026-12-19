# Super Admin v1 user acceptance testing

**Owner** The founder accepts the business flows. Engineering owns the isolated rehearsal, database checks, evidence and retests. An independent reviewer compares the results with the PRD, the code and the enabled flags. Never sign off for the founder.

**When** Run the relevant rows at every change. Run all read flows on the Q1 release artifact and all enabled operations again at Q2. Repeat after any material fix, role change or restore. Keep unavailable features disabled. An automated test, a prototype and a synthetic database run each provide useful evidence. Only a founder walkthrough of a running candidate counts as founder acceptance.

## Combined review

The founder requested one joint review after all three phases. Engineering runs U01–U05 during Phase 1 and continues with the applicable Phase 2 and 3 checks independently. During the joint session, revisit the core read paths alongside the supported operations and recovery checks on the same candidate. Keep unapproved live ownership changes disabled. Mark any unavailable scenario as blocked and leave the founder decision pending until reviewed.

### Eight checks in one session · 16 December 2026

**Engineering result** — Passed on a fresh disposable PostgreSQL 15 database using the built HTTPS dashboard and simulated Google identities. The [combined browser test](../../../tunes/server/test/uat/combined.integration.test.ts) follows the same founder through all eight checks. The exported notes keep all eight founder results pending.

| Check | Evidence from the running application |
|---|---|
| U01 · Founder access | A different simulated identity was refused. Locking one tab required sign-in in the other. Back and reload did not recover the profile. |
| U02 · Daily operations | Today showed two support investigations and one overdue restriction. Opening the restriction withheld the draft title until inspection. Operations showed service and maintenance sections. |
| U03 · Users and accounts | Name, email and handle searches reached the expected user and Business account. The test followed manager links, compared disconnected, unknown and suspended records, checked content timestamps and decoded the displayed list QR to its exact tracking URL. |
| U04 · Private inspection | A draft appeared only during inspection. Ending inspection hid it. Leaving the account also closed the server inspection. |
| U05 · Analytics and health | Seven complete days showed 843 views and 178 QR views. Thirty days showed 2,223 and 470. The source filter cleared correctly. The country table included India and unknown locations. Mobile layouts and invalid audit dates were checked. |
| U06 · Support | The test distinguished Alex Rivera from River Club and returned to the filtered message. It exercised linked guest and signed-in tickets, private notes, cancellation, reply, overdue follow-up, resolution and reopening. The test advanced the synthetic deadline. No external messages were sent. |
| U07 · Profile changes | Cancel retained the original profile. Incorrect confirmation disabled submission. Editing Mira Reads, verifying, changing to Business and renaming produced four applied events. Changing type removed verification. The login remained linked. The Audit tab now distinguishes the operation from its outcome. |

| U08 · Seeding rehearsal | The combined run opens Ana Travels, checks eight collections, approves and publishes in test, opens the visitor link, submits a claim-help request, reads it in Inbox, withdraws the profile and confirms HTTP 404. The separate seeding browser test covers founder approval, test publication, mobile guest browsing, QR decoding, source attribution, help and correction tickets, and withdrawal. The combined run also previews a 720-hour deletion delay on River Club without scheduling anything. |

**16 December engineering checks** — 1,197 focused server checks, 159 web unit checks and 20 dashboard browser checks passed. The disposable PostgreSQL suite passed 18 tests across 11 files before the walkthrough extension. The updated combined test passed separately. The broader Windows server run recorded 7,764 passes, 46 failures in four deployment suites and 29 skips. Rerunning those suites with Git Bash left five permission and symlink failures. All 50 checks in the affected production environment suite passed on Linux. These were targeted reruns. The complete suite has no single green run on this revision. A simulated provider cannot verify the deployed Google callback. Keep founder results pending for the joint walkthrough.

**Release boundary** — These results cover the synthetic workflows only. U06 still needs public intake and delivery checks. U07 still excludes login transfers. U08–U10 and the real-host portion of U11 remain open. The walkthrough does not authorize deployment.

### Phase 2 and Phase 3 engineering review · 15 December 2026

The [combined review command](../../replatform/super-admin-runbook.md#combined-founder-review) gives the founder one disposable session for the five read checks, two support messages and account changes. Use **Test founder**. No human sign-off has been recorded.

- **Support** uses the requester service, a fixture-approved account association and the real private browser entry. Check **Back to message** from the user and account, queue filters, notes, replies, follow-up, overdue work on Today and reopening. Public form delivery is outside this rehearsal.
- **Accounts** use a preview, exact username and matching receipt. Test owner edits, stale sessions, two submissions, missing audit writes and lost replies. Owner revisions invalidate verification. The ordinary creator schema and login remain separate.
- **Recovery** runs on a separate fresh cluster to prove missing-role creation. A first attempt changed the public checksum. The replacement uses private projections only. The six isolated recovery checks passed, including the 0071 restore and upgrade. The older production receipt remains unchanged and cannot qualify 0079.
- **Open gates** include the Identity decision, command-specific moderation checks, seeding, account-only deletion, actual Google sign-in, production backup evidence, host rollback, founder review and release authorization. A successful local run leaves these open.

#### Local evidence for 0079

| Check | Result |
|---|---|
| Server contracts, security and selected application regressions | 950 passed in 53 files |
| Dashboard and support components | 122 passed in 14 files |
| Built dashboard Playwright suite | 20 passed |
| PostgreSQL 15 and HTTPS | 53 passed in 10 files, including 15 decision cases, six UAT scenarios, F2, F3 and the forward probe |
| Separate fresh-cluster recovery | Six passed with no skips |
| Selected simulated deployment checks | Upgrades from 0022 and 0078 passed. The 0078 ledger retained its history and refused an incompatible rollback. The full deployment suite was outside this run. |
| Type checks | Dashboard passed. The server baseline comparison passed with 137 existing diagnostics. |

The combined session uses a simulated identity provider. The checks above are engineering evidence. Leave founder acceptance pending.

### Phase 1 engineering review · 15 December 2026

Use the built private entry and the local HTTPS pilot with disposable PostgreSQL 15. The guided run in `tunes/server/test/uat/interactive.integration.test.ts` includes `reviewDailyWork.ts`. Synthetic Google responses and local records exercise the screens without changing a real user or grant.

| Area | Observations and regression coverage |
| --- | --- |
| Today and Operations | Follow the diagnostics link, check service and maintenance sections, distinguish unavailable support from an empty queue, and open the due review. |
| Users and accounts | Search and compare profiles. Preserve each tab’s filters, count and pagination independently. Show handles to distinguish accounts with the same display name. |
| Content and links | Download the test QR code. Check the private draft appears only during an explicit inspection. Explain restricted counts and avoid an empty-state claim on partial results. |
| Analytics and maps | Compare 843 views and 178 QR views over seven complete UTC days with 2,223 and 470 over thirty. Open Traffic and change back to seven days. The map includes India with 273 views and Unknown with 92. Country sorting and refreshed selections have separate regression tests. |
| Audit and Settings | Keep the last good results when a time interval or ticket ID is invalid. Clear the error, open access history, check the approved Google account and current session at phone width, and confirm lock applies across tabs. |

The filter tests now wait until the destination report is rendered. The browser fixture returns the requested range, which prevents a hard-coded seven-day response from hiding navigation errors. The documented rehearsal covers engineering QA. The joint founder decision is still pending.

## Before a run

1. Record the source SHA, image digest, browser bundle hashes, migration head, enabled flags and synthetic fixture version. Use the isolated rehearsal hostname with a test issuer, encrypted test secrets and a disposable PostgreSQL 15 instance. Refuse a production hostname or credentials. Keep outgoing mail, notifications, analytics exports and real identity providers disconnected.
2. Use separate guest, ordinary creator, other Google account, founder and revoked founder identities. Prepare an empty signup, a disconnected account, a never-owned public profile, owned Personal, Creator and Business accounts, a private draft, a suspended account, an old username redirect and list QR. Use synthetic names and addresses only.
3. Open a creator and founder tab in the same browser plus an independent guest context. Cover desktop, 390 px phone and keyboard-only navigation. Test network loss, empty results, server errors, slow responses, stale versions, repeat submissions and back/refresh. Restore fixtures between cases.
4. Record each row as **Passed**, **Failed**, **Blocked** or **Pending**. Include expected versus observed behavior, UTC time, tester, environment, role, safe evidence reference and any issue. Retest fixes from a clean fixture. Store no tokens, session IDs, real contacts, private content or raw database dumps in evidence.

## Foundation checks before a UI exists

These are technical acceptance checks. They cannot certify the founder experience.

| ID | Exercise | Pass condition |
| --- | --- | --- |
| DB01 · F1 | Check a free handle, public and nonpublic holders, an active alias at and around expiry, a list slug and a failed source. | Only complete zero counts return 0. Collision returns 2 and unknown returns 1. Existing profile, category and QR links still work. |
| DB02 · F2 | Install from empty, race two starts, upgrade a real 0071 database and repeat. Compare historical rows and the full public hash. | Exactly one installation. All 18 private tables, no seeded founder and no outreach tables. All 107 creator-manifest relations remain available. Old clients refuse the newer journal. |
| DB03 · F2 | Change an index, check, default, relation or routine. Inject incorrect DDL into an isolated pending migration. | Readiness fails. Incorrect changes and the new journal row roll back together. A clean restart passes. |
| DB04 · F3 | Provision twice. Sign in through real non-owner SQL connections. Attempt direct private reads, public writes, grants, audit updates, deletes and truncation. Try expired or revoked sessions. | Only approved routines work. Sensitive reads require current authority and audit. Broken audit, cancellation or stale authorization cannot expose a result or leave partial changes. Normal creator signup, edits, recovery and cleanup still work. |
| DB05 · F2–F3 | Restore a populated 0071 backup, upgrade in quarantine and verify the original user, account and membership through a creator connection. Restore 0074 with separate private keys. Repeat with missing keys, unknown roles, extra permissions and pending work. | Compare counts and fingerprints, verify permissions, invalidate privileged sessions and outstanding attempts, and hold unresolved work for review. Reject a stale or mismatched receipt. Prove creation of missing roles and validate existing roles. Rehearse on a fresh host before release and obtain independent recovery evidence. |
| DB06 · F4 | Begin at an empty deployment. Enroll an approved synthetic founder through the operator flow. Try conflicting first approvals, revoked access, incorrect predecessor, lost keys and a different deployment. Replace and revoke again. | Only the reviewed identity succeeds. Exactly one current grant, readable historical encryption, an audit receipt for each change and no surviving session or pending attempt for the prior grant. Revoke works without Google or encryption keys. |
| DB07 · F4 | Submit a same-origin sign-in form through a signed test issuer and the restricted command login. Try two tabs, a cancelled prompt, a wrong subject with matching email, address change, expired or duplicate callbacks, wrong client, missing browser cookie, interrupted verification and lost keys. | Only the winning verified callback reaches the internal handoff. Reject stale sessions or a different inspection or preview. No creator record or session is created. No wrong-subject lockout. An address change on the pinned subject requires operator review. Exercise the packaged operator command on a controlled host before enrollment. |

## Founder walkthrough

[Open the local guide](../../replatform/super-admin-runbook.md#open-the-local-founder-walkthrough) with `npm --prefix tunes run admin:walkthrough`. The test browser has a simulated sign-in and an isolated synthetic database. Download your observations before closing the browser. Use them to identify issues for retesting on the approved release candidate. The local run does not sign off real Google, guest links or production service health.

Ask the founder to complete these tasks without coaching. Record confusion, unexpected navigation and missing information as issues even if the underlying operation succeeds.

| ID | Founder task | Expected outcome |
| --- | --- | --- |
| U01 · Q1 | Open the direct URL as guest, creator and a different Google account. Sign in as founder, then log out, revoke, expire and return through browser history. | Only the enrolled founder enters. No creator signup, session upgrade, cross-tab leakage, cached private data or admin analytics tracking. Creator access remains independent. |
| U02 · Q1 | Start on Today. Check a stale job, find a linked account from search, open its user and return using breadcrumbs. Confirm that support is unavailable in this pilot. | Stable header and sidebar, clear names and context, restored filters, logical focus, readable mobile drawer and 44 px targets. Unknown health, metrics and disabled support sources are distinct from zero. The read pilot works without tickets or write routes. |
| U03 · Q1 | Search by full email, username, display name and account. Compare linked, disconnected and unclaimed profiles. | User and account can be distinguished. See the photo, full authorized contact details, type, link status, profile fields, lists, guides, recommendations, update times, per-list links and QR destinations. No hidden identifier is the main label. |
| U04 · Q1 | Inspect a draft or private list for a support purpose and end inspection. Review user history and admin history. | Only the intended account and approved purpose are accessible. Inspection expiry closes access. Safe history shows who did what and when. Creator content cannot be edited or impersonated. |
| U05 · Q1 | Compare signup, onboarding, traffic, QR, profile and list views with known data. Change dates, filters, sort order and map scope. Check system health and audit history. | Charts and totals reconcile with fixtures. Units, denominators, UTC windows, location granularity and freshness are clear. Missing sources display unavailable. |
| U06 · Q2 | Submit support requests from guest and user surfaces. Find a complaint in Inbox, follow its account link, then return with breadcrumbs. Reply, add a private note, change status, schedule a follow-up, find it overdue on Today and reopen the ticket. | Correct thread and requester. Return to the same message with Inbox filters preserved. Private notes and other users' messages remain invisible. Follow-up appears on Today. Account changes happen only on the linked record. |
| U07 · Q2 | Edit profile fields, username and each account type. Verify eligible accounts. Connect, disconnect, reconnect and replace a login, including a conflicting assignment. | See a clear impact preview and reason. Stale authority and duplicate changes are rejected. Existing content, links and history survive. No unrequested extra account. |
| U08 · Q2 | Publish a reviewed never-owned profile and visit its guest URL. Test a disputed claim, a pre-existing owner and loss of access. | Only eligible profiles offer a claim. Disconnected accounts stay reserved. Claiming follows the approved Identity integration. No invitations or notification dispatch. Block this case until Identity dependencies are ready. |
| U09 · Q2 | Hide, review and restore an eligible record. Suspend, reactivate and deactivate an account. | Visibility and owner notices match the approved scope across direct links, lists, QR and caches. Every decision is attributable and repeat-safe. |
| U10 · Q2 | Try to delete an active account. Then deactivate, schedule with fresh Google verification, cancel, reschedule and race the worker in the test environment. | Active deletion is denied. Only the current schedule can execute. Account deletion preserves the login and unrelated assets. No owner approval or reused verification. |
| U11 · Q2 | Disable one feature, then the service, while a request is pending. Restore into quarantine and try pre-restore sessions and stale actions. | No new privilege, duplicate action or public fall-through. Creator routes remain usable. Prove compatible rollback with the correct artifact before reopening. |

### Restriction review rehearsal

Include this in U02 and U04. Use the local founder walkthrough with the pre-existing River Club restriction. Keep U09 for the later command rehearsal.

1. In Today open **Due restrictions**. Confirm one list is due. Select Lists, then Profiles, then Lists again. Only the list should return. Compare **All active** with the count in Analytics.
2. Open the River Club list. Check the deadline, account name and handle. Confirm the list title stays hidden until you open an inspection and select a purpose. The draft should read **Winter reading shortlist**. End inspection. The title must disappear.
3. Choose **Back to reviews**. Verify that the filter, focused row and scroll position return. Open the account and check the same deadline under **Restrictions**. Lock the dashboard and confirm Back cannot recover the record.
4. On a separate synthetic dataset, compare overlapping restrictions, a future deadline and a missing target. A release removes only its own row. Renewing a page boundary requires a restart. Do not use real records for this test.

### Claim conflict rehearsal

Use synthetic records. Open a seeded, unclaimed profile and find a login that already manages another account. Inspect the two public profile summaries. Confirm that choosing a result never changes ownership, opens a private inspection, or moves content. Confirm that the existing manager still has access to their original account. If another inspection is open, end it before comparing accounts. Record a mismatch as a request for review. No transfer policy has been approved.

## Sign-off record

[Automated verification and open issues](../../replatform/super-admin-runbook.md#local-verification-on-15-december-2026) are recorded separately from the founder decision.

Copy this row for each case in each rehearsal. Link the automated evidence and the founder's observation separately.

| Case | Build and environment | UTC / tester | Actual result and evidence | Status | Defect / retest | Founder decision |
| --- | --- | --- | --- | --- | --- | --- |
| U01 | Local HTTPS and PG15 | 15 Dec 2026 · automated | Wrong identity and a separate browser were denied. Verified founder could open Settings. Lock cleared both tabs and preserved the creator session. Production Google and host checks outstanding. | Partial | Repeat with authorized founder | Pending |
| U02–U03 | Synthetic UI and restricted reads | 15 Dec 2026 · automated | Tested navigation, distinct search, email lookup, manager, profile, QR, unavailable states and five viewport widths. Read-only profile comparison passed at 390 and 1430 pixels with synthetic data. Verify production images and approved data on the candidate. | Partial | Check inferred ownership and imagery | Pending |
| U02 and U04 · restriction review | Local HTTPS, PostgreSQL 15 and migration 0078 | 15 Dec 2026 · automated | Opened a due private list from Today, checked the scoped inspection and closed it. Desktop and mobile checks covered filtering, retry, return focus and linked records. | Partial | Repeat with founder and candidate | Pending |
| U04 | Synthetic inspection and audit | 15 Dec 2026 · automated | Verified the private reading list was hidden, visible for the selected purpose and hidden again after ending inspection. Also tested withdrawal during a pending response. History coverage depends on source events. | Partial | Compare with guest and owner views | Pending |
| U05 | Known analytics fixtures | 15 Dec 2026 · automated | Verified 843 views and 178 QR views for seven completed UTC days, 2,223 and 470 for thirty. Checked filters, geography, retention, job status and stale inputs. Real feed and capacity evidence outstanding. | Partial | Reconcile against qualified deployment | Pending |
| U06 | Local HTTPS and restricted requester service | 15 Dec 2026 · automated | Guest and signed-in requests, linked navigation, private notes, replies, follow-up, resolution, reopening and separation. | Partial | Verify public intake, real delivery and retention on candidate | Pending |
| U07 | Local HTTPS and PostgreSQL 15 | 15 Dec 2026 · automated | Five account operations exercised on synthetic records. Login and membership preserved. | Partial | Ownership changes await Identity approval | Pending |
| U08 | Synthetic publication | — | Guest review passed. Live claim and ownership integration remain blocked. | Partial | Seeding browser test | Pending |
| U09–U10 | Post-pilot gates | — | Live moderation and account changes remain disabled. | Blocked | See implementation dependencies | Pending |
| U11 · forward migration | PostgreSQL 15 and isolated release assembly | 15 Dec 2026 · automated | The synthetic image contract adds one entry after 0078. The prior verifier and migrator both refused the future journal without changing it. Public assembly excluded the private entry. | Partial | Repeat the full host script and verify the serving image digest | Pending |
| U11 | Local PostgreSQL and nginx | 15 Dec 2026 · automated | Tested revocation, pending callbacks, clean and upgraded database paths, restoration and three routing configurations. Live host and release reversal remain outstanding. | Partial | Repeat at exact image digest and static hashes | Pending |

A privacy leak, incorrect ownership, unaudited privileged operation, damaged creator flow, unverified restore or irreversible action against the wrong record blocks the affected release. Resolve and retest every failed mandatory row. A blocked row is never a pass. Before rollout, obtain an explicit founder decision on the tested scope and attach separately authorized inventory and recovery evidence. Keep this plan free of production credentials and personal information.

## Visibility regression before U09

Follow the [guest acceptance checks](../../operations/super-admin-moderation.md#repeatable-acceptance-checks). Verify the private dashboard, the separate public web client and the actual guest API. Keep the results for each distinct. Include both sitemap endpoints, delayed pagination, owner-only and shared media, overlapping holds and a blocked analytics write. Record any skipped category suite as incomplete. A passing fixture run leaves U09 open until the founder command, real deployment and independent verification are available.

## U09 automated moderation rehearsal

Use the disposable database harness with the built dashboard and Chromium. Run from the isolated checkout.

```sh
npm --prefix tunes run build:admin-uat
npm --prefix tunes run test:admin-db -- server/test/admin/moderation.integration.test.ts server/test/admin/S6.integration.test.ts server/test/uat/moderation.integration.test.ts
```

1. Open River Club and select Reading by the River. Confirm a wrong username cannot apply the change. Hide the list and check the guest view independently.
2. Interrupt the verification response and reload the record. Retry the guest check. Expect one hide, two checks and no duplicate decision.
3. Open Content and return through active restrictions. Cancel a renewal and confirm the deadline did not change. Renew for seven days. Guests still cannot see the list.
4. Release the selected restriction and verify the guest view again. Confirm the original record, a separate reversal receipt and the review event. No external request or support ticket should be created by this path.
5. Separately check owner notices, audit rollback, overlapping restrictions, owner privacy changes and complaint resolution in the database suite. Confirm an appeal draft needs explicit submission in Help.

Keep the interactive pilot and combined walkthrough unchanged. This rehearsal uses automated test credentials and a local guest database role. U09 still needs the shared founder review and deployed public reader checks.

### Local results on 15 December 2026

The first reload rehearsal lost **Retry verification**. With the revised 0080 reader, Chromium reloaded the record, retried the original verification, confirmed exactly one hide and one release and observed no external requests. The guest role independently confirmed the list was hidden through renewal and visible after release. The six suites for F2, S3, S5, S6, moderation and browser moderation passed all 38 checks on disposable PostgreSQL 15. The local regression runs passed 144 dashboard and Help tests, 20 browser tests and 962 server and contract tests. The web type check passed and the server stayed within its existing baseline of 137 diagnostics.

These results cover the local fixture. Live ownership changes, production writes and founder sign-off remain outside this run.

## Planned seeding acceptance

Follow [SEED7](2026-12-15-super-admin-seeding.md). Automated rehearsal on 16 December 2026 used fake founder sign-in, a separate stdio agent process connected over loopback HTTPS and disposable PostgreSQL. It did not exercise real Google, Instagram, a remote agent or public traffic.

- [x] Save all eight content categories. Repeat commands with the same key, preserve earlier editions, reject duplicate identities and assign an available username for unrelated subjects.
- [x] Count distinct accounts per branch. Verify two plus one gives no suggestion, three plus one gives one, a private list drops eligibility and a dismissal survives refresh. Link and unlink a reviewed operator.
- [x] Discover 17 tools from the separate process. Use the browser to sign in through the returned review URL. Confirm that opening the dialog leaves the edition submitted. Approve it, separately publish in test, inspect the guide, pause the client and observe denial. No external browser requests.
- [x] Reject approval with an unchecked or missing rights confirmation. Reject a draft marked approved without a receipt. Verify that an exact retry returns the original receipt and the test publication uses the same founder grant, grant version, draft, revision and edition digest. This records the human check and does not independently verify the source.
- [x] Request changes, reject unchanged resubmission, review the revision, revoke permission, withdraw with a pending edit and reject the stale claim. Race two simulated claims against a replacement. Exactly one succeeds, the original path remains stable and edits stop after claim.
- [x] Seed 26 profiles. Confirm a 25-row first page, a one-row second page, cross-page username search and totals after filtering. Check that summary responses omit content and Settings omits drafts. Verify a revoked session cannot read the selected profile.
- [x] In Chromium, return from the published profile to the queue, search by username, open the result and return to the same search without storing it in the URL.
- [ ] Founder walkthrough with the final enabled test configuration. Confirm wording, mobile layout, navigation, long queues and review of attribution and rights.
- [ ] Once Identity and lifecycle gates clear, verify normal public URLs, search and discovery, QR, sitemap, dispute handling, owner editing and removal of inherited content, disconnect and unrelated accounts. Never run against real users as part of this rehearsal.

Run from the checkout root with Node 24.22.1 and Docker. Run the database groups sequentially.

```sh
npm --prefix tunes run build:admin-uat
npm --prefix tunes run test:admin-db -- server/test/admin/F2.integration.test.ts server/test/admin/seedDrafts.integration.test.ts server/test/admin/seedIdentity.integration.test.ts server/test/admin/seedContent.integration.test.ts server/test/admin/seedOpportunities.integration.test.ts server/test/admin/seedPublication.integration.test.ts server/test/uat/seeding.integration.test.ts
npm --prefix tunes run test:admin-db -- server/test/explorers/platform-recovery.integration.test.ts
npm --prefix tunes test -- server/test/admin/seedMcp.test.ts server/test/admin/seedOpportunities.test.ts
npm --prefix explorers-earth run test:unit -- src/admin/Seeding.test.tsx
```

The seven-file database group passed 22 checks. After adding the concurrency case, the publication, identity and browser subset passed all ten checks including the new race. Six recovery checks passed. The production environment suite required Linux for permission and symlink behavior. All 50 passed in a disposable Linux container. These results do not represent a full rerun of every deployment fixture.
