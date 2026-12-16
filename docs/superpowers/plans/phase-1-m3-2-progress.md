# M3.2 · Recommendation identity and replacement

Local implementation checkpoint on 0939bfe8. Production rollout remains on hold. No server changes or live data operations.

## Decisions and review

- 0082 defaults to off. In enforced mode, one active list can contain one endorsement for an exact target. Different lists and authors retain their own notes. A repeated create returns the existing entry. Identical manual titles do not establish identity.
- Correcting a target mints a new recommendation with explicit confirmation and revision checks. The transaction replaces selected memberships and preserves other paths. Existing tips, saves and disclosures must never silently follow a different target. The old retarget endpoint conflicts after enforcement.
- The Place editor saves shared field edits before sending the selected-list replacement. These are two requests. If the second fails the first can persist. Recheck recovery and partial-success messaging before rollout.
- Independent review covered revision conflicts, Place context, policy prerequisites and two protected Movies fixtures. The fixture change follows the new replacement callback and retains media assertions. Final detach in Games deliberately preserves owner content. A missing path for other active categories remains quarantined. Unfiled games have no live endorsement or public path.
- List archive and restore remain supported. No new individual item restore interface.

## Local evidence and limits

- Windows suite passed 7,201 tests with 29 skipped before the final Games adjustment. Linux deployment checks remain outstanding. Two overlapping PostgreSQL runs passed 136 and 135 checks. The final Games regression failed before the fix and all 57 PostgreSQL checks across subjects, Games and schema passed afterward. Contract checks passed 174. The full TypeScript check still reports tunes/client errors.
- Chromium R01–R03 passed individually for Movies. These cover edit/order/archive/restore, repeated and manual items and independent authors. Other categories still need full browser acceptance.
- M0 passed 17 of 19 on the first run. UAT-010 passed separately after exercising cancellation and acceptance of the Place confirmation. UAT-006 awaits approved legal text.
- Movies passed 20 of 24 desktop/mobile cases including both replacement cases. New List and Top Picks checks still disagree with current controls and save behavior on both sizes. Preserve those checks until the intended UI is reconciled. The separate legacy harness passed 220 of 236 with outstanding Books/Profile expectations, runtime evidence and browser setup issues.

## Before enabling

1. Verify recovery and rehearse on disposable data. Apply 0082 with enforcement off and reprovision the runtime role. Verify previous policy migration and role permissions.
2. Enable policy enforcement and subject mirroring in rehearsal. Run backfillSubjects from null through the final page under owner privileges. Reconcile each quarantine case without picking winners automatically. Repeat from null.
3. Pause writes for final comparison. Compare per-list counts, subject identity, media, order and access for owners, strangers and exact public/private paths. Verify zero outstanding exceptions. Exercise concurrent duplicate requests and stale replacements.
4. Enforce only in rehearsal until all differences are explained and release checks pass. If parity fails, stop rollout, preserve evidence and reconcile before repeating from null. Changing mode cannot undo a replacement already committed.
