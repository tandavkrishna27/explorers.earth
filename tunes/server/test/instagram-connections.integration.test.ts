import { createHash, randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createInstagramConnectionService, type InstagramSessionScope } from "../application/instagramConnection";
import { ensureInitialAccount } from "../auth/initialAccount";
import { InstagramLoginProviderError, type InstagramLoginIdentity } from "../auth/instagramLoginProvider";
import { provisionMusicRuntimeLogin, verifyMusicRuntimeLogin } from "../db/music-runtime-role";

let fixture: pg.Pool;
let runtime: pg.Pool;
const loginRole = `instagram_runtime_test_${process.pid}`;

async function sessionFor(userId: string): Promise<InstagramSessionScope> {
  const sessionId = randomUUID();
  await fixture.query(`INSERT INTO auth_session(id,expires_at,token,user_id,updated_at)
    VALUES ($1,(clock_timestamp() AT TIME ZONE 'UTC')+interval '1 hour',$2,$3,now())`, [sessionId, randomUUID(), userId]);
  return { userId, sessionId, sessionVersion: 1 };
}

async function owner() {
  const userId = randomUUID();
  await fixture.query("INSERT INTO auth_user(id,name,email) VALUES ($1,'Instagram owner',$2)", [userId, `${userId}@example.invalid`]);
  await fixture.query("INSERT INTO auth_account(id,account_id,provider_id,user_id,updated_at) VALUES ($1,$2,'google',$3,now())",
    [randomUUID(), randomUUID(), userId]);
  await ensureInitialAccount(fixture, userId);
  return sessionFor(userId);
}

function setup() {
  const resolveIdentity = vi.fn<(code: string) => Promise<InstagramLoginIdentity>>();
  const service = createInstagramConnectionService(runtime, {
    authorizationUrl: (state) => `https://www.instagram.com/oauth/authorize?state=${state}`,
    resolveIdentity,
  });
  const begin = async (scope: InstagramSessionScope) => new URL(await service.begin(scope)).searchParams.get("state")!;
  return { service, begin, resolveIdentity };
}

describe("ordinary Instagram connection persistence", () => {
  beforeAll(async () => {
    const target = new URL(process.env.DATABASE_URL_TEST!);
    fixture = new pg.Pool({ connectionString: target.href, max: 4 });
    const password = randomBytes(32).toString("base64url");
    await provisionMusicRuntimeLogin(fixture, { loginRole, password });
    target.username = loginRole;
    target.password = password;
    runtime = new pg.Pool({ connectionString: target.href, max: 6 });
    await verifyMusicRuntimeLogin(fixture, runtime, { loginRole });
  });

  afterAll(async () => {
    await runtime?.end();
    if (fixture) {
      try {
        await fixture.query(`DROP ROLE IF EXISTS ${loginRole}`);
      } finally {
        await fixture.end();
      }
    }
  });

  it("stores only a bounded digest and restricts a callback to the exact ordinary session", async () => {
    const scope = await owner();
    const otherSession = await sessionFor(scope.userId);
    const otherUser = await owner();
    const { service, begin, resolveIdentity } = setup();
    await expect(begin({ ...scope, userId: otherUser.userId })).rejects.toMatchObject({ code: "invalid_session" });
    const state = await begin(scope);
    expect(state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const stored = (await fixture.query(`SELECT user_id,state_digest,expires_at-issued_at AS ttl,consumed_at
      FROM instagram_oauth_states WHERE session_id=$1`, [scope.sessionId])).rows[0];
    expect(stored).toEqual({ user_id: scope.userId, state_digest: createHash("sha256").update(state).digest(),
      ttl: expect.objectContaining({ minutes: 5 }), consumed_at: null });
    await expect(runtime.query("UPDATE instagram_oauth_states SET user_id=$1 WHERE session_id=$2",
      [otherUser.userId, scope.sessionId])).rejects.toMatchObject({ code: "23514" });

    for (const other of [otherSession, otherUser]) {
      await expect(service.complete(other, state, "code")).rejects.toMatchObject({ code: "invalid_state" });
    }
    expect(resolveIdentity).not.toHaveBeenCalled();
    resolveIdentity.mockResolvedValue({ providerAccountId: "17841400000000001", username: "Verified.Owner" });
    const result = await service.complete(scope, state, "code");
    expect(result).toEqual({ username: "verified.owner", verifiedAt: expect.any(String) });
    expect(await service.read(scope.userId)).toEqual(result);
    expect(await service.read(otherUser.userId)).toBeNull();
    await expect(runtime.query("UPDATE instagram_connections SET user_id=$1 WHERE user_id=$2",
      [otherUser.userId, scope.userId])).rejects.toMatchObject({ code: "23514" });
    await expect(service.complete(scope, state, "code")).rejects.toMatchObject({ code: "invalid_state" });
    expect(resolveIdentity).toHaveBeenCalledTimes(1);
  });

  it("rejects expired and superseded state and consumes cancellation", async () => {
    const scope = await owner();
    const { service, begin, resolveIdentity } = setup();
    const expired = await begin(scope);
    await fixture.query(`UPDATE instagram_oauth_states SET issued_at=issued_at-interval '6 minutes',
      expires_at=expires_at-interval '6 minutes' WHERE session_id=$1`, [scope.sessionId]);
    await expect(service.complete(scope, expired, "code")).rejects.toMatchObject({ code: "invalid_state" });
    const superseded = await begin(scope);
    const cancelled = await begin(scope);
    expect(cancelled).not.toBe(superseded);
    await expect(service.complete(scope, superseded, "code")).rejects.toMatchObject({ code: "invalid_state" });
    await service.cancel(scope, cancelled);
    await expect(service.complete(scope, cancelled, "code")).rejects.toMatchObject({ code: "invalid_state" });
    expect(resolveIdentity).not.toHaveBeenCalled();
  });

  it("permits only one callback to exchange a state even when the provider rejects that exchange", async () => {
    const scope = await owner();
    const { service, begin, resolveIdentity } = setup();
    const state = await begin(scope);
    resolveIdentity.mockRejectedValue(new InstagramLoginProviderError("authorization_failed"));
    const attempts = await Promise.allSettled([service.complete(scope, state, "one"), service.complete(scope, state, "two")]);
    expect(attempts).toEqual(expect.arrayContaining([
      { status: "rejected", reason: expect.objectContaining({ code: "authorization_failed" }) },
      { status: "rejected", reason: expect.objectContaining({ code: "invalid_state" }) },
    ]));
    expect(resolveIdentity).toHaveBeenCalledTimes(1);
    expect(await service.read(scope.userId)).toBeNull();
  });

  it("permits only one active owner of a verified provider ID under concurrent callbacks", async () => {
    const scopes = await Promise.all([owner(), owner()]);
    const { service, begin, resolveIdentity } = setup();
    resolveIdentity.mockResolvedValue({ providerAccountId: "17841400000000002", username: "same.account" });
    const states = await Promise.all(scopes.map(begin));
    const attempts = await Promise.allSettled(scopes.map((scope, index) => service.complete(scope, states[index], "code")));
    expect(attempts).toEqual(expect.arrayContaining([
      { status: "fulfilled", value: expect.objectContaining({ username: "same.account" }) },
      { status: "rejected", reason: expect.objectContaining({ code: "account_in_use" }) },
    ]));
    const stored = await fixture.query("SELECT user_id FROM instagram_connections WHERE provider_account_id=$1", ["17841400000000002"]);
    expect(stored.rows).toEqual([{ user_id: scopes[attempts.findIndex(({ status }) => status === "fulfilled")].userId }]);
  });

  it("preserves the old connection after a failed replacement and disconnects only the caller", async () => {
    const scope = await owner();
    const other = await owner();
    const { service, begin, resolveIdentity } = setup();
    resolveIdentity.mockResolvedValueOnce({ providerAccountId: "17841400000000003", username: "old" });
    const old = await service.complete(scope, await begin(scope), "old");
    const occupied = { providerAccountId: "17841400000000004", username: "occupied" };
    resolveIdentity.mockResolvedValue(occupied);
    const otherConnection = await service.complete(other, await begin(other), "other");
    const rejected = await begin(scope);
    await expect(service.complete(scope, rejected, "conflict")).rejects.toMatchObject({ code: "account_in_use" });
    await expect(service.complete(scope, rejected, "replay")).rejects.toMatchObject({ code: "invalid_state" });
    resolveIdentity.mockResolvedValueOnce({ providerAccountId: "bad-id", username: "unverified" });
    await expect(service.complete(scope, await begin(scope), "invalid")).rejects.toMatchObject({ code: "invalid_identity" });
    expect(await service.read(scope.userId)).toEqual(old);
    expect(await service.read(other.userId)).toEqual(otherConnection);

    await service.disconnect(other);
    await service.disconnect(other);
    expect(await service.read(other.userId)).toBeNull();
    expect(await service.read(scope.userId)).toEqual(old);
    expect(await service.complete(scope, await begin(scope), "replace")).toMatchObject({ username: "occupied" });
  });

  it("rejects an in-flight exchange after disconnect or session revocation", async () => {
    for (const revoke of [false, true]) {
      const scope = await owner();
      const { service, begin, resolveIdentity } = setup();
      const entered = Promise.withResolvers<void>();
      const provider = Promise.withResolvers<InstagramLoginIdentity>();
      resolveIdentity.mockImplementation(() => { entered.resolve(); return provider.promise; });
      const result = service.complete(scope, await begin(scope), "code");
      await entered.promise;
      if (revoke) await fixture.query("DELETE FROM auth_session WHERE id=$1", [scope.sessionId]);
      else await service.disconnect(scope);
      provider.resolve({ providerAccountId: "17841400000000005", username: "late" });
      await expect(result).rejects.toMatchObject({ code: revoke ? "invalid_session" : "invalid_state" });
      expect(await service.read(scope.userId)).toBeNull();
    }
  });

  it("does not persist a callback whose state expires while waiting for the provider ID", async () => {
    const scope = await owner();
    const other = await owner();
    const { service, begin, resolveIdentity } = setup();
    const identity = { providerAccountId: "17841400000000006", username: "waiting.account" };
    resolveIdentity.mockResolvedValue(identity);
    const state = await begin(scope);
    const holder = await fixture.connect();
    let pending: ReturnType<typeof service.complete> | undefined;
    let transactionOpen = false;
    try {
      await holder.query("BEGIN");
      transactionOpen = true;
      const { rows: [lock] } = await holder.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
      await holder.query(`INSERT INTO instagram_connections(user_id,provider_account_id,username,verified_at)
        VALUES($1,$2,$3,clock_timestamp())`, [other.userId, identity.providerAccountId, identity.username]);
      await fixture.query(`UPDATE instagram_oauth_states SET expires_at=clock_timestamp()+interval '2 seconds'
        WHERE session_id=$1`, [scope.sessionId]);
      pending = service.complete(scope, state, "code");
      void pending.catch(() => undefined);
      await vi.waitFor(async () => {
        const { rows: [waiting] } = await fixture.query<{ blocked: boolean }>(
          "SELECT EXISTS (SELECT FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))) AS blocked", [lock.pid]);
        expect(waiting.blocked).toBe(true);
      });
      await fixture.query(`SELECT pg_sleep(GREATEST(0,EXTRACT(EPOCH FROM (expires_at-clock_timestamp())))::double precision)
        FROM instagram_oauth_states WHERE session_id=$1`, [scope.sessionId]);
      await holder.query("ROLLBACK");
      transactionOpen = false;
      await expect(pending).rejects.toMatchObject({ code: "invalid_state" });
      expect(await service.read(scope.userId)).toBeNull();
    } finally {
      if (transactionOpen) await holder.query("ROLLBACK").catch(() => undefined);
      holder.release();
      await pending?.catch(() => undefined);
    }
  });
});
