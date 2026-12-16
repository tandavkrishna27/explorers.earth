# M3.4 · Recommend an Experience

Local review, 16 December 2026. Migration 0084 is prepared for the existing release path. No deployment or live data changes.

## Delivered behind the Phase 1 gate

- Recommended by me supports selecting a catalog target or contributing a missing title and family with an optional plan. Pick an owned private Experiences list by ID or create one. A Places list with the same name cannot be substituted.
- The tip, contextual place, self-guided hint, HTTPS link and provider suggestion belong to the recommendation. A suggestion grants no hosting or management rights. Photos upload first, then authorized media references attach in the save transaction.
- One transaction covers the missing activity, list, membership, recommendation, subject, context and command receipt. A lost response locks edits until retry with the same payload and key. The draft is in memory only. A confirmed conflict keeps inputs editable and offers list refresh.
- Owner reads suppress withdrawn catalog titles. Account retirement scrubs private, unreviewed contributions and their search terms, steps and packing entries without removing shared catalog records.

## Verification

- Chromium E01 and E02 passed individually with disposable PostgreSQL. E01 simulates losing the response after commit and checks the retry leaves one entry. E02 checks aliases and an unassigned provider suggestion. These cover the recommendation subset.
- UI suites passed 86 tests and the application type check passed. PostgreSQL suites passed 48 tests. Lifecycle and recommendation passed again after the final search cleanup.
- Windows-compatible backend run had 7,202 passes, 29 skips and one stale tracked-file manifest failure. Regenerated the Docker manifests after staging the new source files. All 167 focused build, migration, route and policy checks passed on rerun. The full suite was not repeated. Two Linux deployment suites were excluded.
- Full tunes type check reports 137 diagnostics confined to the legacy client. Plan consistency check passed.

## Remaining acceptance

Public Experience publishing remains gated by existing policy. Verify public attribution and private omission when enabled. Repeat operator, date and run checks with real hosting and participation rows in M4.6. Manual UAT and live rollout remain separate. M3.5 covers item connections and dishes.
