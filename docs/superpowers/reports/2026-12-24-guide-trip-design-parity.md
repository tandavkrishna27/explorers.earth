# Guide and Trip workspace design review

The local work is on `codex/guide-trip-design-parity`, based on the qualified Guide and Trip implementation. The original preview at `92c25582` is still available. The revised preview uses its own organizer, seed data, browser origins and disposable PostgreSQL database.

## Workspace changes

- The Trip workspace uses a photo-backed cover with the title, date range, destinations and credited hosts. Cover, details, and the current audience control sit together. The existing Explorer navigation and dashboard theme frame the workspace.
- The Trip tab opens on five read-only summary cards. Trip summary, Departure, Meeting details, What to expect, and Participation have focused editors. Each uses the existing revisioned Trip command and permission checks. Meeting instructions and coordinates remain organizer or audience-scoped. Trip budget stays in Plan.
- Guests starts with the authorized roster and its guest invitation actions. Participation settings remain reachable there and from the Trip tab. Manage has a visible heading and the existing guarded lifecycle actions. Share shows the current audience, the exact public URL and a downloadable QR code generated from that same URL.
- The Guide editor uses the shared photo cover structure with its stored cover, route, description, and existing owner actions.

## Visual and functional evidence

- The comparison uses the reviewed `hyderabad-bali-review` demo and seeded real desktop and phone routes. Screenshots include the previous workspace at `92c25582`, the revised workspace, the Guide editor, Share, Guests, Manage, and both public readers. The demo and the real app have different sample data. The real Trip card grid had equal viewport and document widths at 1440 px and 390 px.
- Browser fixture receipts on the functional candidate `9efd6398` passed T06 `ec4d1937bf80211f0889590a81656cb5`, T08 `71609d00460cef472a92b3ad19a64a19`, and both T09 variants `49ef4d13ba5fae17da4b337b797bc885`. All four used real disposable PostgreSQL and cleaned up. They cover independent copies and destinations, departure and sharing, scoped overview/meeting/expectations edits, guest roster, and archive/restore.
- The appearance-only follow-up `9522df8a` was checked against the same running seed. A fresh browser capture verified light input text on a dark field surface in both the Meeting and Destinations editors at desktop and phone widths. The combined 53 focused client tests and app TypeScript passed.

## Remaining visual gaps

- **Guide editor.** Plan still has its persistent My Lists and Map sidebar, global day controls, and a secondary mobile sheet. The demo uses a full-width timeline with add actions on each day card. The Details and Manage forms still divide Guide metadata. The owner status pill still relies on the legacy Guide visibility value and needs the authoritative access projection for Link-only and Invited states.
- **Public readers.** Guide and Trip still use different cover layouts. The demo positions credited hosts and eligible actions over a shared cover and includes a compact map preview and a Details tab. The Guide phone cover still scrolls duplicated destination text, and the Trip overview initially expands only the first day. Existing projected data supports much of this layout work. More Trip stop imagery would require authorized media projection.
- **Trip team and attendance.** The demo illustrates separate Team and check-in controls. The real workspace has scoped editor invitations and participation history. Co-host authoring and Trip check-in records still need their own contracts.
