import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const claimContinuationPath = "/claim/continue";
export const claimIntentLifetimeSeconds = 300;
export const claimOAuthReturnURLs = Object.freeze({
  callbackURL: claimContinuationPath,
  errorCallbackURL: claimContinuationPath,
  newUserCallbackURL: claimContinuationPath,
});

export function claimIntentCookie(config: { baseURL: string }) {
  const secure = config.baseURL.startsWith("https:");
  return {
    name: secure ? "__Host-explorers_claim_intent" : "explorers_claim_intent",
    options: { httpOnly: true, secure, sameSite: "lax" as const, path: "/" },
  };
}

function signIntent(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(`explorers:public-claim-intent:v1:${payload}`).digest("base64url");
}

/** The cookie carries a nonce and issuance time. Profile and identity data stay on the server. */
export function createClaimIntent(secret: string, now = Date.now()): { intentId: string; value: string } {
  const intentId = randomBytes(32).toString("base64url");
  const payload = `${intentId}.${now}`;
  return { intentId, value: `${payload}.${signIntent(payload, secret)}` };
}

export function readClaimIntent(cookie: unknown, secret: string, now = Date.now()): string | null {
  if (typeof cookie !== "string") return null;
  const match = /^([A-Za-z0-9_-]{43})\.(0|[1-9][0-9]{0,15})\.([A-Za-z0-9_-]{43})$/.exec(cookie);
  if (!match || match[0] !== cookie) return null;
  const [, nonce, timestamp, signature] = match;
  const issuedAt = Number(timestamp);
  if (!Number.isSafeInteger(issuedAt) || issuedAt > now || now - issuedAt >= claimIntentLifetimeSeconds * 1000) return null;

  const expected = signIntent(`${nonce}.${timestamp}`, secret);
  return timingSafeEqual(Buffer.from(signature, "ascii"), Buffer.from(expected, "ascii")) ? nonce : null;
}

type SocialSignIn = {
  provider?: unknown;
  idToken?: unknown;
  callbackURL?: unknown;
  errorCallbackURL?: unknown;
  newUserCallbackURL?: unknown;
};

type ClaimOAuthStart =
  | { kind: "ordinary" }
  | { kind: "invalid" }
  | { kind: "claim"; serverContext: { explorersClaimIntent: string } };

function isClaimDestination(destination: unknown, baseURL: string): boolean {
  if (typeof destination !== "string") return false;
  const url = URL.parse(destination, baseURL);
  if (!url || url.origin !== baseURL) return false;
  try {
    return decodeURIComponent(url.pathname).replace(/\/+$/, "").toLowerCase() === claimContinuationPath;
  } catch {
    return false;
  }
}

/** Resolve Better Auth's social start before it writes OAuth state or issues a session. */
export function resolveClaimOAuthStart(
  body: SocialSignIn | undefined, cookie: unknown, config: { baseURL: string; secret: string }, now = Date.now(),
): ClaimOAuthStart {
  const destinations = [body?.callbackURL, body?.errorCallbackURL, body?.newUserCallbackURL];
  if (!destinations.some(destination => isClaimDestination(destination, config.baseURL))) return { kind: "ordinary" };
  if (body?.provider !== "google" || body.idToken !== undefined
    || !destinations.every(destination => destination === claimContinuationPath)) return { kind: "invalid" };

  const nonce = readClaimIntent(cookie, config.secret, now);
  return nonce ? { kind: "claim", serverContext: { explorersClaimIntent: nonce } } : { kind: "invalid" };
}

/** Correlate the original browser cookie with the marker from Better Auth's server context. */
export function verifyClaimOAuthContinuation(
  cookie: unknown, serverIntent: unknown, secret: string, now = Date.now(),
): string | null {
  const nonce = readClaimIntent(cookie, secret, now);
  return nonce && nonce === serverIntent ? nonce : null;
}
