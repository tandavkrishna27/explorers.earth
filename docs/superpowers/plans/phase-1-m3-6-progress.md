# M3.6 · Private Saved and independent copies

Local review on 16 December 2026 against ddcbc958. No deployment or live database work.

## Delivered

- Saved is at /recommendations/saved. Google sign-in returns to an explicit confirmation for the selected item, tip, list or dish. One private bookmark can retain several authors and exact list paths. Removing a direct tip leaves independently selected list tips intact. Removing the full bookmark and its private note requires confirmation.
- Saved lists and Guides stay linked. A publisher can make an independent private list draft with its own order and notes. References retain source credit while authorized. Losing access redacts protected entries and keeps personal notes. No source text or media is copied into a new endorsement.
- Migration 0086 adds six tables and guards shared positions. The API requires accessRehearsal and saved. The frontend requires VITE_PHASE1_SAVED. Leave disabled outside the test fixture. Disable writes first if reverting and retain data for reconciliation.

## Verification

- Independent review and follow-up checked list ordering, direct tip removal, author title overrides and draft retention after window focus. Two database regressions reproduced before the fixes.
- All 10 Chromium M3 journeys passed in run f46dd9a5b05b49b754b8eeca907f5d04. Expanded R08 then passed separately with source reorder, removal, private list redaction and retained notes. Three A01 scenarios, A03, E01 and three UAT-008 scenarios passed. R06 covers a fresh viewer, return from simulated Google authentication and denial after sign-out across two browser contexts.
- 61 PostgreSQL checks passed across schema, Saved, copies and connections on disposable databases. Cleanup confirmed.
- 5,702 frontend tests passed before the final copy editor link. Eight focused Saved tests and the app type check passed afterward. Windows backend passed 7,222 with 29 skipped. Two Linux deployment suites were excluded. The tunes type check still has 137 diagnostics confined to the legacy client.
- The plan checker passed. The pre-existing untracked design schema was aligned locally with exact source paths. Its separate replay dependency was unavailable. The tracked migration and integration tests are the executable evidence.

## Remaining work before rollout

- Public dish presentation still depends on the M3.5 public access decision. Automatic approval review previously rejected exposing the connection reads due to restricted metadata risk. R07 uses the owner editor for dish selection. Public visitors can save the restaurant tip.
- Add my recommendation opens a fresh category form for seven categories. It does not preselect a copied subject. Experiences use their own recommendation flow. Structured Guide conversion belongs to M5.
- Saved currently rechecks visibility per source. Measure large libraries and batch or paginate before rollout. Manual UAT, production recovery checks and Linux deployment validation remain separate.
