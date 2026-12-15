# Explorers.earth · M0 regression report

**15 December 2026 · Local engineering candidate · Release blocked**

The M0 branch repairs existing user journeys and adds reproducible checks. No production data, deployed app, migration or provider settings changed. No M1 features are enabled. The original working directory remains separate.

## What ran

| Reference | Evidence |
|---|---|
| Base | `24d3b2c806867bd20dc4349dad12743f009c9fbe` matched both main remotes at the start. The original local checkout was on a different branch. |
| Tested source | `codex/phase1-m0` at `60c54eb4ae1eb92912e745cce846d137c779b1e3`. Product code is unchanged since `770f9cdd`. Later commits tighten the browser harness. |
| Automated journeys | Chromium run `0e71b5e63f8455d51aa826ce173690ac` on Node 24.22.1. All 19 variants ran once with no retries or skips. **18 passed** across 15 IDs. Only UAT-006 failed. The runner returned failure and verified cleanup. |
| Evidence storage | Local ignored `.artifacts/phase1/<run ID>.json` holds expected and observed variants, commit, image, outcome and cleanup. Console logs are local under `.tmp/`. No browser sessions or sensitive Playwright traces are attached. |
| Release comparison | Local `.tmp/evidence/<commit>/baseline.json`. Base SHA-256 `2bfe5ff57542d4886b2c9a5a7e00ac3e877f14467b984e18a4c890a535550f57`. Candidate SHA-256 `4df0d3a9353d753319e439f85c06311dcddf525895ca1343d45fde91fbd90aed`. Both manifests describe preflight checks. Their “Not run” rows refer to deployed verification. |

## Results by original finding

“Pass” covers the local scenario in the middle column. The last column identifies follow-up evidence or a limitation. The [browser inventory](../../../explorers-earth/e2e/phase1/inventory.json) expands [16 original findings](phase-1-coverage.csv) into 19 variants. UAT-008 covers three editors and UAT-017 covers two categories. The wider [106-case acceptance checklist](../../product/phase-1-acceptance.html) remains separate.

| Finding | What was checked | Local result and remaining work |
|---|---|---|
| UAT-008 · P0 | Apps, Products and People restore formatted My Thoughts. A slow or failed read blocks saving. Retry, unrelated edits, reload and deliberate clearing are compared with API and database values. | Pass ×3. The original editors could treat stored structured notes as empty strings. Legacy formatting and malformed input have additional component coverage. |
| UAT-001 · P0 | Guide pins follow the stored stop order. Zero longitude, Day 2, pin selection, reload, provider failure, list fallback, retry and a public Places control are exercised. | Pass with a local Maps adapter. Real provider tiles, credentials, approved origin and physical mobile and desktop checks remain open. |
| UAT-002 | Sequential Movie edits, Place and Guide links, a lost response after write, same-key retry and a real second-tab conflict. | Pass. A conflicting draft survives while the latest record opens separately. Broader durable command replay remains M1. |
| UAT-007 | Manage restores name, description and URL after reload and a description-only edit across Places, Movies, Games, Apps, Products, People, Books and Guides. | Pass. Component tests also cover delayed loading and draft retention. |
| UAT-009 | Save a manual Place and a provider-suggested Place. Lose the second response after commit, then retry with the same key and check the returned ID and record count. | Pass with a provider fixture. The current editor saves an independent Place. Live provider identity and catalog matching are separate checks. |
| UAT-010 | Reject latitude 91, longitude 181 and a bad website. Focus the invalid field and preserve the saved record. Correct the input and save zero latitude. | Pass. Pair parsing, order and precision have separate tests. |
| UAT-017 | Communication in Apps and Audio in Products retain the exact curated IDs during delayed category loading, unrelated edits and reload. | Pass ×2. Public filtering is disabled on the base. Recheck on a build with that capability. |
| UAT-013 | The Nairobi list keeps `nairobi-kenya` on Map, List, reload, selected item, browser Back and the legacy map route. | Pass with a fixture. Recheck the historical shared URLs against an identified deployed build. |
| UAT-004 | Hub and editor agree on zero, note-only, one and two mapped stops. | Pass. Require a mapped stop to publish an itinerary Guide in M5. |
| UAT-014 | Open the exact source recommendation, return to Day 2 via browser and app, delete the source and confirm neutral handling. | Pass for a Place. Unit coverage includes category routes. Repeat shared memberships, permissions, all categories and Trip copies in M5. |
| UAT-005 | A recommendation title overrides the venue name in the picker, Day 2, reload and stored snapshot. | Pass. Repeat on an independent Trip copy in M5. |
| UAT-003 | Check heading, long item and Edit menu contrast in both themes at 390 and 1360 pixels across Products, Movies, Books and Games. | Pass at the 4.5 to 1 threshold. Enlarged text and device review remain open. |
| UAT-015 | Navigate all five sidebar destinations. Verify names, expanded state, current page and keyboard order. | Pass. Human screen-reader review remains open. |
| UAT-018 | Trap Tab and Shift+Tab inside New list, focus the first invalid field, dismiss and return to the trigger. | Pass. Repeat on the device and assistive technology matrix. |
| UAT-006 | Guide Share renders its QR code and caption. Reload Privacy, Terms and Cookies as a guest and detect remaining placeholders. | **Blocked.** The QR check passed. All three English pages still have placeholders. Keep the failing assertion active. The owner will provide approved wording at the end, then repeat in all supported languages. |
| UAT-016 | Escape dismisses the current account, visibility, Guide day and category menus and returns focus. | Pass. Include nested dialogs in human keyboard review. |

## Checks and limits

- The baseline frontend run found four failures in coordinate parsing and an environment-dependent English date assertion. The broad rerun passed 5,571 tests in 537 files. The integration script collected 16 tests in three files, all passing. Frontend and API builds passed during repair. The final isolated browser sources and runner passed separate TypeScript checks.
- PostgreSQL 15 passed 60 integration tests for existing writes and Guides on `60c54eb4` with verified cleanup (`.tmp/m0-sql-verified.log`). A separate migration exercise passed 26 tests. M0 adds no migrations. The expected journal head in source is `0071_explorers_samples`.
- The baseline manifest tests passed 2/2. Runner and Docker composition checks passed 37/37. The Docker file inventory check passed. Independent review caught missing build inputs, marker content replacement, fixture evidence and volume cleanup issues. These were corrected.
- The first full Chromium run on `770f9cdd` passed the Guide return assertions but logged two collection read errors. The test now waits for the Guide list picker after returning. A browser-only pending request counter then timed out after navigating the map route in `31be06a7`. The final fixture waits for actual HTTP responses, handles disconnected clients and fails on server errors. Both journeys passed in the final run. No API 5xx events appeared in `.tmp/m0-pw-M0-release-check.log`. The final JSON result has SHA-256 `0304c83b28ebbabb627af4c4f751f62730dd4d4a9fa1050ed7aef925e98f2dec`.
- The broad backend baseline had 7,125 passed, 41 failed and 98 skipped. The three affected files passed targeted reruns with shell and setup adjustments, including 50/50 production environment tests on Linux for file modes and symlinks. A single green full backend run remains outstanding.
- The repository-wide `tunes` type check still reported 137 diagnostics in the untouched legacy `client/` tree. The translation check still reports missing and stale keys. New Place and conflict messages have English, German, Spanish, French and Hindi strings. Other locales require translation review and currently rely on fallback.
- This was an isolated Chromium run with real application routes, synthetic accounts, Better Auth sessions and a separate database per variant. External Maps and Places calls were simulated. No production Google login, external mail, field performance, real devices, manual UAT sign-off or deployed acceptance is claimed. Reproduction runs were incremental. There was no complete pre-repair browser sweep on an immutable original release.

## Before release

1. Establish the actual deployed web SHA, API digest and SHA, release tag, journal, schema fingerprint, proxy, flags, fixture revision, clock, locale and responsible reviewer. Have a second reader verify the evidence. The last observed deployment record `7554435156` reported an error. The actual serving version is unknown. Previous scheduled frontend and backend runs `49375152227` and `49354227206` had failures and need fresh qualification.
2. Run the nine current URLs and eight possible aliases on an authorized build. Only hashes were inventoried. Check existing handles, redirects and holds before reserving `explore`. The base validator accepts that name. No existing profile was renamed.
3. Verify Maps on a permitted origin, collect redacted evidence and repeat the keyboard, screen-reader, locale, responsive and physical device checks in the acceptance plan. Resolve the policy wording last per the owner's decision. The new CI job should remain red while a required assertion fails.
4. M1 can begin locally with the migration and role envelope on the disposable stack. Keep release decisions separate from this work. Retain the later schedule requirements for named organizer zones, optional browser-local display on public profiles, and explicit start times before enabling new participation. No time-zone behavior changed in M0.

## Reproduce locally

Use the pinned Node version, installed locked dependencies, local Docker with PostgreSQL 15 and Playwright Chromium. Run from the repository root with no ambient database or remote Docker configuration. Run the SQL and browser jobs separately.

```powershell
node --test scripts/phase1/baseline.test.cjs
node scripts/generate-music-fixture-dockerignore.mjs --check
npm.cmd --prefix tunes test -- server/test/phase1-runner.test.ts server/test/contracts/music-compose-safety.test.ts
npm.cmd --prefix explorers-earth run test:unit -- --maxWorkers=4
npm.cmd --prefix explorers-earth run test:integration
npm.cmd --prefix tunes run test:phase1:sql -- server/test/phase1-existing-writes.integration.test.ts server/test/explorers/guides.integration.test.ts
npm.cmd --prefix tunes run test:phase1:e2e -- --stage M0
```

Use `--case UAT-006` in place of `--stage M0` to retest the policy pages. The [workflow](../../../.github/workflows/phase1.yml) preserves the redacted result even when the command fails.
