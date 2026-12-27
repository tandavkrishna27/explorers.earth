# Guide and Trip modal parity implementation plan

> Execute in the isolated Guide and Trip modal worktree. Verify each slice against the approved demo and the live local candidate.

**Goal** Make authoring and consequential actions open, close and save as demonstrated in the Guide and Trip demo on desktop and phone layouts.

**Reference** `docs/product/ux/guide-editor-demo` and `docs/product/guide-editor-review.md`, checked against the 51-action audit at `ae2cbbd4`.

1. **Shared editing dialog.** In `TripWorkspacePresentation.tsx`, use centered responsive panels, a persistent labelled close button, a dismissible backdrop, shared dark/light field colors, keyboard dismissal and focus restoration. Verify dirty dismissal by each path, scrollable content, mobile placement and that a pending revisioned save cannot be submitted twice.
2. **Itinerary actions.** Move Guide rename, existing Place/Note/Experience editing and Trip day editing into the shared dialog. Confirm Guide day deletion before the revisioned command and retain protected last-stop behavior. Keep Guide Add to Day, date changes, day moves and stable references. Verify cancellation, no unexpected writes, saved changes and focus.
3. **Practical sections.** Open Stay, Transport, Budget and Tips editors from their day or estimate summaries on both workspaces. Prepopulate an existing transport leg. Retain visit bindings, currency rules, scoped visibility and private Trip budgets. Verify add/edit, cancel and failed-save behavior.
4. **Details and cover.** Restore search and removable chips for Guide categories, months and tags, preserving ordered locations. Stage a Guide cover file or default selection before committing, like the demo and Trip Cover. Verify preview, cancel and authorized save. Retain existing server contracts for prototype-only fields.
5. **Sharing and lifecycle.** Move supported Guide and Trip audience and lifecycle confirmations into a dialog, preserving permissions, disclosure, idempotency and typed deletion safeguards. Verify audience confirmation and quiet cancel with existing role tests.
6. **Public Guide map.** Open the full-screen map from Map View directly. Retain the selected day and visit while opening or closing Place Details and return focus to Map View when closing the map.
7. **Acceptance.** Run focused client checks and typecheck, rerun the registered Guide/Trip browser suites and the 51-action comparison at 1440 px and 390 px, plus the key dismissal flows in WebKit touch emulation. Capture evidence and open a fresh local organizer preview of the exact candidate.

Use owned local fixtures. Keep all production data, external delivery, deployment and shared branches outside this change. Treat native hardware, live provider flows and fixture-specific product fields separately in the acceptance report.
