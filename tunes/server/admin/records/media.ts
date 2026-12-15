import { createHash } from "node:crypto";
import { open, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { AdminError, AdminImage } from "../endpoints";

export type ReadOnlyMedia = {
  environment: "local" | "qa" | "prod";
  get(key: string): Promise<Buffer>;
};
export type ImageMetadata = {
  environment: ReadOnlyMedia["environment"];
  type: AdminImage["type"];
  bytes: number;
  digest: string;
};

function unavailable(): never { throw new AdminError(404,"media_not_found"); }

// No implicit fallback root or write/delete API. Accept only the canonical
// object layout and refuse symlinks that leave the configured media root.
export function localAdminMedia(root: string): ReadOnlyMedia {
  if (!isAbsolute(root)) throw new Error("Expected an absolute media root");
  return {
    environment: "local",
    async get(key) {
      if (!/^local\/[a-f0-9-]{36}\/[a-f0-9-]{36}$/.test(key)) unavailable();
      const base = await realpath(resolve(root));
      const actual = await realpath(join(base,...key.split("/")));
      if (relative(base,actual) !== key.split("/").join(sep)) unavailable();
      const file = await open(actual,"r");
      try {
        const stat = await file.stat();
        if (!stat.isFile() || stat.size<1 || stat.size>10_485_760) unavailable();
        return await file.readFile({signal:AbortSignal.timeout(3000)});
      } finally { await file.close(); }
    },
  };
}

export async function loadAdminImage(
  storage: ReadOnlyMedia, accountId: string, mediaId: string,
  expected: ImageMetadata, reauthorize: () => Promise<ImageMetadata>,
) {
  if (storage.environment !== expected.environment || !Number.isSafeInteger(expected.bytes) ||
      expected.bytes<1 || expected.bytes>10_485_760) unavailable();
  const key = [storage.environment,accountId,mediaId].join("/");
  const data = await storage.get(key).catch(unavailable);
  if (data.length!==expected.bytes || createHash("sha256").update(data).digest("hex")!==expected.digest) unavailable();
  const current = await reauthorize();
  if (current.digest!==expected.digest || current.environment!==expected.environment ||
      current.bytes!==expected.bytes || current.type!==expected.type) unavailable();
  return new AdminImage(data,current.type);
}
