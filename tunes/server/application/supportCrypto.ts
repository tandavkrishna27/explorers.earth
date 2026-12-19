import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

// Keep the support ring separate. The recovery process recognizes the same
// authenticated ops/v1 envelope and row identifiers.
export type SupportKeys = {
  environment: "test" | "production";
  encryptionVersion: number;
  encryption: Record<string,string>;
};
type Field = "tickets.subject_ciphertext" | "ticket_messages.body_ciphertext"
  | "support_account_notes.body_ciphertext"
  | "support_chat_messages.body_ciphertext" | "support_chat_revisions.body_ciphertext"
  | "ticket_contacts.guest_name_ciphertext" | "ticket_contacts.reply_address_ciphertext";

function key(keys: SupportKeys, version: number) {
  if (!Number.isSafeInteger(version) || version <= 0 || version>2147483647 ||
    !Object.hasOwn(keys.encryption,version) || !/^[a-f0-9]{64}$/.test(keys.encryption[version])) {
    throw new Error("Missing support key");
  }
  return Buffer.from(keys.encryption[version],"hex");
}

function context(keys: SupportKeys, field: Field, id: string, version: number) {
  return Buffer.from(["ops/v1",keys.environment,field,id,version].join(":"));
}

export function sealSupport(keys:SupportKeys, field:Field, id:string, value:string) {
  const version = keys.encryptionVersion;
  const header = randomBytes(16);
  const cipher = createCipheriv("aes-256-gcm",key(keys,version),header.subarray(4));
  header.writeUInt32BE(version);
  cipher.setAAD(context(keys,field,id,version));
  const encrypted = Buffer.concat([cipher.update(value,"utf8"),cipher.final()]);
  return Buffer.concat([header,cipher.getAuthTag(),encrypted]);
}

export function openSupport(keys:SupportKeys, field:Field, id:string, envelope:Buffer) {
  const version = envelope.readUInt32BE(0);
  const cipher = createDecipheriv("aes-256-gcm",key(keys,version),envelope.subarray(4,16));
  cipher.setAAD(context(keys,field,id,version));
  cipher.setAuthTag(envelope.subarray(16,32));
  return Buffer.concat([cipher.update(envelope.subarray(32)),cipher.final()]).toString("utf8");
}
