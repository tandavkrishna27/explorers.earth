# Support activation and recovery

The default public build includes the existing Contact email only. The default public service mounts no support routes and receives no support secrets. No rollout or production configuration change is implied by this guide.

## Before activation

1. Apply the approved migration chain and verify both role matrices as described in the [release and recovery guide](../replatform/release-and-recovery.md). The operator provisions one dedicated INHERIT login named `ops_support_login` with only the `ops_support` capability, without admin option. Verify it can execute `ops.requester_support(text,text,text,text,uuid,jsonb)` and cannot read tables or execute founder commands.
2. Enable the private service's `support` capability first. Give its separate `supportKeys` object the same environment, current encryption version and support encryption map as the requester service. Require a staffed Inbox, a monitored fallback email and a successful synthetic request and reply exercise in isolation. Confirm guest replies are handled manually by email. Stop new intake whenever the Inbox cannot be staffed or reached.
3. Keep all founder sessions, reader and command credentials, Google client secrets, founder pins, general admin encryption keys and recovery files out of the public service. Mount only the following requester files at private, absolute, read-only paths in the opt-in public API deployment. Use distinct values and the same protected-file permissions as the database password. Never put secrets in browser variables, browser assets, logs or checked-in configuration.

## API configuration

These settings are read at startup by `tunes/server/config/requesterSupport.ts`. Restart the public API after changing them. No setting is enabled by a truthy abbreviation such as `1`.

| Setting | Allowed value and effect |
| --- | --- |
| `EXPLORERS_SUPPORT_INBOX_ENABLED` | Exact `true` enables requester contexts and existing conversations after the private Inbox is ready. Leave unset to skip loading support secrets entirely. |
| `EXPLORERS_SUPPORT_INTAKE_ENABLED` | Exact `true` permits new tickets when the Inbox switch is on. Start unset. Switching it off preserves reads, replies, appeals and acknowledgements. |
| `EXPLORERS_SUPPORT_ENVIRONMENT` | `test` for isolated verification or `production` for the production tier only. Must match the private service and recovery environment. |
| `EXPLORERS_SUPPORT_PASSWORD_FILE` | Dedicated support login password, canonical unpadded base64url encoding of at least 32 random bytes. |
| `EXPLORERS_SUPPORT_BINDING_FILE` | Independent random 32-byte HMAC key encoded as 64 lowercase hex digits. Keep stable across restarts for form retries and deduplication. |
| `EXPLORERS_SUPPORT_KEY_VERSIONS` | One to eight unique positive integers up to 2147483647, comma-separated without spaces, current first. |
| `EXPLORERS_SUPPORT_KEY_<version>_FILE` | One random AES-256 key per listed version as 64 lowercase hex digits. Use identical version mappings in private `supportKeys.encryption`. |

Use the existing `MUSIC_DATABASE_HOST`, `MUSIC_DATABASE_PORT`, `MUSIC_DATABASE_NAME` and `MUSIC_DATABASE_PASSWORD_FILE` settings. The startup check compares the dedicated credentials with the ordinary runtime password. Production requires `EXPLORERS_DEPLOYMENT_TIER=production`, `MUSIC_MODE=live` and the private Compose endpoint `postgres:5432`. Test uses a nonproduction tier with `MUSIC_MODE=fixture` or `live`. Missing or invalid requester files disable support without making ordinary sign-in depend on the founder service. An unavailable database yields a generic support failure.

Keep one requester API instance for this rollout. The session and rotating network limits are local to one process. Verify trusted proxy handling and use a shared limit before horizontal scaling. Keep `/api/explorers/v1/support` same-origin over HTTPS, exclude it from response caching and omit request bodies, cookies, intent headers, references and query strings from access logs, telemetry and error reports.

## Browser and smoke check

After verifying the closed intake state, build the explicit support variant from `explorers-earth` with the pinned runtime. Use an isolated output directory during verification.

```sh
node node_modules/vite/bin/vite.js build --mode platform --config vite.platform-support.config.ts --outDir dist-support
```

The variant merges the normal platform configuration, including its plugins and disabled environment loading. It defines one Boolean for the browser. A normal platform build or ambient `VITE_*` variable cannot opt in. Keep the standard build available for rollback.

* With intake off, check the fallback address on Contact and access an existing signed-in thread from Dashboard → Help → My tickets.
* Open intake only after the staffed queue is ready. In an isolated test environment, submit a guest request twice with the same key. Verify a single opaque receipt, no public lookup and one Inbox item. Check that an unrelated user and a new account manager cannot read the original user's conversation.
* Add a private note, then a visible signed-in reply. Confirm only the reply reaches the original requester and the unread indicator clears only after opening it. Verify appeals after resolution return the thread to review.
* Stop intake first during an incident. Keep the existing conversations available when safe. For a full shutdown restore the standard browser build, unset both switches, remove every requester secret mount, restart and verify normal sign-in and Contact email. Keep operator recovery material separately protected.

## Key rotation and restoration

Allocate support encryption version numbers from a range disjoint from every retained founder encryption version. Never reuse a key value across support, binding, founder encryption or founder pins. Stage each new support key for reading on both services before selecting it for writes. Retain previous versions until all corresponding live ciphertext and restorable backups have aged out. Before rotating binding material pause new submissions and resolve any unconfirmed deliveries. Binding changes invalidate active intents and retry digests.

For an isolated restore, supply the operator-only `EXPLORERS_ADMIN_RECOVERY_KEYS_FILE` separately from the backup. It contains the correct `environment`, founder `pins`, and a single `encryption` map combining all required disjoint founder and support versions. Never mount this combined file in either running application. A collision or absent key blocks recovery. The restore checker authenticates ticket subjects, guest contact fields and message bodies against the original row, field, version and environment.

Keep `EXPLORERS_MAINTENANCE_PAUSED=RESTORE_IN_PROGRESS` throughout the recovery quarantine. This suppresses requester startup. Verify the restore receipt, reconcile outstanding work, provision fresh restricted logins and repeat the staffed Inbox checks before resuming admission. The automated checks here do not authorize a production rollout.

## Local realtime rehearsal

The automated loopback pilot provides a dedicated Socket.IO path for the founder and a separate path for the requester. The founder path checks the active admin session and proof for the selected chat. The requester path checks the active requester session and Support intent. Each event is a payload-free prompt to read over HTTPS. The database stays authoritative for messages, correction versions and chat state. Existing ticket-only views continue on their HTTPS refresh path.

Run the Support browser, realtime gateway and delivery suites with the dashboard build and the disposable PostgreSQL runner. The founder browser opens a standalone chat, observes a change, disconnects the gateway, and reads a message committed during the outage after reconnecting. The gateway test exercises the requester path and confirms that a private founder note does not wake it. To include the requester browser, first run `npm --prefix explorers-earth run build:support-uat`, then run `npm --prefix tunes run test:admin-db -- server/test/uat/supportRealtime.integration.test.ts`. The optional build opens the actual Help panel with a disposable requester session. It checks HTTPS recovery after reconnect, including duplicate suppression. A run without the optional build skips this browser case. Qualify canonical Help entry points with Better Auth, connection budgets, and isolated ingress separately.

## Founder Inbox operations in local UAT

The Details panel can open a ticket for the verified requester and save an account note when the current account association is verified. The ticket preview shows the subject and first message that the requester will see. The account note stays inside Super Admin and follows the account. Guest notes remain on their tickets. The local pilot retains account note text for 90 days and erases it when the account is deleted. New commands require a test-environment founder session and the restricted Support command role.
