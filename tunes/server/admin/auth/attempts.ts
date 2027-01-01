import {reviewDestination} from "../../../shared/admin/seedWorkspace";
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { Pool } from "pg";
import { createGoogleProvider, type GoogleIdentity, type GoogleProvider, UnmanagedGoogleIdentityError } from "./google";
import { type AuthKeys, openVerifier, pin, seal, validateKeys } from "./keys";

export const adminApi = "/api/explorers/v1/admin";
const production = "https://explorers.earth";
const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/;
const randomSecret = () => randomBytes(32).toString("base64url");
const secret = /^[A-Za-z0-9_-]{43}$/;
const digest = (value: string) => createHash("sha256").update(value).digest();

export class EntryDenied extends Error {
  readonly status = 403;
  constructor() { super("Sign-in denied"); }
}

export type SessionGeneration = {
  sessionId: string; sessionGeneration: string; tokenDigest: Buffer;
};
type Inspection = { purpose: "inspection"; accountId: string; purposeDigest: Buffer };
type Challenge = { purpose: "reauthenticate"; actionId: string; previewId: string };
type SignIn = { purpose: "sign_in" };
export type StartIntent = { origin: string } & ((SignIn & { returnPath?: string }) |
  ((Inspection | Challenge) & { session: SessionGeneration }));
export type Redirect = { location: URL; browserBinding: string };
export type VerifiedFounder = {
  grantId: string; grantVersion: string; attemptId: string; returnPath: string; verifiedAt: Date;
} & (SignIn | Inspection | Challenge);

type Config = {
  origin: string; clientId: string; creatorClientId: string; clientSecret: string;
  keys: AuthKeys; pool: Pick<Pool,"query">;
};
type Spent = { attempt_id: string; encrypted: Buffer; nonce_hash: Buffer; pin_version: number };
type Approval = {
  grant_id: string; grant_version: string; verified_at: Date; purpose: StartIntent["purpose"];
  account_id: string; purpose_digest: Buffer; action_id: string; preview_id: string; return_path: string;
};

export function adminRedirect(environment: AuthKeys["environment"], origin: string) {
  const url = new URL(origin);
  if (url.origin !== origin || url.protocol !== "https:" ||
      (environment === "test" ? origin === production : environment !== "production" || origin !== production)) {
    throw new Error("Invalid admin origin");
  }
  return origin + adminApi + "/auth/callback/google";
}

export function safeReturnPath(path: string): string {
  if (path === "/super-admin" || path === "/super-admin/seeding/pilot") return path;
  if (typeof path !== "string" || path.length > 100) throw new EntryDenied();
  if (reviewDestination(path)) return path;
  const parts = path.split("/");
  const section = parts[2];
  if (parts[0] === "" && parts[1] === "super-admin" &&
      ((parts.length === 3 && ["accounts","users","content","inbox","analytics","operations","audit","settings"].includes(section))
      || (parts.length === 4 && ["inbox","users","accounts","audit"].includes(section) && uuid.test(parts[3])))) return path;
  throw new EntryDenied();
}

function destination(intent: StartIntent) {
  switch (intent.purpose) {
    case "sign_in": return safeReturnPath(intent.returnPath ?? "/super-admin");
    case "inspection":
      if (!Buffer.isBuffer(intent.purposeDigest) || intent.purposeDigest.length !== 32) throw new EntryDenied();
      return safeReturnPath("/super-admin/accounts/" + intent.accountId);
    case "reauthenticate":
      if (!uuid.test(intent.actionId)) throw new EntryDenied();
      return safeReturnPath("/super-admin/audit/" + intent.previewId);
    default: throw new EntryDenied();
  }
}

function approve(row: Approval, attemptId: string): VerifiedFounder {
  const base = { grantId: row.grant_id, grantVersion: row.grant_version, attemptId,
    verifiedAt: row.verified_at, returnPath: safeReturnPath(row.return_path) };
  switch (row.purpose) {
    case "sign_in": return { ...base, purpose: row.purpose };
    case "inspection":
      if (base.returnPath !== "/super-admin/accounts/" + row.account_id) throw new EntryDenied();
      return { ...base, purpose: row.purpose, accountId: row.account_id, purposeDigest: row.purpose_digest };
    case "reauthenticate":
      if (base.returnPath !== "/super-admin/audit/" + row.preview_id) throw new EntryDenied();
      return { ...base, purpose: row.purpose, actionId: row.action_id, previewId: row.preview_id };
    default: throw new EntryDenied();
  }
}

function validResponse(callback: URL, redirectUri: string) {
  const base = new URL(callback);
  base.search = "";
  const params = callback.searchParams;
  return base.href === redirectUri && params.getAll("state").length === 1 &&
    params.getAll("code").length === 1 && !!params.get("code") && !params.has("error") &&
    params.getAll("iss").length <= 1 && (!params.has("iss") || params.get("iss") === "https://accounts.google.com")
    && !params.has("id_token") && !params.has("access_token");
}

// Construct once in the private process. An injected test issuer is never
// accepted for a production deployment. No public-auth import or fallback.
export function createAdminAuth(config: Config, synthetic?: GoogleProvider) {
  const { origin, clientId, creatorClientId, clientSecret, pool } = config;
  const keys = structuredClone(config.keys);
  validateKeys(keys);
  const env = keys.environment;
  const redirectUri = adminRedirect(env, origin);
  if (synthetic && env !== "test" || !pool || ![clientId, creatorClientId, clientSecret].every(
    value => typeof value === "string" && /^\S+$/.test(value)) || clientId === creatorClientId) {
    throw new Error("Admin authentication configuration unavailable");
  }
  const provider = synthetic ?? createGoogleProvider({ clientId, clientSecret, redirectUri });

  async function startAdminAuth(intent: StartIntent): Promise<Redirect> {
    if (intent.origin !== origin) throw new EntryDenied();
    const path = destination(intent);
    const id = randomUUID();
    const browserBinding = randomSecret();
    const state = randomSecret(), nonce = randomSecret(), verifier = randomSecret();
    const location = await provider.authorization({ state, nonce, verifier });
    // Authenticated ciphertext binds both PKCE and the expected nonce to
    // this row, deployment, client and callback across a process restart.
    const ciphertext = seal(keys, "auth_attempts.verifier_ciphertext", id,
      JSON.stringify({ nonce, verifier, clientId, redirectUri }));
    const session = intent.purpose === "sign_in" ? null : intent.session;
    const action = intent.purpose === "reauthenticate" ? intent : null;
    const inspection = intent.purpose === "inspection" ? intent : null;
    const { rows } = await pool.query<{ admitted:boolean }>(
      "SELECT ops.begin_admin_auth($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) AS admitted",
      [env, id, digest(state), digest(nonce), digest(browserBinding), ciphertext, path, intent.purpose,
        session?.sessionId, session?.sessionGeneration, session?.tokenDigest, action?.actionId,
        action?.previewId, inspection?.accountId, inspection?.purposeDigest]);
    if (rows[0]?.admitted !== true) throw new EntryDenied();
    return { location, browserBinding };
  }

  async function discardAdminAuth(callback: URL) {
    const state = callback.searchParams.get("state");
    if (!state || !secret.test(state)) return;
    // A known state still gets spent if no unique binding accompanies it.
    await pool.query("SELECT * FROM ops.take_admin_auth($1,$2,NULL,NULL,NULL,NULL)", [env,digest(state)]);
  }

  async function finishAdminAuth(callback: URL, browserBinding: string, activeSession: SessionGeneration | null): Promise<VerifiedFounder> {
    const state = callback.searchParams.get("state");
    if (!state || !secret.test(state)) throw new EntryDenied();
    if (!secret.test(browserBinding)) {
      await discardAdminAuth(callback);
      throw new EntryDenied();
    }
    const stateHash = digest(state), bindingHash = digest(browserBinding);
    const token = activeSession?.tokenDigest ?? null;
    // Separate committed call. A cancellation, provider outage or crash
    // cannot turn a failed exchange into a reusable verifier.
    const taken = await pool.query<Spent>("SELECT * FROM ops.take_admin_auth($1,$2,$3,$4,$5,$6)",
      [env, stateHash, bindingHash, activeSession?.sessionId, activeSession?.sessionGeneration, token]);
    const attempt = taken.rows[0];
    if (!attempt || taken.rows.length !== 1) throw new EntryDenied();
    const { attempt_id: id, pin_version: version } = attempt;
    let proof: {nonce:string;verifier:string;clientId:string;redirectUri:string};
    try {
      proof = JSON.parse(openVerifier(keys, id, attempt.encrypted));
      if (!Object.hasOwn(keys.pins, version)) throw new Error("Missing pin version");
    } catch {
      await pool.query("SELECT * FROM ops.finish_admin_auth($1,$2,$3,$4,$5,$6,NULL,NULL,false)",
        [env,id,stateHash,bindingHash,token,version]);
      throw Object.assign(new Error("Verification unavailable"), { status: 503 });
    }
    let identity: GoogleIdentity | undefined;
    let managed = false;
    if (validResponse(callback, redirectUri) && proof.clientId === clientId && proof.redirectUri === redirectUri
        && secret.test(proof.nonce) && secret.test(proof.verifier)
        && timingSafeEqual(digest(proof.nonce), attempt.nonce_hash)) {
      try {
        identity = await provider.verify({ callback, state, verifier: proof.verifier, nonce: proof.nonce });
        managed = true;
      } catch (error) {
        if (error instanceof UnmanagedGoogleIdentityError) identity = error.identity;
      }
    }
    if (identity?.issuer !== "https://accounts.google.com") identity = undefined;
    const result = await pool.query<Approval>(
      "SELECT * FROM ops.finish_admin_auth($1,$2,$3,$4,$5,$6,$7,$8,$9)",
      [env, id, stateHash, bindingHash, token, version,
        identity && pin(keys, "google_subject", identity.subject, version),
        identity && pin(keys, "verified_email", identity.email, version), managed]);
    if (result.rows.length !== 1 || !identity || !managed) throw new EntryDenied();
    return approve(result.rows[0], id);
  }
  return { startAdminAuth, finishAdminAuth, discardAdminAuth };
}
