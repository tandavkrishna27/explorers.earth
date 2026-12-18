# Super Admin runtime

The default release keeps the existing public site. The private API, founder sign-in, Inbox, observation feed and reporting schedule each require deliberate setup. This guide describes the activation and rollback procedure. It grants no production approval.

## Release prerequisites

1. Keep a private record of the environment, reviewed commit, attested API image digest, operator decision and approved capabilities. Require the release qualification, recovery rehearsal and founder review in the [implementation plan](../superpowers/plans/2026-12-14-super-admin-v1.md). Follow the [cutover runbook](explorers-cutover-runbook.md) and [backup, restore and quarantine procedure](../replatform/release-and-recovery.md). Stop if a drill, current backup, migration check or authorization is missing.
2. Follow the [handle and active hold preflight](super-admin-route.md). Check both before and after all account writers enforce the reservation. Preserve the public route if there is any conflict or uncertainty.
3. Rehearse all three site variants on an isolated host. Run `sh deploy/nginx/validate-offline.sh` with Docker and OpenSSL. Verify public startup without any admin inputs. Test a missing private upstream, failed callback, direct navigation to nested private pages, missing assets and a normal public handle. Check that caches and service workers cannot replay private responses. Confirm port 5001 is free on loopback. Permit provider egress only as approved by the host network policy.
4. Use a dedicated deployment database, complete the migration and role checks, and follow [founder enrollment](super-admin-enrollment.md) before enabling the listener. Create separate INHERIT logins for each approved capability. Each login inherits only its namesake role without admin option. Keep the schema owner, enrollment runner, backup and recovery material outside the application containers.

## Select the route

The manual [deployment workflow](../../.github/workflows/explorers.yml) requires the reviewed `main` commit, that commit’s attested image digest and the normal cutover confirmation. The `admin_route` choice sets `EXPLORERS_ADMIN_ROUTE`. For either private state, set the protected `explorers-production` variable `EXPLORERS_ADMIN_APPROVAL_SHA` to the exact, reviewed 40-character lowercase commit SHA. Clear it after the approved operation. The SHA binds the release to the review. It does not perform the preflight, recovery or founder checks.

| Choice | Host action | Expected result |
| --- | --- | --- |
| `unreserved` | Default, before reservation only | No private locations, assets, upstream, secret files or worker required. Existing public routing is preserved. |
| `reserved` | First private release or deliberate disable | Leave the exact workspace and its slash-delimited paths unavailable. Exclude private assets and upstream. Stop any managed listener and revoke workspace sessions. |
| `enabled` | Subsequent approved release | Require a successful reservation, no outstanding revocation and private configuration. Start only the private web service in the overlay. |

After reservation the host records `/opt/explorers/admin-reserved`. Every subsequent dispatch must explicitly choose `reserved` or `enabled` with matching approval. Keep the reservation during rollback.

The platform build runs first. Only an enabled deployment runs `npm run build:admin` in `explorers-earth` and includes `dist/super-admin/`. Assembly checks entry references, allowlisted assets and hashes in `runtime/admin-manifest.json` outside the web root. The host rechecks these before switching `/srv/explorers/current` to `releases/<commit>-admin`. The ordinary directory is `releases/<commit>`. Public and reserved assembly excludes a previously built private subtree.

## Prepare the private service

### Prepare the configuration through GitHub Actions

In the protected `explorers-production` environment, set `SUPER_ADMIN_GOOGLE_CLIENT_ID` as a variable or secret and `SUPER_ADMIN_GOOGLE_CLIENT_SECRET` as a secret. Keep `GOOGLE_CLIENT_ID` as the ordinary user's client ID. An operator prepares `SUPER_ADMIN_RUNTIME_CONFIG` as an environment secret containing the JSON fields `reader`, `command`, `keys` and any approved `capabilities`, plus optional `supportKeys` or `mediaS3` as needed. Use the same private database login and key requirements below. The workflow supplies the Google fields and production origin.

Dispatch the approved release with `admin_route=reserved` and `prepare_admin_config=true`. The renderer validates the complete production config before sending it over the pinned SSH connection. The host creates the private files with the ownership and modes below. An identical retry succeeds. A different file or unsafe path requires the existing operator procedure. The reservation step leaves the private route unavailable. Complete the separate founder enrollment before dispatching `enabled`.

### Host configuration

Use a controlled host secret delivery process. The root-owned `/opt/explorers` and its secrets directory must protect the files from other users. Use regular, single-link files and no symlinks. Do not place founder settings in `production.env`, a browser build, image, workflow log or source control.

* `/opt/explorers/admin.env` is root-owned, mode 0600. Its sole line must be `ADMIN_CONFIG_FILE=/opt/explorers/secrets/admin.json` followed by one LF. Extra assignments, whitespace and substitutions fail validation.
* `/opt/explorers/secrets/admin.json` is owned by UID 1000, mode 0400 or 0600, maximum 64 KiB. Compose mounts it read-only at `/run/secrets/admin.json`. Supply the following JSON fields through the secret delivery system.

| Field | Production value |
| --- | --- |
| `origin` | `https://explorers.earth` without a trailing slash. Register `https://explorers.earth/api/explorers/v1/admin/auth/callback/google` on the dedicated founder client. |
| `clientId`, `clientSecret`, `creatorClientId` | The dedicated Google client ID and secret plus the distinct public creator client ID for the separation check. |
| `reader`, `command` | PostgreSQL URLs for `ops_reader_login` and `ops_command_login` with different passwords. Use the same database and private endpoint `postgres:5432`. Percent-encode credentials and omit URL options and fragments. |
| `keys` | Use the deployment’s enrollment key ring. Set `environment` to `production`. Supply integer `pinVersion` and `encryptionVersion` and the decimal-version maps `pins` and `encryption`. Each key is a distinct 32-byte value represented by 64 lowercase hexadecimal characters. Preserve old versions needed for records and restores. |
| `capabilities` | Defaults to an empty array. Add only qualified values from `records`, `audit`, `analytics`, `operations`, `privateInspection` and `support`. Private inspection requires records. The Today work queue requires Analytics and Operations. Leave `mediaRoot` out of production. |
| `mediaS3` | Optional for production records. Supply `bucket`, `region`, `accessKeyId` and `secretAccessKey` through the protected admin file only. Grant the dedicated principal only `s3:GetObject` for the approved bucket’s `prod/*` prefix. Never copy the main service credentials. No listing, upload, deletion, alternate endpoint or client-visible signed URLs. Omit for initials and unavailable media. |
| `supportKeys` | Required for Inbox. Use the separate encryption ring, environment and version in the [support activation guide](super-admin-support.md). Private Inbox activation is independent of public intake. |

Run the approved enabled dispatch. The optional [overlay](../../deploy/admin.compose.yml) reuses the pinned API image, listens on host loopback `127.0.0.1:5001` and uses its own readiness check and restart policy. Readiness validates the database roles. It does not prove founder sign-in, external monitoring, reporting coverage or an accessible Inbox. Recreate the private container during an approved config rotation to pick up a replaced bind-mounted file.

## Verify activation

- Check `http://127.0.0.1:5001/internal/ready` from the host. A healthy listener returns 200 within the deployment’s 60-second wait. The public API keeps its own readiness on port 5000.
- Check `/super-admin` and a private deep link from a clean browser. Confirm the session resolves before sensitive data appears. A missing file under `/super-admin/assets/` must return 404. A public handle such as `/super-admin-walks` must remain public.
- Verify unauthenticated `/api/explorers/v1/admin/session` is denied and a creator cookie cannot grant access. Check the approved founder sign-in and logout. Verify private no-store, anti-framing, noindex and referrer headers. Keep callback parameters, cookies and record bodies out of logs and evidence.
- Confirm the normal creator and guest journeys separately. In rehearsal, stop the private listener and confirm the private API is unavailable without a public HTML fallback. Check the public site still works.

## Optional observations

The overlay mounts `/opt/explorers/observations` read-only at `/run/explorers` for the private listener. The deploy helper prepares an empty root-owned directory. Without a trusted producer, leave it empty. Missing evidence stays unavailable.

An approved host monitor can atomically rename a fresh, root-owned plain file to `observations.json` within that directory. Use a single link, mode 0644 and a directory of mode 0755. Write at most 32 KiB of UTF-8 JSON. The directory and file must have no group or other write permission. Trust is local to this operator-controlled mount. Authenticate any remote monitor upstream before publishing a file. The reader checks ownership and permissions, without providing remote signature verification.

Use an object with `environment` equal to `production` and a `probes` array. Each observation has numeric `version` 1, an allowlisted `name`, UTC ISO timestamp `at` ending in `Z`, Boolean `ok` and finite nonnegative `durationMs`. The names are `live`, `ready`, `dns`, `tls`, `sign-in`, `storage`, `pool`, `latency`, `errors`, `deployment`, `backup` and `restore`. Omit raw addresses, response bodies, credentials and identifiers. The newest valid sample per name must be no more than five minutes old and never in the future. Absent job observations remain unknown.

## Optional reporting and retention

The `reporting` profile has no automatic schedule, public port or web credentials. Keep it off until the operator approves the exact release and separate retention policy. Use one scheduler per deployment and stop it before any recovery. A worker invocation with `EXPLORERS_MAINTENANCE_PAUSED=RESTORE_IN_PROGRESS` exits without opening a database connection.

Provision `ops_retention_login` with only `ops_retention`. Supply `/opt/explorers/secrets/reporting.json` with the same ownership and permissions as the private config. Include `environment` equal to `production`, `database` using that login at `postgres:5432`, and `approval` containing the exact deployed commit. Omit `retentionApproval` for snapshots alone. Only after separate approval of the erasure policy, set `retentionApproval` to that same commit. A mismatch blocks the run. A new release needs new approvals.

Use the following one-shot command only in the approved host scheduler with a controlled environment. Ensure no shell settings override the host env files. Compose needs the overlay’s private path setting for interpolation. The worker receives only its own reporting file.

```sh
cd /opt/explorers
docker compose -f production.compose.yml -f admin.compose.yml \
  --env-file production.env --env-file image.env --env-file admin.env \
  --profile reporting run --rm --no-deps metrics-worker
```

Schedule the daily run just after 00:00 UTC, before 00:05 UTC. The first capture stores the previous day’s inventory and operational counts. A late first capture records unavailable values. Retries preserve the original snapshot. Alert separately on missed or failed runs.

Approved expiry processes bounded batches of expired login attempts, previews, eligible correspondence, contact details, explanations, minimized history, completed job runs, ended sessions and retired milestones. Resolution must be at least 30 days old for ticket data to qualify. Deadlines, reopening, preservation and linked active holds constrain erasure. Verify backlog and repeat approved invocations as needed. Existing traffic cleanup runs separately.

## Disable and reconcile

1. Stop new support intake if enabled, preserve the monitored fallback and pause any external reporting schedule. For a suspected compromised grant, use [emergency revocation](super-admin-enrollment.md) immediately.
2. Dispatch the approved `reserved` release. The host creates `/opt/explorers/admin-revoke-required`, stops the listener and runs the private service once with `node dist/server/admin/main.js --revoke-all` and no published ports. The database cancels pending sign-ins, revokes active sessions and cancels unsubmitted previews for the active grant. Successful completion clears the revocation and enabled markers. The founder grant remains enrolled.
3. If revocation fails, keep private access closed. Confirm that the listener is stopped, repair the configuration or database access, then repeat the approved reserved operation. Never clear the marker by hand. A failed activation also requires checking actual service state and the current site before retrying.
4. Confirm the reserved workspace is unavailable, former sessions have no access and public readiness, sign-in and guest links still work. Keep the audit and recovery records. Do not select an image behind the database migration head.
