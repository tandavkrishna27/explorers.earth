# M2.5 · Sharing and individual invitations

## Scope

Implemented for eligible list targets in an isolated rehearsal on top of efbd6e24. The production feature stays disabled. The API needs both access rehearsal and dedicated key material. No live emails, production migration or public rollout.

- Public QR codes carry canonical URLs. Restricted links use a fragment at `/recommendations/access/:id`. Exchange strips the fragment and grants a ten-minute proof bound to the target. Each view checks current access and projects published items in list order. Audience changes, revocation and rotation invalidate prior links.
- `/recommendations/invite` preserves the existing public handle namespace. A scanner cannot accept. Sign-in retains a short opaque reference with a scoped HttpOnly cookie. Preview and decision independently require the verified recipient, current generation, permission and an unexpired invitation. Editor-only draft previews conceal the title.
- An owner can invite, resend, cancel or remove an accepted grant. The recipient can decline, accept or surrender one role. A stale pending cancellation cannot remove an accepted grant. List invitations last 336 hours by database time. Accepted grants outlive the deadline.
- Migration 0077 exposes a constrained function. The application does not have direct grants on invitation and link tables. Delivery uses the M2.4 outbox and a sealed address. Local sink verification confirmed that only the new generation was sent after resend.

## Verification

Independent review led to draft redaction, self-invite denial, separate pending and accepted revocation, and a simulated Google callback for a new recipient. The first A05 attempt timed out while the panel and backend flag were being wired. The subsequent browser checks passed.

- Windows server suite passed 7,189 with 29 skipped. Two Linux deployment files were excluded. Client typecheck and 127 focused UI tests passed. The tunes typecheck retains the same 137 legacy diagnostics by code and location as M2.4.
- PostgreSQL 15 runs passed 50 checks across sharing, delivery and schema, then 33 across sharing, access, public access, viewer and bell. These overlap. A final four-test sharing run included the real worker with a synthetic sender.
- Chromium exercised A01 and A03 regressions, A04 downloaded QR decoding and rotation, A05 new and existing recipients, forwarded and obsolete secrets, acceptance, surrender and revocation, and A06 deadline behavior.

## Remaining release gates

Use approved key custody, shared deployment rate controls and a qualified mail sandbox before enabling delivery. Verify the deployed reverse proxy and repeat on real Guide and Trip targets in M5. Participant invitations and time-zone-aware earlier-start deadlines depend on M4 scheduling and capacity. Current collection coverage does not close those UAT cases. No external provider or human UAT sign-off is claimed.
