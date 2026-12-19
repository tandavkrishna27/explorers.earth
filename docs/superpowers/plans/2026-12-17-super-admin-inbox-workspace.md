# Super Admin Inbox Workspace Implementation Plan

**Goal** — Give founders one requester chat with a details panel for tickets and staff notes.

**Architecture** — The first slice composes the existing founder timeline, standalone chat and ticket commands in one screen. Durable account notes and founder-created tickets extend the private Support authority in separate database slices. The requester API continues filtering to the verified audience.

**Spec** — [Founder walkthrough feedback](2026-12-16-super-admin-flow-uat.md#founder-walkthrough-feedback--17-december)

## 1. Inbox layout

- [x] In `Thread.tsx` and `ConversationPreview.tsx`, open the bounded merged conversation on eligible ticket routes. Show the selected ticket on the right and retain a ticket-scoped fallback when the merged reader is unavailable.
- [x] Place open and past ticket links, ticket actions, and existing staff-only notes on the right. Keep the reply composer and ticket cards in the conversation. Activate the selected ticket and focus its actions from a card or the ticket history.
- [x] Adapt `support.css` to desktop columns and a keyboard-accessible Details disclosure on narrow screens. Preserve exact ticket result and return paths, note privacy, and existing route gates.
- [x] Update `Inbox.test.tsx` and `reviewSupport.ts` for the new roles and placement. Verify fresh navigation between two linked tickets, the guest fallback, and requester invisibility of staff messages.

The combined walkthrough and both Support browser cases passed on 473f9468. The ticket history checks verified a resolved ticket reappeared in the right panel without leaving the conversation. The focused Inbox and requester suites passed 26 tests, and the web TypeScript check passed after using the shared queue loading state.

## Code review findings

- A ticket account ID can be an issue target. Treat only independently verified current account relationships as authority for an account note.
- The current conversation reader returns up to 25 messages and can reject a conversation with more than 20 retained tickets. Keep the direct-ticket fallback and add a paginated ticket directory before supporting unbounded past tickets.
- Only requester intake creates tickets today. Keep the founder command separate from requester intent and bind it to the verified requester from the selected conversation in the database.
- New storage needs a migration marker, least-privilege route and function inventory, retention and account erasure, encrypted-value recovery verification, and a database role test. Reuse the receipt pattern in `0107_super_admin_support_chat.sql` and verify conversation association through the restricted helper in `0094_super_admin_live_support_associations.sql`.

## 2. Account notes

Add a founder reader and write command scoped to the exact account. Store encrypted text with the author grant and time. A ticket reference is optional and accepted only after checking the retained authenticated requester and the account relationship in the same transaction. A retry with the same request key and body returns its receipt. A changed body or relationship triggers a fresh review. Use the same reader from the Inbox and the account record.

- [x] Specify the founder-only command and reader, stable account binding, optional verified ticket reference, encrypted note body, receipt and retention. An unverified ticket retains its existing ticket-local note.
- [x] Render account notes with actor and timestamp in the right panel and account activity. Preserve existing note attribution and location without duplicating or silently backfilling notes.
- [x] Exercise duplicate keys, changed account-to-ticket relationship, erasure, recovery and requester exclusion in disposable PostgreSQL before opening the feature.

## 3. Founder-created tickets

Add a founder command scoped to the conversation. Derive and lock the requester association in the database before creating any ticket. Preview the requester-visible subject and first message. Save private notes through the separate note command. Link the new ticket to the existing conversation and add a card after the server returns its receipt. Verify how an explicit requester-visible message affects a closed chat and keep staff-only actions outside requester delivery.

- [x] Add a right-panel create flow and a private command against the verified conversation. Use an atomic receipt, ticket, requester association and initial message. Reuse queue state, audit events and requester audience rules.
- [x] Use a bounded ticket search for related investigations. Verify guest fallback and duplicate link handling separately.
- [x] Run the built founder and requester browser rehearsal for create, note, waiting, resolve, reopen and unrelated requester denial. Record desktop and phone results in the acceptance matrix.

## Local operations candidate

The operations worktree uses disposable data. Founder ticket creation requires a retained authenticated ticket anchor and runs only in the test environment. It stops at 20 retained tickets while the merged timeline has that limit. Paginated ticket history remains available. Ticket links preserve the existing verified account when the relationship still holds. The account note body is retained for 90 days. An account deletion removes the note through the account relationship. Creating a ticket starts in review and explicitly publishes its first message to the verified requester. An existing closed chat reopens on that requester-visible message. A same-key retry uses the active Support encryption version, so key rotation can require reconciliation before retrying.

The 0110 catalog was measured from the prior PostgreSQL 15 prefix. The upgrade, clean install and stale-reader checks passed. The pinned operations suite, combined founder walkthrough and both Support browser cases passed. The six recovery cases passed, including encrypted account notes in the backup. The focused frontend suite passed 27 tests. Founder acceptance and hosted activation are tracked separately.

## Approved Inbox layout walkthrough

1. At desktop width, open the first of two tickets for one requester. Verify that the chat header and reply composer stay in place while messages scroll. Collapse Details and reopen it. The ticket list and Create ticket remain above the independently scrollable panel.
2. Choose Reply on this ticket and type a draft. Select the second ticket from the list or a chat card. Check that the right panel identifies the second ticket and that the URL, chat scroll, first ticket reply destination, and draft stay in place.
3. Resolve the first ticket while its draft is still open. Check that sending is blocked and the draft remains. Explicitly switch to General chat. Open ticket history to find the resolved ticket and reopen it.
4. Repeat at 390 pixels wide. Verify that Details opens as a drawer, the chat fits the viewport, and closing Details gives access to the pinned composer. Send a ticket reply and verify it appears only in the selected ticket and the requester’s conversation.
5. Add a conversation note and an account note. Check that both appear in Details and that the account note is also available from the account record. Verify against the requester view.
6. Create a follow-up from Details and confirm the subject and first message in the preview. After sending, check that a card appears in the existing chat and the new ticket is selected. Verify the requester can see it and an unrelated requester cannot.
