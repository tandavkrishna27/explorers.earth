# Guide standalone expense rollout

Release the new readers across all Guide and Trip services and frontend bundles before enabling standalone expense writes. Existing strict v2 and v3 readers reject a populated standalone field. Reader-compatible releases must leave `guideStandaloneExpenses` off in canonical app composition and `VITE_PHASE1_GUIDE_STANDALONE_EXPENSES` off in the frontend. The new writers omit the field when there are no standalone expenses.

After verifying the owner, public and share reads and confirming every active reader accepts the new field, enable canonical `guideStandaloneExpenses: true` before exposing the frontend authoring flag. Existing section saves that omit the field preserve stored expenses. When creating or editing standalone expenses with writers disabled, direct Guide and Trip requests are rejected before changing the plan.

For rollback, disable authoring and keep the compatible readers in service. A release with strict old readers can return only after populated standalone fields have been fully reconciled out of stored plans and reread. Restoring old binaries alone cannot reverse the data change.
