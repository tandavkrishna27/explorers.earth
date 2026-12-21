# Super Admin flow acceptance matrix

Baseline 9ffaefee and migration 0087. Companion to the [implementation plan](2026-12-16-super-admin-implementation.md). Namespace records by the December 16 series and run/build. The December 15 UAT reused some IDs for different checks.

Use the 12 combined cards for navigation. Give each subcase a separate result. Start at Pending. A partly implemented group cannot pass as a group. Automated evidence can support a subcase but the founder records acceptance. Run in a disposable workspace with a founder, signed-in creator or requester, unrelated signed-in user and an isolated guest as appropriate. Preserve the five-card read-only rehearsal.

| Flow | Task | Available evidence | Acceptance |
| --- | --- | --- | --- |
| U01a Founder entry | A1, Q2 | Synthetic browser | Different Google subject, creator login and outsider denied. Founder route, exact origin, separate OAuth identity and stale CSRF tested. |
| U01b Sessions | B1, G1 | Founder lock covered, per-user actions pending | Two-tab lock, Back, refresh, expiry and revocation. User controls preserve unrelated users, profiles and founder sessions. Reinstating never revives old sessions. |
| U01c Access settings | Q2 | Operator procedure, real host pending | Verify allowed founder subject, wrong identity, replacement, revocation and restored artifact with old sessions invalidated. |
| U02a Navigation and search | A1 | Widths automated, native zoom manual | Phone to desktop, native zoom, full-height rail, collapse twice, rotate, Escape/focus return and breadcrumb context. |
| U02b Health and operations | A2, Q1 | Synthetic | Late job, stale report, failed service, unavailable storage and missing monitoring. Explain by keyboard and touch. Verify pending grace case. |
| U03a Users and accounts | B1 | Synthetic | Search by name, complete email, username and ID. Compare zero, one, two and paged memberships. Check former ownership, support links and sessions as allowed. |
| U03b Account record | B1, B2 | Synthetic core | Compare Personal, Creator and Business, photo, username, profile/account actions, activity, messages, item URLs and QR. |
| U03c Content navigation | B2, B3 | Built-browser shared item, scoped inspection and Back focus proof | Real Places, Guides, Movies & Shows, Books, Games, Apps & Tools, Products and People. Scoped counts and drill-down, nested versus standalone, stable paging, exact revision, filter/scroll restore. |
| U04a Private inspection | B2, A3 | Synthetic | Open for support, read title and media, end and expire. Visit another account, search, Back and refresh. No residue in results or stale page. |
| U04b Guest visibility | A3, C3 | Built-browser list and guide QR; direct guest parity pending | Compare direct URL, discovery/search and QR for drafts, archive, restrictions and suspended account. Check no stale public data after hold overlap changes. |
| U05a Growth | D1, D2 | Growth sources and narrower reader role verified. Organic, founder-seeded and unknown-origin accounts, plus first claims, use independent coverage. Day, week and month passed the phone-width walkthrough. Founder review pending. | Match login, account, onboarding, first original save/publication and handover totals. Exclude seeding and samples where required. Label partial and unknown. |
| U05b Traffic and QR | D1–D3 | Baseline report, expanded cuts pending | Compare profile/list/guide/item, time, source and consent. Duplicate receipt counts once, distinct QR view counts again, refused consent records no consented event. |
| U05c Reports and drill-down | D2–D4 | UTC grouping, Growth CSV and retained organic activation verified. Other sections pending. | Nine sections including country/city and account detail. Date grain, filters, sort, CSV and Back. Check mature cohorts, unknown/withheld groups and keyboard table parity. |
| U05d Responsive map | D4 | Built-browser proof for Views and QR at 390 px and 1400 px | Real map and sortable table on a phone. Zoom, reset and select a country. Verify selected metric and result align. Add city and new-user/account layers when data exists. |
| U06a Intake | E1, E2 | Authenticated intake, historical associations and backward requester API paging verified in test. Requester UI remains ticket-based. | Two tickets in one authenticated user's chat even across accounts. Guest with matching email remains separate. Preserve original request and profile. Verify more than 25 visible messages, partial backfill, the 20-ticket limit, a continuation after boundary erasure, and scope rejection after the last contact is erased. |
| U06b Chat and ticket states | E2 | Test founder preview, inline ticket targeting, and per-ticket composer verified at phone width. Continuous chat composition and chat lifecycle remain pending. | General reply and one-use ticket chip, promote a message without duplication, unresolved close warning, visible reply reopens, note doesn't. Set waiting, resolve, reopen and follow-up. Mobile drawer restores focus and drafts. |
| U06c Audience and message corrections | E1, E3, E4 | Founder browser and test requester API confirmed note isolation, reply visibility and session-bound backward paging. Message correction, forward sync and delivery pending. | Use distinct founder, requester and unrelated signed-in browser contexts plus a separate guest. Correct an already-read reply and reconnect. Transferring account ownership or revoking a session never transfers chat access. Notes never enter requester messages, navigation badges, timestamps, exports or notifications. |
| U06d Delivery and attachments | E4, E5 | Local HTTPS catch-up and bounded recovery verified. The founder browser recovered after Socket.IO disconnect, and the requester gateway verified separate scope and no hints for private notes. Hosted transport, attachments, and email remain open. | Lost response/reconnect, same key, monotonic cursor across tabs, socket off HTTPS fallback. Check unauthorized/invalid image, expiry and retries. Fake mail sink tests unread/offline/suppressed delivery, no actual send. |
| U07a Profile changes | C2, G2 | Synthetic founder commands | Profile edit, type, verify/unverify, rename, wrong confirmation, cancel and stale action. Compare URL, QR, audit, linked account and login. |
| U08a Seed inventory and test publication | F1, F2 | Pilot | Review published and pending versions, categories, runs and status. Match run receipts by client and run, open the exact current draft, label superseded revisions, distinguish the link to the current revision, and check truncated details. Also exercise pause/resume with actor, reason and time, stale approval, guest preview, QR, claim help and withdrawal. |
| U08b Durable publication | F4, G2 | One private canonical account and stable guest preview verified in test. Live publication and ownership gated. | Stable account/URL through revised publication and withdrawal/republish. Username collision after approval, multi-location, attribution, discovery/search and claim freeze. Reject intervening founder edits and stale publication/claim retries. Same owner content survives claim; preserve independent accounts. |
| U09a List content Undo | C1–C3 | Built-browser private list creation and Undo, plus PostgreSQL replay, slug and graph conflicts | Create a private list once under retry, exercise a slug conflict and verify the draft is absent from the guest URL. Qualify the guest URL after publication separately. Edit title and description, archive, reopen from Audit and Undo. Unpublish and republish the same URL, check guest visibility and QR, then Undo. Exercise retry, newer creator edits, changed member revisions, pinned order, reused URL and missing original media. Confirm no partial restore. |
| U09b Guide path and graph fences | C2, C3 | Built-browser private guide creation and Undo plus the earlier public guide pilot | Create a private guide once under retry and check a slug conflict. Confirm it is absent from the guest URL until published. Verify guide sections, photos, linked content, guest URL and QR. Exercise edit, archive, unpublish, republish and Undo. Test stale graph, pin protection, media and expiry, preserve publication and private visibility. |
| U09c Recommendation path | C1–C3 | Test-founder Games rating edit and Undo verified through two real guest list routes. Broader commands remain pending. | Create, edit, publish, unpublish, archive and Undo shared item in two lists. Restore parent positions, pins, media and visibility atomically. Reject stale parent/position. Qualify Places ranks independently. |
| U09d Release and legacy holds | C2, C3 | Pilot limited | Compare capability off/on, fresh authorization, incorrect confirmation, oldest eligible revision at expiry, overlapping holds and public enforcement. Reconcile receipts and no mass release. |
| U10a User controls | G1 | Pending | Restrict, revoke and restore one login. Existing sessions die, owner recovery cannot clear founder restriction and account access remains independent. |
| U10b Identity and recovery | G2, F4 | Simulation only, live gated | Connect, disconnect, reconnect and replace preview. Existing manager claims another profile, stale proof or changed bindings fail. No silent merge, authority transfer or blank signup account. |
| U10c Lifecycle | G3, G4 | Read-only preview, live gated | Suspend/reactivate, indefinite deactivate, fresh verified schedule with reason, 720-hour grace, cancel/reschedule and race two workers. Preserve user and other accounts/shared assets. Recheck stale work after restore. |
| U11a Audit links | A3, E, F | Exact account, item, test Seeding edition and client/run history links verified. Global Seeding events and withdrawal evidence remain pending. | Exact receipts for account/user/content/ticket/seed edition or run/settings. Renamed, deleted, masked and unauthorized targets. Return to same filter and position. |
| U11b Suggestions | F2 | Pilot automated | Two distinct recommending accounts for people versus three for eligible categories; canonical identity, branches separate, private and seeded excluded, signal removal and policy updates. |
| U11c MCP | F3 | Local SDK clients verified stdio and TLS draft submission and replay. Hosted authorization pending. | Separate authorized Codex and Claude connections. Scoped discover, dry-run or submit, test expiry/rotation/revoke and retry keys. No founder cookies, external publish or admin data. |
| U12a Failure and latency | Q1, E4 | 648 local public journeys completed. Four concurrent journeys exhausted pool headroom and exceeded the proposed p99 regression budget. | Block reporting and socket delivery independently. Public sign-in/read/save/publish works, bounded queues and timestamped fallback. Verify approved p95/p99/headroom separately. |
| U12b Restore and release | Q2 | Partial automation | Exact artifact and schema, required privileges, real-host founder callback, quarantined restore, old-session rejection, canceled job fences, route switches and compatible rollback. |
| U12c Founder acceptance | Q2 | Pending | Record observed result and owner per flow. Fix and retest. Approve each named capability on the reviewed build. Keep unavailable live features blocked. |

### Local automated evidence · 16 December

On build 1588453c and migration 0104, all 12 automated browser scenarios passed. U05a and U05c verified the founder-seeded chart at phone width and its partial-coverage CSV. U06b verified an inline ticket jump and a reply applied only to the selected ticket. U09a and U09b verified private draft creation, absent guest rows and Undo through each draft’s exact actions. Separate PostgreSQL cases verified Books, Places and Guides, duplicate requests, redirected slugs, changed owner or draft revisions and conflicting creator attachments. The 12 founder results remain pending.

The built test rehearsal exercised the available journeys with synthetic data. U05d verified Views and QR country maps, U08a exercised run receipt navigation, pause/resume and withdrawal, and U09a/U09b exercised list and guide publication and Undo. U09c verified the test-founder Games rating in both guest list paths before edit, after edit and after Undo. The PostgreSQL cases independently covered rating clearance, replay, exact audit link, creator detachment and a parent revision changed by the creator. The existing founder acceptance fields remain pending.

### Next integrated rehearsal

| Flow | Walkthrough | Failure checks |
| --- | --- | --- |
| U09a–U09b · Founder-created content | From an account, create a private Games list or guide. Add an existing eligible Games recommendation or a guide text section. Preview, publish, open the resulting guest destination, unpublish and undo the change through the exact receipt. | Verify the private draft is absent from guest results. Compare the public page, QR and discovery where each surface exposes that item. Repeat with a newer creator change and verify the stale Undo leaves both revisions intact. |
| U05b–U05d · Traffic and QR | Select a date range and content type. Compare the chart, account report, map and CSV with the same filters wherever the metric applies. Check a closed day with zero activity and a date without retained coverage. | Block the reporting pool while guest browsing and creator sign-in, save and publish run. Check a wrong account and suppressed geographic counts. Record unsupported historical or city breakdowns as unavailable. |
| U06a–U06c · Support conversation | Use two tickets in one verified requester's chat. Send a general reply, add a private note, adjust one ticket and review a corrected reply. Use separate founder, requester and unrelated sessions plus a guest. | Retry the same send, revoke requester access and compare private versus public history. Confirm a chat close preserves the ticket states and a matching guest email stays separate. |

Run each available scenario with disposable data at phone and desktop widths. Record the source commit, migration marker and automated result before the joint founder review. Pending features retain their own subcases and acceptance results.

### Next-wave automated evidence · 17 December

Build 614208cd with migration 0107 passed 13 browser scenarios across the combined run and a targeted rerun at aac5da3a, and 11 Content database checks. The founder browser populated a private Games list and guide, published each one, withdrew it and undid withdrawal. Guest detail, category views, QR links and stale revisions were checked across the browser and database cases.

The analytics walkthrough checked the filtered CSV, QR-only request, account drill-down, responsive country map and the filter state on return. The Support walkthrough checked the saved correction, private-note isolation, chat closure with unresolved tickets, idempotent requester reply and reopening without changing ticket status. Requester UI component and isolated authority tests supplement the founder browser scenario. Live release and the 12 founder acceptance outcomes remain pending.

### Delivery and Seeding rehearsal · 17 December

The integrated application build at 917f24b6 passed all 15 available Super Admin UAT scenarios and the reporting-isolation check with migrations through 0109.

The combined phone and desktop rehearsal captured the requester cursor, skipped reads while the founder corrected a reply and added a private note, and recovered public changes from the original cursor. The UI and database tests covered visibility, retention, session changes and replay. Seeding retained the canonical account ID and guest preview URL through withdrawal and republication. The browser checked attribution, discovery, sitemap, QR and the Manage account return. Analytics showed the covered activation and Seeding series, retained the QR denominator and explicitly reported the Discovery coverage gap.

All 12 founder acceptance results are pending. Hosted client authorization, canonical guest publication, Socket.IO, attachments, and email are separate from this rehearsal.

### Canonical profile and local MCP rehearsal · 17 December

At 76f5f91a, all 15 Seeding PostgreSQL and HTTPS checks passed. The test account was private before approval. Publication exposed its profile and approved source at the normal handle, withdrawal returned 404, and republication used the same account ID, URL and pilot QR destination. A read-only MCP grant could read within scope. Revocation stopped the open client and rejected a fresh connection.

The public API projection covers the profile and social links. The disposable preview supplies the unclaimed label and seeded list and guide content. Hosted Codex and Claude access, canonical content and claim handover remain open. Record those results on the hosted candidate separately. Founder acceptance remains pending.

### Integrated local pilot · 17 December

At 5af7ed41, all 31 browser and PostgreSQL scenarios passed. The dashboard walkthrough covered existing workflows, including Content Undo conflicts. The focused Seeding suites checked stable profile identity, withdrawal, revision and MCP revocation. The founder browser and isolated requester gateway recovered Support messages after transport loss.

At 94bae36d, the optional built requester browser also passed. A committed message arrived once through HTTPS after reconnect. It used a disposable requester session. The ordinary Contact and dashboard entries with real Better Auth, hosted socket budgets, screenshots and offline email still need their own checks.

The dashboard and Support UI passed 274 unit tests. The final integrated replay at 8aa06777 passed all six checks across the combined walkthrough, Seeding, founder Support and requester Support suites. The admin, contract and release run on the same build passed 4,808 tests and reported 28 skips. The private dashboard, ordinary public web and optional Support bundles built successfully.

All 12 founder decisions remain pending. The available local walkthrough and automated evidence are ready for the joint review.

### Founder walkthrough feedback · 17 December

- River Club overview (U03c, U04). Explain the scope and reason of the Books list hold and which action is due. Use a direct label such as “List under moderation hold · Review overdue.” Show the list’s own publication status separately. The sample hold is on the private Winter reading shortlist.
- River Club recent activity (U03). Describe the retained activity the page includes and the earliest available date. “Some records are missing” suggests the page failed to load.
- Mira Reads (U07, U11a). The founder saved and reopened a biography edit and found its activity entry. Use a brief success toast after verification. Show which field changed and offer an authorized before-and-after view when the values are retained.
- Inbox (U06). “Missing reading list” is the subject of River Club’s sample complaint. Name the navigation path in the walkthrough. Keep private notes clearly separate from the requester-visible resolution.

- River Club is a managed Business fixture. The review deadline belongs to the moderation hold. Routine private lists and drafts stay out of the restriction queue. Super Admin can explicitly inspect private material when needed for a support issue or an existing moderation review.
- Inbox should open one continuous conversation. Show requester messages and founder replies in the center, with ticket cards that open details in the right panel. Present requester and account context, staff notes and the selected ticket’s actions in that panel. Offer a Details drawer at narrow widths. Remove the conversation-preview toggle and duplicate timeline.
- Store account notes against the verified account with the author and timestamp and an optional reference to the current ticket. Keep existing ticket and chat notes in founder-only context. For guests and requesters without a verified account, private notes stay scoped to the ticket. Do not auto-link contacts by email or user-supplied references.
- Use plain-language ticket actions. Waiting records whose response is needed and the next follow-up. Resolve closes only the ticket and previews what the requester sees. Reopen returns the ticket to review. A secondary duplicate action should search by ticket subject or reference, then confirm the destination. Ticket creation from the right panel needs a founder command and a ticket card in the same conversation.

These observations record the founder’s feedback on individual screens. No group result was changed.

### Integrated release candidate · 17 December

Candidate `2b921ea4` joins the pilot-release and Inbox histories. The merge preserved the Inbox source and migration `0110_super_admin_inbox_operations`. Both generated Docker fixture allowlists include the new sidebar component.

| Gate | Result |
| --- | --- |
| Builds and frontend | Public frontend, private dashboard, requester Support fixture and API built locally. Frontend TypeScript passed, along with 277 dashboard and requester tests. |
| Server and release contracts | 4,808 checks passed. The bounded contract run recorded 28 skips. The exact fixture allowlist and private release assembly checks passed. |
| Automated UAT | All 18 cases in 11 suites passed on the integrated candidate. This includes the built requester after transport loss, the separate founder access checks, guest and requester isolation, Content Undo conflicts, gated Seeding publication, and the Inbox sidebar and ticket flow. |
| Schema and access | 85 PostgreSQL checks passed. The clean install and upgrade reached 0110, preserved the earlier journal, and refused stale binaries. The suite covered founder session and role boundaries, Inbox writes, and the future-journal refusal. |
| Independent recovery | Six tests passed on a separate disposable PostgreSQL 15 fixture. The dump and restore preserved the schema fingerprint, retained key boundaries and revoked old workspace access under quarantine. |
| Reporting isolation | Functional isolation passed across 648 public journeys. At concurrency four, p99 was 127.14 ms at baseline, 135.82 ms with report filters (+6.8%), and 129.90 ms under failed-worker simulation (+2.2%). Concurrent reports raised p95 by 6.0%. All three concurrency-four conditions reached zero available public connections and up to eight waiters. The proposed 5% budget remains open. |
| Founder and hosted qualification | The twelve founder acceptance results remain pending. Hosted Google sign-in, ordinary-user isolation and compatible hosted rollback require the approved QA deployment and actual enrolled founder. Ownership mutation and founder account deletion remain gated. |

### Evidence entry

Use one line per subcase with the ID, build commit, migration marker, artifact digest, synthetic fixture, viewport/input, expected, observed, redacted evidence, owner, result and retest. Use Pending, Passed, Failed or Blocked. Keep personal data, credentials and private content out of notes. Link related automated logs without copying protected payloads.

### U07a hosted profile correction

Status: Pending founder acceptance. This rollout covers display name and plain-text bio for a connected, active public profile.

1. With the capability disabled, confirm the edit control and correction endpoints are unavailable. Confirm ordinary Google login still opens the ordinary workspace.
2. Enable `profileCorrections` alongside `records` and `audit` for the hosted acceptance run. Confirm a signed-out browser and a non-founder account have no correction access.
3. Use a dedicated founder-controlled test profile. Record its original name, bio, URL, QR target, account type, and linked login. Open **Users & Accounts → Review profile → Edit profile**. Preview the old and proposed values, then cancel. Confirm the public profile still shows the original values.
4. Preview again and enter the wrong username. Confirm the edit is blocked. Apply with the exact username and verify that the profile and public guest page show the new values. Check that Audit has one applied event for this account and that the URL, QR target, type and linked login still match the baseline.
5. On a fresh preview, change the same profile as its owner before confirming. Confirm Super Admin reports the newer revision and the owner's value remains. Restore the original values through a fresh founder correction and check the corresponding audit event.
