import type { PoolClient } from "pg";

export type AdminContext = Readonly<{
  grantId: string;
  grantVersion: string;
  sessionId: string;
  sessionGeneration: string;
  environment: string;
  requestId: string;
  verifiedAt: Date;
  now: Date;
  signal: AbortSignal;
}>;

type Reader = { connect(): Promise<PoolClient> };
const authorities = new WeakMap<AdminContext, { pool: Reader; parameters: (Buffer | string)[] }>();
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
function positiveVersion(value: string) {
  return typeof value === "string" && /^[1-9][0-9]{0,18}$/.test(value) && BigInt(value) <= 9223372036854775807n;
}

// The session guard supplies a server-resolved identity. No principal, pool or
// proof is accepted from a request body. SQL rechecks the binding on every use.
export function createAdminContext(pool: Reader, identity: AdminContext & { tokenDigest: Buffer }): AdminContext {
  const { grantId, grantVersion, sessionId, sessionGeneration, environment, requestId, signal, tokenDigest } = identity;
  const verified = identity.verifiedAt.getTime();
  const now = identity.now.getTime();
  if (![grantId, sessionId, requestId].every(id => typeof id === "string" && uuid.test(id))
    || !positiveVersion(grantVersion) || !positiveVersion(sessionGeneration)
    || typeof environment !== "string" || !/^[a-z][a-z0-9_-]{0,31}$/.test(environment)
    || !Number.isFinite(verified) || !Number.isFinite(now) || verified > now
    || !Buffer.isBuffer(tokenDigest) || tokenDigest.length !== 32 || !(signal instanceof AbortSignal)) {
    throw new Error("Invalid admin session context");
  }
  const ctx = Object.freeze({
    grantId, grantVersion, sessionId, sessionGeneration, environment, requestId, signal,
    get verifiedAt() { return new Date(verified); },
    get now() { return new Date(now); },
  });
  authorities.set(ctx, {
    pool, parameters: [grantId, grantVersion, sessionId, sessionGeneration, Buffer.from(tokenDigest), environment, requestId],
  });
  return ctx;
}

export function adminAuthority(ctx: AdminContext) {
  const authority = authorities.get(ctx);
  if (!authority) throw new Error("Unknown admin session context");
  return authority;
}
