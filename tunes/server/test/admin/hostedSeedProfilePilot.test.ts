import { createHash, randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createHostedSeedProfilePilot } from "../../mcp/hostedSeedGrantStore";
import { hostedSeedMcpPath, setupHostedSeedMcpRoute } from "../../routes/hostedSeedMcpRoute";

const database = vi.hoisted(() => ({
  query: vi.fn<(sql: string, params: unknown[]) => Promise<{ rows: unknown[] }>>(),
  end: vi.fn(async () => {}),
}));
vi.mock("pg", () => ({ default: { Pool: class {
  query = database.query;
  end = database.end;
  on() { return this; }
} } }));

const origin = "https://seed.example.test";
const profile = {
  platform: "instagram", handle: "fixture_explorer", profileUrl: "https://www.instagram.com/fixture_explorer/",
  displayName: "Fixture Explorer", accountType: "creator",
};
const hash = (token: string) => createHash("sha256").update(token).digest();
const stageCommand = "SELECT ops.stage_hosted_seed_profile($1,$2,$3,$4) AS result";

function fixture() {
  database.query.mockReset();
  const token = randomUUID(), clientId = randomUUID(), submissionId = randomUUID();
  const state = { digest: hash(token), scopes: ["seed:write"], rotateOnReserve: undefined as Buffer | undefined };
  database.query.mockImplementation(async (sql, args) => {
    if (sql.includes("lookup_hosted_seed_mcp_grant")) {
      return { rows: state.digest.equals(args[0] as Buffer) ? [{ client_id: clientId, scopes: state.scopes, expires_at: new Date(Date.now() + 60_000) }] : [] };
    }
    if (sql.includes("reserve_hosted_seed_mcp_call")) {
      const admitted = state.digest.equals(args[0] as Buffer) && args[1] === clientId
        && (args[2] === "tools/list" || (args[2] === "stage_seed_profile" && args[3] === "seed:write" && state.scopes.includes("seed:write")));
      if (state.rotateOnReserve && args[2] === "stage_seed_profile") {
        state.digest = state.rotateOnReserve;
        state.rotateOnReserve = undefined;
      }
      return { rows: [{ outcome: admitted ? "attempt" : "denied", scopes: state.scopes }] };
    }
    if (sql === stageCommand) {
      return { rows: [{ result: args[0] === clientId && state.digest.equals(args[1] as Buffer)
        ? { submissionId, status: "staged" } : { error: "forbidden" } }] };
    }
    if (sql.includes("audit_hosted_seed_mcp_call")) return { rows: [] };
    throw Error("Unexpected database command");
  });

  const pilot = createHostedSeedProfilePilot("postgresql://ops_seed_mcp_login:synthetic@127.0.0.1:55432/pilot");
  const app = express();
  setupHostedSeedMcpRoute(app, { enabled: true, origin, isTrustedProxy: ip => ip === "127.0.0.1" || ip === "::ffff:127.0.0.1", ...pilot });
  function rpc(method: string, params: unknown, credential = token) {
    return request(app).post(hostedSeedMcpPath).set({
      Host: "seed.example.test", "X-Forwarded-Proto": "https", Authorization: `Bearer ${credential}`,
      Accept: "application/json, text/event-stream", "Content-Type": "application/json",
    }).send({ jsonrpc: "2.0", id: 1, method, params });
  }
  function stages() { return database.query.mock.calls.filter(([sql]) => sql === stageCommand); }
  const input = { requestKey: randomUUID(), profile };
  return { token, clientId, submissionId, input, state, rpc, stages, close: pilot.close };
}

describe("explicit hosted profile pilot over HTTP", () => {
  it("discloses only the single write-scoped staging tool and refuses all other calls", async () => {
    const pilot = fixture();
    try {
      const listed = await pilot.rpc("tools/list", {}).expect(200).expect("Cache-Control", "no-store");
      expect(listed.body.result.tools.map((tool: { name: string }) => tool.name)).toEqual(["stage_seed_profile"]);
      expect(listed.body.result.tools[0].inputSchema.required).toEqual(["requestKey", "profile"]);
      for (const name of ["create_seed_profile", "get_profile_schema", "publish", "publish_seed_profile", "submit_for_review"]) {
        const denied = await pilot.rpc("tools/call", { name, arguments: pilot.input }).expect(200);
        expect(denied.body.result?.isError).toBe(true);
      }
      pilot.state.scopes = ["seed:read"];
      const readOnly = await pilot.rpc("tools/list", {}).expect(200);
      expect(readOnly.body.result.tools).toEqual([]);
      const denied = await pilot.rpc("tools/call", { name: "stage_seed_profile", arguments: pilot.input }).expect(200);
      expect(denied.body.result?.isError).toBe(true);
      expect(pilot.stages()).toHaveLength(0);
    } finally { await pilot.close(); }
  });

  it("uses the bearer digest and credential-bound client, and rejects credential fields in the tool input", async () => {
    const pilot = fixture();
    try {
      for (const args of [
        { ...pilot.input, clientId: randomUUID() }, { ...pilot.input, credentialDigest: hash("other").toString("hex") },
        { ...pilot.input, profile: { ...profile, profileUrl: "https://www.instagram.com/unrelated_target/" } },
      ]) {
        const rejected = await pilot.rpc("tools/call", { name: "stage_seed_profile", arguments: args }).expect(200);
        expect(rejected.body.result?.content).toEqual([{ type: "text", text: "invalid_input" }]);
      }
      expect(pilot.stages()).toHaveLength(0);
      const accepted = await pilot.rpc("tools/call", { name: "stage_seed_profile", arguments: pilot.input }).expect(200);
      expect(JSON.parse(accepted.body.result.content[0].text)).toEqual({ submissionId: pilot.submissionId, status: "staged" });
      expect(pilot.stages()).toEqual([[stageCommand, [pilot.clientId, hash(pilot.token), pilot.input.requestKey, profile]]]);
      expect(accepted.text).not.toContain(pilot.token);
      expect(accepted.text).not.toContain(pilot.clientId);
    } finally { await pilot.close(); }
  });

  it("revalidates the original digest in the write command even when it was rotated after reservation", async () => {
    const pilot = fixture();
    try {
      const replacement = randomUUID();
      pilot.state.rotateOnReserve = hash(replacement);
      const call = { name: "stage_seed_profile", arguments: pilot.input };
      const forbidden = await pilot.rpc("tools/call", call).expect(200);
      expect(forbidden.body.result?.content).toEqual([{ type: "text", text: "forbidden" }]);
      expect(pilot.stages()[0][1][1]).toEqual(hash(pilot.token));
      await pilot.rpc("tools/call", call).expect(401);
      const allowed = await pilot.rpc("tools/call", call, replacement).expect(200);
      expect(JSON.parse(allowed.body.result.content[0].text)).toEqual({ submissionId: pilot.submissionId, status: "staged" });
      expect(pilot.stages()).toHaveLength(2);
      expect(pilot.stages()[1][1][1]).toEqual(hash(replacement));
    } finally { await pilot.close(); }
  });
});
