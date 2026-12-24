import { z } from "zod/v3";

export const CLAIM_CONTINUATION_PATH = "/claim/continue";
const CLAIM_API_PATH = "/api/explorers/v1/claim";

const targetSchema = z.object({
  displayName: z.string(),
  username: z.string().regex(/^[a-zA-Z0-9_-]+$/),
  photoUrl: z.string().nullable(),
  expectedInstagramHandle: z.string().nullable(),
});

const stateSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("signedOut") }),
  z.object({ kind: z.literal("signedIn"), connectedInstagramHandle: z.string().nullable() }),
  z.object({
    kind: z.literal("blocked"),
    reason: z.enum(["alreadyClaimed", "ambiguous", "existingProfile"]),
  }),
]);

const statusSchema = z.object({ target: targetSchema, state: stateSchema });

export type ClaimTarget = z.infer<typeof targetSchema>;
export type ClaimState = z.infer<typeof stateSchema>;

function claimRequest(path: string, method: "GET" | "POST", signal: AbortSignal) {
  return fetch(path, { method, credentials: "include", cache: "no-store", redirect: "error", signal });
}

export async function readClaimStatus(signal: AbortSignal) {
  const response = await claimRequest(CLAIM_API_PATH, "GET", signal);
  if (response.status === 404) return null;
  if (response.status !== 200) throw new Error("Could not check claim status");

  const result = statusSchema.safeParse(await response.json().catch(() => null));
  return result.success ? result.data : null;
}

export async function startClaimGoogleSignIn(signal: AbortSignal) {
  if (localStorage.getItem("explorers-logout-pending")) throw new Error("Finish signing out first");

  // Better Auth admits claim sign-in only after the claim service issues a browser-bound intent.
  const response = await fetch("/api/auth/sign-in/social", {
    method: "POST", credentials: "include", cache: "no-store", redirect: "error", signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      provider: "google",
      callbackURL: CLAIM_CONTINUATION_PATH,
      errorCallbackURL: CLAIM_CONTINUATION_PATH,
      newUserCallbackURL: CLAIM_CONTINUATION_PATH,
    }),
  });
  if (!response.ok) throw new Error("Could not start Google sign-in");

  const body = z.object({ url: z.string() }).parse(await response.json());
  const url = new URL(body.url);
  if (url.origin !== "https://accounts.google.com" || url.username || url.password) {
    throw new Error("Invalid Google authorization URL");
  }
  return url.href;
}

export async function startClaimInstagramConnection(signal: AbortSignal) {
  const response = await claimRequest(`${CLAIM_API_PATH}/instagram`, "POST", signal);
  if (response.status !== 200) throw new Error("Could not start Instagram connection");

  const body = z.object({ authorizationUrl: z.string() }).parse(await response.json());
  const url = new URL(body.authorizationUrl);
  if (url.origin !== "https://www.instagram.com" || url.pathname !== "/oauth/authorize" || url.username || url.password) {
    throw new Error("Invalid Instagram authorization URL");
  }
  return url.href;
}

export async function confirmProfileClaim(signal: AbortSignal) {
  const response = await claimRequest(`${CLAIM_API_PATH}/confirm`, "POST", signal);
  if (response.status !== 204) throw new Error("Could not confirm claim");
}

export async function readProfileClaimAvailability(handle: string, signal: AbortSignal) {
  const response = await fetch(`${CLAIM_API_PATH}/availability/${encodeURIComponent(handle)}`, {
    method: "GET", credentials: "omit", cache: "no-store", redirect: "error", signal,
  });
  return response.status === 204;
}

export async function startProfileClaim(handle: string, signal: AbortSignal) {
  const response = await fetch(`${CLAIM_API_PATH}/start`, {
    method: "POST", credentials: "include", cache: "no-store", redirect: "error", signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ handle }),
  });
  if (response.status === 404) return false;
  if (response.status !== 204) throw new Error("Could not start claim");
  return true;
}
