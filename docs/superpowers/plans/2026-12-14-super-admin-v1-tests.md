# Super Admin v1 test and release matrix

[Implementation plan](./2026-12-14-super-admin-v1.md) · [Acceptance criteria](../../product/super-admin-v1-prd.md) · 14 December 2026

**All 57 rows are planned.** A row passes only with evidence on the candidate build. A passing model or prototype test does not qualify the application. The first full gate is the earliest milestone where the entire case can run. Repeat the applicable matrix after each relevant change and all rows at Q2. Use the repeated task IDs to find the suite in the implementation plan.

| Layer | Evidence |
|---|---|
| U | Unit or component assertion for state, timing, accessibility and calculations. |
| I | HTTP/service integration with the real PostgreSQL 15 permissions and an isolated provider, storage or clock where needed. |
| E | Playwright against the assembled site through nginx with real routes, synthetic accounts and independent browser contexts. |
| O | Operator rehearsal with service failure, restart, database restore, upgrade or rollback where indicated. |

```text
Routine change  -> unit + focused database suite -> affected guest and creator regressions
Schema change   -> previous head + fresh install -> role reprovision twice -> restore
Build candidate -> Q1 negative checks            -> pilot evidence          -> enable read
Action family   -> current gate + races          -> disable/recover        -> enable family
Final release   -> Q1 repeated + Q2 + all cases  -> throughput + walk-through -> sign-off
```

**Pilot cut.** Run the 18 Pilot cases in full. For F02 use an account deep link as an early check. Exercise F06 with a delayed read, F09 with a cancellable inspection, D05 with unavailable support and S10 with revoked founders and stopped reporting. Keep these five cases open until their final features work. Rehearse Inbox on synthetic records in test only. Unknown coverage, disabled commands and deliberate skips cannot be reported as passes.

**Test identity and state.** Use the fictional River Club, Maya Walks and Canopy Studio examples, two distinct Ravi Menon users, an eligible user, a disputed former login and an unrelated reporter. Include all three account types, an empty signup, one old handle, shared media, two overlapping restrictions, one private sample and a zero-list public account. Set the clock explicitly. Keep API stubs out of the assembled-release check. Use real browser contexts for founder plus creator in one browser and a second denied browser. A two-party race must use two connections and a deterministic barrier.

## Access, ownership and enforcement

| Case | Exercise | Required result | Tasks | Layer | First full gate |
|---|---|---|---|---|---|
| A01 | Guest, owner, former founder and expired session open a deep link or call a command | No protected data, metadata, action or account provisioning. A revoked founder loses access on the next request. | F5 Q1 | I E | Pilot |
| A02 | Connect an eligible user twice | One owner, one effective binding, stable account ID and one applied decision. Fresh sign-in opens the existing dashboard. | H2 | I E | Ownership |
| A03 | Disconnect while two devices are open | Both lose management access. Sign-in and recovery cannot recreate access or provision a blank page. Public visibility is unchanged. | H2 | I E | Ownership |
| A04 | Reconnect the same owner | A fresh session works. Old sessions remain invalid. Existing moderation and category settings survive. | H2 | I E | Ownership |
| A05 | Replace a login during a second pending change | Only one change commits. Repeat from a wrong disconnected login. Only the new login works. URLs survive. Later account deletion preserves both users and all other profiles. | H2 R5 H6 | I E O | Ownership |
| A06 | Two populated profiles, disputed proof, incomplete binding, blocked identity or self-action | The preview states the precise blocker. No transfer, merge, redirect, publication or grant occurs. | H1 H2 | I U | Ownership |
| A07 | Hide a list with an item shared into another list | The second list still shows the item. Hiding that recommendation then removes all its occurrences without affecting another author. | S5 S6 | I E | Moderation |
| A08 | Hide a profile across all categories | Guest links, aliases, QR, feed, avatars, search, pins, maps, linked cards, counts, previews and origin sitemap agree. Media requires an eligible attachment. Reject new events for hidden targets. | S5 S6 | I E O | Moderation |
| A09 | Owner unpublishes during a hold, then founder restores | The content stays private. Overlapping holds remain effective. Owner recovery cannot clear an admin hold. | S6 H5 | I E | Lifecycle |
| A10 | Duplicate request, appeal and shared People request | Separate private threads link to one review. An appeal reopens history. Shared person suppression remains a separate operator action. | S3 S6 | I E | Moderation |
| A11 | Founder attempts to edit, publish or delete a recommendation, then the creator edits it | Admin has no such action or permission. The creator can correct it. The hold stays effective until explicitly lifted. | S6 | I E | Moderation |

## Daily totals and usability

| Case | Exercise | Required result | Tasks | Layer | First full gate |
|---|---|---|---|---|---|
| D01 | Three new accounts, two currently onboarded, one public, one with sample content only | Cohort shows 2 of 3 complete. One public profile. Samples add zero public records. | M1 | I | Pilot |
| D02 | Two public lists share a recommendation. One public Guide has four stops. | Two lists, one Guide and one distinct public recommendation. The Guide stops do not inflate the count. | M1 | I | Pilot |
| D03 | Two distinct views, one with both QR tags. Replay the QR event. Add one click and one interaction. | Two views, one QR view, one click and one interaction. An event at the exclusive end belongs to the next interval. | M2 | I | Pilot |
| D04 | Missing operation during transition, failed transition, deletion in grace and finalization 61 minutes late | First two reach manual review, the third shows its schedule and the fourth appears as overdue work. | M3 | U I | Pilot |
| D05 | Pause maintenance, drop an analytics request and return a genuine empty result | The three states read Paused, Unavailable and zero respectively. Ticket handling remains usable. | M3 M5 S3 | I E O | Support |
| D06 | Use keyboard and phone to find an old URL, open a ticket, cancel a hold and return | No accidental action. Filters, focus and position survive. No search term appears in a URL, log or tracking event. | F7 R4 S6 Q2 | E | Moderation |

## Founder sign-in and navigation

| Case | Exercise | Required result | Tasks | Layer | First full gate |
|---|---|---|---|---|---|
| F01 | Try the proposed route with a current or held matching handle | Launch preflight stops. Existing profile links and QR destinations keep working. A similarly named public handle still opens normally. | F1 F6 | I O | Pilot |
| F02 | Open a ticket link while signed out | Only the private entry page loads. Successful verification returns to that ticket. No profile is created and no action is replayed. | F4 F7 S3 | I E | Support |
| F03 | Use an ordinary creator, a cancelled challenge or a stale callback | No account details, counts, founder identifier or session upgrade. Retry is explicit and creator onboarding never runs. | F4 | I E | Pilot |
| F04 | Mix a claim or account recovery with admin entry | The unrelated flow cannot grant founder access. A fresh, valid admin intent is required. | F4 | I E | Pilot |
| F05 | Lock one tab, press Back in another and return after idle expiry | Private data clears across tabs. Polling cannot keep access alive. A locked founder can still use the normal site if the creator session is valid. | F5 F7 | U E | Pilot |
| F06 | Change Google identity or sign out while a preview is open | A late response cannot repopulate the page. Old previews are invalid. Sign-out failure blocks switching until resolved. | F5 R5 | I E | Decisions |
| F07 | Link three tickets to one urgent investigation | The Inbox badge and filtered work queue count one investigation. Submission counts and private threads stay separate. | S3 | I E | Support |
| F08 | Start a ticket from a broken link on a 390-pixel phone | A ticket saves without a guessed target. Enforcement stays disabled. The founder can later match a stable ID. | S1 S2 S3 | I E | Support |
| F09 | Use keyboard-only search, collapsed navigation and a nested confirmation | Controls have names. Escape dismisses one layer. Focus returns to the trigger. Cancel creates no decision. | F7 R1 R5 | U E | Decisions |
| F10 | Open a deep link during service failure | Private error page only. No public metadata, cached records, analytics calls or redirect to a creator route. | F6 F7 | E O | Pilot |
| F11 | Creator A stays logged in while founder B signs in, signs out and signs in again | A’s session, onboarding and recovery are unchanged. A never becomes B. Logging out A does not sign out B. | F5 Q1 | I E | Pilot |
| F12 | Try a matching email with a different Google identity, a changed email or a removed grant | Deny each, revoke affected access and record the failure. No automatic enrollment or replacement. | F4 F5 | I E | Pilot |

## Support, privacy and operations

| Case | Exercise | Required result | Tasks | Layer | First full gate |
|---|---|---|---|---|---|
| S01 | Start on Contact while signed out and retry a timeout | One ticket, one opaque reference and no user account. A reference cannot retrieve messages or status. | S1 | I E | Support |
| S02 | Submit as creator A, switch to B, then transfer A’s profile | Only original requester A can read and reply. B and the new manager cannot see any thread details. | S2 H2 | I E | Ownership |
| S03 | Link two reports, add a private note and reply to one | One work item. No leak of notes, another reporter, references or conversation. Both references remain usable separately. | S3 | I E | Support |
| S04 | Send a follow-up while the founder resolves the ticket | Preserve the reply. Reject a stale close or reopen with a visible unread flag and a new deadline. | S2 S3 | I | Support |
| S05 | Submit invalid input, a repeated key with new content or too many requests | No duplicate, no target lookup leak and no partial save. Email fallback remains available. | S1 | I E | Support |
| S06 | View Settings, revoke another session and retry from that device | Only the founder sees the approved address. The revoked device cannot read or write. Creator sessions remain valid. | F5 | I E | Pilot |
| S07 | Load sign-in with missing configuration or unavailable access store | No access, signup, account creation or public fallback. Normal signup and login remain available. | F4 | I O | Pilot |
| S08 | Map 20 views with 10 in one country, 6 in another, 1 in each of two others and 2 missing | Table sums to 20. Small countries are combined, Unknown is 2 and no individual small-country count is returned. | M2 | I U | Pilot |
| S09 | Switch between traffic, QR, public profiles and public places | Totals match the filtered tables. Dates apply to traffic only. Two recommendations of one place count as one place. | M2 M6 | I E | Pilot |
| S10 | Disable the admin UI and stop the metrics worker | Existing holds and revocations still apply. Creator login and publishing work. Stale charts show their timestamp. | M3 M5 Q1 S5 Q2 | I O | Moderation |

## Profiles, lifecycle and data

| Case | Exercise | Required result | Tasks | Layer | First full gate |
|---|---|---|---|---|---|
| P01 | Search by name, full email, username and old URL. Switch directories and return from an account. | Same matches and filters. Show all linked accounts. Breadcrumb uses names. IDs are secondary. | R1 | I E | Pilot |
| P02 | Open a private draft, its image and a sample. Switch to the guest view, then lock the session. | Founder can read saved originals. Audited once per scope plus individual reads. No public link, event, cached preview or unauthorized media access. | R3 R4 | I E | Pilot |
| P03 | Update a bio while the owner changes their profile. | Stale edit stops with a field comparison. Login, onboarding, privacy and samples stay untouched. | H3 | I E | Account |
| P04 | Change type and verify a Business. Change it to Personal. | Check required fields and remove active verification. No public badge or extra privileges. | H3 | I E | Account |
| P05 | Correct a username. Try reserved, taken and recently changed values. | Enforce eligibility. Test profile, list, Guide, QR and share metadata on old and new links. Show failed paths. | H3 R4 | I E | Account |
| P06 | Suspend and deactivate. Lift the suspension. | Remains deactivated. No deletion clock. Reactivate separately and recheck other holds. | H5 | I E | Lifecycle |
| P07 | Schedule after deactivation. Try stale confirmation, cancellation and a transfer during cleanup. | No owner approval. Only fresh matching proof works. Cancellation leaves deactivation. Login and sibling profiles survive. | H6 H7 | I O | Lifecycle |
| P08 | Publish an unclaimed profile. Test a guest QR, an existing claimant account and a later disconnect. | Public label and correction route work. No silent merge, extra user or subsequent re-claim. | H2 H4 | I E | Publication |
| P09 | Recommend the same person twice. Add a second author, hide the item and opt out. | Count distinct eligible authors in test data. No claim or recommendation mail action, queue entry, provider call or exposed contact in v1. | H4 F2 | I O | Publication |
| P10 | Resolve an unrelated suggestion and separately correct a profile without a ticket. | No profile action in Inbox. Both outcomes have independent receipts. | S3 H3 | I E | Account |

## End-to-end account journeys

| Case | Exercise | Required result | Tasks | Layer | First full gate |
|---|---|---|---|---|---|
| L01 | Open River Club → Account → Change account type. Select Personal, then Business again. Repeat on creation. | All three choices appear. Business starts selected for River Club. Returning to the original disables save. A new profile requires an explicit choice. | H3 H4 | U E | Publication |
| L02 | Open Username → Edit. Try a reserved route, a taken name and a valid hyphenated name. Find the old URL. | Only the available name saves. The old name still finds the same record. Every subsequent review uses the current username. | H3 R1 | I E | Account |
| L03 | Open Canopy Studio’s public preview. Request claim help and submit a correction separately. | Each help ticket opens the right profile. No verified requester by email match. Guest view reveals no manager, private activity or ticket controls. | S1 H4 | I E | Publication |
| L04 | Search for Esha under Connect login. Compare a user who already manages an account. Confirm the eligible connection. | Same profile and URL. Claim controls disappear. Both directories and activity agree. Reopening the ticket grants nothing. | H2 H4 | I E | Publication |
| L05 | Replace River Club’s login directly. Compare both Ravi Menon emails. Try an incorrect handle, then cancel. | Unchanged after cancellation. On success only the proposed login can manage the account. Old sign-ins stay with their original user. | H2 | I E | Ownership |
| L06 | Disconnect a valid manager. Recheck ownership and reconnect. Try a disputed former manager on Maya Walks. | Reconnect requires the original pair and fresh proof. Only a verified replacement can take over Maya Walks while Alex remains blocked. | H1 H2 | I E | Ownership |
| L07 | Expire proof, change the profile in another tab, swap founder identity, repeat a request or lose the response. | No stale or duplicate grant. Unknown results block further changes until reconciled. One receipt and a single effective manager after success. | R5 H2 | I E | Ownership |
| L08 | Withdraw, correct and republish. Replay an earlier claim. Test a suspended or disconnected account. | Reject the old publication reference. Never restore ownership, visibility or recovery through the wrong workflow. | H4 | I E | Publication |

## Further checks from the 15 December review

These 13 checks supplement the 57 product cases. Each must run when its dependent components are introduced. They do not add product features. See the [independent review and coordination guide](./2026-12-15-super-admin-review.md) for evidence, responsibility and rollout order.

| Gate | Tasks | Subject | Required result |
|---|---|---|---|
| Gate A | F1 | Handle preflight | Only a current username or active hold collides. Test an unrelated list slug, expiry, retained alias and an unavailable inventory source. An unknown result blocks cutover. |
| Gate B | F2 F3 | Catalog and restore | Install fresh and upgrade an actual prior marker. Reapply grants twice and restore into a clean instance using only approved roles. Deny missing keys, drift, private reads and public cleanup capability after cutover. |
| Gate C | F4 F5 F7 | Founder continuity | Enroll out of band on an empty database. Rotate near eight hours, lose each logout response, restore a previous tab and try a late callback. No earlier session or unrelated Gmail identity opens a record. |
| Gate D | F6 Q1 | Host isolation | Exercise base Compose with no admin inputs and a broken private upstream. Install fresh bundles. Check exact UI/API prefixes, negative methods, header inheritance and genuine 404 on missing private assets. |
| Gate E | R1 R2 R3 R4 | Privacy | Inspect raw lookup and account response bytes before authorization, at the 5:00 freshness boundary and after lock. No private fields, sample writes, visitor events or reusable signed media URLs. |
| Gate F | R2 M1 M2 | Measurement | Replay a committed save after process death. Suppress a rolled-back save. A previously seeded claim changes first ownership without changing creation cohort or inventing an organic signup. |
| Gate G | M3 M4 M5 M6 | Real job outcomes | Visit 26 eligible accounts with partial success and a skipped lock. Preserve failure counts, visible stale labels, zero versus unavailable and a usable work queue during report failure. |
| Gate H | S1 S2 S3 | Private conversations | Two keys compete on one form intent, one acknowledgement trails two simultaneous replies, a private note is added and ownership changes. Expect exactly one ticket, no unread loss or private disclosure and no provisioning. |
| Gate I | S4 S5 S6 | Concurrent moderation | Hide while data is prefetched and while reading page two of Places pins. Retry old ETag, Back, delayed response, query error and a review racing restore. No new exposure or stale review resurrection. |
| Gate J | R5 H1 H2 H3 | Access and authority | Pause creator write before commit. Replace manager. Retry the grant with a fresh key, a retained recovery proof and a second device. Only one result and no stale writes or temporary-owner exposure. |
| Gate K | H2 H4 | First handover | Exercise manual and self-service paths for the same public edition. Keep the guest URL and QR. The verified owner opens the original dashboard without onboarding redirect, duplicate, welcome samples or a ticket on self-service success. |
| Gate L | H5 H6 H7 | Worker and rescheduling | Stop a worker holding old keys, cancel a different cancellable schedule and reschedule. Replay both old authorizations. Only the exact current operation can run. Verify unaffected logins, sibling data, media and unrelated Music records. |
| Gate M | Q1 Q2 | Promotion | Check first migration, updated backup and second deployment, stage the published digest, observe forward progress before rejecting an older image. Linux host checks, restored grant state, no pilot write methods and no fabricated proof. |

## Failures outside the happy path

| Failure | Required check | Owner |
|---|---|---|
| Protected table, constraint or grant drifts during upgrade | Fail private readiness. Re-provision twice, restore from backup and attempt forbidden writes using the actual runtime roles. Confirm the public role still works for ordinary usage. | F2 F3 H2 H5 H6 |
| A changed session returns from Google | Reauthenticate at 5:00. Use the result once for the correct purpose and session. Deny a different account, media ID, payload or approval. Private bytes sent on audit failure must be zero. | F4 F5 R3 R5 |
| Response lost before preview returns or after authority commits | Replay by original key. Permit no duplicate effect. Show an unresolved receipt until the authority confirms. Reconcile after a process restart. | R5 H2 Q2 |
| Contact entry with a restricted or unbound user | No account bootstrap. Switch user before submission, then retry and request the first user’s thread. Reject both cross-user attempts. | S1 S2 |
| Public checks disagree after an intervention | Keep the investigation open. Show what failed. Retry verification alone. Confirm original content, other authors and other active restrictions survive. | S4 S5 S6 |
| Visibility or reporting source times out | Today and the queue still work. Show which source failed with last good time. Block publication where guest eligibility is uncertain. | M3 M4 M5 H4 |
| Owner and worker contend for cleanup | Before durable worker claim, cancellation may win. After claim, cleanup resumes by the same operation. No other user, shared asset, login or Music record may be removed. | H5 H6 H7 |
| Pilot disabled or old release restored | Stop new authorizations, preserve holds and revoked sessions, keep private routes closed, verify live public routes, and reject incompatible schema or worker versions. | F6 Q1 Q2 |

## Commands and evidence

Run from the nested repository root after the F1 harness is built. Use an isolated environment matching release configuration. Rebuild fixtures per HEAD. Stop on any failing command. Run tests for each task and also these regression groups.

```sh
npm --prefix tunes run check
npm --prefix tunes test -- server/test/admin
npm --prefix tunes run test:admin-db -- server/test/admin
npm --prefix tunes run test:admin-db -- server/test/music-runtime-role.integration.test.ts server/test/migrations/music-migration.integration.test.ts
npm --prefix tunes run test:admin-db -- server/test/explorers-auth.integration.test.ts server/test/explorers-account-provision.integration.test.ts server/test/explorers-authorization.integration.test.ts server/test/explorers-recovery-callback.integration.test.ts
npm --prefix tunes run test:admin-db -- server/test/explorers-profile.integration.test.ts server/test/explorers-handle-change.integration.test.ts server/test/explorers-lifecycle.integration.test.ts
npm --prefix tunes run test:admin-db -- server/test/explorers-public-content.integration.test.ts server/test/explorers-search.integration.test.ts server/test/explorers-media.integration.test.ts server/test/explorers-analytics-events.integration.test.ts
npm --prefix explorers-earth run test:unit -- src/admin src/features/Support
npm --prefix explorers-earth run test:e2e -- --config playwright.admin.config.ts e2e/admin/read-pilot.spec.ts
npm --prefix explorers-earth run test:e2e -- --config playwright.admin.config.ts e2e/admin/actions.spec.ts
```

**Performance and comprehension.** Record staging row counts and distribution, release SHA, resources, public traffic load and baseline. Run at least 100 measured searches and 100 Today loads per representative workload, including heavy and empty accounts. Split cold and warm figures. Measure from interaction until usable results. Require p95 search within two seconds and p95 Today within three. Check public-route latency against the baseline and investigate regressions before promotion. Run ten scripted tickets covering broken links, login loss, privacy, recovery, correction, appeals, ownership conflict, duplicate reports, stale analytics and deletion. Target at least nine correct diagnoses in two minutes each. Track lookup time, unresolved age, first human review, reversals and reopens for the first two weeks.

**Release ledger.** For each run record the build and schema versions, enabled families, test dataset revision, date, operator, exact case ID, result (pass, fail, blocked or skipped), sanitized evidence location, open owner and retest result. Store no credentials, names, ticket bodies, search terms or real screenshots. Require every enabled case to pass, zero tested cross-account disclosures, no unexpected provisioning and exactly one receipt per effect. Full v1 needs all 57 product cases and all 13 engineering checks. Rehearse rollback before activation and verify recovery after the switch.

| Stage | Activate only when | If it fails |
|---|---|---|
| Read pilot | Q1 evidence, independent founder access and private logging, read budgets met | Disable private upstream and revoke founder sessions. Preserve reservation and public routes. |
| Support | Moderated queue staffed, contact method and retention approved, thread privacy verified | Disable intake. Preserve existing conversations and show support fallback. |
| Moderation | Every guest path including media and search respects holds and verification | Stop new commands. Keep enforcement active. Reconcile pending checks. |
| Account changes | Current Identity contract, guards, replacement worker, verified receipts and account-only recovery | Freeze grants and account mutations. Continue blocking former access. Reconcile authority results. |
| Cleanup | Existing pending cases classified, complete recovery and restore drill, no legacy worker | Stop scheduling and worker claims. Preserve irreversible markers. Resume only under the matching worker. |
