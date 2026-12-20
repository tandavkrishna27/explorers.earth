# Founder enrollment and emergency revocation

These commands run on a controlled POSIX workstation with Node 24 and private access to the deployment database. Keep the operator artifact, credentials and approval files outside both application images, Git, shell history, copied diagnostics and CI logs. Never expose the listener through a tunnel or proxy. The ordinary sign-in callback cannot enroll anyone.

## Prepare the runner

1. Build from the reviewed lockfile with `npm --prefix tunes run build:admin-operator`. Use `tunes/dist-operator/provision-admin.mjs` with its locked runtime dependencies (`pg`, `zod` and `openid-client`, including their dependencies). The commands below run from `tunes/`.
2. Independently confirm the intended host, database and deployment. Connect directly as the owner of both the database and the `ops` schema. Use one deployment per database. Bootstrap and replacement stop if any grant, audit event or job run belongs to a different deployment. Emergency revocation remains available for the exact approved grant. Keep deployment credentials off the web hosts.
3. For enrollment, register a separate, exact loopback redirect on that environment’s dedicated Google admin web client. Use `http://127.0.0.1:<port>/operator/enrollment/google` with a fixed unprivileged port. Retain the normal sign-in redirect separately. Use a different client and keys in each environment.
4. Privately verify the founder through an independent channel. Review the canonical issuer, Google subject and exact verified address together. Only founder-controlled Gmail and Google Workspace identities are eligible. A creator login, alias or matching domain cannot authorize a founder.
5. Obtain a fresh approval from the independent review process, or follow the solo-founder procedure below for the first bootstrap. The runner trusts the provenance of this file. Protect its delivery and restrict write access. Bind the operation, environment and any required predecessor to the record. Keep the reference and decision in the private operator record. Keep identity values there as well.

### First production bootstrap by a solo founder

Use this procedure only when the founder is the sole production operator and explicitly approves operating without a second reviewer. This applies to the first bootstrap on an empty grant history. Replacement and emergency revocation use the independent review process above.

1. From the trusted operator workstation, confirm the approved reserved production deployment, the private configuration, and zero grant history against the canonical production database using read-only checks. The operator must control both the protected production release and the database owner session. Stop if any state differs or an earlier bootstrap is unresolved.
2. Privately verify the founder-controlled Google account through a separate Google-backed identity check before creating the approval. Capture the verified issuer, exact email and stable Google subject. A prior verified Google sign-in can supply these values if the operator confirms the exact provider account linked to their own verified session. Stop on a missing or ambiguous subject. The founder must still complete the fresh sign-in on the dedicated Admin client, whose verified identity must match all three recorded values.
3. Record the owner decision in the private operator record with the reviewed reserved release, the target database, the identity evidence and the planned `bootstrap` operation. Set `ADMIN_OPERATOR_APPROVAL` to a new owner-only approval file using the schema below. Generate the approval reference and five-minute window when the founder is ready at the keyboard. Use that reference to verify the committed operator audit event after sign-in.

## Private inputs

Set `ADMIN_OPERATOR_CONFIG` and `ADMIN_OPERATOR_APPROVAL` to absolute paths using the private runner environment. Each file must be an owner-only regular JSON file in an owner-only directory on the local host. Use mode 0600 on files and 0700 on directories. Symlinks are rejected for the files and their immediate parent directories. The approval directory must permit the runner to create one temporary sibling file. Use a new approval path per run.

| Configuration field | Value |
| --- | --- |
| `environment` | `test` or `production` |
| `databaseUrl` | PostgreSQL URL with explicit username, password, host and database. Port defaults to 5432. Append `?sslmode=verify-full` to verify the server certificate and host. Only the literal loopback addresses `127.0.0.1` and `[::1]` permit omission of this query for a plaintext local connection. Names including `localhost` require verified TLS. Other query options are rejected. |
| `google` | For bootstrap and replace only. Object containing `clientId`, `clientSecret` and the exact registered `redirectUri`. |
| `keys` | For bootstrap and replace only. Supply the same `environment`, numeric `encryptionVersion` and `pinVersion`, plus separate `encryption` and `pins` maps keyed by decimal version. Each value is a distinct random 32-byte key encoded as 64 lowercase hexadecimal characters. Use the deployment’s active keys. To rotate, add fresh version numbers and retain all prior key material. Replacement authenticates every stored address against its original encryption and pin keys, including addresses on revoked grants. |

| Approval field | Value |
| --- | --- |
| `environment`, `operation` | Match the configuration and the exact command below. |
| `reference` | A fresh, opaque approval UUID. Reusing an applied reference fails. |
| `issuedAt`, `expiresAt` | UTC ISO 8601 timestamps ending in `Z`. The interval is at most five minutes. Verification and the database change must finish within this window. |
| `identity` | Bootstrap and replace only. Object containing `issuer` equal to `https://accounts.google.com`, `subject` as a string and `email` exactly as reviewed, including case. |
| `predecessor` | Replace and revoke only. Object containing the reviewed grant UUID `id`, positive decimal string `version` and boolean `revoked`. |

The operator can obtain the predecessor under a private owner session using this parameterized read with the reviewed environment bound to `$1`. Verify the result against the approval before proceeding.

```sql
SELECT id, version::text, revoked_at IS NOT NULL AS revoked
FROM ops.admin_grants WHERE environment = $1
ORDER BY (revoked_at IS NULL) DESC, provisioned_at DESC, id DESC LIMIT 1;
```

## Execute one operation

| Command | Effect |
| --- | --- |
| `node dist-operator/provision-admin.mjs bootstrap` | Allow first enrollment only when the database has no grant history. |
| `node dist-operator/provision-admin.mjs replace` | Verify the new identity. Retire the reviewed active grant, revoke its sessions and remove outstanding attempts in the same transaction as the new grant. Recovery after revocation requires a new approval naming the latest revoked grant and its updated version. |
| `node dist-operator/provision-admin.mjs revoke` | Immediately retire the reviewed active grant, revoke its sessions and remove outstanding attempts. Supply only the two database configuration fields and omit `identity` from the approval. This command needs no browser, Google credentials or encryption keys. |

For bootstrap or replacement, open the private link in the approval file’s `.start` sibling in a fresh, controlled browser profile on the same machine. Keep the link out of command arguments and logs. Let the founder choose the reviewed Google account. The single-use local listener accepts the return only from that browser. Close the private browser profile after use. A browser return alone never confirms a change.

Check for exit status 0 and the matching `operator` audit event by approval UUID in `request_id` before enabling entry. A replacement of an active grant records both retirement and provisioning. Verify the grant state again after any interrupted or unconfirmed run, including a connection loss near commit. Discard stale launch files and expired approvals securely. Obtain a fresh approval and repeat verification if a retry is necessary. Never enter raw codes, tokens or callback URLs into a terminal.
