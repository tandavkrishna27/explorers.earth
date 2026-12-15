# Super Admin v1 user acceptance testing

**Owner** The founder accepts the business flows. Engineering owns the isolated rehearsal, database checks, evidence and retests. An independent reviewer compares the results with the PRD, the code and the enabled flags. Never sign off for the founder.

**When** Run the relevant rows at every change. Run all read flows on the Q1 release artifact and all enabled operations again at Q2. Repeat after any material fix, role change or restore. Keep unavailable features disabled. An automated test, a prototype and a synthetic database run each provide useful evidence. Only a founder walkthrough of a running candidate counts as founder acceptance.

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

## Sign-off record

Copy this row for each case in each rehearsal. Link the automated evidence and the founder's observation separately.

| Case | Build and environment | UTC / tester | Actual result and evidence | Status | Defect / retest | Founder decision |
| --- | --- | --- | --- | --- | --- | --- |
| U01–U11 | Awaiting runnable candidate | — | No founder walkthrough yet | Pending | — | Pending |

A privacy leak, incorrect ownership, unaudited privileged operation, damaged creator flow, unverified restore or irreversible action against the wrong record blocks the affected release. Resolve and retest every failed mandatory row. A blocked row is never a pass. Before rollout, obtain an explicit founder decision on the tested scope and attach separately authorized inventory and recovery evidence. Keep this plan free of production credentials and personal information.
