import { createHash } from "node:crypto";
import { open, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { Readable } from "node:stream";
import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { isR2Endpoint } from "../../services/s3Endpoint";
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

export type ProductionMediaConfig = {
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
} & ({ provider?: undefined; region: string } | { provider: "r2"; region: "auto"; endpoint: string });
type SendObject = (
  command: GetObjectCommand, options: {abortSignal: AbortSignal}
) => Promise<{ContentLength?: number; Body?: unknown}>;

function productionSender(config: ProductionMediaConfig): SendObject {
  const {region,accessKeyId,secretAccessKey} = config;
  // Explicitly pin the endpoint as well as the credentials. A configured
  // SDK endpoint or default credential chain must never select the origin.
  const client = new S3Client({
    region, credentials: {accessKeyId, secretAccessKey},
    endpoint: config.provider === "r2" ? config.endpoint : "https://s3." + region + ".amazonaws.com",
    forcePathStyle: true, followRegionRedirects: false, maxAttempts: 1,
    useArnRegion: false, useAccelerateEndpoint: false, useDualstackEndpoint: false,
    useFipsEndpoint: false, disableMultiregionAccessPoints: true, disableS3ExpressSessionAuth: true,
    ...(config.provider === "r2" && { responseChecksumValidation: "WHEN_REQUIRED" }),
  });
  return (command, options) => client.send(command, options);
}

const uuid = "[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}";
const productionKey = new RegExp("^prod/" + uuid + "/" + uuid + "$");

export function productionAdminMedia(config: ProductionMediaConfig, injected?: SendObject): ReadOnlyMedia {
  const {bucket,region,accessKeyId,secretAccessKey} = config;
  const validDestination = config.provider === "r2"
    ? region === "auto" && isR2Endpoint(config.endpoint)
    : /^[a-z]{2}-(?:[a-z]+-){1,3}\d$/.test(region);
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket) || bucket.includes("..") ||
      /^\d+(?:\.\d+){3}$/.test(bucket) || !validDestination ||
      !accessKeyId?.trim() || !secretAccessKey?.trim()) throw new Error("Invalid private media configuration");
  const send = injected ?? productionSender(config);
  return {
    environment: "prod",
    async get(key) {
      if (!productionKey.test(key)) unavailable();
      const controller = new AbortController();
      let body: Readable | undefined;
      let timer: ReturnType<typeof setTimeout>;
      const timeout = new Promise<never>((_,reject) => {
        timer = setTimeout(() => {
          controller.abort();
          body?.destroy();
          reject(new AdminError(404,"media_not_found"));
        }, 3000);
      });
      async function read() {
        const result = await send(new GetObjectCommand({Bucket:bucket, Key:key}), {abortSignal:controller.signal});
        if (!(result.Body instanceof Readable)) unavailable();
        body = result.Body;
        try {
          const size = result.ContentLength;
          if (controller.signal.aborted || !size || !Number.isSafeInteger(size) || size>10_485_760 || size<1) unavailable();
          const data = Buffer.alloc(size);
          let offset = 0;
          for await (const chunk of body) {
            if (controller.signal.aborted || !(chunk instanceof Uint8Array) || chunk.byteLength>size-offset) unavailable();
            data.set(chunk,offset);
            offset += chunk.byteLength;
          }
          if (offset!==size || controller.signal.aborted) unavailable();
          return data;
        } finally { body.destroy(); }
      }
      try { return await Promise.race([read(),timeout]); }
      catch { return unavailable(); }
      finally { clearTimeout(timer!); }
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
