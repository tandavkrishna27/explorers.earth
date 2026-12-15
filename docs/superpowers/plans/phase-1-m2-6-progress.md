# M2.6 · Profile claims

## Delivered locally

- Migration 0078 and the claim API require an approved, published edition and an explicitly configured issuer. The public lookup uses the public handle. The server checks the edition again at completion. Handle, email and membership alone grant no claim rights.
- A matching one-time proof binds the verified login to the existing account. The transaction records the claim and binding history, rotates session authority and forces fresh sign-in. Recovery checks the current binding. A conflicting account or retained recovery relationship blocks automatic transfer. Existing URLs and independent authors remain unchanged.
- Claims are private to the claimant. The owner sees a dismissible dashboard card and links to preview and manage existing content. No new bulk removal command. No seeding, automatic sync or verification badge.
- Proposed operational defaults are a five-minute proof lifetime cap and a 24-hour pending reservation. The existing per-profile reservation can temporarily delay a competing claimant. Review throttling and dispute handling before enabling a real issuer.

## Verification

- A07–A09 passed in Chromium using synthetic identities and an isolated issuer. Initial failures caught a public ID mismatch and a navigation race. The fixes use the public handle and retain the claim flow through navigation.
- Client typecheck passed. 275 related UI tests passed, with 78 focused checks repeated after navigation changes. The tunes typecheck retains 137 pre-existing client diagnostics at matching locations and codes.
- Independent review covered proof issuer, expiry, retry behavior and recovery. The fixture generator now follows nested shared imports. The upload race test checks all three denials and physical file cleanup when deletion begins during a write.
- Windows server regression passed 7,195 with 29 skipped and two Linux deployment files excluded. Disposable PostgreSQL passed 175 across 13 suites including migrations, Phase 1 and lifecycle. Cleanup confirmed.

## Remaining gates

Keep automatic completion disabled without an approved issuer. Rehearse real identity verification in the approved sandbox, provider links in M3.3 and qualified program assignments in M4. Conflicts remain for admin resolution. M2.7 still requires isolated restore, deletion and deployment parity evidence. No production changes.
