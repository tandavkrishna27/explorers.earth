# M3.5 · Connections and dishes

Local implementation reviewed 16 December 2026. Base 526ed557, implementation 317b5ef4, compatibility patch 7609d530. No production actions.

## Behavior

- Add Place supports several dishes and optional connections in the same form. New links, references and dishes stay local until the parent save. Existing saved connections have their own unlink action. Removing a connection leaves the destination intact.
- The shared editor supports searching lists and individual tips, adding a neutral reference and cancelling pending selections. An independent endorsement requires the normal recommendation flow. Dishes remain attached to the Place recommendation. Saving highlights belongs to M3.6.
- Authored destinations retain the author and selected collection. A removed membership cannot revive on another path or after re-adding it. Reads expand only one hop. List pairs use the existing same-owner limit of 100. Multiple authors can independently recommend the same subject, but connecting a recommendation to itself or that same subject is rejected.
- Migration 0085 adds connected_items and place_menu_items. The parent command handles transaction rollback. Existing connection changes use command receipts. Runtime permissions and migration inventories were updated. The read-only subject_entities view maps to content_targets for physical restore inventory.
- Activation requires subject and access enforcement, the server connections option with accessRehearsal, and VITE_PHASE1_CONNECTIONS for the editor. The Experience catalog and Recommend keep their existing switches. Leave these off in production pending release review.

## Review and verification

- Independent review caught a gap at the 100-list limit, missing author and list labels, and incomplete integration coverage. Re-review confirmed the fixes. Regression cases cover revoking a public tip, removing an exact path, a failed parent command after a neutral reference insert, and rejection of stray database grants.
- 5,693 frontend tests passed. App type check passed. The tunes project still reports 137 diagnostics in its separate legacy client. No server or shared diagnostics.
- 51 checks passed across four isolated PostgreSQL suites. Chromium R01–R05 and E01 passed individually. R04 uses Add Place, inline creation, cancellation, two dishes, Product list search and unlinking. R05 exercises API permissions for owner, other and guest, opens Manage, follows two connected preview cards through a cycle and closes the preview.
- The Windows backend rerun passed 7,214 tests with 29 skipped and two failures. The route inventory was regenerated after the switch change. That check and a reconciliation timeout passed in a lower-concurrency follow-up with 278 passing and one skipped. Two Linux deployment suites were excluded.
- Stage M3 still requires R06–R08, G03 and G07. The stage guard was kept intact. Manual UAT and load testing remain outstanding.

- The final review found that the existing list editor cannot read an Experiences list card. The server rejects list pairs outside the existing list contract in either direction. List search hides incompatible Experiences lists while retaining individual Experience recommendations. Item-to-list connections are unaffected. After the patch, 9 editor tests, the expanded database integration case, Chromium R05 and 226 backend checks passed. The full suites preceded that final patch.

## Rollout limits

Automatic approval review rejected public classification for the new connection reads because of potential exposure of restricted metadata. The implemented HTTP routes require the source owner. Public visibility is tested at the projection layer only. Revisit visitor presentation with explicit authorization before enabling any public routes. Search returns up to 25 matches and reads check permissions per edge. Measure large lists and popular destinations before rollout.

Independent re-review confirmed the compatibility fix. If an earlier build ran elsewhere, check for existing mixed list pairs before enabling. This checkout only used disposable databases.
