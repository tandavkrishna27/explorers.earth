import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ensureInitialAccount } from "../auth/initialAccount";
import { bindFirstClaimedProfile } from "../application/initialClaimBinding";

let db: pg.Pool;
beforeAll(() => { db = new pg.Pool({ connectionString: process.env.DATABASE_URL_TEST, max: 6 }); });
afterAll(async () => { await db?.end(); });

async function claimant() {
  const userId = `initial-claim-${randomUUID()}`;
  const sessionId = randomUUID();
  await db.query("INSERT INTO auth_user(id,name,email) VALUES ($1,'Explorer',$2)", [userId, `${userId}@example.invalid`]);
  await db.query(`INSERT INTO auth_account(id, account_id, provider_id, user_id, updated_at)
    VALUES ($1,$2,'google',$3,now())`, [randomUUID(), randomUUID(), userId]);
  await db.query(`INSERT INTO auth_session(id,user_id,token,updated_at,expires_at)
    VALUES ($1,$2,$3,now(),(clock_timestamp() AT TIME ZONE 'UTC')+interval '15 minutes')`, [sessionId, userId, randomUUID()]);
  return { userId, sessionId, sessionVersion: 1 };
}

async function publishedProfile() {
  const handle = `test-claim-${randomUUID().slice(0, 12)}`;
  const { rows: [profile] } = await db.query<{ accountId: string; revision: string }>(`
    INSERT INTO creator_accounts(handle,display_name,onboarding_status,account_type,public_profile)
    VALUES ($1,'Explorers Official','complete','Business',true)
    RETURNING id AS "accountId",revision::text`, [handle]);
  await db.query("INSERT INTO account_presentation(account_id) VALUES ($1)", [profile.accountId]);
  return { ...profile, handle };
}

async function bind(session: Awaited<ReturnType<typeof claimant>>, target: Awaited<ReturnType<typeof publishedProfile>>) {
  const tx = await db.connect();
  try {
    await tx.query("BEGIN");
    const result = await bindFirstClaimedProfile(tx, session, target);
    await tx.query("COMMIT");
    return result;
  } catch (error) {
    await tx.query("ROLLBACK");
    throw error;
  } finally {
    tx.release();
  }
}

describe("binding a first-profile claim", () => {
  it("reuses the exact published profile without modifying its public identity", async () => {
    const session = await claimant();
    const target = await publishedProfile();
    await expect(bind(session, target)).resolves.toEqual({ accountId: target.accountId });
    await expect(ensureInitialAccount(db, session.userId)).resolves.toEqual({ accountId: target.accountId });
    const { rows } = await db.query(`SELECT g.handle,g.revision::text,m.role
      FROM guest_creator_accounts g JOIN account_memberships m ON m.account_id=g.id
      WHERE g.id=$1 AND m.user_id=$2`, [target.accountId, session.userId]);
    expect(rows).toEqual([{ handle: target.handle, revision: target.revision, role: "owner" }]);
  });

  it("allows exactly one verified user to obtain the same unowned account", async () => {
    const [first, second, target] = await Promise.all([claimant(), claimant(), publishedProfile()]);
    const results = await Promise.allSettled([bind(first, target), bind(second, target)]);
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter(result => result.status === "rejected")).toEqual([
      { status: "rejected", reason: expect.objectContaining({ code: "profile_unavailable" }) },
    ]);
    expect((await db.query("SELECT user_id FROM account_memberships WHERE account_id=$1", [target.accountId])).rows).toHaveLength(1);
    expect((await db.query("SELECT user_id FROM initial_account_bindings WHERE account_id=$1", [target.accountId])).rows).toHaveLength(1);
  });

  it("preserves a previous profile and rejects a stale publication or invalid session", async () => {
    const [existingOwner, firstTime, target] = await Promise.all([claimant(), claimant(), publishedProfile()]);
    const original = await ensureInitialAccount(db, existingOwner.userId);
    await expect(bind(existingOwner, target)).rejects.toMatchObject({ code: "already_has_profile" });
    await expect(ensureInitialAccount(db, existingOwner.userId)).resolves.toEqual(original);
    await expect(bind(firstTime, { ...target, revision: String(Number(target.revision) + 1) }))
      .rejects.toMatchObject({ code: "profile_unavailable" });
    await expect(bind({ ...firstTime, sessionId: existingOwner.sessionId }, target))
      .rejects.toMatchObject({ code: "session_unavailable" });
    await db.query("UPDATE creator_accounts SET public_profile=false WHERE id=$1", [target.accountId]);
    await expect(bind(firstTime, target)).rejects.toMatchObject({ code: "profile_unavailable" });
    expect((await db.query("SELECT user_id FROM account_memberships WHERE account_id=$1", [target.accountId])).rows).toEqual([]);
  });
});
