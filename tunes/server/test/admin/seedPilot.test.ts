import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { describe, expect, it, vi } from "vitest";
import { createAdminContext } from "../../admin/context";
import { seedPilotEndpoints } from "../../admin/seedPilot";

function fixture(environment = "production") {
  const query = vi.fn();
  const requestKey = randomUUID();
  const now = new Date();
  const ctx = createAdminContext({ connect: vi.fn() }, {
    grantId: randomUUID(), grantVersion: "1", sessionId: randomUUID(), sessionGeneration: "1", requestId: randomUUID(),
    now, verifiedAt: now, signal: new AbortController().signal, tokenDigest: Buffer.alloc(32), environment,
  });
  const run = (mode: string, body: unknown) => seedPilotEndpoints({ query } as Pick<Pool, "query">)
    .find(endpoint => endpoint.path === "/seed-pilot/" + mode)!.handler(ctx, body, {});
  return { ctx, run, query, requestKey };
}

describe("founder seed pilot transport", () => {
  it("binds preview to the server-resolved founder and projects only reviewed fields", async () => {
    const { ctx, query, requestKey, run } = fixture();
    const result = {
      previewId: randomUUID(), operation: "publish", username: "explorers-earth-official", displayName: "Explorers",
      expiresAt: new Date().toISOString(), accountType: "business", bio: null,
      source: "https://www.instagram.com/explorers.earth.official/", attribution: "Official Explorers profile", publicationId: null,
    };
    query.mockResolvedValueOnce({ rows: [{ result: { ...result, session_digest: "private" } }] });
    const body = { operation: "publish", requestKey };
    await expect(run("preview", body)).resolves.toEqual(result);
    expect(query).toHaveBeenCalledWith(expect.stringContaining("ops.admin_seed_pilot"), [
      ctx.grantId, "1", ctx.sessionId, "1", Buffer.alloc(32), "production", ctx.requestId, "preview", JSON.stringify({
        requestKey, operation: "publish",
      }),
    ]);
  });

  it("rejects test sessions and client-supplied policy inputs before database access", async () => {
    const rehearsal = fixture("test");
    await expect(rehearsal.run("receipt", { requestKey: rehearsal.requestKey })).rejects.toMatchObject({ status: 403 });
    expect(rehearsal.query).not.toHaveBeenCalled();
    const live = fixture();
    await expect(live.run("preview", { requestKey: live.requestKey, operation: "publish", username: "other-profile" }))
      .rejects.toMatchObject({ status: 422 });
    expect(live.query).not.toHaveBeenCalled();
  });

  it("maps freshness failures and redacts unexpected database errors", async () => {
    const { query, run, requestKey } = fixture();
    query.mockResolvedValueOnce({ rows: [{ result: { error: "verification_required" } }] });
    await expect(run("preview", { operation: "withdraw", requestKey }))
      .rejects.toMatchObject({ status: 403, code: "verification_required" });
    query.mockRejectedValueOnce(new Error("private connection data"));
    await expect(run("receipt", { requestKey })).rejects.toMatchObject({ status: 503, code: "seeding_unavailable" });
  });
});
