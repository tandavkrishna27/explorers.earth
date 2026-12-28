# Frontend E2E and R2 Recovery Implementation Plan

> **For implementation** Use the superpowers executing-plans or subagent-driven-development skill. Track verified steps in this document.

**Goal** Restore a trustworthy scheduled browser suite and finish the Cloudflare R2 cutover with a verified backup.

**Architecture** Browser qualification uses isolated PostgreSQL and deterministic provider fixtures. R2 cutover uses the existing production backup and restore gate, preceded by a read-only inventory of the legacy media objects.

**Stack** GitHub Actions, Playwright, PostgreSQL 15, TypeScript, Cloudflare R2 and the existing production deployment workflow.

**References** [Release and recovery](../../replatform/release-and-recovery.md) and [GitHub production configuration](../../operations/explorers-github-configuration.md).

## Findings and severity

| Finding | Evidence | Impact |
| --- | --- | --- |
| Scheduled browser qualification is persistently red | [December 28 run](https://github.com/tandavkrishna27/explorers.earth/actions/runs/52289220506) and [December 27 baseline](https://github.com/tandavkrishna27/explorers.earth/actions/runs/52095123295) have the same eight failing jobs. Seven prior scheduled runs also ended in failure. The newer run passed 11 of 19 jobs, including real-stack auth, lifecycle, profile and no-Strapi. | Broad browser coverage is unreliable. Treat failing assertions as unverified application behavior until a controlled repro establishes a fixture or product defect. |
| Books, Movies and Analytics share a failing read boundary | The API log reports `503 UNAVAILABLE` on anonymous category reads. The seeded Books, Movies and Analytics lanes use deterministic provider clients. Books failed 1 of 20, Movies 2 of 24 and Analytics 6 of 10. | Browser assertions cannot prove public rendering or analytics creation when the category request fails first. The exact Books fixture reproduced PostgreSQL SQLSTATE 57014 in the pinned recommendations query. The before and after local probe changed from HTTP 503 to 200 with both fixture owners and both tested limits. Movies uses the same pinned query shape. |
| Games has a concrete contract mismatch | `tunes/scripts/games-browser-fixture.ts` does not supply an IGDB catalog to `createCanonicalApp`; `CatalogService.searchGames` returns `PROVIDER_NOT_CONFIGURED`. The test expects `PROVIDER_UNAVAILABLE`. Other Games failures include 503s and a missing publication control. | One failure has a known cause. The other Games failures still need their own repro. |
| Apps and public browser fixtures have independent failures | Apps refused nested artifacts after browser execution. PR [#239](https://github.com/tandavkrishna27/explorers.earth/pull/239) is a behind-main draft that touches its fixture and evidence handling. Public category themes had 192 failures, remaining contained contracts had 50 and public scroll had 7. Examples include missing Guides headings, editor tablist and retry controls. | Split by common bootstrap, API contract and UI behavior. The Apps receipt error alone does not explain the underlying browser failures. |
| The cutover has a separate production blocker | The [backup-only run](https://github.com/tandavkrishna27/explorers.earth/actions/runs/52285002774) reached migration `0111_super_admin_profile_corrections` and stopped after 134 media copy failures. The staged backup reads media from `explorers-media`, which was empty. `copyMedia` currently reports a failed count and catches individual errors. The [API image](https://github.com/tandavkrishna27/explorers.earth/actions/runs/52274713642) passed qualification. | The legacy files must be recovered to R2 or their confirmed missing references must be reconciled. No new archive or restore receipt was produced. Live readiness returned HTTP 200. |

The encrypted production key handoff was recovered and authenticated against the local identity. The 133 platform recovery contract tests passed locally on the same source tree. Keep key material and object identifiers in operator custody.

## Sequencing

- **Start in parallel.** Run the read-only R2 inventory and reproduce the shared category 503. Independently compare PR #239 against current main.
- **Browser fixes.** Fix the shared category-read issue, then rerun Books, Movies and Analytics before changing downstream assertions. Run Games and Apps separately. Establish representative cases for themes, editor and scroll before rerunning the full matrix.
- **Cutover.** Inventory → decide recovery or targeted reconciliation → prove media coverage → backup-only to R2 → isolated restore and reviewed receipt → qualify exact deployment SHA → deploy → live UAT.
- **Instagram.** Keep the claim pilot PR separate from CI repairs. Resume its integration and live pilot after R2 cutover verification and qualification of the claim migration target.

## Track A — Scheduled browser qualification

- [x] **A1. Reproduce the first category 503 with the actual fixture runtime role.** Start with the anonymous later-list case at `explorers-earth/e2e/replatform/books.spec.ts:213`. Trace the category request from `tunes/server/routes/explorersPublicProfileRoutes.ts` into `PublicProfileService.category` and `PostgresPublicProfileGateway`. Record the first sanitized failure at that boundary, including SQLSTATE if PostgreSQL rejects the read. Check the projected collection and category rows, data volume, runtime-role policy, and any resolver limits. The route collapses unexpected exceptions into 503, so the HTTP body alone cannot identify the cause.
- [ ] **A2. Patch the proven category-read cause.** Reproduce the same request shape with the existing fixture producer and keep its populated later page in the regression. Require 200 for the eligible public category and continued denial for private content. Rerun the `books`, `movies` and `analytics` selections in `.github/workflows/frontend-e2e-qualification.yml`. Review analytics evidence for event persistence and lost-ack replay, beyond the category becoming visible.
- [ ] **A3. Align the two Games provider states.** In `tunes/scripts/games-browser-fixture.ts` and `explorers-earth/e2e/replatform/games.spec.ts`, exercise manual-only when the fixture supplies no IGDB and exercise unavailable with an explicitly injected failing stub if the browser case needs outage coverage. Reproduce missing publication and anonymous-list failures separately. Keep the negative checks for failed provider results, preserved drafts and absence of browser credential authority.
- [ ] **A4. Revalidate the Apps repair.** Review PR #239 in its own branch against current main, especially `tunes/scripts/apps-browser-fixture.ts`, `tunes/scripts/protected-browser-receipt.ts` and `scripts/replatform-e2e.mjs`. Identify the unexpected nested output and compare it to the receipt allowlist. Retain strict validation and make legitimate evidence complete. Require both a passing browser run and accepted evidence.
- [ ] **A5. Repair the public and editor fixture groups.** Reproduce one Guides detail case from the public themes run, one missing Apps retry control in public scroll, and one missing editor tablist in `explorers-earth/e2e/profile-editor-polish.spec.ts`. Capture route, request result and DOM before editing mocks or expectations. Where the fixture contracts are stale, align test data with current APIs. Where the product regressed, fix the product behavior. Require focused desktop and mobile runs and the relevant cross-browser projects before the full suite.
- [ ] **A6. Prove the repairs.** Dispatch focused lanes against the repair branches with `gh workflow run frontend-e2e-qualification.yml --ref <branch> -f lane=<lane>`. Collect pass evidence on all eight previously failing jobs, then run the entire qualification on the final commit. Verify the regular push workflows remain green. Keep this out of the storage release PR.

## Track B — Production media and recovery

- [ ] **B1. Run a read-only inventory on the pinned production host.** Use the `MEDIA_INVENTORY_QUERY` predicate in `tunes/deployment/platform-backup.mjs`: ready assets, original objects, no object deletion timestamp. Aggregate by `media_assets.purpose` and `media_objects.storage_environment` with total objects, bytes, distinct accounts and count with `storage_version_id IS NOT NULL`. Compare any current count with the 134 at capture time. Privately map matching IDs to `profile_media`, `profile_feed_items`, `collection_media`, recommendation media including book, movie, app and place variants, `guide_section_photos`, and `ops.content_revision_media`. Report counts by attachment kind, including objects without one of those relations. Confirm the old bucket's read access using the existing operator setup. Resolve any ambiguous storage error before categorizing a file as missing.
- [ ] **B2. Choose recovery based on inventory.** If old S3 or another authorized export is readable, copy eligible objects into the private R2 media bucket at their existing keys. Verify bytes and SHA-256 for every object before promotion. Check the non-null version count explicitly because `copyR2Media` currently rejects legacy versioned objects. If there is no recoverable source, present an impact report and a reversible remediation for the verified missing test-media references for owner approval. Preserve accounts, written content and history, and use existing attachment and lifecycle operations where possible. Avoid treating private or historical references as disposable from a count alone.
- [ ] **B3. Capture a complete backup.** Run a backup-only job from the reviewed commit with the attested digest and current Super Admin route after the media check passes. Verify the manifest records `complete: true`, production environment, the real source migration and matching SHA-256 for the downloaded encrypted archive. Clear the commit-specific route approval at the end of the operation.
- [ ] **B4. Rehearse the restore.** Run the existing `platform:restore-drill` against the real R2 archive in disposable PostgreSQL. Use the recovered handoff from an owner-only local path and the archive identity locally. Require verified counts, private schema and role proofs, verified media, quarantine and container cleanup. Publish only the generated sanitized receipt allowed by the existing runbook. Merge that evidence and requalify the resulting exact release commit and digest.
- [ ] **B5. Deploy and run UAT.** Deploy the exact qualified candidate with the fresh backup and required recovery evidence. Verify public and Admin readiness, one existing migrated media object where applicable, and upload, read and remove a new disposable test image. Check both the founder-only Super Admin sign-in and ordinary sign-in. Confirm new backup evidence reaches R2 and record the deployed digest. Keep the claim pilot off until its own rollout proof is ready.

### Read-only summary for B1

Run in the existing production operator session. This returns only aggregate counts. The operator keeps detailed attachment mappings private.

```sql
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;

SELECT
  a.purpose,
  o.storage_environment,
  count(*) AS objects,
  sum(o.byte_size) AS bytes,
  count(DISTINCT a.account_id) AS accounts,
  count(*) FILTER (WHERE o.storage_version_id IS NOT NULL) AS versioned_objects
FROM public.media_objects AS o
JOIN public.media_assets AS a ON a.id = o.media_id
WHERE a.status = 'ready'
  AND o.variant = 'original'
  AND o.deleted_at IS NULL
GROUP BY a.purpose, o.storage_environment
ORDER BY objects DESC, a.purpose, o.storage_environment;

ROLLBACK;
```

## Review cases

- Simulated provider outage and absent provider produce their documented results, with manual editing still available.
- Invalid or private category reads stay denied after fixing the shared public-read path.
- A legitimate nested Apps artifact is accepted through an explicit supported path, while an unexpected artifact still fails evidence collection.
- A media key returning forbidden, missing or wrong bytes stays unverified. A key with a legacy S3 version is handled explicitly before backup.
- A failed or partial archive and a stale receipt still refuse production deployment.
