import { createHmac, randomUUID } from "node:crypto";
import type { Pool } from "pg";
import request from "supertest";
import { expect } from "vitest";
import type { createCanonicalApp } from "../../auth/canonicalApp";
import { ensureInitialAccount } from "../../auth/initialAccount";

/** Create an incomplete, private publisher before exercising the owner read. */
export async function createOwnerFixture(
  pool: Pool, composed: ReturnType<typeof createCanonicalApp>, secret: string, prefix: string,
) {
  const userId = `${prefix}-${randomUUID()}`;
  await pool.query("INSERT INTO auth_user(id,name,email) VALUES($1,'Owner',$2)", [userId, `${userId}@example.invalid`]);
  await pool.query("INSERT INTO auth_account(id,account_id,provider_id,user_id,updated_at) VALUES($1,$2,'google',$3,now())",
    [randomUUID(), `google-${userId}`, userId]);
  const { accountId } = await ensureInitialAccount(pool, userId);
  const context = await composed.auth.$context;
  const session = await context.internalAdapter.createSession(userId, false);
  const signature = createHmac("sha256", secret).update(session.token).digest("base64");
  const cookie = `${context.authCookies.sessionToken.name}=${session.token}.${signature}`;
  const me = await request(composed.app).get("/api/explorers/v1/me").set("cookie", cookie);
  expect(me.status).toBe(200);
  expect(me.body.account).toMatchObject({ id: accountId, publicProfile: false, onboardingStatus: "incomplete" });
  return { userId, accountId, cookie, sessionId: session.id, revision: me.body.account.revision as number };
}
