import { randomBytes } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute } from "node:path";
import { checkServerIdentity } from "node:tls";
import pg from "pg";
import { z } from "zod";
import type { GoogleProvider } from "../server/admin/auth/google";
import { applyGrant, type GrantChange } from "../server/admin/auth/grants";
import { validateKeys } from "../server/admin/auth/keys";
import { receiveCallback } from "./admin-operator/enrollment";

const environment = z.enum(["test", "production"]);
const database = {
  environment,
  databaseUrl: z.string().transform((value): pg.PoolConfig => {
    const url = new URL(value);
    const loopback = url.hostname === "127.0.0.1" || url.hostname === "[::1]";
    const verified = url.search === "?sslmode=verify-full";
    if (!["postgresql:", "postgres:"].includes(url.protocol) || !url.hostname || url.hostname.includes("%")
        || !url.username || !url.password || url.port === "0" || url.pathname.length <= 1 || url.hash
        || (!verified && (!loopback || url.search))) throw new Error("Invalid operator database endpoint");
    const host = url.hostname.startsWith("[") ? url.hostname.slice(1, -1) : url.hostname;
    // Pass explicit fields. pg reparses connectionString and its query overrides
    // TLS options. Bind the certificate check to the approved host, including IPs.
    return {
      host, port: Number(url.port || 5432), database: decodeURIComponent(url.pathname.slice(1)),
      user: decodeURIComponent(url.username), password: decodeURIComponent(url.password),
      ssl: verified ? {
        rejectUnauthorized: true,
        checkServerIdentity: (_name, certificate) => checkServerIdentity(host, certificate),
      } : false,
    };
  }),
};
const setup = z.strictObject({
  ...database,
  google: z.strictObject({
    clientId: z.string().min(1), clientSecret: z.string().min(1),
    redirectUri: z.string().refine(value => {
      const port = Number(URL.parse(value)?.port);
      return port >= 1024 && value === "http://127.0.0.1:" + port + "/operator/enrollment/google";
    }),
  }),
  keys: z.strictObject({
    environment, encryptionVersion: z.number(), pinVersion: z.number(),
    encryption: z.record(z.string(), z.string()), pins: z.record(z.string(), z.string()),
  }),
});

const record = {
  environment, reference: z.uuid(), issuedAt: z.iso.datetime(), expiresAt: z.iso.datetime(),
};
const identity = z.strictObject({
  issuer: z.literal("https://accounts.google.com"), subject: z.string().regex(/^[!-~]{1,255}$/), email: z.email(),
});
const predecessor = z.strictObject({ id: z.uuid(), version: z.string().regex(/^[1-9][0-9]{0,18}$/), revoked: z.boolean() });
const approval = z.discriminatedUnion("operation", [
  z.strictObject({ ...record, operation: z.literal("bootstrap"), identity }),
  z.strictObject({ ...record, operation: z.literal("replace"), identity, predecessor }),
  z.strictObject({ ...record, operation: z.literal("revoke"), predecessor }),
]);

type Browser = { provider?: GoogleProvider; receive?: typeof receiveCallback; publish?: (url: URL) => void };

export async function prepareOperation(
  args: string[], rawConfig: unknown, rawApproval: unknown, browser: Browser = {},
): Promise<{ connection: pg.PoolConfig; change: GrantChange }> {
  const approved = approval.parse(rawApproval);
  const { reference, environment, operation } = approved;
  const issuedAt = new Date(approved.issuedAt);
  const expiresAt = new Date(approved.expiresAt);
  const checkWindow = () => {
    const now = Date.now();
    if (!(issuedAt.getTime() <= now && now < expiresAt.getTime() && expiresAt.getTime() - issuedAt.getTime() <= 300000)) {
      throw new Error("Invalid approval window");
    }
  };
  checkWindow();
  if (args.length !== 1 || args[0] !== operation) throw new Error("Command does not match approval");
  const common = { reference, environment, issuedAt, expiresAt };
  if (operation === "revoke") {
    const config = z.strictObject(database).parse(rawConfig);
    if (config.environment !== environment || approved.predecessor.revoked) throw new Error("Invalid revocation");
    return { connection: config.databaseUrl, change: { ...common, operation, predecessor: approved.predecessor } };
  }

  const { google, keys, databaseUrl: connection, environment: deployment } = setup.parse(rawConfig);
  validateKeys(keys);
  if (deployment !== environment || keys.environment !== environment) throw new Error("Deployment mismatch");
  const provider = browser.provider ?? (await import("../server/admin/auth/google")).createGoogleProvider(google);
  const random = () => randomBytes(32).toString("base64url");
  const binding = { state: random(), nonce: random(), verifier: random() };
  checkWindow();
  const authorization = await provider.authorization(binding);
  checkWindow();
  const callback = await (browser.receive ?? receiveCallback)(
    { authorization, redirectUri: google.redirectUri, expiresAt },
    browser.publish ?? (() => { throw new Error("Private launch file required"); }),
  );
  checkWindow();
  const verified = await provider.verify({ ...binding, callback });
  checkWindow();
  if (verified.issuer !== approved.identity.issuer || verified.subject !== approved.identity.subject
      || verified.email !== approved.identity.email) throw new Error("Identity does not match approval");
  const enrollment = { ...common, keys, identity: verified };
  return { connection, change: operation === "bootstrap" ? { ...enrollment, operation }
    : { ...enrollment, operation, predecessor: approved.predecessor } };
}

function readPrivate(path: string | undefined): unknown {
  if (!path || !isAbsolute(path) || !process.geteuid) throw new Error("Private operator file required");
  const parent = lstatSync(dirname(path));
  if (!parent.isDirectory() || parent.uid !== process.geteuid() || (parent.mode & 0o077)) throw new Error("Private directory required");
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const file = fstatSync(fd);
    if (!file.isFile() || file.uid !== process.geteuid() || (file.mode & 0o077) || file.size > 65536) {
      throw new Error("Unsafe operator input");
    }
    return JSON.parse(readFileSync(fd, "utf8"));
  } finally {
    closeSync(fd);
  }
}

async function run() {
  const config = readPrivate(process.env.ADMIN_OPERATOR_CONFIG);
  const recordPath = process.env.ADMIN_OPERATOR_APPROVAL;
  const independent = readPrivate(recordPath);
  const launchFile = recordPath + ".start";
  let published = false;
  try {
    const { connection, change } = await prepareOperation(process.argv.slice(2), config, independent, {
      publish(start) {
        writeFileSync(launchFile, start.href, { flag: "wx", mode: 0o600 });
        published = true;
        console.info("Open the private .start link in the controlled browser on this host.");
      },
    });
    const pool = new pg.Pool({ ...connection, max: 1, connectionTimeoutMillis: 3000 });
    try { await applyGrant(pool, change); }
    finally { await pool.end(); }
  } finally {
    if (published) unlinkSync(launchFile);
  }
}

if ((import.meta as ImportMeta & { main: boolean }).main) {
  run().then(() => console.info("Operator change committed.")).catch(() => {
    // Do not print provider errors, callback data, credentials or approval fields.
    console.error("Operator change unconfirmed. Review private configuration and audit before retrying.");
    process.exitCode = 1;
  });
}
