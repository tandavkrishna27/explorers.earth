import { randomUUID } from "node:crypto";
import pg from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createCanonicalApp } from "../auth/canonicalApp";
import { resolveExplorersAuthConfig } from "../auth/betterAuth";
import { claimIntentCookie, claimOAuthReturnURLs, createClaimIntent } from "../auth/claimContinuation";
import { createRecoveryIntent, recoveryIntentCookie } from "../auth/recoveryCallback";

const config = resolveExplorersAuthConfig({
  EXPLORERS_PUBLIC_ORIGIN: "http://127.0.0.1:51474",
  EXPLORERS_AUTH_SECRET: "claim-fixture-auth-secret-".repeat(3),
  GOOGLE_CLIENT_ID: "fixture-google",
  GOOGLE_CLIENT_SECRET: "fixture-only-secret",
});
let pool: pg.Pool;
beforeAll(() => { pool = new pg.Pool({ connectionString: process.env.DATABASE_URL_TEST, max: 5 }); });
afterAll(async () => { await pool?.end(); });

function cookies(response: { headers: Record<string, unknown> }): string[] {
  return ((response.headers["set-cookie"] as string[] | undefined) ?? []).map(header => header.split(";")[0]);
}

async function fixture() {
  const intent = createClaimIntent(config.secret);
  const value = `${claimIntentCookie(config).name}=${intent.value}`;
  const pending = new Set<string>();
  const claims = {
    canStart: vi.fn(async (intentId: string) => intentId === intent.intentId),
    bindGoogleSession: vi.fn(async ({ userId }: { userId: string }) => { pending.add(userId); }),
    hasPendingClaim: vi.fn(async (_tx: unknown, userId: string) => pending.has(userId)),
  };
  const composed = createCanonicalApp(pool, config, { profileClaimIdentity: claims });
  const context = await composed.auth.$context;
  const google = context.socialProviders.find(provider => provider.id === "google");
  if (!google) throw Error("Missing Google test provider");
  const subject = randomUUID(), email = `${subject}@example.invalid`;
  google.validateAuthorizationCode = async () => ({ accessToken: "synthetic-test-token", tokenType: "Bearer" });
  google.getUserInfo = async () => ({
    user: { id: subject, name: "Claimant", email, emailVerified: true, image: null },
    data: { sub: subject, email, email_verified: true },
  });
  const recovery = `${recoveryIntentCookie}=${createRecoveryIntent(config.secret)}`;
  async function start() {
    const response = await request(composed.app).post("/api/auth/sign-in/social").set("Origin", config.baseURL)
      .set("Cookie", [value, recovery].join("; ")).send({ provider: "google", ...claimOAuthReturnURLs }).expect(200);
    const state = new URL(response.body.url).searchParams.get("state");
    if (!state) throw Error("Missing OAuth state");
    return { state, stateCookies: cookies(response) };
  }
  return { app: composed.app, claims, intent, value, recovery, pending, start, sessionName: context.authCookies.sessionToken.name };
}

describe("Google continuation for a first-profile claim", () => {
  it("keeps the claim separate from recovery and defers normal provisioning after Google verification", async () => {
    const { app, claims, intent, value, recovery, pending, start, sessionName } = await fixture();
    const { state, stateCookies } = await start();
    const callback = await request(app).get("/api/auth/callback/google").query({ code: "fixture-code", state })
      .set("Cookie", [value, recovery, ...stateCookies].join("; ")).expect(302);
    expect(callback.headers.location).toBe("/claim/continue");
    expect(claims.bindGoogleSession).toHaveBeenCalledExactlyOnceWith({
      intentId: intent.intentId, userId: expect.any(String), sessionId: expect.any(String),
    });
    const sessionCookie = cookies(callback).find(header => header.startsWith(`${sessionName}=`) && header !== `${sessionName}=`);
    expect(sessionCookie).toBeTruthy();
    const userId = claims.bindGoogleSession.mock.calls[0][0].userId;
    const me = () => request(app).get("/api/explorers/v1/me").set("Cookie", sessionCookie!);
    await Promise.all([me().expect(409), me().expect(409)]);
    expect((await pool.query("SELECT 1 FROM initial_account_bindings WHERE user_id=$1", [userId])).rowCount).toBe(0);
    pending.clear();
    await me().expect(200);
  });

  it("removes the new session if the verified browser no longer holds the original claim intent", async () => {
    const { app, claims, start, sessionName } = await fixture();
    const { state, stateCookies } = await start();
    const changed = `${claimIntentCookie(config).name}=${createClaimIntent(config.secret).value}`;
    const callback = await request(app).get("/api/auth/callback/google").query({ code: "fixture-code", state })
      .set("Cookie", [changed, ...stateCookies].join("; ")).expect(302);
    expect(callback.headers.location).toBe(`${config.baseURL}/claim/continue?error=claim_unavailable`);
    expect(claims.bindGoogleSession).not.toHaveBeenCalled();
    expect(cookies(callback).some(header => header.startsWith(`${sessionName}=`) && header !== `${sessionName}=`)).toBe(false);
  });

  it("will not start claim OAuth when the claim path has no mounted authority", async () => {
    const { app } = createCanonicalApp(pool, config);
    const value = `${claimIntentCookie(config).name}=${createClaimIntent(config.secret).value}`;
    await request(app).post("/api/auth/sign-in/social").set("Origin", config.baseURL).set("Cookie", value)
      .send({ provider: "google", ...claimOAuthReturnURLs }).expect(403);
  });
});
