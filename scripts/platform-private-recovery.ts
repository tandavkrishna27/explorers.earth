/**
 * Runs only on a quarantined, disposable restore, with no API or workers.
 * Credentials from the archive never authorize a private session.
 */
import { createDecipheriv, createHmac, timingSafeEqual } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import type { Pool, PoolClient } from "../tunes/node_modules/@types/pg";
import type { BackupManifest, DrillReceipt } from "../tunes/shared/platformRecoveryContract";
import { EXPECTED_MUSIC_MIGRATION_ID } from "../tunes/shared/music-migration-contract";
import { expectedAdminFingerprint } from "../tunes/deployment/admin-schema.mjs";
import { requireAdminSchema } from "../tunes/server/db/adminSchema";
import { provisionAdminRoles, verifyAdminRoles } from "../tunes/server/db/adminRoles";

export const DRILL_DATABASE = /^explorers_restore_drill_[a-f0-9]{8}$/;
type OpsEnvironment = "production" | "test";
type PrivateProof = NonNullable<DrillReceipt["proofs"]["privateSchema"]>;
type ProtectedCell = {
  id: string; field: string; value: Buffer; pin_version: number | null; email_digest: Buffer | null;
};

const KEY_ERROR = "private recovery key verification failed";

// EXPLORERS_ADMIN_RECOVERY_KEYS_FILE is supplied by the operator, never by
// production.env in the archive. JSON contains environment (production/test),
// encryption and pins maps keyed by positive decimal version, each value a
// distinct 32-byte lowercase hex key. Empty installs need no keys.
function readKeys(path?: string): unknown {
  if (!path || !isAbsolute(path)) throw new Error(KEY_ERROR);
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.nlink !== 1 || (process.platform !== "win32"
    && ((stat.mode & 0o077) !== 0 || stat.uid !== process.getuid!()))) throw new Error(KEY_ERROR);
  return JSON.parse(readFileSync(path, "utf8"));
}

function recoveryKey(group: unknown, version: number): Buffer {
  const hex = (group as Record<number, unknown> | undefined)?.[version];
  if (!(version > 0) || typeof hex !== "string" || !/^[a-f0-9]{64}$/.test(hex)) throw new Error(KEY_ERROR);
  return Buffer.from(hex, "hex");
}

/** ops/v1 envelope: uint32be key version, 12-byte nonce, 16-byte GCM tag,
 *  ciphertext. Authenticate the environment, table.column, row UUID and key
 *  version. The founder email also verifies the independently versioned pin
 *  HMAC. No plaintext, key material, file path or record ID reaches a receipt. */
export function verifyPrivateCiphertext(cell: ProtectedCell, keyring: unknown, environment: OpsEnvironment): void {
  const keys = keyring as { environment?: string; encryption?: unknown; pins?: unknown } | undefined;
  let plaintext: Buffer | undefined;
  try {
    if (keys?.environment !== environment || cell.value.length <= 32) throw new Error(KEY_ERROR);
    const version = cell.value.readUInt32BE(0);
    const key = recoveryKey(keys.encryption, version);
    const decipher = createDecipheriv("aes-256-gcm", key, cell.value.subarray(4, 16));
    decipher.setAuthTag(cell.value.subarray(16, 32));
    decipher.setAAD(Buffer.from(`ops/v1:${environment}:${cell.field}:${cell.id}:${version}`));
    plaintext = decipher.update(cell.value.subarray(32));
    decipher.final();
    if (cell.field === "admin_grants.verified_email_ciphertext") {
      const pin = recoveryKey(keys.pins, cell.pin_version ?? 0);
      const digest = createHmac("sha256", pin).update(`ops/v1:${environment}:verified_email:`).update(plaintext).digest();
      if (pin.equals(key) || !cell.email_digest || !timingSafeEqual(digest, cell.email_digest)) throw new Error(KEY_ERROR);
    }
  } catch { throw new Error(KEY_ERROR); }
  finally { plaintext?.fill(0); }
}

// Read every protected payload, including old key versions. Never sample just
// the newest row. A cursor bounds memory without accepting dynamic identifiers.
const PRIVATE_CELLS = `
  SELECT id, 'admin_grants.verified_email_ciphertext' AS field, verified_email_ciphertext AS value,
    pin_key_version AS pin_version, verified_email_digest AS email_digest FROM ops.admin_grants
  UNION ALL SELECT id, 'auth_attempts.verifier_ciphertext', verifier_ciphertext, NULL, NULL FROM ops.auth_attempts
  UNION ALL SELECT id, 'actions.preview_ciphertext', preview_ciphertext, NULL, NULL FROM ops.actions
  UNION ALL SELECT id, 'actions.explanation_ciphertext', explanation_ciphertext, NULL, NULL FROM ops.actions
  UNION ALL SELECT id, 'tickets.subject_ciphertext', subject_ciphertext, NULL, NULL FROM ops.tickets
  UNION ALL SELECT ticket_id, 'ticket_contacts.guest_name_ciphertext', guest_name_ciphertext, NULL, NULL FROM ops.ticket_contacts
  UNION ALL SELECT ticket_id, 'ticket_contacts.reply_address_ciphertext', reply_address_ciphertext, NULL, NULL FROM ops.ticket_contacts
  UNION ALL SELECT id, 'ticket_messages.body_ciphertext', body_ciphertext, NULL, NULL FROM ops.ticket_messages
  UNION ALL SELECT id, 'content_revisions.before_ciphertext', before_ciphertext, NULL, NULL FROM ops.content_revisions`;

async function keysAvailable(client: PoolClient, environment: OpsEnvironment, keyFile?: string): Promise<boolean> {
  const { rows:[catalog] } = await client.query<{notes:boolean}>(
    "SELECT to_regclass('ops.support_account_notes') IS NOT NULL AS notes"
  );
  const accountNotes = catalog.notes
    ? " UNION ALL SELECT id, 'support_account_notes.body_ciphertext', body_ciphertext, NULL, NULL FROM ops.support_account_notes"
    : "";
  await client.query(`DECLARE protected_cells NO SCROLL CURSOR FOR SELECT * FROM (${PRIVATE_CELLS}${accountNotes}) cells WHERE value IS NOT NULL`);
  let keys: unknown;
  for (;;) {
    const { rows } = await client.query<ProtectedCell>("FETCH FORWARD 128 FROM protected_cells");
    if (!rows.length) return true;
    try {
      keys ??= readKeys(keyFile);
      for (const cell of rows) verifyPrivateCiphertext(cell, keys, environment);
    } catch { return false; }
  }
}

async function asRestoredOwner<T>(pool: Pool, migratorRole: string, work: (client: PoolClient) => Promise<T>): Promise<T> {
  if (!/^[a-z_][a-z0-9_]{1,62}$/.test(migratorRole)) throw new Error("migrator role name is invalid");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const target = (await client.query<{ database: string; owner: string }>(
      "SELECT current_database() AS database,pg_get_userbyid(datdba) AS owner FROM pg_database WHERE datname=current_database()")).rows[0];
    if (!target || !DRILL_DATABASE.test(target.database) || target.owner !== migratorRole) throw new Error("invalid private restore target");
    await client.query(`SET LOCAL ROLE "${migratorRole}"`);
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally { client.release(); }
}

/** Reconcile only unsubmitted previews locally. Never resubmit, cancel or infer
 *  the outcome of a pending dispatch. Commit invalidation even if the operator
 *  has no keys or an unresolved receipt prevents release from quarantine. */
export async function quarantinePrivateRestore(
  pool: Pool, manifest: Pick<BackupManifest, "environment" | "migratorRole">, keyFile?: string,
): Promise<Omit<PrivateProof, "rolesVerified">> {
  const environment = manifest.environment === "prod" ? "production" : "test";
  const migrationMarker = EXPECTED_MUSIC_MIGRATION_ID;
  const schemaChecksum = expectedAdminFingerprint(migrationMarker);
  if (!schemaChecksum) throw new Error("unknown private recovery schema");
  const status = await asRestoredOwner(pool, manifest.migratorRole, async client => {
    await requireAdminSchema(client, migrationMarker);
    const keysVerified = await keysAvailable(client, environment, keyFile);
    await client.query("CLOSE protected_cells");
    await client.query("SELECT set_config('explorers.restore_environment',$1,true)", [environment]);
    await client.query(readFileSync(new URL("./platform-restore-quarantine.sql", import.meta.url), "utf8"));
    const result = await client.query(`SELECT
      EXISTS (SELECT FROM ops.admin_sessions WHERE revoked_at IS NULL)
      OR EXISTS (SELECT FROM ops.auth_attempts)
      OR NOT EXISTS (SELECT FROM ops.hosted_seed_mcp_settings WHERE singleton AND paused)
      OR EXISTS (SELECT FROM ops.hosted_seed_mcp_grants WHERE revoked_at IS NULL)
      OR EXISTS (SELECT FROM ops.actions WHERE receipt_state='previewed') AS residual,
      EXISTS (SELECT FROM ops.actions WHERE receipt_state='pending')
      OR EXISTS (SELECT FROM ops.job_runs WHERE state='running') AS pending`);
    return { keysVerified, ...result.rows[0] };
  });
  if (status.residual !== false) throw new Error("private credentials remain active after restore");
  if (!status.keysVerified) throw new Error(KEY_ERROR);
  if (status.pending !== false) throw new Error("private restore requires reconciliation under quarantine");
  return {
    version: "ops/v1", environment: manifest.environment, migrationMarker, schemaChecksum, keysVerified: true,
    sessionsRemaining: 0, attemptsRemaining: 0, previewsRemaining: 0, unreconciled: 0,
  };
}

export async function restorePrivateRoles(pool: Pool, migratorRole: string): Promise<void> {
  await asRestoredOwner(pool, migratorRole, async client => {
    await provisionAdminRoles(client);
    await verifyAdminRoles(client);
  });
}
