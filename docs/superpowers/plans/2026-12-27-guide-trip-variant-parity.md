# Guide and Trip variant parity implementation plan

> Execute and verify in the existing isolated Guide and Trip worktree. Record evidence on the exact tested candidate.

**Goal** Resolve the reproduced responsive, modal, authoring and reader issues in the variant UAT.

**Spec** The completed variant UAT and the approved demo in `docs/product/ux/guide-editor-demo`.

1. **Organizer listing and dialog focus.** Use theme tokens for listing controls. Give Guide titles a full row so the state badge, publish switch and menu cannot compress the title. Preserve both listing routes and pinned cards. Use the shared dialog focus behavior for Attach a list and prove cancel returns to its opener.
2. **Theme editor and reader.** Open the centered item editor from the first item. Keep focus and failed-write recovery. Remove day numbering in the public Theme Journey and map in both app and demo. Keep the existing labels for City, Experience and itineraries and retain pagination, Places and URL continuity.
3. **Trip creation.** Keep dates optional. Once a date is chosen, let the organizer set local departure time and group departure area. Validate DST and local offset using the existing resolver, persist in the same creation transaction, and check blank, Guide and Saved sources.
4. **Practical fields.** Keep saved Guide related-post HTTPS URLs in the owner editor. Place the Guide estimate consent with the other section controls. Add separately authored day tips, Stay checkout if the stored reference can survive moves/copies, and a guest-facing Trip estimated extra-cost note. Apply existing access and section projection rules. Never project the organizer's budget to guests.
5. **Place time.** Allow an existing itinerary visit's time to be edited in the Place dialog in one revisioned save. Retain the direct time chip and keep Theme untimed.
6. **Acceptance.** Run focused client/SQL tests, the existing M5 browser suite and the affected variant probes. Capture 360/390 px, 768 px and desktop evidence. Keep physical devices and live providers separate from the fixture results. Reopen a local fixture preview once verified.

Own fixtures only. No production changes, external delivery, deploy, push or merge.
