import type { Pool } from "pg";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ClientContext, SeedWrite } from "../../../shared/admin/seeding";
import { createSeedDrafts, SeedDraftError } from "../../application/seedDrafts";

const ctx: ClientContext = {
  clientId: "11111111-1111-4111-8111-111111111111", environment: "test", scopes: ["seed:write"],
};
const source = { field: "profile.name", url: "https://example.org/profile" };
const payload: SeedWrite["payload"] = { accountType: "creator", name: "Test Creator", sources: [source] };
const write: SeedWrite = {
  requestKey: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", runId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  externalKey: "fixture:creator-1", expectedRevision: 0, payload,
};
const receipt = { draftId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", revision: 1 };

function fixture(result: unknown = receipt) {
  const query = vi.fn().mockResolvedValue({ rows: [{ result }] });
  return { query, ...createSeedDrafts({ query } as unknown as Pool) };
}

describe("seed draft boundary", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("binds the authenticated client separately and normalizes the write before hashing", async () => {
    const { saveDraft, query } = fixture();
    await expect(saveDraft(ctx, {
      ...write, requestKey: write.requestKey.toUpperCase(), payload: { ...payload, name: " Test Creator " },
    })).resolves.toEqual(receipt);
    expect(query).toHaveBeenCalledTimes(1);
    const [sql, [client, json]] = query.mock.calls[0];
    expect(sql).toMatch(/ops\.save_seed_draft/);
    expect(client).toBe(ctx.clientId);
    expect(JSON.parse(json)).toEqual(write);
  });

  it("denies production even with a test context", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const { query, saveDraft } = fixture();
    await expect(saveDraft(ctx, write)).rejects.toMatchObject({ code: "forbidden" });
    expect(query).not.toHaveBeenCalled();
  });

  it.each([{ scopes: ["seed:read"] }, { scopes: "seed:write" }, { clientId: "" }, { environment: "production" }])(
    "rejects invalid client context %j before SQL", async (change) => {
      const { query, saveDraft } = fixture();
      await expect(saveDraft({ ...ctx, ...change } as ClientContext, write)).rejects.toMatchObject({ code: "forbidden" });
      expect(query).not.toHaveBeenCalled();
    },
  );

  it.each([
    { requestKey: "bad" }, { runId: "bad" }, { externalKey: "x/y" }, { externalKey: "x".repeat(161) },
    { expectedRevision: -1 }, { expectedRevision: 0.5 }, { expectedRevision: 2147483647 }, { clientId: ctx.clientId },
    ...[
      { status: "approved" }, { accountType: "admin" }, { name: " " }, { name: "x".repeat(121) },
      { username: "x".repeat(65) }, { bio: "x".repeat(2001) }, { sources: [] }, { sources: Array(33).fill(source) },
      ...[
        { field: "../secret" }, { field: "a".repeat(101) }, { owner: true }, { url: "http://example.org" },
        { url: "https://user:password@example.org" }, { url: "https:///example.org" },
        { url: "https://@example.org" }, { url: "https://example.org/\0" }, { url: "https://x:bad" }, { url: source.url + "a".repeat(2048) },
      ].map(change => ({ sources: [{ ...source, ...change }] })),
    ].map(change => ({ payload: { ...payload, ...change } })),
  ])("rejects invalid write #%# before SQL", async change => {
    const { query, saveDraft } = fixture();
    await expect(saveDraft(ctx, { ...write, ...change } as SeedWrite)).rejects.toMatchObject({ code: "invalid_input" });
    expect(query).not.toHaveBeenCalled();
  });

  it.each(["conflict", "forbidden", "invalid_input", "stale_record"])("preserves the safe %s outcome", async error => {
    await expect(fixture({ error }).saveDraft(ctx, write)).rejects.toMatchObject({ code: error });
  });

  it.each([null, { error: "private" }, { ...receipt, revision: 0 }, { ...receipt, secret: true }])(
    "fails closed on unexpected receipts #%#", async result => {
      await expect(fixture(result).saveDraft(ctx, write)).rejects.toMatchObject({ code: "unavailable" });
    },
  );

  it("never relays database exceptions", async () => {
    const { saveDraft, query } = fixture();
    query.mockRejectedValue(new Error("private"));
    const pending = saveDraft(ctx, write);
    await expect(pending).rejects.toBeInstanceOf(SeedDraftError);
    await expect(pending).rejects.toMatchObject({ code: "unavailable", message: expect.not.stringContaining("private") });
  });
});
