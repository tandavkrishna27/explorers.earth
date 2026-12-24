import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { instagramCallbackPath } from "../auth/instagramLoginConfig";
import { InstagramLoginProviderError } from "../auth/instagramLoginProvider";
import { AuthorizationError } from "../application/authorization";
import { setupExplorersInstagramRoutes } from "../routes/explorersInstagramRoutes";

const origin = "https://explorers.test";
const connectionPath = "/api/explorers/v1/instagram/connection";
const session = { userId: "user-1", sessionId: "session-1", sessionVersion: 4 };
const connection = { username: "explorers.earth.official", verifiedAt: "2026-12-24T01:00:00.000Z" };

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
  it("provides only display-safe connection data and requires an ordinary session", async () => {
    const { app, requireSession, actions } = fixture();
    const result = await request(app).get(connectionPath).expect(200).expect("Cache-Control", "no-store");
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
    await request(app).post(connectionPath + "/start").set("Origin", origin).expect(200);
    await request(app).delete(connectionPath).set("Origin", origin).expect(204);
    expect(actions.begin).toHaveBeenCalledWith(session);
    expect(actions.disconnect).toHaveBeenCalledWith(session);
  });

  it("returns to Settings with a fixed outcome after completing or canceling", async () => {
    const { app, actions } = fixture();
    await request(app).get(instagramCallbackPath).query({ code: "private-code", state: "opaque" })
      .expect(303).expect("Referrer-Policy", "no-referrer").expect("Location", "/settings?tab=account&instagram=connected");
    expect(actions.complete).toHaveBeenCalledWith(session, "opaque", "private-code");
    await request(app).get(instagramCallbackPath).query({ error: "access_denied", state: "canceled", error_description: "provider text" })
      .expect(303).expect("Location", "/settings?tab=account&instagram=canceled");
    expect(actions.cancel).toHaveBeenCalledWith(session, "canceled");
    actions.complete.mockRejectedValueOnce(new InstagramLoginProviderError("unsupported_account"));
    await request(app).get(instagramCallbackPath).query({ code: "another-code", state: "another-state" })
      .expect(303).expect("Location", "/settings?tab=account&instagram=unsupported");
  });

  it("rejects ambiguous callback parameters and ignores arbitrary destinations", async () => {
    const { app, actions } = fixture();
    await request(app).get(instagramCallbackPath + "?state=a&state=b&code=one&returnTo=https://elsewhere.test")
      .expect(303).expect("Location", "/settings?tab=account&instagram=error");
    await request(app).get(instagramCallbackPath).query({ code: "code", state: "state", error: "access_denied" })
      .expect(303).expect("Location", "/settings?tab=account&instagram=error");
    expect(actions.complete).not.toHaveBeenCalled();
    expect(actions.cancel).not.toHaveBeenCalled();
  });
});
