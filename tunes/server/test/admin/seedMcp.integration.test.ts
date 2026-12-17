import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createHash, randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { describe, expect, it } from "vitest";
import { createSeedExecutor, fixtureAccess } from "../../mcp/seedTools";
import { seedHttpsHandler } from "../../mcp/seedTransport";
import { workspaceDatabase } from "./workspaceDatabase";
import { startSeedPilot } from "../uat/seedPilot";
import { seedAdmin } from "../../admin/seeding";

type Scope = "seed:read" | "seed:write" | "seed:submit";

async function createGrant(db: Pool, scopes: Scope[]) {
  const id = randomUUID();
  const token = randomUUID();
  const digest = createHash("sha256").update(token).digest("hex");
  await db.query(
    "INSERT INTO ops.seed_clients(id,environment,write_enabled,scopes,expires_at,credential_digest) "
    + "VALUES ($1,'test',true,$2,now()+interval '1 hour',$3)",
    [id, scopes, digest],
  );
  return { id, token };
}

function responseValue(result: Awaited<ReturnType<Client["callTool"]>>): unknown {
  expect(result.isError).toBeFalsy();
  const content = result.content as { type: string; text?: string }[];
  expect(content).toHaveLength(1);
  const message = content[0];
  if (message.type !== "text" || typeof message.text !== "string") {
    throw new Error("Expected one MCP text result");
  }
  return JSON.parse(message.text);
}

describe("Seeding MCP over independent stateless HTTP transports", () => {
  const state = workspaceDatabase();

  it("submits a private edition through the local stdio and TLS bridge", async () => {
    const { db, ctx } = state();
    await db.query("UPDATE ops.seed_settings SET paused=false");
    const writer = await createGrant(db, ["seed:read", "seed:write", "seed:submit"]);
    const writeOnly = await createGrant(db, ["seed:read", "seed:write"]);
    const pilot = await startSeedPilot(fixtureAccess(db), createSeedExecutor(db));
    try {
      const client = await pilot.connect(writer.token);
      const peer = await pilot.connect(writeOnly.token);
      const names = (await peer.listTools()).tools.map(tool => tool.name);
      expect(names).toContain("create_seed_profile");
      expect(names).not.toContain("submit_for_review");
      const runId = randomUUID();
      const externalKey = "instagram:studio_local";
      const identity = { platform: "instagram", handle: "studio_local", url: "https://instagram.com/studio_local" };
      const saved = responseValue(await client.callTool({
        name: "create_seed_profile",
        arguments: { requestKey: randomUUID(), runId, externalKey, expectedRevision: 0, identity,
          payload: { name: "Local Studio", accountType: "creator", sources: [{ field: "name", url: identity.url }] } },
      })) as { draftId: string; revision: number };
      const submission = { name: "submit_for_review", arguments: {
        requestKey: randomUUID(), runId, externalKey, expectedRevision: saved.revision,
      } };
      expect((await peer.callTool(submission)).isError).toBe(true);
      const submitted = responseValue(await client.callTool(submission));
      expect(submitted).toMatchObject({ draftId: saved.draftId, revision: 1, status: "submitted" });
      expect(responseValue(await client.callTool(submission))).toEqual(submitted);
      expect((await client.callTool({ name: "publish", arguments: {} })).isError).toBe(true);
      expect(await seedAdmin(db).detail(ctx(), saved.draftId)).toMatchObject({
        status: "submitted", published: false, accountId: null,
      });
      const receipts = await db.query("SELECT principal FROM ops.seed_commands WHERE request_key=$1", [submission.arguments.requestKey]);
      expect(receipts.rows).toEqual([{ principal: writer.id }]);
    } finally {
      await pilot.close();
    }
  }, 30_000);

  it("shares durable reservations, scopes replay, and rechecks an initialized client's authority", async () => {
    const { db } = state();
    await db.query("UPDATE ops.seed_settings SET paused=false");
    const writer = await createGrant(db, ["seed:read", "seed:write"]);
    const reader = await createGrant(db, ["seed:read"]);
    const clients: Client[] = [];

    const makeHandler = (url: string) =>
      seedHttpsHandler(fixtureAccess(db), createSeedExecutor(db), { enabled: true, url });
    const firstUrl = "https://seed-one.example.test/mcp";
    const secondUrl = "https://seed-two.example.test/mcp";
    const first = makeHandler(firstUrl);
    const second = makeHandler(secondUrl);

    async function connect(url: string, handler: ReturnType<typeof makeHandler>, token: string) {
      const client = new Client({ name: "synthetic-seeding-client", version: "1.0.0" });
      clients.push(client);
      await client.connect(new StreamableHTTPClientTransport(new URL(url), {
        requestInit: { headers: { authorization: "Bearer " + token } },
        fetch: async (input, init) => handler(new Request(input, init)),
      }));
      return client;
    }

    try {
      const primary = await connect(firstUrl, first, writer.token);
      const peer = await connect(secondUrl, second, writer.token);
      const readOnly = await connect(secondUrl, second, reader.token);

      const runId = randomUUID();
      const requestKey = randomUUID();
      const identity = { platform: "instagram", handle: "mcp_assembly", url: "https://instagram.com/mcp_assembly" };
      const create = {
        name: "create_seed_profile",
        arguments: {
          requestKey, runId, externalKey: "instagram:mcp_assembly", expectedRevision: 0, identity,
          payload: { name: "MCP Assembly", accountType: "creator", sources: [{ field: "name", url: identity.url }] },
        },
      };
      const saved = responseValue(await primary.callTool(create)) as { draftId: string; revision: number };
      expect(saved).toMatchObject({ draftId: expect.any(String), revision: 1 });
      expect(responseValue(await peer.callTool(create))).toEqual(saved);
      const receipts = await db.query("SELECT principal FROM ops.seed_commands WHERE request_key=$1", [requestKey]);
      expect(receipts.rows).toEqual([{ principal: writer.id }]);

      const readNames = (await readOnly.listTools()).tools.map(tool => tool.name);
      expect(readNames).toContain("get_seed_run");
      expect(readNames).not.toContain(create.name);
      const getRun = { name: "get_seed_run", arguments: { runId } };
      expect(responseValue(await readOnly.callTool(getRun))).toEqual([]);
      const getStatus = { name: "get_seed_status", arguments: { draftId: saved.draftId } };
      expect((await readOnly.callTool(getStatus)).isError).toBe(true);

      // The initial write and its replay already reserved two of the last 60 attempts.
      await db.query(
        "INSERT INTO ops.seed_audit(principal,operation,outcome) "
        + "SELECT $1,'tools/list','attempt' FROM generate_series(1,57)",
        [writer.id],
      );
      const readSchema = { name: "get_profile_schema", arguments: {} };
      const [discovery, execution] = await Promise.all([primary.listTools(), peer.callTool(readSchema)]);
      expect(Number(discovery.tools.length > 0) + Number(!execution.isError)).toBe(1);
      const reservations = await db.query(
        "SELECT outcome,count(*)::int AS count FROM ops.seed_audit "
        + "WHERE principal=$1 AND outcome IN ('attempt','limited') GROUP BY outcome ORDER BY outcome",
        [writer.id],
      );
      expect(reservations.rows).toEqual([{ outcome: "attempt", count: 60 }, { outcome: "limited", count: 1 }]);

      await db.query("UPDATE ops.seed_clients SET expires_at=now()-interval '1 second' WHERE id=$1", [writer.id]);
      await expect(primary.callTool(create)).rejects.toMatchObject({ code: 401 });
      await db.query(
        "UPDATE ops.seed_clients SET expires_at=now()+interval '1 hour',revoked_at=now() WHERE id=$1",
        [writer.id],
      );
      await expect(peer.listTools()).rejects.toMatchObject({ code: 401 });
      await db.query("UPDATE ops.seed_settings SET paused=true");
      await expect(readOnly.callTool(readSchema)).rejects.toMatchObject({ code: 401 });
    } finally {
      await Promise.allSettled(clients.map(client => client.close()));
    }
  });
});
