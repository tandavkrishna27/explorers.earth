import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createProfileClaimIntents } from "../application/profileClaimIntents";
import { ensureInitialAccount } from "../auth/initialAccount";

let pool: pg.Pool;
beforeAll(() => { pool = new pg.Pool({ connectionString: process.env.DATABASE_URL_TEST, max: 5 }); });
afterAll(async () => { await pool?.end(); });

async function fixture() {
  const userId = randomUUID();
  await pool.query("INSERT INTO auth_user(id,name,email) VALUES ($1,'Claim test',$2)", [userId, `${userId}@example.invalid`]);
  await pool.query(`INSERT INTO auth_account(id,account_id,provider_id,user_id,updated_at)
    VALUES ($1,$2,'google',$3,now())`, [randomUUID(), randomUUID(), userId]);
  async function session() {
    const sessionId = randomUUID();
    await pool.query(`INSERT INTO auth_session(id,user_id,token,expires_at,updated_at)
      VALUES ($1,$2,$3,(clock_timestamp() AT TIME ZONE 'UTC')+interval '30 minutes',now())`, [sessionId, userId, randomUUID()]);
    return { userId, sessionId };
  }
  const { rows: [account] } = await pool.query<{ id: string }>("INSERT INTO creator_accounts DEFAULT VALUES RETURNING id");
  return {
    userId, session, target: { accountId: account.id, publicationId: randomUUID(), revision: "1" },
    intents: createProfileClaimIntents(pool), nonce: () => randomBytes(32).toString("base64url"),
  };
}

describe("durable profile claim intent", () => {
  it("holds off provisioning while the exact Google session claims the saved publication", async () => {
    const { intents, nonce, session, target, userId } = await fixture();
    const key = nonce();
    await intents.begin(key, target, null);
    expect(await intents.canStart(key)).toBe(true);
    expect(await intents.read(key, null)).toEqual(target);
    const [current, otherSession] = await Promise.all([session(), session()]);
    await intents.bindGoogleSession({ intentId: key, ...current });
    expect(await intents.canStart(key)).toBe(false);
    await expect(intents.bindGoogleSession({ intentId: key, ...otherSession })).rejects.toThrow("Claim intent is unavailable");
    expect(await intents.read(key, otherSession)).toBeNull();
    expect(await intents.read(key, current)).toEqual(target);
    await expect(ensureInitialAccount(pool, userId, intents.hasPendingClaim)).rejects.toThrow("claim is in progress");
    expect((await pool.query("SELECT 1 FROM initial_account_bindings WHERE user_id=$1", [userId])).rowCount).toBe(0);
    await pool.query("DELETE FROM auth_session WHERE id=$1", [current.sessionId]);
    expect(await intents.read(key, current)).toBeNull();
    await expect(ensureInitialAccount(pool, userId, intents.hasPendingClaim)).resolves.toEqual({ accountId: expect.any(String) });
  });

  it("binds only the newest intent and rejects a blocked identity without consuming its browser intent", async () => {
    const { intents, nonce, session, target, userId } = await fixture();
    const current = await session();
    const first = nonce(), second = nonce(), blocked = nonce();
    await intents.begin(first, target, current);
    await intents.begin(second, target, current);
    expect(await intents.read(first, current)).toBeNull();
    expect(await intents.read(second, current)).toEqual(target);
    await pool.query("INSERT INTO user_security_state(user_id,blocked_at) VALUES ($1,now())", [userId]);
    await intents.begin(blocked, target, null);
    await expect(intents.bindGoogleSession({ intentId: blocked, ...current })).rejects.toThrow("Claim session is unavailable");
    expect(await intents.canStart(blocked)).toBe(true);
  });
});
