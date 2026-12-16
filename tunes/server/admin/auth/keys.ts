import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

// Matches the authenticated ops/v1 envelope verified on quarantined restores.
export type AuthKeys = {
  environment: "production" | "test";
  encryptionVersion: number;
  pinVersion: number;
  encryption: Record<string, string>;
  pins: Record<string, string>;
};
type Field = "admin_grants.verified_email_ciphertext" | "auth_attempts.verifier_ciphertext" | "actions.preview_ciphertext" | "actions.explanation_ciphertext" | "content_revisions.before_ciphertext";

function key(map: Record<string,string>, version: number) {
  if (!Number.isSafeInteger(version) || version <= 0 || version > 2147483647 ||
      !Object.hasOwn(map, version) || !/^[0-9a-f]{64}$/.test(map[version])) {
    throw new Error("Admin key unavailable");
  }
  return Buffer.from(map[version], "hex");
}

export function validateKeys(keys: AuthKeys): void {
  if (keys.environment !== "test" && keys.environment !== "production") throw new Error("Invalid environment");
  key(keys.encryption, keys.encryptionVersion);
  key(keys.pins, keys.pinVersion);
  const used = new Set<string>();
  for (const map of [keys.encryption, keys.pins]) {
    for (const [version, value] of Object.entries(map)) {
      if (String(Number(version)) !== version || typeof value !== "string" || used.has(value)) {
        throw new Error("Invalid or reused admin key");
      }
      key(map, Number(version));
      used.add(value);
    }
  }
}

export function pin(keys: AuthKeys, field: "verified_email" | "google_subject", value: string, version = keys.pinVersion) {
  return createHmac("sha256", key(keys.pins, version))
    .update("ops/v1:" + keys.environment + ":" + field + ":").update(value).digest();
}

function context(keys: AuthKeys, field: Field, id: string, version: number) {
  return Buffer.from(["ops/v1", keys.environment, field, id, version].join(":"));
}

export function seal(keys: AuthKeys, field: Field, id: string, value: string) {
  const version = keys.encryptionVersion;
  const header = randomBytes(16);
  header.writeUInt32BE(version);
  const cipher = createCipheriv("aes-256-gcm", key(keys.encryption, version), header.subarray(4));
  cipher.setAAD(context(keys, field, id, version));
  const body = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return Buffer.concat([header, cipher.getAuthTag(), body]);
}

function open(keys: AuthKeys, field: Field, id: string, envelope: Buffer): string {
  const version = envelope.readUInt32BE(0);
  const cipher = createDecipheriv("aes-256-gcm", key(keys.encryption, version), envelope.subarray(4,16));
  cipher.setAAD(context(keys, field, id, version));
  cipher.setAuthTag(envelope.subarray(16,32));
  return Buffer.concat([cipher.update(envelope.subarray(32)), cipher.final()]).toString("utf8");
}
export function openContentRevision(keys: AuthKeys, id: string, envelope: Buffer): unknown {
  return JSON.parse(open(keys, "content_revisions.before_ciphertext", id, envelope));
}

export function openVerifier(keys: AuthKeys, id: string, envelope: Buffer): string {
  return open(keys, "auth_attempts.verifier_ciphertext", id, envelope);
}

export function verifyStoredAddress(keys: AuthKeys, cell: {
  id: string; verified_email_ciphertext: Buffer; verified_email_digest: Buffer; pin_key_version: number;
}): string {
  const address = open(keys, "admin_grants.verified_email_ciphertext", cell.id, cell.verified_email_ciphertext);
  const expected = pin(keys, "verified_email", address, cell.pin_key_version);
  if (!timingSafeEqual(expected, cell.verified_email_digest)) throw new Error("Inconsistent address keys");
  return address;
}
