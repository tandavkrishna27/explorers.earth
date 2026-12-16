# M3.3 · Experience catalog and provider lookup

Local preview checkpoint based on 0b5a5d36. No deployment or live data operations.

## Behavior and scope

- Recommend can find reviewed shared activities and original programs. Host gets reusable shared activities only. Selection carries a stable target and observed revision. Revalidation locks the catalog records in the caller's transaction. A missing title carries forward on Create new.
- Search returns 20 results per page and matches aliases. Ambiguous names remain separate. Provider search includes public profiles and reviewed venue matches. The Person resolver requires reviewed evidence and respects revocation. Suggestions are local drafts and confer no rights.
- Migration 0083 adds eight artwork families and no activity records. Sample content lives in disposable test databases. An approved program cover, reviewed artwork, eligible family image and generic compass form the fallback order.
- The private rehearsal uses the experienceCatalog and accessRehearsal server options plus VITE_PHASE1_CATALOG on the web client. These controls default off. Normal sessions cannot create, publish or book Experiences through the preview.

## Review decisions

- Ruling: Keep a reviewed title on catalog details — mutable entity metadata must not change approved results — editors must explicitly refresh an approved title.
- Ruling: Keep provider suggestions local until the recommendation transaction — a search must not establish identity or ownership — leaving the preview discards the suggestion.
- Ruling: Use explicit family artwork eligibility — an unsupported or unlicensed asset must not reappear on fallback — the compass may appear more often.

Independent review also caught cleanup and media integrity issues. The purge now removes experience media before storage cleanup. Active covers bind to the assigned provider, checksum and canonical storage key. Scoped delivery rechecks authorization after storage reads. A test revokes permission during the read.

## Evidence

- Disposable PostgreSQL passed 71 migration, schema and constraint checks during development. After cleanup changes 48 checks passed across catalog, schema and publisher retirement. The final catalog rerun passed three tests including media revocation. Runs overlap.
- Eight frontend tests passed. Chromium E02, E03 and E06 exercise the catalog portions only. The first browser runs exposed a missing fixture flag and invalid SVG attributes. All 15 corrected SVGs parse and the family fallback renders in Chromium.
- Windows suite passed 7,198 tests with 29 skipped and three failures. Corrected the restore table inventory and used Git Bash in place of unavailable WSL Bash. All 96 checks in the affected contract and deployment rerun passed. Two Linux deployment suites were excluded on Windows.
- The web app type check passed. The tunes type check still reports 137 errors under its legacy client. No server or shared diagnostics appeared.

## Remaining milestones

M3.4 connects selection and provider suggestions to a saved recommendation. The public People and Places displays still need the reviewed associations wired into their projections. M4 owns hosting, dates and enrollment. The browser case IDs retain their M4 acceptance scope. These preview checks do not complete end-to-end acceptance for those workflows. Rehearse upgrade, restore and rollback on disposable data before any live rollout.
