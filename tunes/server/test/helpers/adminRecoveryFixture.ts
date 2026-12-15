import { createCipheriv, createHmac, randomBytes, randomUUID } from "node:crypto";

// Generated independently of the restore reader. All keys and payloads are
// synthetic. Exercise rotation with separate pin and encryption versions.
export function recoveryKeys() {
  return {
    environment: "test", encryption: { "1": randomBytes(32).toString("hex"), "2": randomBytes(32).toString("hex") },
    pins: { "3": randomBytes(32).toString("hex") },
  };
}

export function encryptedFixture(keys: ReturnType<typeof recoveryKeys>, field: string, version: 1 | 2 = 1) {
  const id = randomUUID();
  const header = randomBytes(16);
  header.writeUInt32BE(version);
  const ciphertext = createCipheriv("aes-256-gcm", Buffer.from(keys.encryption[version], "hex"), header.subarray(4));
  ciphertext.setAAD(Buffer.from(`ops/v1:test:${field}:${id}:${version}`));
  const plaintext = Buffer.from("synthetic@example.invalid");
  const body = Buffer.concat([ciphertext.update(plaintext), ciphertext.final()]);
  const value = Buffer.concat([header, ciphertext.getAuthTag(), body]);
  const email_digest = createHmac("sha256", Buffer.from(keys.pins["3"], "hex"))
    .update("ops/v1:test:verified_email:").update(plaintext).digest();
  return { id, field, value, email_digest, pin_version: 3 };
}
