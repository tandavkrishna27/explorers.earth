# Explorers.earth · M2.2 access review

**15 December 2026 · Local implementation and automated verification**

The tested commit is `8f27e165ef1c806b2bbc67cd1dafe30181c3cde2` on `codex/phase1-m2-2`, based on [M2.1](phase-1-m2-1-progress.md). The production database and all live accounts are untouched. The six release switches remain off. The new owner command is enabled only in the disposable rehearsal. M2.7 is the first controlled cutover.

## User-visible behavior

| Scenario | Result |
|---|---|
| An owner publishes a list with a hidden recommendation or a linked list | **Keep hidden** is the default. The owner can deliberately change visibility for an eligible connection or remove a connection. The review does not offer to unlink the last active membership of an item. Removing an eligible connection preserves the other list and item. |
| An owner shares a public list under a hidden category or profile | In rehearsal the server reports effective guest visibility. The UI withholds the public link and QR code and directs the owner to the relevant visibility settings. |
| Another tab changes the Guide, cover, membership or access decision | A stale review receives a conflict. Reload the choices before saving again. A failed review never silently falls back to legacy publishing. Only the explicit disabled response selects that path. |
| Someone visits an old link after revocation | The current and former routes, share metadata, reverse links, counts, search and public attachment checks honor current visibility. A second server revalidates the sitemap even with an old ETag. |
| Two authors recommend one book, or the book belongs to several lists | Shared identity gives no access to another author's note or hidden membership. Check the exact collection on each request. |
| A user has a link or an invitation | A current proof permits only the eligible published view. A scoped draft edit requires an accepted, unrevoked editor grant. Issuing invitations and links from the product comes in M2.5. |

## Implementation and independent review

[Migration 0075](../../../tunes/migrations/0075_phase1_policy.sql) adds an operator-controlled mode, a checkpoint per kind and restricted exception records. Ten triggers cover profiles, collections, recommendations, entities, both membership tables, Guide details and sections, Place details and collection media. They execute in the original transaction, covering older clients and sample writes. The runtime receives narrowly scoped functions. It cannot read the private policy, invitation or checkpoint tables directly. The Apps worker owner receives only the public predicate among the new functions. Role provisioning, startup checks, deployment expectations and restore checks were updated together.

The [owner API](../../../tunes/server/routes/phase1Access.ts) returns an uncached review and accepts an explicit audience with a revision and idempotency key. It rechecks the signed-in owner, scope, permissions and versions before returning a receipt. The [resolver](../../../tunes/server/application/phase1/access.ts) evaluates authority against the exact request path. Effective visibility also depends on publication, active status, profile, edition, category, archive, sample and suppression checks. The [owner controls](../../../explorers-earth/src/features/Phase1/CollectionAccess.tsx) distinguish a disabled route from an unavailable or stale decision.

The [backfill](../../../tunes/scripts/phase1-access-backfill.ts) defaults to read-only measurement. Applying requires the attested test process, a matching isolated database name and mirror mode. A test observed a real PostgreSQL lock wait, made a concurrent change, insert and archive, and resumed the interrupted job. The rerun processed zero parents with zero unmatched targets, exceptions or effective path differences. The report compares ordered path checksums. The operator tables retain exception IDs. Detached owner content is counted separately and cannot enter public results on its own.

The independent review identified a mismatch that public-only reconciliation missed. A test reproduced a false clean result on an incorrectly public policy for a hidden draft. Reconciliation now checks every parent even on a completed checkpoint, quarantines mismatches and clears repaired findings. Other corrections cover explicit legacy writes that look like no-ops, Guide and cover changes during review, title overrides, hidden categories, and a final check on linked Products in a Places response.

## Verification

| Check | Observed result |
|---|---|
| Frontend | 5,642 unit tests across 540 files, plus 16 integration tests across 3 files, passed. The first full run caught six old tests missing the disabled-route response. The repaired fixtures retain the publication and QR assertions. |
| Server | 7,176 tests passed across 352 files on Windows, 29 skipped. The release subset on Linux passed 562 across 15 files including the two OS-specific suites omitted on Windows. Counts overlap. |
| PostgreSQL 15 | 659 passed across 46 files on the committed checkout. Coverage includes the upgrade, role and restore checks, command replay, concurrent writes, search, legacy edits, lifecycle, media eligibility, and cross-server revocation. |
| Build | API and frontend builds from a temporary archive of the tested commit passed, including frontend TypeScript and the production transport check. Scoped server TypeScript passed. The frontend still warns about large chunks. |
| Browser | A01, A02, A03 and G01 passed all 19 variants. M0 passed 18 of 19. Only UAT-006 failed on the deferred operator, jurisdiction, contact and URL placeholders. The legal assertions remain enabled. |

The [A03 Chromium test](../../../explorers-earth/e2e/phase1/journeys-privacy.spec.ts) exercises an Apps list with the real local API, owner, guest and other viewer. It covers keeping, publishing and removing connections, preserving the other membership and revocation after reload. An initial browser run timed out on the refreshed draft label. The test now waits for persisted API state and the updated owner view before reloading. Two working-copy runs and the committed run passed. The fixture uses synthetic identities and local sessions. Manual UAT, physical devices and real Google callbacks still need staging.

Local browser receipts are in `.artifacts/phase1/<run ID>.json`. Each records the tested code revision and successful cleanup.

| Case | Run ID | Outcome |
|---|---|---|
| A01 | `64b24fe1c122ff0416494816b7f94eb3` | 3/3 |
| A02 | `62149fc6b103d4458d7f1db672030cf3` | 3/3 |
| A03 | `54d8a421cd3c9fd6f1ab53170d6bd757` | 1/1 |
| G01 | `e399955101cc682385bb381ea8d4a9b4` | 12/12 |
| M0 | `06664b1468da296c4022e940a599beee` | 18/19 |

### Isolated release rehearsal

The [local rehearsal log](../../../.tmp/m2-075-check/e15dd54cc876e3/results.txt) has SHA-256 `0ed5ee144fb55b100625753a532033dcfa527953ac9285586c5177e59870643c`. The PostgreSQL 15.19 upgrade fixture contained 20,000 users, 10,000 owners, 10,000 claims, 2,000 app paths, 8,000 targets and 6,000 policies including 1,000 restricted ones. A conflicting lock caused a timeout after 5.17 seconds. The migration rolled back to 74 journal entries with no new state or attestation. Retry took 541 ms. All 19 populated tables matched. The gate rejected invalid worker grants and a disabled Guide trigger. Fresh startup, provisioning twice, readiness and cleanup passed. Local timings only describe this fixture.

## Remaining work

1. **M2.3** covers the remaining media lifecycle, including authorization between upload and attachment, access changes during storage operations, and conditional byte responses. Repeat A03 with the remaining dependent checks in G02, G03 and G05 when available.
2. M2.4–M2.7 cover delivery, invitation and link issuance, claims, deletion and the first controlled cutover. Confirm backup and restore, drain stale edge caches, measure production-scale read performance and verify compatible rollback before enabling the new controls. Future attendance and commitments require their own change protections.
3. The broad Tunes check still reports 137 legacy client diagnostics at the same file locations and codes as M2.1. Localization still flags 46 incomplete files. The production dependency install reports five high-severity findings for separate triage. No dependency lockfile changed.
4. Keep UAT-006 open until the owner supplies approved policy text. The [manual acceptance tracker](phase-1-coverage.csv) remains separate from automated results.

### Repeat the focused checks

Use Node 24.22.1, the local Chromium installation and isolated Docker PostgreSQL 15. Run the browser fixtures serially.

```powershell
npm.cmd --prefix tunes run test:phase1:sql -- server/test/phase1/access.integration.test.ts server/test/phase1/accessPublic.integration.test.ts server/test/phase1/schema.integration.test.ts
npm.cmd --prefix explorers-earth run test:unit -- src/features/Phase1/__tests__/access.test.tsx
npm.cmd --prefix tunes run test:phase1:e2e -- --case A03
npm.cmd --prefix tunes run test:phase1:e2e -- --stage M1
npm.cmd --prefix tunes run test:phase1:e2e -- --stage M0
```
