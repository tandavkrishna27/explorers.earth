# H2a account access inventory

This is a source review for [H2](../superpowers/plans/2026-12-14-super-admin-v1.md). Identity approval is pending. No guard, grant, migration or transfer is enabled here.

The [snapshot](account-access-inventory.json) lists one-based line numbers for every literal occurrence of `account_memberships` and `initial_account_bindings`, including their Drizzle names. Repeated numbers indicate multiple uses. From `tunes/`, run `npx --no-install tsx scripts/inventory-account-access.ts` to inspect. Review the diff and update this file before accepting a new baseline with `--write`. Run `npm test -- server/test/admin/accountAccessInventory.test.ts`.

The scan covers JS, TS, SQL, Python, shell and PowerShell sources plus the runtime table manifest. It includes comments and tests. It skips hidden directories, dependencies, build and test output, the scanner and its own test. Constructed names, indirect calls, changes to predicates on unchanged lines and live database definitions need separate review.

## Sign-in and ownership

| Consumer | Required before cutover |
| --- | --- |
| `tunes/server/auth/canonicalApp.ts` | After Google and security checks, /me currently provisions if a binding is absent. Ask Identity for eligibility before provisioning. Avoid exposing deletion dates to a former owner. |
| `tunes/server/auth/initialAccount.ts` | Lock and recheck eligibility before creating any rows. Validate the existing binding and unique-violation winner against the live pair and generation. Roll back all losing writes. |
| `tunes/server/middleware/explorersPrincipal.ts` | Require a single effective owner and matching binding. Reject old sessions and OAuth scopes after assignment changes. |
| `tunes/server/application/authorization.ts` | Check the active pair and generation on protected reads. Recheck under the transition lock in each committing repository, including profile, recommendation, media and Guide writes. |
| `tunes/server/auth/recoveryProof.ts` | Bind issuance to the eligible assignment generation and session. Revoke observation rights on transition. |
| `tunes/server/auth/accountRecovery.ts` | Revalidate generation at consumption and replay. Reconnecting the same pair must never revive earlier proofs. |
| `tunes/server/application/accountDeletionGrace.ts` | Only disclose a deadline to the verified current manager eligible for voluntary recovery. |
| `tunes/server/application/accountLifecycle.ts` | Recheck the current assignment for lifecycle reads and transitions under lock. Keep restrictions distinct from voluntary deletion. |
| `tunes/server/application/accountLifecycleMaintenance.ts` | Replace first-row owner selection. Pause cleanup on ambiguous or changed assignments and preserve retained proof relationships. |
| `tunes/server/application/profileClaimAuthority.ts` | Check both tables before allowing a claim attempt. A claimant with either record uses the existing-account conflict path. |
| `tunes/server/application/initialClaimBinding.ts` | Recheck the claimant and target under transaction locks. Create both ownership records in the same transaction for the initial binding. |
| `tunes/server/repositories/instagramConnectionRepository.ts` | Require the user's initial binding and an owner membership for the same account before storing an ordinary Instagram connection. |
| `tunes/deployment/account-lifecycle-inventory.sql` | Reconcile pending operations against live assignments separately from historical pairs before resuming workers. |

### Cases to prove with Identity

- An eligible new Google login may create one account. Race two /me requests with a pending claim reservation. Serialize the decision and forbid an accidental empty profile for a claimant.
- Missing bindings can also mean disconnected, retired, deleted, restricted, reserved or inconsistent state. Deny automatic creation on these outcomes or unknown eligibility. Offer neutral support. Keep voluntary recovery separate in `explorers-earth/src/lib/authClient.ts` and clear stale tabs through `AccountGenerationCacheReset.tsx`.
- If a claimant manages another account, compare both profiles without changing either. A matching name, supplied handle or Instagram assertion alone grants nothing. Keep username meaning, proof policy, conflicts and escalation with Identity and the founder. Cancellation, expiry and mismatched handles must leave both records intact.
- Race manual and self-service completion. Require one durable receipt, safe retry after a lost reply and rollback on receipt failure. Pause a writer after authorization, transfer ownership and resume. Assert zero stale writes, including queued effects. Check old sessions, consumed proofs and reconnects.

## Database boundaries

Use a forward migration. Review replacement functions as well as the original definitions. `tunes/migrations/0085_super_admin_content_browsing.sql` adds category counts to the account reader and preserves the membership and binding queries from 0076. The replacement reader uses the same founder grant.

| Consumer | Required before cutover |
| --- | --- |
| `tunes/migrations/0022_explorers_identity.sql` | Preserve membership pairs referenced by bindings and recovery proofs through 0028 retention. Repoint or remove the live binding atomically. Quarantine conflicts before enforcing one live owner per account and one live account per user. |
| `tunes/migrations/0076_super_admin_workspace.sql` | Review account state and directory replacements below. In admin_record separate current links from history and check negative joins. Preserve creation cohorts in report_growth when bindings move. |
| `tunes/migrations/0077_super_admin_visibility.sql` | Count effective owners in admin_account_state and detect binding mismatches without treating retired pairs as conflicts. |
| `tunes/migrations/0079_super_admin_decisions.sql` | In admin_directory list current managers only and preserve unclaimed accounts. |
| `tunes/migrations/0080_super_admin_moderation.sql` | Lock the effective manager in admin_moderation. Resolve requester_support scope from the current assignment and deny ambiguous links. |
| `tunes/migrations/0099_super_admin_requester_conversation_preview.sql` | Preserve the existing membership check for owner moderation notices. Requester conversation preview checks the authenticated ticket contact before returning content. |
| `tunes/migrations/0102_super_admin_requester_conversation_pagination.sql` | Retain the membership check for owner moderation notices. Conversation pagination revalidates the authenticated ticket contact and treats the cursor only as an ordering boundary. |
| `tunes/migrations/0089_super_admin_activation_sources.sql` | Check for a current membership before recording a first-action milestone from the source transaction. Review owner eligibility if membership can outlive an assignment. |
| `tunes/migrations/0090_super_admin_first_guest_publication.sql` | Require a membership at commit before recording first guest publication. Review owner eligibility if membership can outlive an assignment. |
| `tunes/migrations/0091_super_admin_daily_growth.sql` | Use initial bindings and dated ownership facts to classify aggregate growth. Verify that reassignment preserves first-ownership dates and avoids reclassifying creation cohorts. |
| `tunes/migrations/0096_super_admin_retained_activation.sql` | Use the retained initial binding date to form organic activation cohorts. Verify assignment history preserves original cohort dates and exclude imported or claimed ownership. |
| `tunes/migrations/0109_super_admin_activation_funnel.sql` | Keep the initial ownership date fixed for the retained organic funnel. Exclude seeded and claimed ownership and preserve the observed coverage window. |
| `tunes/migrations/0110_super_admin_inbox_operations.sql` | Verify the retained authenticated requester and live account membership before treating a ticket as account note context. |
| `tunes/migrations/0115_profile_claim_intents.sql` | Exclude managed targets and claimants with an existing account. Commit the membership and initial binding atomically with the claim. |
| `tunes/migrations/0116_founder_seed_pilot.sql` | Refuse founder pilot publication to an existing seed target if it already has a membership or binding. |
| `tunes/server/application/seedPublication.ts` | In the disposable Seeding rehearsal, verify that an existing canonical account has zero memberships before applying another edition. Keep live claim and ownership writes gated. |
| `tunes/server/application/canonicalSeedMaterializer.ts` | Limit seed revisions to accounts with neither a membership nor an initial binding. |
| `tunes/deployment/admin-schema.mjs` | Verify the exact initial binding date index during readiness and restore. |
| `tunes/shared/explorersSchema.ts` | Model history and assignment generation separately from the active binding. |
| `tunes/server/db/music-runtime-role.ts` | Replace direct writes with narrow transitions and update expected grants together. Verify after repeated provision and restore. |
| `fixtures/db/music-runtime-table-manifest.json` | Regenerate after approved schema changes and verify fixture cleanup boundaries. |

## Local setup and verification

| Consumer | Required before cutover |
| --- | --- |
| `scripts/replatform-local.ts` | Seed an explicit current pair through the approved fixture path. |
| `tunes/scripts/apps-browser-fixture.ts` | Resolve fixture profile revisions for the active manager. |
| `tunes/scripts/apps-browser-support.ts` | Verify current bindings at setup and reuse. |
| `tunes/scripts/apps-canonical-admission.ts` | Require an effective binding before admitting a browser session. |
| `tunes/scripts/guides-browser-support.ts` | Recheck the live Guide owner on both fixture reads. |
| `tunes/scripts/guides-resource-worker.ts` | Reject a changed assignment before accepting resource state. |
| `tunes/scripts/lifecycle-browser-support.ts` | Assert live binding counts separately from preserved history. |
| `tunes/scripts/places-browser-support.ts` | Resolve Places fixtures only for active pairs. |
| `tunes/scripts/public-parity-owned-composition.ts` | Recheck native ownership and generation at session rotation. |
| `tunes/scripts/public-parity-resource-worker.ts` | Validate current assignments for both initialized and reused fixtures. |

The snapshot lists test and harness references under `tunes/server/test/`. Update valid fixtures to specify live generation, retain deliberately inconsistent fixtures and add retired-pair denials alongside successful signup, recovery, support and lifecycle cases.
