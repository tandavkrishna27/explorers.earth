# Super Admin pilot runbook

The founder uses the dedicated Google entry at `/super-admin` on the main site. Regular login and signup remain separate. The dashboard never provisions a founder, creates a creator account during login, or authorizes a user based on a matching email alone. Read access and access to private content are separate decisions.

## Choose the release scope

| Surface | What to check | Rollout boundary |
| --- | --- | --- |
| Access and Settings | Enrolled email, device sessions, revoke, Lock, browser history | One active founder grant per environment. No web enrollment or team management. |
| Today and Operations | Work that needs attention, recent decisions, health and freshness | Missing feeds must read as unavailable. Reporting does not authorize account changes. |
| Users & accounts | Search users and accounts separately by email, username, name and URL. Inspect linked and unclaimed accounts, lists, manager, history, links and QR targets. | A login identifies the requester. An account holds the profile and content. An empty membership list does not authorize a new claim. |
| Content | Check visibility, dates and guest projection. Choose a purpose to inspect private records, then end inspection. | No creator impersonation, edits or hold commands. Compare against an actual guest session before treating a projection as evidence. |
| Restriction reviews | From Today select **Due restrictions**, or open **All active** in Content. Filter by record type, open a profile or list and use **Back to reviews**. | Records access only. A deadline never releases content. If the list changed, restart from page one. Read details only after opening a separate inspection. |
| Analytics | Change the period, dimension and scope. Compare user, profile, list, traffic, QR and geography counts. | Check UTC boundaries and retention coverage. Do not infer historical onboarding events from the current profile state. |
| Audit | Filter by UTC interval, target, action, outcome or ticket. Check pending outcomes separately. | Read-only. A recorded preview or a verification is never permission to commit a change. |
| Inbox | Optional separate rehearsal of guest and signed-in submissions, replies, notes, follow-ups, linked investigations and appeals | Keep intake and Inbox out of the read pilot. No automated outreach or guest email delivery. |

## Repeat the local rehearsal

Use a clean checkout with the lockfile dependencies, pinned Node, Chromium, Docker and OpenSSL. Run the following from the repository root. Run the database jobs one at a time. The disposable runner requires a clean process environment without ambient database or release credentials. It creates its own database and roles. Do not point it at a shared instance.

```sh
npm --prefix explorers-earth run test:unit -- src/admin src/features/Support
npm --prefix explorers-earth run test:admin:e2e
npm --prefix tunes test -- server/test/admin server/test/deployment/admin-release.test.ts
npm --prefix tunes run test:admin-db -- server/test/admin
npm --prefix tunes run test:admin-uat
npm --prefix tunes run test:admin-db -- server/test/explorers/platform-recovery.integration.test.ts
npm --prefix tunes run test:admin-db -- server/test/music-runtime-role.integration.test.ts
npm --prefix tunes run test:admin-db -- server/test/migrations/music-migration.integration.test.ts
sh deploy/nginx/validate-offline.sh
```

The [browser scenarios](../../explorers-earth/e2e/admin/dashboard.pw.ts) use synthetic responses to exercise the built interface at five viewport widths. The [HTTPS rehearsal](../../tunes/server/test/uat/workspace.integration.test.ts) runs the real private Express routes with restricted PostgreSQL logins and a local identity double. The local UAT command must run both browser scenarios and the data check. Treat a skipped browser suite as missing evidence. Run the broad application and operating-system checks from the [test matrix](../superpowers/plans/2026-12-14-super-admin-v1-tests.md) before promotion.

## Combined founder review

Use `npm --prefix tunes run admin:combined` from the repository root for the 12-group December 16 guide. Use the [flow acceptance matrix](../superpowers/plans/2026-12-16-super-admin-flow-uat.md) to record independent subcase results. A guide group can contain unavailable work that must remain blocked. It builds the private entry and starts one local HTTPS workspace on a fresh disposable PostgreSQL 15 instance. The window closes after the rehearsal. Save the guide notes before closing. The original `admin:walkthrough` command still opens the five read-only checks. Neither launcher uses real Google credentials, sends external mail or grants production access.

1. Complete the five read checks first. Use **Different account** to check denial and **Test founder** for the workspace. Check Today before working on either ticket.
2. Open **Missing reading list**, review the account and user, then choose **Back to message**. Check the status filter. Save an internal note, preview a reply, set a follow-up, resolve and reopen. In the requester rehearsal, compare two tickets in one chat. Correct a reply between reads, reconnect and verify that the correction arrives and the note stays in the founder Inbox. A guest report cannot authorize an account link or a private reply.
3. Use **Mira Reads** for profile edits. Try cancel and a wrong username before confirming. Check History after applying. Change the username last. River Club already has a cooldown. If recent verification is required, lock and sign in again before starting a fresh review.
4. Open **Seeding** and select **Ana Travels**. Inspect the seven lists and guide. Confirm rights for the synthetic example and type `ana-travels` to approve. Confirm **Publish in test** separately and select **View test publication** then **Open visitor view**. Try claim help and a correction using fictional details. Review both in Inbox. Follow Manage account and Back to Seeding. Withdraw the edition, check that the old visitor page closes, then republish and compare the account ID and URL. Under River Club → Account, open the read-only preview of account changes. No login or deletion operation is available.
5. In Analytics, compare traffic and QR totals, Activation & Retention, and Seeding & Claims for the same complete UTC days. Check Discovery coverage before interpreting a missing value. Export the range and compare it with the data shown.
6. Keep unsupported rows marked blocked. Record any missed result alongside its fixture, build and step. Re-run with a fresh fixture to reset all changes.

### Operational boundaries

- The test-only decisions capability requires the records and audit capabilities, a loopback origin, a test grant and a live founder session. It is absent in the default workspace. Production configuration rejects it. Every command uses a server-issued preview and the current username. Session validity suffices for display name and plain biography changes. Type, username and verification changes also require Google verification within five minutes.
- Profile changes require a connected, complete, active, guest-visible account. Rich biographies cannot be overwritten with plain text. A username change uses the creator lock order and 30-day hold. Verification is internal. It follows a reviewed admin display-name or bio edit. Any ordinary owner save that changes the revision requires another review, even if the owner restores the prior values.
- In an interrupted submission choose **Check status**. The UI preserves the key through in-app navigation only. After a full reload, inspect Audit and the current record before creating a new request. Never retry an unknown outcome with a new key. Frozen previews are cleared on completion, expiry or shutdown. Optional explanations use a separate encrypted field with a 30-day cleanup deadline in this rehearsal.
- The requester service supplies synthetic tickets. The signed-in account association is a verified fixture. A guest-supplied URL cannot establish ownership. The combined rehearsal alone adds a synthetic seeding queue and local visitor forms. Real public intake, mail delivery, ownership transfers, live publication, moderation writes and lifecycle changes remain outside this candidate.

### Repeat the release checks

Run these sequentially after the pinned dependencies and local prerequisites above are available. The restore suite needs its own cluster to exercise missing-role creation. Preserve the existing production recovery receipt.

```sh
npm --prefix tunes run test:admin-db -- server/test/explorers/platform-recovery.integration.test.ts
npm --prefix tunes run test:admin-db -- server/test/admin/decisions.integration.test.ts server/test/admin/F2.integration.test.ts server/test/admin/F3.integration.test.ts server/test/admin/Q1.forward.integration.test.ts
npm --prefix tunes run test:admin-uat
```

Stop if any scenario skips, the public checksum changes, or a prior binary accepts the forward probe. A local pass does not establish host rollback, real sign-in, backup freshness, deployment identity or founder acceptance. Keep the read pilot separate and the command routes disabled on every real host.

### Record a hosted pilot candidate

Record the approved QA origin and Google callback, source commit, private and public artifact digests, migration marker, enabled capabilities and the matching rollback artifact. Attach each result to this candidate in the [flow acceptance matrix](../superpowers/plans/2026-12-16-super-admin-flow-uat.md). The [QA environment template](../../deploy/environments/qa.example.json) needs approved environment values before use. Keep credential values in the environment secret store.

| Area | Evidence to capture |
| --- | --- |
| Sign-in | Complete the founder Google redirect and deny an ordinary Google account on the same QA origin. Check ordinary sign-up and creator access in a separate context. |
| Support | Reconnect a requester after a committed reply correction. Compare the message version with HTTPS catch-up, confirm the founder note stays private, and repeat with the socket service disabled. Track screenshot and email readiness as separate results. |
| Seeding | Submit with a scoped client, check founder approval, and verify the ordinary guest URL and stable account identity across withdrawal and republication. Record whether attribution, the unclaimed label and seeded content appear on that guest page. Verify client revocation and preserve the blocked ownership result until Identity is approved. |
| Analytics | Compare equivalent traffic and report suppression windows at the proposed volume. Record public p99, failures, connection headroom and writer impact across healthy and degraded reporting. |
| Recovery | Use a separate restore target. Verify session fencing and public-service continuity after rolling back the application to the pinned compatible artifact. |

## Open the local founder walkthrough

From the repository root, run `npm --prefix tunes run admin:walkthrough` with the same local prerequisites as the automated rehearsal. Keep the checkout on one commit until the window closes. The launcher validates a fresh dashboard build, uses the disposable PostgreSQL 15 runner, and opens an isolated Chromium window. No Google account or website credentials are needed.

1. Keep the guide tab open. Click **Open dashboard**, choose **Continue with Google**, and try **Different account** first. You should see **Access unavailable**. Retry with **Test founder**.
2. Complete U01–U05 from the guide. Find **River Club**, open manager **Alex Rivera** and check the lists. Compare the ordinary content view with a support inspection of **Winter reading shortlist**. End inspection before leaving the account.
3. Check the seven complete UTC days against 843 views and 178 QR views. The 30 complete days have 2,223 views and 470 QR views. The fixture computes these windows at startup. Restart if the UTC date changes during the rehearsal.
4. Mark unavailable parts as blocked. Keep real names, addresses, credentials and private material out of observations. Choose **Download notes** before closing or refreshing the guide. The local review folder is `.superpowers/sdd/2026-12-14-super-admin-v1/`. Exports use a unique `review-notes-*.txt` filename and stay on this computer. Each includes a build and walkthrough reference. Downloaded QR images are saved as `review-qr-*.png` in the same folder.
5. Closing the dedicated browser or reaching 60 minutes ends the session. The runner shuts down the private service, disposes of the test database and releases the per-commit test lock. Rerun the command for a fresh session.

Only the new browser context can access the local test host. Navigation outside its temporary HTTPS origin is blocked. Links and QR codes point to the test origin. Public pages, production media, independent creator verification, real monitoring and Google authorization need a separate deployment rehearsal. Inbox and changes to accounts, transfers, claims and moderation remain off. The unreviewed import has unknown ownership. The profile comparison is covered separately by reviewed synthetic browser examples.

The noninteractive command `npm --prefix tunes run test:admin-uat` includes the restricted fixture assertions, the two-tab lock rehearsal and the interactive guide smoke test in headless Chromium. A manual run or exported notes do not change any release switches.

## Rehearse a forward migration

For the database and contract checks alone, run these in the isolated checkout.

```sh
npm --prefix tunes test -- server/test/deployment/rehearsal-forward.test.ts server/test/deployment/rehearsal-evidence.test.ts
npm --prefix tunes run test:admin-db -- server/test/admin/Q1.forward.integration.test.ts
```

The images stage in `deploy/rehearsal/rehearse.sh` builds an extra test image from an archived copy. Its probe adds one inert SQL statement. The new marker is local to the archive. Do not copy this SQL file into the application migrations. A changed archive or stale Compose marker requires repeating the images stage.

The forward stage must show exactly one journal addition. The previous host deployment and the previous migration gate must each refuse the older schema contract. A failed connection or unrelated command error is a failed rehearsal. Check the running image, active release, Compose marker, readiness and final journal. The public route remains unreserved and its assembled release must exclude the private bundle.

On 15 December 2026 the local PostgreSQL 15 exercise advanced from 0078 to an isolated 0079 probe. Both prior database entry points refused the future journal and preserved every row. Local assembly checked 381 files and excluded the private entry. Five POSIX permission and symlink cases failed under Windows and passed unchanged in the Linux run of all 50 environment tests. The full stand-in host run, real Google callback and founder acceptance remain open.

## Qualify the actual release

1. Confirm the exact release SHA, API digest, both static manifests, migration head and permission inventory. Repeat the [handle preflight](../operations/super-admin-route.md) before reservation and at cutover. Keep the existing public holder if there is any conflict.
2. Rehearse installation, upgrade, backup, restore into quarantine, fallback and disablement on an isolated host. Use the [runtime guide](../operations/super-admin-runtime.md) for the reserved and enabled states. Revoke previous sessions and unfinished login attempts. Test the creator application before, during and after an unavailable admin service.
3. On an approved test deployment, follow the [enrollment procedure](../operations/super-admin-enrollment.md). Use a distinct OAuth client. Test the actual callback with the founder, a different Google subject, a normal creator and no login. Never include credentials, provider codes, private records, inspection tokens or requester messages in evidence.
4. Use only the qualified read capabilities. Test the optional production media adapter with a controlled object and scoped read credentials before enabling it. Verify an unavailable object falls back safely and that switching accounts or ending inspection prevents release. Verify health observations with their real producer. Keep unsupported sources visibly unavailable.
5. At the combined review after Phases 1–3, walk through [December 16 flow matrix](../superpowers/plans/2026-12-16-super-admin-flow-uat.md) with the founder. The December 15 [U01–U05](../superpowers/plans/2026-12-15-super-admin-uat.md#founder-walkthrough) labels remain the historical rehearsal series. Capture each observation, defect and retest against the exact artifact. A passing automated run cannot fill in the founder decision.
6. Keep command routes absent from the read pilot. Test Phase 2 commands separately with synthetic fixtures and the reviewed action protocol. Rehearse [support](../operations/super-admin-support.md) separately and complete [public read enforcement](../operations/super-admin-moderation.md) before moderation. The independent Identity agreement must resolve pre-existing accounts, claims, transfers and disconnected bindings. Keep account deletion independent of login deletion. Run U06–U11 before their respective releases.

## Claim conflicts

The founder confirmed that the Identity plan remains in progress. A person may manage an existing profile and later claim a different, seeded account. Compare the two records using the [conflict rehearsal](../superpowers/plans/2026-12-15-super-admin-uat.md#claim-conflict-rehearsal). Keep both unchanged. Do not treat an email match as proof or an empty manager field as approval.

## Stop and reverse

If identity, availability or audit evidence fails, keep the workspace unavailable. Use the reserved route and emergency revocation procedure in the runtime guide. Verify old tokens and unfinished callbacks fail. Verify normal creator access remains available. Do not reopen a reserved name as a public profile. Never roll back by deleting private data or bypassing the schema compatibility gate.

## Local verification on 15 December 2026

This log describes the isolated `codex/super-admin-dashboard` checkout. The first dashboard checkpoint was `bf483689`, followed by the restricted production media reader in `7724d2f3` and the private release validator in `15fc4826`. The comparison checkpoint `ad3f3e4c` adds the read-only comparison screen and explicit denials of disabled routes. No deployment, website reservation, real founder grant, live credentials, production writes or external messages were involved.

| Check | Observed result |
| --- | --- |
| Dashboard frontend | 71 Vitest checks and 16 Chromium journeys passed. The viewport set covers 320, 390, 768, 1040 and 1430 pixels. Dedicated comparison tests use 390 and 1430. |
| Site regression | All 5,585 web tests in 542 files passed on the comparison checkpoint. The self-contained review decoded 56 screenshots at each of two widths and exported local notes without network requests. |
| PostgreSQL 15 | Passed 124 admin checks, 6 recovery checks, 31 public role checks, 33 creator regression checks, 12 Games checks and 26 migration checks. A follow-up test denied a blocked requester while preserving the other thread. |
| Browser and database | HTTPS on loopback with local identity verification exercised wrong-subject denial, email lookup, private inspection, Analytics, Today, Settings, a two-tab lock, and creator session isolation. Signed-in requests to disabled pilot capabilities returned 404. Reusing the previous session after Lock returned 401. |
| Builds and host preparation | Built the site, platform, dashboard, Tunes and API targets locally. The release check initially rejected the font notice. The corrected check pins the license hash. All 12 release tests passed and the three local assembly modes included the private entry only when enabled. nginx accepted each site configuration with temporary TLS. |
| Broader server regression | The last Linux run passed 7,490 tests, skipped 62 and failed one existing Music credential-file timing test. The Windows companion covered 61 of those skips. The remaining pool scenario passed on real disposable PostgreSQL with 50 concurrent queries and a four-connection cap. |
| Known issue | `tunes/server/test/musicReconciliationConfig.test.ts` intermittently accepted a same-size file rewrite during its validation window. The unchanged pre-dashboard fixture also failed twice in three runs. Keep this issue visible and triage it before release. No assertion was removed or weakened. |
| Types | Strict scoped checks and the web typecheck passed. The repository’s Tunes baseline comparator passed with 137 existing diagnostics. The unrestricted Tunes typecheck still exits with errors. |
| Remaining evidence | U01–U05 require founder review of the actual approved release. Real Google sign-in, live storage permissions, external monitoring, production-scale performance, production recovery and feature authorization remain unverified. Real claims, profile mutations, moderation commands and account deletion remain unavailable. |

Evidence is local to the checkout under `.superpowers/sdd/2026-12-14-super-admin-v1/`. Review `Dashboard-review.html` for synthetic screens, `dash-all-*.log` for the database suites, `acceptance-final.log` for the extended browser rehearsal, `comparison-web.log` for the final web regression, `lic-api.log` for the broad server run and `dash-packaged-comparison.log` for the assembly rehearsal. These files support review and do not become production artifacts.
