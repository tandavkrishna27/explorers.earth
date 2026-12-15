import { createHmac, randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { contentBodyParser } from "../../application/contentBodyParser";
import { CommandError, runCommand, type CommandActor, type CommandInput, type CommandTx } from "../../application/phase1/command";
import { createExplorersAuth, resolveExplorersAuthConfig } from "../../auth/betterAuth";
import { phase1Command } from "../../http/phase1Command";
import { setupCanonicalTerminator } from "../../middleware/canonicalTerminator";
import { phaseDatabase } from "./database";

const config = resolveExplorersAuthConfig({
  EXPLORERS_PUBLIC_ORIGIN: "http://127.0.0.1:51474", EXPLORERS_AUTH_SECRET: "test-only-secret-".repeat(3),
  GOOGLE_CLIENT_ID: "fixture", GOOGLE_CLIENT_SECRET: "fixture",
});
let db: Awaited<ReturnType<typeof phaseDatabase>>;
let auth: ReturnType<typeof createExplorersAuth>;

async function login(userId: string = randomUUID()) {
  await db.owner.query("INSERT INTO auth_user(id,name,email) VALUES ($1,'Viewer',$2) ON CONFLICT DO NOTHING",
    [userId, userId + "@example.invalid"]);
  await db.owner.query(`INSERT INTO auth_account(id,account_id,provider_id,user_id,updated_at)
    VALUES ($1,$2,'google',$2,now()) ON CONFLICT DO NOTHING`, [randomUUID(), userId]);
  const ctx = await auth.$context;
  const session = await ctx.internalAdapter.createSession(userId, false);
  const signature = createHmac("sha256", config.secret).update(session.token).digest("base64");
  const actor = { userId, sessionId: session.id, sessionVersion: 1 };
  return { actor, cookie: ctx.authCookies.sessionToken.name + "=" + session.token + "." + signature };
}

async function account(): Promise<string> {
  return (await db.owner.query("INSERT INTO creator_accounts DEFAULT VALUES RETURNING id")).rows[0].id;
}

type Projection = { actionId: string; revision: number; current: number };
function command(actor: CommandActor, scopeId: string, requestId: string = randomUUID()): CommandInput<Projection> {
  return {
    pool: db.runtime, actor, operation: "fixture.edit", scopeId, requestId, payload: { amount: 1 },
    expectedVersions: { account: 1 },
    authorize: async client => {
      const result = await client.query("SELECT public_profile FROM creator_accounts WHERE id=$1", [scopeId]);
      if (!result.rows[0]?.public_profile) throw new CommandError("NOT_FOUND");
    },
    readResult: async ({ client, actionId }, receipt) => {
      const result = await client.query("SELECT revision FROM creator_accounts WHERE id=$1", [receipt.resultRef]);
      return { actionId, revision: receipt.revision, current: Number(result.rows[0].revision) };
    },
  };
}

const change = (id: string) => async ({ client }: CommandTx) => {
  const result = await client.query("UPDATE creator_accounts SET revision=revision+1 WHERE id=$1 RETURNING revision", [id]);
  return { resultRef: id, revision: Number(result.rows[0].revision) };
};

async function counts(id: string) {
  const result = await db.owner.query(`SELECT (SELECT count(*)::int FROM command_receipts WHERE scope_id=$1) AS commits,
    (revision-1)::int AS effects FROM creator_accounts WHERE id=$1`, [id]);
  return result.rows[0];
}

function fixtureApp() {
  const app = express();
  app.use(contentBodyParser());
  app.post("/fixture/:id", phase1Command({
    enabled: true, pool: db.runtime, auth, config, params: z.object({ id: z.uuid() }),
    body: z.object({ amount: z.number().int() }),
    execute: async ({ actor, params, body, requestId }) => runCommand(
      { ...command(actor, params.id, requestId), payload: body }, { accounts: [params.id] }, change(params.id)),
  }));
  setupCanonicalTerminator(app);
  return app;
}

describe("Phase 1 commands under the runtime role", () => {
  beforeAll(async () => {
    db = await phaseDatabase();
    auth = createExplorersAuth(db.runtime, config);
  }, 60_000);
  afterAll(async () => { await db?.close(); });

  it("parallel_replay across independent sessions commits once and re-reads current state", async () => {
    const first = await login(), second = await login(first.actor.userId);
    const id = await account(), input = command(first.actor, id);
    const plan = { accounts: [id] };
    const [a, b] = await Promise.all([first.actor, second.actor].map(actor =>
      runCommand({ ...input, actor }, plan, change(id))));
    expect(a).toEqual(b);
    expect(a).toMatchObject({ revision: 2, current: 2 });
    expect(await counts(id)).toEqual({ commits: 1, effects: 1 });
    await db.owner.query("UPDATE creator_accounts SET revision=3 WHERE id=$1", [id]);
    expect(await runCommand(input, plan, change(id))).toEqual({ actionId: a.actionId, revision: 2, current: 3 });
  });

  it("changed_payload distinguishes ordered lists, omitted, null, zero and versions", async () => {
    const id = await account(), { actor } = await login();
    const input = { ...command(actor, id), payload: { list: [1, 2], object: { b: 3, a: 2 } } };
    const plan = { accounts: [id] };
    const original = await runCommand(input, plan, change(id));
    const reordered = { object: { a: 2, b: 3 }, list: [1, 2] };
    expect(await runCommand({ ...input, payload: reordered }, plan, change(id))).toEqual(original);
    for (const different of [{ payload: { ...reordered, list: [2, 1] } }, { payload: { ...reordered, price: null } },
      { payload: { ...reordered, price: 0 } }, { expectedVersions: { account: 2 } }]) {
      await expect(runCommand({ ...input, ...different }, plan, change(id))).rejects.toMatchObject({ status: 409 });
    }
    expect(await counts(id)).toEqual({ commits: 1, effects: 1 });
  });

  it("lost_ack_revoked reauthorizes the same key before revealing a result or conflict", async () => {
    const { actor, cookie } = await login(), id = await account(), input = command(actor, id);
    // The first response is lost between the committed service and the HTTP client.
    await expect(runCommand(input, { accounts: [id] }, change(id)).then(() => {
      throw Error("transport timeout");
    })).rejects.toThrow("transport timeout");
    const app = fixtureApp();
    const post = () => request(app).post("/fixture/" + id).set("Origin", config.baseURL)
      .set("Idempotency-Key", input.requestId).set("Cookie", cookie);
    const replay = await post().send({ amount: 1 }).expect(200);
    expect(replay.body).toMatchObject({ revision: 2 });
    expect(replay.headers["cache-control"]).toBe("no-store");
    await post().set("Cookie", cookie + "; " + cookie).send({ amount: 1 }).expect(401);
    await post().set("Authorization", "Bearer untrusted").send({ amount: 1 }).expect(401);
    const changed = await post().send({ amount: 2 });
    const blocker = await db.owner.connect();
    try {
      await blocker.query("BEGIN");
      const pid = (await blocker.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
      await blocker.query("UPDATE creator_accounts SET public_profile=false WHERE id=$1", [id]);
      const retry = post().send({ amount: 1 }).then(response => response);
      await expect.poll(async () => (await db.owner.query(`SELECT EXISTS (SELECT FROM pg_stat_activity
        WHERE $1=ANY(pg_blocking_pids(pid))) AS waiting`, [pid])).rows[0].waiting).toBe(true);
      await blocker.query("COMMIT");
      const replayAfterRevoke = await retry;
      const { commits, effects } = await counts(id);
      expect([commits, effects, replayAfterRevoke.status, changed.status]).toEqual([1, 1, 404, 409]);
      expect(replayAfterRevoke.text).not.toContain(replay.body.actionId);
      await post().send({ amount: 2 }).expect(404);
    } finally { await blocker.query("ROLLBACK"); blocker.release(); }
  });

  it("opposite_order locks account, taxonomy, login and category keys consistently", async () => {
    const a = await account(), b = await account(), first = await login(), second = await login();
    const actions = await Promise.all([first.actor, second.actor].map((actor, index) => {
      const accounts = index ? [a, b] : [b, a];
      return runCommand(command(actor, a), {
        accounts, logins: index ? [first.actor.userId, second.actor.userId] : [second.actor.userId, first.actor.userId],
        taxonomy: index ? ["apps", "people", "places"] : ["places", "people", "apps"],
        categories: accounts.map(accountId => ({ accountId, category: "books" as const })),
      }, change(a));
    }));
    expect(actions[0].actionId).not.toBe(actions[1].actionId);
    expect(await counts(a)).toEqual({ commits: 2, effects: 2 });
  });

  it("denies a stale session after waiting for locks and frees its reservation", async () => {
    const id = await account(), { actor } = await login(), input = command(actor, id);
    await expect(runCommand(input, { rows: [{
      stage: "parent", key: id, lock: async () => {
        await db.owner.query("UPDATE user_security_state SET session_version=2 WHERE user_id=$1", [actor.userId]);
      },
    }] }, change(id))).rejects.toMatchObject({ status: 401 });
    expect(await counts(id)).toEqual({ commits: 0, effects: 0 });
  });

  it("rejects a session expiring while its security row is locked", async () => {
    const id = await account(), { actor } = await login();
    const blocker = await db.owner.connect();
    try {
      await blocker.query("BEGIN");
      await blocker.query("SELECT user_id FROM user_security_state WHERE user_id=$1 FOR UPDATE", [actor.userId]);
      await db.owner.query(`UPDATE auth_session SET expires_at=(clock_timestamp() AT TIME ZONE 'UTC') + interval '600 ms'
        WHERE id=$1`, [actor.sessionId]);
      const outcome = runCommand(command(actor, id), { accounts: [id] }, change(id))
        .then(() => 200, error => error.status);
      await blocker.query("SELECT pg_sleep(0.75)");
      await blocker.query("COMMIT");
      expect(await outcome).toBe(401);
      expect(await counts(id)).toEqual({ commits: 0, effects: 0 });
    } finally { await blocker.query("ROLLBACK"); blocker.release(); }
  });

  it("isolates the same key across users, operations and scopes", async () => {
    const first = await account(), second = await account();
    const input = command((await login()).actor, first);
    const variants = [input, { ...input, actor: (await login()).actor }, { ...input, operation: "fixture.other" },
      command(input.actor, second, input.requestId)];
    const results = await Promise.all(variants.map(item =>
      runCommand(item, { accounts: [item.scopeId] }, change(item.scopeId))));
    expect(new Set(results.map(row => row.actionId)).size).toBe(4);
    expect(await counts(first)).toEqual({ commits: 3, effects: 3 });
    expect(await counts(second)).toEqual({ commits: 1, effects: 1 });
  });

  it("acquires newly discovered row locks in canonical order on restart", async () => {
    const id = await account(), { actor } = await login();
    const visited: string[] = [];
    const row = (stage: "parent" | "policy" | "invitation" | "capacity" | "attendance", key: string) =>
      ({ stage, key, lock: async () => { visited.push(key); } });
    const rows = [row("attendance", "a"), row("capacity", "b"), row("invitation", "d"), row("parent", "z")];
    await runCommand(command(actor, id), { rows }, async tx => {
      if (!visited.includes("q")) tx.restartWith({ rows: [row("policy", "q"), row("parent", "y")] });
      return change(id)(tx);
    });
    expect(visited).toEqual(["z", "d", "b", "a", "y", "z", "q", "d", "b", "a"]);
  });

  it("never reruns expired or retired responses", async () => {
    const id = await account(), { actor } = await login(), input = command(actor, id);
    const run = () => runCommand(input, { accounts: [id] }, change(id));
    const { actionId } = await run();
    await db.owner.query("UPDATE command_receipts SET expires_at=now() WHERE action_id=$1", [actionId]);
    await expect(run()).rejects.toMatchObject({ status: 409 });
    await db.owner.query("SELECT public.retire_phase1_commands(10)");
    await expect(run()).rejects.toMatchObject({ status: 409 });
    expect(await counts(id)).toEqual({ commits: 1, effects: 1 });
  });

  it("rolls back partial effects and restarts the entire lock plan with the same action", async () => {
    const id = await account(), { actor } = await login(), input = command(actor, id);
    const ids: string[] = [];
    const result = await runCommand(input, {}, async tx => {
      ids.push(tx.actionId);
      const receipt = await change(id)(tx);
      if (ids.length === 1) tx.restartWith({ accounts: [id] });
      if (ids.length === 2) throw Object.assign(Error("retry"), { code: "40001" });
      return receipt;
    });
    expect(ids).toEqual([result.actionId, result.actionId, result.actionId]);
    expect(await counts(id)).toEqual({ commits: 1, effects: 1 });
  });

  it.each(["40001", "40P01"])("stops at three attempts after %s and releases the key", async code => {
    const id = await account(), { actor } = await login(), input = command(actor, id);
    let attempts = 0;
    await expect(runCommand(input, { accounts: [id] }, async tx => {
      attempts++;
      await change(id)(tx);
      throw Object.assign(Error("abort"), { code });
    })).rejects.toMatchObject({ status: 503 });
    expect(attempts).toBe(3);
    expect(await counts(id)).toEqual({ commits: 0, effects: 0 });
    await runCommand(input, { accounts: [id] }, change(id));
    expect(await counts(id)).toEqual({ commits: 1, effects: 1 });
  });

  it("bounds the wait for a conflicting account lock", async () => {
    const id = await account(), { actor } = await login();
    const blocker = await db.owner.connect();
    try {
      await blocker.query("BEGIN");
      await blocker.query("SELECT id FROM creator_accounts WHERE id=$1 FOR UPDATE", [id]);
      await expect(runCommand(command(actor, id), { accounts: [id] }, change(id))).rejects.toMatchObject({ status: 503 });
      expect(await counts(id)).toEqual({ commits: 0, effects: 0 });
    } finally { await blocker.query("ROLLBACK"); blocker.release(); }
  }, 8_000);
});
