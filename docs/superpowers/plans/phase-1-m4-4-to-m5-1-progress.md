# Phase 1 implementation checkpoint

## Commitments and Timeline

Hosts can preview moves, capacity changes and cancellations before submitting. The preview token binds the actor, target, patch and observed state. Moves preserve confirmed seats. Cancellation closes the selected scope and removes access to its meeting details. A dedicated commitment revision lets schedule notices survive later changes in attendance.

The private Timeline combines participation and management roles and displays organizer time followed by browser time when it differs. The dashboard uses the existing notifications API. Hosted date pages use separate public, participant and owner projections. Owner controls cover invitations, requests, capacity and cancellation. These flows are gated for rehearsal.

## Guide compatibility

The new owner plan reader pages Guides using collection and category revisions. Legacy and v3 blocks have separate validation paths. A page cursor cannot carry old content past a mutation or cross to a different Guide.

## Verification and remaining work

- Commitment and Timeline integration passed 11 isolated PostgreSQL cases. Public date and roster integration passed 2 cases. Schema permission checks passed 94 cases.
- Chromium E07 passed with the commitment preview enabled. Frontend targeted runs covered organizer controls, invitation changes, timezone formatting and route visibility.
- The Guide PostgreSQL sweep passed 52 cases including paging, stale and cross-Guide cursors, and response size. The Guide frontend suite passed 40 cases and the contract suite passed 15.
- The hosted UI covers exact dates. Offering-wide default changes, handover, cross-profile hosted discovery, and full participant browser UAT remain open. Production rollout remains gated.
