# M4.1 · Private Host drafts

Local implementation on 3ce04688. Migration 0087 is included in the deployment contract. The Host route defaults to disabled. No production database was changed. The rehearsal uses access, catalog, recommendation and hosting options with the corresponding client flags.

## Review

- Start blank or select an approved reusable activity. Resume saved work through Hosted by me. A claimed, assigned original can be managed by its owner. Recommending never grants that right.
- Details and Plan save together with revision checks. The editor keeps incomplete changes in memory until Save draft. Dates, Access and Preview remain disabled. Publishing, participation and bookings are outside this slice.
- Five organizers produced five private targets from one trek. Catalog refresh did not overwrite the saved plan. Tests covered independent student recommendations, owner checks, hidden pending and revoked credits and terminal deletion.
- Review found stale packing references, incomplete original file checks and missing localization hooks. The first two failed in regression tests before correction. Reopening now removes inaccessible links while preserving labels. Product links require the selected list membership. Linked Places must belong to a live owner list. Both photo attachment and retrieval check the original object.
- English defaults and translation keys are in place. Resource translation and visual review for the other 46 locales remain open before release.

## Local evidence

- Frontend suite passed 5,706 tests in 548 files. App TypeScript passed. The tunes project still reported 137 diagnostics under its legacy client and none in server or shared files.
- Windows backend first pass had 7,229 passes and 29 skips. The repeat had one unrelated 15-second identity reconciliation timeout. Its isolated repeat passed 52 with one skipped at unchanged timeout. Two Linux deployment suites excluded on Windows.
- Disposable PostgreSQL ran 81 tests across seven files. The final offering suite passed all nine including two additional checks for permissions, purge and linked items.
- Chromium E01–E06 passed eight variants after fixing the E05 selector. Coverage includes recommendation recovery, provider suggestions, shared defaults, resume, reordered stops and photos, linked packing, geography and cover fallbacks. Date-specific E05 logistics await M4.2. These checks do not replace manual UAT.
- Plan checker passed. No deployment, public publishing or production UAT.

Next up is M4.2 for dates, time zones, sessions and private logistics.
