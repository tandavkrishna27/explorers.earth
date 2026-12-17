# Super Admin Inbox Workspace Implementation Plan

**Goal** — Give founders one requester chat with a details panel for tickets and staff notes.

**Architecture** — The first slice composes the existing founder timeline, standalone chat and ticket commands in one screen. Durable account notes and founder-created tickets extend the private Support authority in separate database slices. The requester API continues filtering to the verified audience.

**Spec** — [Founder walkthrough feedback](2026-12-16-super-admin-flow-uat.md#founder-walkthrough-feedback--17-december)

## 1. Inbox layout

- [ ] In `Thread.tsx` and `ConversationPreview.tsx`, open the bounded merged conversation on eligible ticket routes. Show the selected ticket on the right and retain a ticket-scoped fallback when the merged reader is unavailable.
- [ ] Place open and past ticket links, ticket actions, and existing staff-only notes on the right. Keep the reply composer and ticket cards in the conversation. Activate the selected ticket and focus its actions from a card or the ticket history.
- [ ] Adapt `support.css` to desktop columns and a keyboard-accessible Details disclosure on narrow screens. Preserve exact ticket result and return paths, note privacy, and existing route gates.
- [ ] Update `Inbox.test.tsx` and `reviewSupport.ts` for the new roles and placement. Verify fresh navigation between two linked tickets, the guest fallback, and requester invisibility of staff messages.

## Code review findings

- A ticket account ID can be an issue target. Treat only independently verified current account relationships as authority for an account note.
- The current conversation reader returns up to 25 messages and can reject a conversation with more than 20 retained tickets. Keep the direct-ticket fallback and add a paginated ticket directory before supporting unbounded past tickets.
- Only requester intake creates tickets today. Keep the founder command separate from requester intent and bind it to the verified requester from the selected conversation in the database.
- New storage needs a migration marker, least-privilege route and function inventory, retention and account erasure, encrypted-value recovery verification, and a database role test. Reuse the receipt pattern in `0107_super_admin_support_chat.sql` and verify conversation association through the restricted helper in `0094_super_admin_live_support_associations.sql`.

## 2. Account notes

- [ ] Specify the founder-only command and reader, stable account binding, optional verified ticket reference, encrypted note body, receipt and retention. An unverified ticket retains its existing ticket-local note.
- [ ] Render account notes with actor and timestamp in the right panel and account activity. Preserve existing note attribution and location without duplicating or silently backfilling notes.
- [ ] Exercise duplicate keys, changed account-to-ticket relationship, erasure, recovery and requester exclusion in disposable PostgreSQL before opening the feature.

## 3. Founder-created tickets

- [ ] Add a right-panel create flow and a private command against the verified conversation. Use an atomic receipt, ticket, requester association and initial message. Reuse queue state, audit events and requester audience rules.
- [ ] Use a bounded ticket search for related investigations. Verify guest fallback and duplicate link handling separately.
- [ ] Run the built founder and requester browser rehearsal for create, note, waiting, resolve, reopen and unrelated requester denial. Record desktop and phone results in the acceptance matrix.
