import { readFileSync } from "node:fs";
import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { instagramCallbackPath } from "../auth/instagramLoginConfig";
import { InstagramLoginProviderError } from "../auth/instagramLoginProvider";
import { AuthorizationError } from "../application/authorization";
import { setupExplorersInstagramRoutes } from "../routes/explorersInstagramRoutes";

const origin = "https://explorers.test";
const connectionPath = "/api/explorers/v1/instagram/connection";
const expectedUserHeader = "X-Explorers-Expected-User";
const session = { userId: "user-1", sessionId: "session-1", sessionVersion: 4 };
const connection = { username: "explorers.earth.official", verifiedAt: "2026-12-24T01:00:00.000Z" };
const state = "a".repeat(43);

function fixture() {
  const app = express();
  const requireSession = vi.fn(async () => session);
  const actions = {
    read: vi.fn(async () => ({ ...connection, providerAccountId: "internal" })),
    begin: vi.fn(async () => "https://www.instagram.com/oauth/authorize?state=state"),
    cancel: vi.fn(async () => undefined),
    complete: vi.fn(async () => connection),
    disconnect: vi.fn(async () => undefined),
  };
  setupExplorersInstagramRoutes(app, origin, requireSession, actions);
  return { app, requireSession, actions };
}

describe("ordinary Instagram routes", () => {
  it("keeps callback query credentials out of Nginx logs without disabling logs for the rest of the API", () => {
    const config = readFileSync(new URL("../../../deploy/nginx/explorers.conf", import.meta.url), "utf8");
    const callback = config.split(`location = ${instagramCallbackPath} {`)[1]?.split("}")[0];
    expect(callback).toContain("access_log off;");
    expect(callback).toContain("error_log /dev/null crit;");
    expect(callback).toContain("proxy_pass http://127.0.0.1:5000;");
  });

  it("provides only display-safe connection data and requires an ordinary session", async () => {
    const { app, requireSession, actions } = fixture();
    const result = await request(app).get(connectionPath).set(expectedUserHeader, session.userId)
      .expect(200).expect("Cache-Control", "no-store");
    expect(result.body).toEqual({ connection });
    expect(actions.read).toHaveBeenCalledWith(session.userId);
    requireSession.mockRejectedValueOnce(new AuthorizationError(401, "UNAUTHENTICATED", "Sign in is required"));
    await request(app).get(connectionPath).expect(401, { error: "UNAUTHENTICATED" });
  });

  it("requires a matching origin before starting or disconnecting a connection", async () => {
    const { app, actions } = fixture();
    await request(app).post(connectionPath + "/start").set("Origin", "https://another.test").expect(403);
    await request(app).delete(connectionPath).expect(403);
    expect(actions.begin).not.toHaveBeenCalled();
    expect(actions.disconnect).not.toHaveBeenCalled();
    await request(app).post(connectionPath + "/start").set("Origin", origin).set(expectedUserHeader, session.userId).expect(200);
    await request(app).delete(connectionPath).set("Origin", origin).set(expectedUserHeader, session.userId).expect(204);
    expect(actions.begin).toHaveBeenCalledWith(session);
    expect(actions.disconnect).toHaveBeenCalledWith(session);
  });

  it("rejects stale tabs before reading or mutating another user's connection", async () => {
    const { app, actions } = fixture();
    await request(app).get(connectionPath).set(expectedUserHeader, "previous-user").expect(403);
    await request(app).post(connectionPath + "/start").set("Origin", origin).expect(403);
    await request(app).delete(connectionPath).set("Origin", origin).set(expectedUserHeader, "previous-user").expect(403);
    expect(actions.read).not.toHaveBeenCalled();
    expect(actions.begin).not.toHaveBeenCalled();
    expect(actions.disconnect).not.toHaveBeenCalled();
  });

  it("returns to Settings with a fixed outcome after completing or canceling", async () => {
    const { app, actions } = fixture();
    await request(app).get(instagramCallbackPath).query({ code: "private-code", state })
      .expect(303).expect("Referrer-Policy", "no-referrer").expect("Location", "/settings?tab=account&instagram=connected");
    expect(actions.complete).toHaveBeenCalledWith(session, state, "private-code");
    await request(app).get(instagramCallbackPath).query({ error: "access_denied", state, error_description: "provider text" })
      .expect(303).expect("Location", "/settings?tab=account&instagram=canceled");
    expect(actions.cancel).toHaveBeenCalledWith(session, state);
    actions.complete.mockRejectedValueOnce(new InstagramLoginProviderError("unsupported_account"));
    await request(app).get(instagramCallbackPath).query({ code: "another-code", state })
      .expect(303).expect("Location", "/settings?tab=account&instagram=unsupported");
  });

  it("rejects ambiguous callback parameters and ignores arbitrary destinations", async () => {
    const { app, actions } = fixture();
    await request(app).get(instagramCallbackPath + "?state=a&state=b&code=one&returnTo=https://elsewhere.test")
      .expect(303).expect("Location", "/settings?tab=account&instagram=error");
    await request(app).get(instagramCallbackPath).query({ code: "code", state, error: "access_denied" })
      .expect(303).expect("Location", "/settings?tab=account&instagram=error");
    expect(actions.complete).not.toHaveBeenCalled();
    expect(actions.cancel).not.toHaveBeenCalled();
  });

  it("does not consume state for HEAD, alternate paths, malformed values or signed-out callbacks", async () => {
    const { app, actions, requireSession } = fixture();
    await request(app).head(instagramCallbackPath).query({ state, code: "code" }).expect(405).expect("Allow", "GET");
    await request(app).get(instagramCallbackPath + "/").query({ state, code: "code" }).expect(404);
    for (const query of [
      { state, code: "" }, { state, code: "a".repeat(4097) }, { state: "bad state", code: "code" },
      { state, error: "" }, { state, error: "not-the-denial-code" },
    ]) {
      await request(app).get(instagramCallbackPath).query(query)
        .expect(303).expect("Location", "/settings?tab=account&instagram=error");
    }
    expect(requireSession).not.toHaveBeenCalled();
    requireSession.mockRejectedValueOnce(new AuthorizationError(401, "UNAUTHENTICATED", "Sign in is required"));
    await request(app).get(instagramCallbackPath).query({ state, code: "code" })
      .expect(303).expect("Location", "/settings?tab=account&instagram=error");
    expect(actions.complete).not.toHaveBeenCalled();
    expect(actions.cancel).not.toHaveBeenCalled();
  });
});
