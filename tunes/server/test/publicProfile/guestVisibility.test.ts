import express from "express";
import { createLoopbackSupertestScope } from "../helpers/loopback-supertest";
import { setupExplorersPublicProfileRoutes } from "../../routes/explorersPublicProfileRoutes";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PublicProfileService, type PublicProfileGateway } from "../../publicProfile/publicProfileService";
import { PostgresPublicProfileGateway } from "../../publicProfile/postgresPublicProfileGateway";

const loopback = createLoopbackSupertestScope();
afterEach(async () => loopback.closeAll());

function fixture() {
  let revision: string | undefined = "initial";
  const resolveGuestRevision = vi.fn(async () => revision);
  const answer = { title: "Initially public" };
  const gateway = {
    resolveGuestRevision,
    resolveAccount: vi.fn(async () => ({ public_profile: "Yes", public_apps: "Yes", documentId: "owner" })),
    resolveCategory: vi.fn(async () => answer),
    resolveDetail: vi.fn(async () => answer),
  } satisfies PublicProfileGateway;
  return { service: new PublicProfileService(gateway), gateway, change: (next?: string) => { revision = next; }, answer };
}

describe("Public profile eligibility across requests", () => {
  it("checks a warmed shell and category against current eligibility even with a positive cache TTL", async () => {
    const { service, change, answer } = fixture();
    expect(await service.shell("alice")).toMatchObject({ public_profile: "Yes" });
    expect(await service.category("alice", "apps", 12)).toEqual(answer);
    change();
    expect(await service.shell("alice")).toBeUndefined();
    expect(await service.category("alice", "apps", 12)).toBeUndefined();
  });

  it("rejects both waiting readers on a hold, and gives new readers independent work", async () => {
    const { service, gateway, change, answer } = fixture();
    let complete!: (value: typeof answer) => void;
    gateway.resolveDetail.mockReturnValueOnce(new Promise(resolve => { complete = resolve; }));
    const read = () => service.detail("alice", "apps", "favorites", 12);
    const before = [read(), read()];
    await vi.waitFor(() => expect(gateway.resolveDetail).toHaveBeenCalledTimes(1));
    change("held");
    gateway.resolveDetail.mockResolvedValueOnce({ title: "Still public" });
    const after = read();
    await vi.waitFor(() => expect(gateway.resolveDetail).toHaveBeenCalledTimes(2));
    complete(answer);
    expect(await Promise.all(before)).toEqual([undefined, undefined]);
    expect(await after).toEqual({ title: "Still public" });
  });

  it("propagates a failed final eligibility query without using a cached response", async () => {
    const { service, gateway } = fixture();
    await service.category("alice", "apps", 12);
    gateway.resolveGuestRevision.mockResolvedValueOnce("initial").mockRejectedValueOnce(new Error("offline"));
    await expect(service.category("alice", "apps", 12)).rejects.toThrow("offline");
  });

  it.each(["apps", "products", "guides", "movies", "books", "people", "places"] as const)(
    "discards a %s projection if holds change after reading its snapshot",
    async (category) => {
      let committed = false;
      const query = vi.fn(async (sql: string) => {
        if (sql === "COMMIT") committed = true;
        if (sql.includes("a.handle_key=lower($1)")) return { rows: [{
          id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", handle: "alice",
          account_revision: "1", content_revision: "2", guest_revision: committed ? "held" : "initial",
        }] };
        return { rows: [] };
      });
      const gateway = new PostgresPublicProfileGateway({
        query, connect: async () => ({ query, release: () => undefined }),
      } as never, "test-secret-with-at-least-32-characters");
      expect(await gateway.resolveCategory("alice", category, 12)).toBeUndefined();
      const reads = query.mock.calls.map(([sql]) => sql);
      expect(reads.filter(s => s.includes("a.guest_revision")).length).toBeGreaterThanOrEqual(2);
      expect(reads.some(s => s.includes("FROM public.guest_collections c"))).toBe(true);
    },
  );

  const offsetCategories = ["apps", "products", "guides", "books", "people", "places"] as const;
  it.each(offsetCategories)("uses a current guest list before applying a %s offset", async (category) => {
    let held = false;
    const statements: [string, unknown[]][] = [];
    const query = async (sql: string, values: unknown[] = []) => {
      statements.push([sql, values]);
      if (sql.includes("a.handle_key=lower($1)")) return { rows: [{
        id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", handle: "alice",
        account_revision: "1", content_revision: "2", guest_revision: held ? "held" : "initial",
      }] };
      if (sql.includes("FROM public.guest_collections c") && !held && category !== "places")
        return { rows: [{ id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", title: "Favorites", slug: "favorites", display_order: 0 }] };
      return { rows: [] };
    };
    const gateway = new PostgresPublicProfileGateway({
      query, connect: async () => ({ query, release: () => undefined }),
    } as never);
    await gateway.resolveCategory("alice", category, 12, "o12");
    const outer = statements.find(([sql]) => sql.includes("FROM public.guest_collections c"));
    expect(outer?.[0]).toContain("LIMIT $3 OFFSET $4");
    expect(outer?.[1].slice(2)).toEqual([13, 12]);
    if (category === "places") return; // Places child cursors are signed.
    statements.length = 0;
    expect(await gateway.resolveDetail("alice", category, "favorites", 12, "o12")).toBeDefined();
    function isChildQuery(sql: string) {
      return /FROM (?:public\.)?collection_items ci\b|FROM guide_sections gs\b/.test(sql);
    }
    const child = statements.find(([sql]) => isChildQuery(sql));
    expect(child?.[0]).toContain("JOIN public.guest_collections c");
    if (category === "books") {
      expect(child?.[0]).toContain("FROM public.guest_recommendations r");
      expect(child?.[0]).toContain("LIMIT $4 OFFSET $5");
      expect(child?.[1].slice(2)).toEqual(["books", 13, 12]);
    } else {
      if (category !== "guides") expect(child?.[0]).toContain("JOIN public.guest_recommendations r");
      expect(child?.[1].slice(2)).toEqual([13, 12]);
    }
    held = true;
    statements.length = 0;
    expect(await gateway.resolveDetail("alice", category, "favorites", 12, "o12")).toBeUndefined();
    expect(statements.some(([sql]) => isChildQuery(sql))).toBe(false);
  });

  it("reports a changed revision on unchanged pages and 304s without exposing internal state", async () => {
    const app = express();
    let revision = "internal-initial-value";
    const page = async () => ({ rows: ["same public result"] });
    const gateway: PublicProfileGateway = {
      resolveGuestRevision: async () => revision,
      resolveAccount: async () => ({ public_profile: "Yes" }),
      resolveCategory: page, resolveDetail: page, resolveMovieGenre: page, resolvePeopleSector: page,
    };
    const service = new PublicProfileService(gateway);
    setupExplorersPublicProfileRoutes(app, service);
    const { request } = await loopback.open({ app });
    let previous = "";
    const root = "/api/explorers/v1/profiles/alice/recommendations/";
    for (const key of [...offsetCategories, "apps/favorites", "movies/genres/adventure", "people/sectors/travel"]) {
      const first = await request.get(root + key).expect(200);
      const digest = first.headers["x-explorers-revision"];
      expect(digest).toMatch(/^[a-f0-9]{64}$/);
      expect(first.headers["access-control-expose-headers"]).toContain("X-Explorers-Revision");
      expect(first.text).not.toContain(revision);
      expect(first.text).not.toContain(digest);
      if (previous) expect(digest).toEqual(previous);
      previous = digest;
      const repeat = await request.get(root + key).set("If-None-Match", first.headers.etag).expect(304);
      expect(repeat.headers["x-explorers-revision"]).toBe(digest);
    }
    revision = "internal-updated-value";
    const next = await request.get(root + "apps/favorites?cursor=o12").expect(200);
    expect(next.headers["x-explorers-revision"]).toMatch(/^[a-f0-9]{64}$/);
    expect(next.headers["x-explorers-revision"]).not.toEqual(previous);
    const changed = await request.get(root + "apps").set("If-None-Match", next.headers.etag).expect(304);
    expect(changed.headers["x-explorers-revision"]).toEqual(next.headers["x-explorers-revision"]);
  });

  it("invalidates a signed Movies continuation when a hold changes without an owner edit", async () => {
    let revision = "initial";
    const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const query = async (sql: string) => {
      if (sql.includes("a.handle_key=lower($1)")) return { rows: [{
        id, handle: "alice", account_revision: "1", content_revision: "2", guest_revision: revision,
      }] };
      if (sql.includes("FROM public.guest_collections c")) return { rows: [
        { id, title: "Reviews", slug: "reviews", display_order: 0 },
        { id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", title: "Classics", slug: "classics", display_order: 1 },
      ] };
      return { rows: [] };
    };
    const gateway = new PostgresPublicProfileGateway({
      query, connect: async () => ({ query, release: () => undefined }),
    } as never, "test-secret-with-at-least-32-characters");
    const first = await gateway.resolveCategory("alice", "movies", 1) as { nextCursor: string };
    expect(first.nextCursor).toEqual(expect.any(String));
    revision = "held";
    await expect(gateway.resolveCategory("alice", "movies", 1, first.nextCursor)).rejects.toThrow("continuation");
  });

  it("rechecks Games eligibility before redirecting an alias and releases the reservation", async () => {
    const { publicGamesProjection, gamePublicBudgetSnapshot } = await import("../../publicProfile/publicGamesProjection");
    const { handleRedirectMarker } = await import("../../publicProfile/handleRedirect");
    let held = false;
    const query = async (sql: string) => {
      const rows = sql.includes("a.handle_key=lower($1)") ? [{
        id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", handle: "alice",
        account_revision: "1", content_revision: "2", guest_revision: held ? "held" : "initial",
      }] : [];
      return { rows, rowCount: rows.length };
    };
    const pool = { query, connect: async () => ({ query, release: () => undefined }) } as never;
    const app = express();
    setupExplorersPublicProfileRoutes(app, {
      shell: async () => handleRedirectMarker("alice"),
      category: async (username, _category, limit) => {
        if (username !== "alice") return undefined;
        const result = await publicGamesProjection(pool, username, limit);
        if (limit === 1) held = true;
        return result;
      },
    });
    const { request } = await loopback.open({ app });
    const first = await request.get("/api/explorers/v1/profiles/alice/recommendations/games").expect(200);
    expect(first.headers["x-explorers-revision"]).toMatch(/^[a-f0-9]{64}$/);
    const next = await request.get("/api/explorers/v1/profiles/old/recommendations/games").redirects(0).expect(404);
    expect(next.headers.location).toBeUndefined();
    expect(gamePublicBudgetSnapshot()).toEqual({ active: 0, callers: 0, memory: 0 });
  });

  it("uses guest eligibility in every share preview query", async () => {
    const { SHARE_PROFILE_SQL, SHARE_CATEGORY_SQL, SHARE_LIST_SQL } = await import("../../routes/explorersSharePageRoutes");
    expect(SHARE_PROFILE_SQL).toContain("public.guest_creator_accounts");
    expect(SHARE_CATEGORY_SQL).toContain("public.guest_creator_accounts");
    expect(SHARE_LIST_SQL).toContain("public.guest_collections");
  });

  it("observes current eligibility in the account, feed, alias, category count and Games queries", async () => {
    const sql: string[] = [];
    const query = vi.fn(async (statement: string) => {
      sql.push(statement);
      if (statement.includes("a.display_name")) return { rows: [{ id: "1", handle: "alice" }] };
      return { rows: [] };
    });
    const gateway = new PostgresPublicProfileGateway({ query } as never);
    await gateway.resolveAccount("alice");
    await gateway.resolveGamesAccount("alice");
    await gateway.resolveHandleRedirect("old");
    expect(sql.find(s => s.includes("account_handle_holds"))).toContain("public.guest_creator_accounts");
    expect(sql.find(s => s.includes("a.display_name"))).toContain("public.guest_creator_accounts");
    expect(sql.find(s => s.includes("profile_feed_items"))).toContain("public.guest_creator_accounts");
    expect(sql.find(s => s.includes("s.category='games'"))).toContain("public.guest_creator_accounts");
    expect(sql.find(s => s.includes("AS lists"))).toContain("public.guest_collections");
  });
});
