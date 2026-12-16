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
| U03c Content navigation | B2, B3 | All eight scoped collection reads tested, broader recommendation and QR journeys pending | Real Places, Guides, Movies & Shows, Books, Games, Apps & Tools, Products and People. Scoped counts and drill-down, nested versus standalone, stable paging, exact revision, filter/scroll restore. |
| U04a Private inspection | B2, A3 | Synthetic | Open for support, read title and media, end and expire. Visit another account, search, Back and refresh. No residue in results or stale page. |
| U04b Guest visibility | A3, C3 | Synthetic core | Compare direct URL, discovery/search and QR for drafts, archive, restrictions and suspended account. Check no stale public data after hold overlap changes. |
| U05a Growth | D1, D2 | Later claim, first onboarding and first original recommendation tested in PostgreSQL | Match login, account, onboarding, first original save/publication and handover totals. Exclude seeding and samples where required. Label partial and unknown. |
| U05b Traffic and QR | D1–D3 | Baseline report, expanded cuts pending | Compare profile/list/guide/item, time, source and consent. Duplicate receipt counts once, distinct QR view counts again, refused consent records no consented event. |
| U05c Reports and drill-down | D2–D4 | Baseline subset | Nine sections including country/city and account detail. Date grain, filters, sort, CSV and Back. Check mature cohorts, unknown/withheld groups and keyboard table parity. |
| U05d Responsive map | D4 | Built-browser proof for Views and QR at 390 px and 1400 px | Real map and sortable table on a phone. Zoom, reset and select a country. Verify selected metric and result align. Add city and new-user/account layers when data exists. |
| U06a Intake | E1, E2 | Ticket-only | Two tickets in one authenticated user's chat even across accounts. Guest with matching email remains separate. Preserve original request and profile. |
| U06b Chat and ticket states | E2 | Pending | General reply and one-use ticket chip, promote a message without duplication, unresolved close warning, visible reply reopens, note doesn't. Set waiting, resolve, reopen and follow-up. Mobile drawer restores focus and drafts. |
| U06c Audience and message corrections | E3, E4 | Old note isolation | Use distinct founder, requester and unrelated signed-in browser contexts plus a separate guest. Correct an already-read reply and reconnect. Transferring account ownership or revoking a session never transfers chat access. Notes never enter requester messages, navigation badges, timestamps, exports or notifications. |
| U06d Delivery and attachments | E4, E5 | Pending | Lost response/reconnect, same key, monotonic cursor across tabs, socket off HTTPS fallback. Check unauthorized/invalid image, expiry and retries. Fake mail sink tests unread/offline/suppressed delivery, no actual send. |
| U07a Profile changes | C2, G2 | Synthetic founder commands | Profile edit, type, verify/unverify, rename, wrong confirmation, cancel and stale action. Compare URL, QR, audit, linked account and login. |
| U08a Seed inventory and test publication | F1, F2 | Pilot | Review published and pending versions, categories, runs and status. Match run receipts by client and run, open the exact current draft, label superseded revisions, distinguish the link to the current revision, and check truncated details. Also exercise pause/resume with actor, reason and time, stale approval, guest preview, QR, claim help and withdrawal. |
| U08b Durable publication | F4, G2 | Gated | Stable account/URL through revised publication and withdrawal/republish. Username collision after approval, multi-location, attribution, discovery/search and claim freeze. Reject intervening founder edits and stale publication/claim retries. Same owner content survives claim; preserve independent accounts. |
| U09a List content Undo | C1–C3 | Built-browser pilot | Edit title/description, archive, reopen from Audit and Undo. Unpublish and republish the same URL, check guest visibility and QR, then Undo. Exercise retry, newer creator edits, changed member revisions, pinned order, reused URL and missing original media. Confirm no partial restore. |
| U09b Guide path and graph fences | C2, C3 | Built-browser pilot | Guide sections, photos, linked content, guest URL and QR. Exercise edit, archive, unpublish, republish and Undo. Test stale graph, pin protection, media and expiry, preserve publication and private visibility. |
| U09c Recommendation path | C1–C3 | Capture only | Create, edit, publish, unpublish, archive and Undo shared item in two lists. Restore parent positions, pins, media and visibility atomically. Reject stale parent/position. Qualify Places ranks independently. |
| U09d Release and legacy holds | C2, C3 | Pilot limited | Compare capability off/on, fresh authorization, incorrect confirmation, oldest eligible revision at expiry, overlapping holds and public enforcement. Reconcile receipts and no mass release. |
| U10a User controls | G1 | Pending | Restrict, revoke and restore one login. Existing sessions die, owner recovery cannot clear founder restriction and account access remains independent. |
| U10b Identity and recovery | G2, F4 | Simulation only, live gated | Connect, disconnect, reconnect and replace preview. Existing manager claims another profile, stale proof or changed bindings fail. No silent merge, authority transfer or blank signup account. |
| U10c Lifecycle | G3, G4 | Read-only preview, live gated | Suspend/reactivate, indefinite deactivate, fresh verified schedule with reason, 720-hour grace, cancel/reschedule and race two workers. Preserve user and other accounts/shared assets. Recheck stale work after restore. |
| U11a Audit links | A3, E, F | Partial automated | Exact receipts for account/user/content/ticket/seed edition or run/settings. Renamed, deleted, masked and unauthorized targets. Return to same filter and position. |
| U11b Suggestions | F2 | Pilot automated | Two distinct recommending accounts for people versus three for eligible categories; canonical identity, branches separate, private and seeded excluded, signal removal and policy updates. |
| U11c MCP | F3 | Test-only, real clients gated | Separate authorized Codex and Claude connections. Scoped discover, dry-run or submit, test expiry/rotation/revoke and retry keys. No founder cookies, external publish or admin data. |
| U12a Failure and latency | Q1, E4 | Functional synthetic isolation only | Block reporting and socket delivery independently. Public sign-in/read/save/publish works, bounded queues and timestamped fallback. Verify approved p95/p99/headroom separately. |
| U12b Restore and release | Q2 | Partial automation | Exact artifact and schema, required privileges, real-host founder callback, quarantined restore, old-session rejection, canceled job fences, route switches and compatible rollback. |
| U12c Founder acceptance | Q2 | Pending | Record observed result and owner per flow. Fix and retest. Approve each named capability on the reviewed build. Keep unavailable live features blocked. |

### Local automated evidence · 16 December

The built test rehearsal exercised the available journeys with synthetic data. U05d verified Views and QR country maps, U08a exercised run receipt navigation, pause/resume and withdrawal, and U09a/U09b exercised list and guide publication and Undo. The existing founder acceptance fields remain pending.

### Evidence entry

Use one line per subcase with the ID, build commit, migration marker, artifact digest, synthetic fixture, viewport/input, expected, observed, redacted evidence, owner, result and retest. Use Pending, Passed, Failed or Blocked. Keep personal data, credentials and private content out of notes. Link related automated logs without copying protected payloads.
