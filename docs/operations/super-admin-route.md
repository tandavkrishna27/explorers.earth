# Super Admin route preflight

Run this check against the intended primary database before deploying the exact handle reservation. Confirm the target and environment independently. The label is supplied by the operator. This check never mounts a route.

Use a dedicated operator session with read-only access to the relevant columns in `public.creator_accounts` and `public.account_handle_holds`, including private and inactive accounts. Keep these credentials out of web servers, SPA builds, logs and shell history. Inject both variables from the deployment environment.

- `ADMIN_ROUTE_ENV` accepts `local`, `test`, `rehearsal`, `staging` or `production`.
- `ADMIN_ROUTE_DATABASE_URL` requires a PostgreSQL URL with user, password, host, port and database. Percent-encode credentials and omit query options. The command verifies TLS except on `127.0.0.1`, reserved for a local fixture or a trusted tunnel. It ignores ordinary application database URLs.

From the repository root with the pinned Node version and locked Tunes dependencies installed, run

```sh
cd tunes
npx --no-install tsx scripts/check-super-admin-route.ts
```

Keep only the JSON report and exit status. `checkedAt` gives the UTC command start. PostgreSQL evaluates expiry at the snapshot time. `redirectingHolds` is a subset of `activeHolds`. List slugs do not occupy the root path.

| Exit | Decision |
| --- | --- |
| 0 | All three counts are zero. Roll out the reservation to every account writer and drain older writers. The first reserved release rechecks both the current handle and active holds immediately before changing nginx. |
| 2 | A current username or active hold blocks cutover. Preserve guest links, redirects and QR destinations. Escalate the naming conflict. |
| 1 | The inventory is unknown. Check the operator configuration, access and source availability, then repeat. |

Stop on any other status, missing report, unexpected label or incomplete result. If a claim lands during the rollout, leave the guest URL in place. A clear inventory alone never authorizes route activation.
