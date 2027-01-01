import { readFileSync } from "node:fs";
import cookieParser from "cookie-parser";
import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { claimIntentCookie } from "../auth/claimContinuation";
import { claimInstagramCallbackPath, setupExplorersProfileClaimRoutes } from "../routes/explorersProfileClaimRoutes";

const config = { baseURL: "https://explorers.test", secret: "synthetic-profile-claim-test-key" };
const api = "/api/explorers/v1/claim";
const session = { userId: "fixture-user", sessionId: "fixture-session" };
const page = { target: {
  username: "explorers-official", displayName: "Explorers.earth", photoUrl: null,
  expectedInstagramHandle: "explorers.earth.official",
}, state: { kind: "signedOut" as const } };

function fixture() {
  const app = express();
  app.use(express.json(), cookieParser());
  const actions = {
    available: vi.fn(async () => true),
    start: vi.fn(async () => true),
    read: vi.fn(async () => ({ ...page, target: { ...page.target, accountId: "internal" }, internalReceipt: "private" })),
    startInstagram: vi.fn(async () => "https://www.instagram.com/oauth/authorize"),
    finishInstagram: vi.fn(async () => undefined),
    confirm: vi.fn(async () => undefined),
  };
  setupExplorersProfileClaimRoutes(app, config, async req => req.get("X-Test-Session") ? session : null, actions);
  const open = async () => {
    const result = await request(app).post(api + "/start").set("Origin", config.baseURL)
      .send({ handle: page.target.username }).expect(204);
    return String(result.headers["set-cookie"][0]).split(";")[0];
  };
  return { app, actions, open };
}

describe("public claim route boundaries", () => {
  it("exposes only an eligibility status, without opening an intent", async () => {
    const { app, actions } = fixture();
    await request(app).get(api + "/availability/explorers-official").expect(204).expect("Cache-Control", "no-store");
    actions.available.mockResolvedValueOnce(false);
    await request(app).get(api + "/availability/explorers-official").expect(404);
    await request(app).get(api + "/availability/bad%20handle").expect(404);
    expect(actions.available).toHaveBeenCalledTimes(2);
    expect(actions.start).not.toHaveBeenCalled();
  });
  it("issues an opaque intent only after a same-origin request has an eligible target", async () => {
    const { app, actions, open } = fixture();
    await request(app).post(api + "/start").send({ handle: page.target.username }).expect(403);
    await request(app).post(api + "/start").set("Origin", config.baseURL).send({ handle: "../invalid" }).expect(422);
    actions.start.mockResolvedValueOnce(false);
    const ineligible = await request(app).post(api + "/start").set("Origin", config.baseURL).send({ handle: "ineligible" }).expect(404);
    expect(ineligible.headers["set-cookie"]).toBeUndefined();
    const cookie = await open();
    expect(cookie).toMatch(/^__Host-explorers_claim_intent=/);
    expect(cookie).not.toContain(page.target.username);
    await request(app).get(api).set("Cookie", cookie).expect(200, page).expect("Cache-Control", "no-store");
    await request(app).get(api).set("Cookie", `${claimIntentCookie(config).name}=bad`).expect(404);
  });

  it("requires a signed-in browser, ignores body identity, and clears the claim cookie only after confirmation", async () => {
    const { app, actions, open } = fixture();
    const cookie = await open();
    await request(app).post(api + "/confirm").set("Cookie", cookie).set("Origin", config.baseURL).expect(401);
    await request(app).post(api + "/instagram").set("Cookie", cookie).set("Origin", config.baseURL)
      .set("X-Test-Session", "yes").expect(200, { authorizationUrl: "https://www.instagram.com/oauth/authorize" });
    const result = await request(app).post(api + "/confirm").set("Cookie", cookie).set("Origin", config.baseURL)
      .set("X-Test-Session", "yes").send({ userId: "wrong", handle: "wrong" }).expect(204);
    expect(actions.confirm).toHaveBeenCalledExactlyOnceWith({ intentId: expect.any(String), session });
    expect(String(result.headers["set-cookie"][0])).toMatch(/^__Host-explorers_claim_intent=;/);
  });

  it("only performs a valid Instagram callback for the browser's active intent", async () => {
    const { app, actions, open } = fixture();
    const cookie = await open();
    const state = "a".repeat(43);
    await request(app).head(claimInstagramCallbackPath).query({ state, code: "ignored" }).expect(405);
    await request(app).get(claimInstagramCallbackPath).set("Cookie", cookie).query({ state, code: "ignored" })
      .expect(303).expect("Location", "/claim/continue?error=claim_unavailable");
    expect(actions.finishInstagram).not.toHaveBeenCalled();
    await request(app).get(claimInstagramCallbackPath).set("Cookie", cookie).set("X-Test-Session", "yes")
      .query({ state, code: "fixture-code" }).expect(303).expect("Location", "/claim/continue");
    expect(actions.finishInstagram).toHaveBeenCalledExactlyOnceWith({ intentId: expect.any(String), session }, state, "fixture-code");
    const nginx = readFileSync(new URL("../../../deploy/nginx/explorers.conf", import.meta.url), "utf8");
    expect(nginx.split(`location = ${claimInstagramCallbackPath} {`)[1]?.split("}")[0]).toContain("access_log off;");
  });
});
