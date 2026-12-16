import { ensureInitialAccount } from "../auth/initialAccount";
import { createHmac, randomUUID } from "node:crypto";
import pg from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCanonicalApp } from "../auth/canonicalApp";
import { resolveExplorersAuthConfig } from "../auth/betterAuth";

const config = resolveExplorersAuthConfig({
  EXPLORERS_PUBLIC_ORIGIN: "http://127.0.0.1:51474",
  EXPLORERS_AUTH_SECRET: "integration-secret-".repeat(4),
  GOOGLE_CLIENT_ID: "fixture-google-id", GOOGLE_CLIENT_SECRET: "fixture-google-secret",
});
let pool: pg.Pool;
let composed: ReturnType<typeof createCanonicalApp>;

async function persona() {
  const userId = `profile-${randomUUID()}`;
  await pool.query("INSERT INTO auth_user(id,name,email) VALUES ($1,'Owner',$2)", [userId, `${userId}@example.invalid`]);
  await pool.query("INSERT INTO auth_account(id,account_id,provider_id,user_id,updated_at) VALUES ($1,$2,'google',$3,now())",
    [randomUUID(), `google-${userId}`, userId]);
  const context = await composed.auth.$context;
  await ensureInitialAccount(pool, userId);
  const session = await context.internalAdapter.createSession(userId, false);
  const signature = createHmac("sha256", config.secret).update(session.token).digest("base64");
  const cookie = `${context.authCookies.sessionToken.name}=${session.token}.${signature}`;
  const response = await request(composed.app).get("/api/explorers/v1/me").set("cookie", cookie);
  expect(response.status).toBe(200);
  return { accountId: response.body.account.id as string, cookie };
}

describe("canonical profile", () => {
  beforeAll(() => { pool = new pg.Pool({ connectionString: process.env.DATABASE_URL_TEST, max: 4 }); composed = createCanonicalApp(pool, config); });
  afterAll(async () => { await pool?.end(); });

  it("requires a complete identity and an explicit public audience even on legacy incomplete accounts", async () => {
    const owner = await persona();
    const handle = `p${randomUUID().replaceAll("-", "").slice(0, 12)}`;
    const patch = (input: object) => request(composed.app).patch("/api/explorers/v1/account")
      .set("cookie", owner.cookie).set("X-Expected-Profile", owner.accountId).set("origin", config.baseURL).send(input);
    for (const missing of [{ handle: null }, { displayName: "   " }, { accountType: null }]) {
      const invalid = await patch({ expectedRevision: 1, publicProfile: true, handle, displayName: "Maya", ...missing });
      expect(invalid.status).toBe(422);
    }
    // Before private provisioning, an unfinished workspace could still have the old default flag.
    await pool.query("UPDATE creator_accounts SET public_profile=true WHERE id=$1", [owner.accountId]);
    const saved = await patch({ expectedRevision: 1, handle, displayName: "Maya", accountType: "Personal", onboardingStatus: "complete" });
    expect(saved.status).toBe(200);
    expect(saved.body.account.publicProfile).toBe(false);
    expect((await request(composed.app).get(`/api/explorers/v1/profiles/${handle}`)).status).toBe(404);
    const published = await patch({ expectedRevision: 2, publicProfile: true });
    expect(published.status).toBe(200);
    expect((await request(composed.app).get(`/api/explorers/v1/profiles/${handle}`)).status).toBe(200);
  });

  it("publishes without optional profile details and keeps the same profile across account type edits", async () => {
    const owner = await persona();
    const handle = `p${randomUUID().replaceAll("-", "").slice(0, 12)}`;
    const patch = (input: object) => request(composed.app).patch("/api/explorers/v1/account")
      .set("cookie", owner.cookie).set("X-Expected-Profile", owner.accountId).set("origin", config.baseURL).send(input);
    const released = await patch({ expectedRevision: 1, handle, displayName: "Maya", accountType: "Personal", publicProfile: true });
    expect(released.status).toBe(200);
    expect(released.body.account).toMatchObject({ onboardingStatus: "complete", mobileNumber: null, publicProfile: true });
    let revision = 2;
    for (const accountType of ["Creator", "Business", "Personal"]) {
      const saved = await patch({ expectedRevision: revision++, accountType });
      expect(saved.status).toBe(200);
      expect(saved.body.account).toMatchObject({ id: owner.accountId, accountType, handle, publicProfile: true });
      expect((await request(composed.app).get(`/api/explorers/v1/profiles/${handle}`)).status).toBe(200);
    }
  });

  it("round-trips editable fields and rejects a stale revision", async () => {
    const owner = await persona();
    const initial = await request(composed.app).get("/api/explorers/v1/me").set("cookie", owner.cookie);
    const handle = `p${randomUUID().replaceAll("-", "").slice(0, 12)}`;
    const saved = await request(composed.app).patch("/api/explorers/v1/account").set("cookie", owner.cookie).set("X-Expected-Profile", owner.accountId)
      .set("origin", config.baseURL).send({ expectedRevision: initial.body.account.revision,
        handle, displayName: "Explorer", accountType: "Creator", bioPlain: "Hello", publicProfile: true });
    expect(saved.status).toBe(200);
    expect(saved.body.account).toMatchObject({ handle, bioPlain: "Hello", revision: initial.body.account.revision + 1 });
    const stale = await request(composed.app).patch("/api/explorers/v1/account").set("cookie", owner.cookie).set("X-Expected-Profile", owner.accountId)
      .set("origin", config.baseURL).send({ expectedRevision: initial.body.account.revision, bioPlain: "Lost" });
    expect(stale.status).toBe(409);
    const reload = await request(composed.app).get("/api/explorers/v1/me").set("cookie", owner.cookie);
    expect(reload.body.account.bioPlain).toBe("Hello");
  });

  it("rejects server-owned and unknown fields", async () => {
    const owner = await persona();
    for (const field of [{ accountId: randomUUID() }, { status: "deleted" }, { revision: 88 }, { unexpected: true }]) {
      const result = await request(composed.app).patch("/api/explorers/v1/account").set("cookie", owner.cookie).set("X-Expected-Profile", owner.accountId)
        .set("origin", config.baseURL).send({ expectedRevision: 1, ...field });
      expect(result.status).toBe(422);
    }
  });

  it("normalizes handles, rejects reserved routes and case-insensitive collisions", async () => {
    const first = await persona();
    const second = await persona();
    const handle = `p${randomUUID().replaceAll("-", "").slice(0, 12)}`;
    const a = await request(composed.app).patch("/api/explorers/v1/account")
      .set("cookie", first.cookie).set("X-Expected-Profile", first.accountId).set("origin", config.baseURL)
      .send({ expectedRevision: 1, handle: handle.toUpperCase() });
    expect(a.status).toBe(200);
    expect(a.body.account.handle).toBe(handle);
    const b = await request(composed.app).patch("/api/explorers/v1/account")
      .set("cookie", second.cookie).set("X-Expected-Profile", second.accountId).set("origin", config.baseURL)
      .send({ expectedRevision: 1, handle });
    expect(b.status).toBe(409);
    const reserved = await request(composed.app).patch("/api/explorers/v1/account")
      .set("cookie", second.cookie).set("X-Expected-Profile", second.accountId).set("origin", config.baseURL)
      .send({ expectedRevision: 1, handle: "API" });
    expect(reserved.status).toBe(422);
  });

  it("saves a postal code from onboarding and refuses an implausible one", async () => {
    const owner = await persona();
    const saved = await request(composed.app).patch("/api/explorers/v1/account").set("cookie", owner.cookie).set("X-Expected-Profile", owner.accountId)
      .set("origin", config.baseURL).send({ expectedRevision: 1, additionalAddresses: [{ city: "Leeds", postalCode: " LS1 4AP " }] });
    expect(saved.status).toBe(200);
    expect(saved.body.account.additionalAddresses[0]).toMatchObject({ city: "Leeds", postalCode: "LS1 4AP" });
    const refused = await request(composed.app).patch("/api/explorers/v1/account").set("cookie", owner.cookie).set("X-Expected-Profile", owner.accountId)
      .set("origin", config.baseURL).send({ expectedRevision: 2, additionalAddresses: [{ postalCode: "<script>" }] });
    expect(refused.status).toBe(422);
    expect((await request(composed.app).get("/api/explorers/v1/me").set("cookie", owner.cookie)).body.account.additionalAddresses[0].postalCode).toBe("LS1 4AP");
  });

  it("does not fail an unrelated save over an unchanged legacy postal code, but refuses changing to a bad one", async () => {
    const owner = await persona();
    // A legacy value that predates the format rule, written straight to the row.
    await pool.query("UPDATE creator_accounts SET additional_addresses='[{\"postalCode\":\"12.34\"}]'::jsonb WHERE id=$1", [owner.accountId]);
    const unrelated = await request(composed.app).patch("/api/explorers/v1/account").set("cookie", owner.cookie).set("X-Expected-Profile", owner.accountId)
      .set("origin", config.baseURL).send({ expectedRevision: 1, bioPlain: "Hi", additionalAddresses: [{ postalCode: "12.34", city: "X" }] });
    expect(unrelated.status).toBe(200);
    const changed = await request(composed.app).patch("/api/explorers/v1/account").set("cookie", owner.cookie).set("X-Expected-Profile", owner.accountId)
      .set("origin", config.baseURL).send({ expectedRevision: 2, additionalAddresses: [{ postalCode: "12.35" }] });
    expect(changed.status).toBe(422);
  });

  it("preserves blank optional fields and serializes two concurrent saves", async () => {
    const owner = await persona();
    const attempts = await Promise.all(["First", "Second"].map((displayName) =>
      request(composed.app).patch("/api/explorers/v1/account")
        .set("cookie", owner.cookie).set("X-Expected-Profile", owner.accountId).set("origin", config.baseURL)
        .send({ expectedRevision: 1, displayName, bioPlain: null, mobileNumber: null,
          primaryAddress: null, additionalAddresses: [], publicAddress: null })));
    expect(attempts.map((result) => result.status).sort()).toEqual([200, 409]);
    const reloaded = await request(composed.app).get("/api/explorers/v1/me").set("cookie", owner.cookie);
    expect(reloaded.body.account).toMatchObject({ revision: 2, bioPlain: null,
      mobileNumber: null, primaryAddress: null, additionalAddresses: [], publicAddress: null });
  });

  it("keeps private contact data out of the public shell", async () => {
    const owner = await persona();
    const handle = `p${randomUUID().replaceAll("-", "").slice(0, 12)}`;
    const saved = await request(composed.app).patch("/api/explorers/v1/account").set("cookie", owner.cookie).set("X-Expected-Profile", owner.accountId)
      .set("origin", config.baseURL).send({ expectedRevision: 1, handle, displayName: "Public", accountType: "Creator",
        mobileNumber: "+12025550123", mobileNumberVisible: false, onboardingStatus: "complete", publicProfile: true });
    expect(saved.status).toBe(200);
    const publicView = await request(composed.app).get(`/api/explorers/v1/profiles/${handle}`);
    expect(publicView.status).toBe(200);
    expect(JSON.stringify(publicView.body)).not.toContain("+12025550123");
  });

  it("round-trips localized content, appearance, social, addresses and contact visibility", async () => {
    const owner = await persona();
    const handle = `p${randomUUID().replaceAll("-", "").slice(0, 12)}`;
    const saved = await request(composed.app).patch("/api/explorers/v1/account")
      .set("cookie", owner.cookie).set("X-Expected-Profile", owner.accountId).set("origin", config.baseURL).send({ expectedRevision: 1,
        handle, displayName: "Localized", accountType: "Creator", onboardingStatus: "complete", publicProfile: true,
        locale: "hi", bioPlain: "Hello", bioRich: { blocks: [{ text: "नमस्ते" }] },
        primaryAddress: { address: "Jaipur, India" }, additionalAddresses: [{ city: "Jaipur" }],
        publicAddress: { city: "Jaipur", country: "India" }, profilePlaceDetails: { placeId: "fixture" },
        mobileNumber: "+12025550123", mobileNumberVisible: false,
        themeSettings: { preset: "cinematic-dark" }, businessDetails: { category: "travel" },
        socialLinks: [{ platform: "instagram", url: "https://instagram.com/example", visible: true },
          { platform: "facebook", url: "https://example.invalid/hidden", visible: false }] });
    expect(saved.status).toBe(200);
    const ownerView = await request(composed.app).get("/api/explorers/v1/me").set("cookie", owner.cookie);
    expect(ownerView.body.account).toMatchObject({ locale: "hi", bioRich: { blocks: [{ text: "नमस्ते" }] },
      primaryAddress: { address: "Jaipur, India" }, additionalAddresses: [{ city: "Jaipur" }],
      publicAddress: { city: "Jaipur", country: "India" }, profilePlaceDetails: { placeId: "fixture" },
      mobileNumberVisible: false, themeSettings: { preset: "cinematic-dark" },
      businessDetails: { category: "travel" } });
    const publicView = await request(composed.app).get(`/api/explorers/v1/profiles/${handle}`);
    expect(publicView.status).toBe(200);
    expect(JSON.stringify(publicView.body)).not.toContain("+12025550123");
    expect(JSON.stringify(publicView.body)).not.toContain("https://example.invalid/hidden");
    expect(publicView.body.social_media.instagram).toEqual({ link: "https://instagram.com/example", visibility: true });
    expect(publicView.body.social_media.facebook).toBeUndefined();
    expect(publicView.body.Bio).toBe("Hello");
    expect(publicView.body.social_media.theme_settings).toMatchObject({ preset: "cinematic-dark" });
  });

  it("persists owner feed media, serves an attached public item, and rejects foreign attachments", async () => {
    const owner = await persona();
    const stranger = await persona();
    const bytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1]);
    const uploaded = await request(composed.app).post("/api/explorers/v1/media")
      .set("cookie", owner.cookie).set("origin", config.baseURL)
      .set("Content-Type", "image/png").set("X-Media-Purpose", "feed")
      .set("X-File-Name", "feed.png").send(bytes);
    expect(uploaded.status).toBe(201);
    const id = uploaded.body.media.id as string;
    const before = await request(composed.app).get(`/api/explorers/v1/media/${id}/content`);
    expect(before.status).toBe(404);
    const handle = `p${randomUUID().replaceAll("-", "").slice(0, 12)}`;
    const saved = await request(composed.app).patch("/api/explorers/v1/account")
      .set("cookie", owner.cookie).set("X-Expected-Profile", owner.accountId).set("origin", config.baseURL).send({ expectedRevision: 1,
        handle, displayName: "Feed", accountType: "Creator", onboardingStatus: "complete", publicProfile: true,
        feedItems: [{ mediaId: id, externalUrl: null, source: "manual", type: "image", caption: null, details: { width: 100 } }] });
    expect(saved.status).toBe(200);
    expect(saved.body.account.feedItems).toMatchObject([{ mediaId: id, details: { width: 100 } }]);
    const shell = await request(composed.app).get(`/api/explorers/v1/profiles/${handle}`);
    expect(shell.body.Feed_Data).toMatchObject([{ documentId: id, type: "image", width: 100 }]);
    const publicMedia = await request(composed.app).get(`/api/explorers/v1/media/${id}/content`);
    expect(publicMedia.status).toBe(200);
    const attachedDelete = await request(composed.app).delete(`/api/explorers/v1/media/${id}`)
      .set("cookie", owner.cookie).set("origin", config.baseURL);
    expect(attachedDelete.status).toBe(404);
    const foreign = await request(composed.app).patch("/api/explorers/v1/account")
      .set("cookie", stranger.cookie).set("X-Expected-Profile", stranger.accountId).set("origin", config.baseURL).send({ expectedRevision: 1,
        feedItems: [{ mediaId: id, externalUrl: null, source: "manual", type: "image", caption: null, details: {} }] });
    expect(foreign.status).toBe(422);
  });

  it("revokes a cached public phone and then the whole shell immediately after privacy changes", async () => {
    const owner = await persona();
    const handle = `p${randomUUID().replaceAll("-", "").slice(0, 12)}`;
    const first = await request(composed.app).patch("/api/explorers/v1/account").set("cookie", owner.cookie).set("X-Expected-Profile", owner.accountId)
      .set("origin", config.baseURL).send({ expectedRevision: 1, handle, displayName: "Privacy",
        accountType: "Creator", onboardingStatus: "complete",
        mobileNumber: "+12025550123", mobileNumberVisible: true, publicProfile: true });
    expect(first.status).toBe(200);
    const visible = await request(composed.app).get(`/api/explorers/v1/profiles/${handle}`);
    expect(visible.body.mobile_number).toBe("+12025550123");
    expect(visible.headers["cache-control"]).toBe("no-store");
    const hiddenPhone = await request(composed.app).patch("/api/explorers/v1/account").set("cookie", owner.cookie).set("X-Expected-Profile", owner.accountId)
      .set("origin", config.baseURL).send({ expectedRevision: 2, mobileNumberVisible: false });
    expect(hiddenPhone.status).toBe(200);
    const redacted = await request(composed.app).get(`/api/explorers/v1/profiles/${handle}`);
    expect(redacted.status).toBe(200);
    expect(JSON.stringify(redacted.body)).not.toContain("+12025550123");
    const hidden = await request(composed.app).patch("/api/explorers/v1/account").set("cookie", owner.cookie).set("X-Expected-Profile", owner.accountId)
      .set("origin", config.baseURL).send({ expectedRevision: 3, publicProfile: false });
    expect(hidden.status).toBe(200);
    expect((await request(composed.app).get(`/api/explorers/v1/profiles/${handle}`)).status).toBe(404);
  });

  /*
   * P3-5 made the write path accept both sets; P3-6 (0057) retired the music category.
   * A tab still holding a nine-row snapshot read before 0057 echoes its music row: that
   * save must succeed and write no music row - the CHECK would refuse one anyway, and a
   * 503 would fail an owner's save for a category they can no longer see.
   */
  async function categoryRows(accountId: string) {
    return (await pool.query<{ category: string; display_order: number; pinned_order: number | null }>(
      "SELECT category,display_order,pinned_order FROM account_category_settings WHERE account_id=$1 ORDER BY category",
      [accountId])).rows;
  }
  it("seeds nine settings while keeping the legacy wire response at eight", async () => {
    const owner = await persona();
    const rows = await categoryRows(owner.accountId);
    expect(rows.map((row) => row.category).sort()).toEqual(["apps", "books", "experiences", "games", "guides", "movies", "people", "places", "products"]);
    expect(rows.map((row) => row.display_order).sort()).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
  });
  it("saves a stale nine-category set that still carries music, without writing a music row", async () => {
    const owner = await persona();
    const initial = (await request(composed.app).get("/api/explorers/v1/me").set("cookie", owner.cookie)).body.account;
    expect(initial.categories).toHaveLength(8);
    const categories = [
      ...initial.categories.map((row: { category: string; isPublic: boolean }) => row.category === "books" ? { ...row, isPublic: true } : row),
      { category: "music", isPublic: true, displayOrder: 8, pinnedOrder: null },
    ];
    const saved = await request(composed.app).patch("/api/explorers/v1/account").set("cookie", owner.cookie).set("X-Expected-Profile", owner.accountId)
      .set("origin", config.baseURL).send({ expectedRevision: initial.revision, categories });
    expect(saved.status).toBe(200);
    expect(saved.body.account.categories.map((row: { category: string }) => row.category)).not.toContain("music");
    const rows = await categoryRows(owner.accountId);
    expect(rows.find((row) => row.category === "music")).toBeUndefined();
    expect((await pool.query("SELECT is_public FROM account_category_settings WHERE account_id=$1 AND category='books'",
      [owner.accountId])).rows).toEqual([{ is_public: true }]);
  });
  it("rolls back profile edits on a conflicting category order and rejects stale retries", async () => {
    const owner = await persona();
    const me = async () => (await request(composed.app).get("/api/explorers/v1/me").set("cookie", owner.cookie)).body.account;
    const initial = await me();
    const save = (categories: unknown[]) => request(composed.app).patch("/api/explorers/v1/account")
      .set("cookie", owner.cookie).set("X-Expected-Profile", owner.accountId)
      .set("origin", config.baseURL).send({ expectedRevision: initial.revision, displayName: "Category test", categories });
    const conflict = initial.categories.map((row: object) => ({ ...row, displayOrder: 0 }));
    expect((await save(conflict)).status).toBe(409);
    expect(await me()).toEqual(initial);
    expect((await save(initial.categories)).status).toBe(200);
    expect((await save(initial.categories)).status).toBe(409);
    expect((await me()).revision).toBe(initial.revision + 1);
  });
  it("hides a future theme category and prevents a legacy editor from dropping it", async () => {
    const owner = await persona();
    const theme = { recommendations: { layout: "grid", categoryOrder: ["books", "experiences", "apps"] } };
    await pool.query("UPDATE account_presentation SET theme_settings=$2 WHERE account_id=$1", [owner.accountId,theme]);
    const me = await request(composed.app).get("/api/explorers/v1/me").set("cookie", owner.cookie);
    expect(me.body.account.themeSettings.recommendations.categoryOrder).toEqual(["books","apps"]);
    const result = await request(composed.app).patch("/api/explorers/v1/account").set("cookie", owner.cookie)
      .set("X-Expected-Profile", owner.accountId).set("origin", config.baseURL)
      .send({ expectedRevision: me.body.account.revision, themeSettings: {preset:"sunset-glow"} });
    expect(result.status).toBe(409);
    expect((await pool.query("SELECT theme_settings FROM account_presentation WHERE account_id=$1",
      [owner.accountId])).rows[0].theme_settings).toEqual(theme);
  });
  it("saves a reordered eight-category set", async () => {
    const owner = await persona();
    const initial = (await request(composed.app).get("/api/explorers/v1/me").set("cookie", owner.cookie)).body.account;
    const categories = [...initial.categories].reverse()
      .map((row: object, index: number) => ({ ...row, displayOrder: index, pinnedOrder: index === 0 ? 0 : null }));
    const saved = await request(composed.app).patch("/api/explorers/v1/account").set("cookie", owner.cookie).set("X-Expected-Profile", owner.accountId)
      .set("origin", config.baseURL).send({ expectedRevision: initial.revision, categories });
    expect(saved.status).toBe(200);
    const rows = await categoryRows(owner.accountId);
    expect(rows).toHaveLength(9);
    expect(rows.find(row => row.category === "experiences")).toMatchObject({display_order:8,pinned_order:null});
    expect(new Set(rows.map((row) => row.display_order)).size).toBe(9);
  });
  it("still refuses a category set that is neither the eight categories nor those plus the retired music", async () => {
    const owner = await persona();
    const initial = (await request(composed.app).get("/api/explorers/v1/me").set("cookie", owner.cookie)).body.account;
    const categories = initial.categories.filter((row: { category: string }) => row.category !== "books");
    const refused = await request(composed.app).patch("/api/explorers/v1/account").set("cookie", owner.cookie).set("X-Expected-Profile", owner.accountId)
      .set("origin", config.baseURL).send({ expectedRevision: initial.revision, categories });
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect((await categoryRows(owner.accountId)).find((row) => row.category === "books")).toBeDefined();
  });
});
