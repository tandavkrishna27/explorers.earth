import { describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { verifyPrivateCiphertext } from "../../../../scripts/platform-private-recovery";
import { verifyStoredAddress, openVerifier, pin, seal, validateKeys, type AuthKeys } from "../../admin/auth/keys";
import { adminRedirect, createAdminAuth, safeReturnPath } from "../../admin/auth/attempts";
import { adminAuthRouter } from "../../admin/router";

const keys: AuthKeys = { environment: "test", encryptionVersion: 2, pinVersion: 1,
  encryption: { 2: "ba".repeat(32) }, pins: { 1: "cd".repeat(32) } };
const origin = "https://admin.test.invalid";
const prefix = "/api/explorers/v1/admin";
const callback = origin + prefix + "/auth/callback/google";
const binding = "X".repeat(43);

describe("F4 private entry", () => {
  it("writes authenticated ciphertext readable by the existing restore procedure", () => {
    const id = randomUUID();
    const email = "example@gmail.com";
    const value = seal(keys, "admin_grants.verified_email_ciphertext", id, email);
    expect(value.includes(Buffer.from(email))).toBe(false);
    const cell = { id, field: "admin_grants.verified_email_ciphertext", value, pin_version: 1, email_digest: pin(keys, "verified_email", email) };
    expect(() => verifyPrivateCiphertext(cell, keys, "test")).not.toThrow();
    const prior = { id, verified_email_ciphertext: value, verified_email_digest: cell.email_digest, pin_key_version: 1 };
    expect(() => verifyStoredAddress(keys, prior)).not.toThrow();
    expect(() => verifyStoredAddress({ ...keys, pins: { 1: "ca".repeat(32) } }, prior)).toThrow();
    expect(() => verifyStoredAddress({ ...keys, encryption: { 2: "ca".repeat(32) } }, prior)).toThrow();
    expect(() => verifyPrivateCiphertext({ ...cell, id: randomUUID() }, keys, "test")).toThrow();
    const secret = seal(keys, "auth_attempts.verifier_ciphertext", id, "secret");
    expect(openVerifier(keys, id, secret)).toBe("secret");
    expect(() => openVerifier(keys, id, value)).toThrow();
    expect(() => openVerifier(keys, randomUUID(), secret)).toThrow();
    expect(() => openVerifier({ ...keys, environment: "production" }, id, secret)).toThrow();
    expect(pin(keys, "google_subject", email)).not.toEqual(cell.email_digest);
  });

  it("fails closed on missing, reused and invalid keys or environment", () => {
    for (const override of [{ pins: {} }, { pinVersion: 0 }, { encryptionVersion: 12 },
      { environment: "prod" }, { pins: { 1: keys.encryption[2] } }, { pins: { 1: "zz".repeat(32) } }]) {
      expect(() => validateKeys({ ...keys, ...override } as AuthKeys)).toThrow();
    }
  });

  it("allows only registered local admin destinations", () => {
    for (const path of ["/super-admin", "/super-admin/settings", "/super-admin/seeding/pilot",
      "/super-admin/inbox/" + randomUUID()]) {
      expect(safeReturnPath(path)).toBe(path);
    }
    for (const path of ["//host", "/me", "/super-admin/../me", "/super-admin/%2e%2e/me",
      "/super-admin/accounts?goto=/me", "/super-admin/settings#x", "/super-admin/seeding/pilot?return=/me",
      "/super-admin/unknown", "/super-admin//",
      "/super-admin\\@host", "/super-admin\n", "/super-adming", "https://explorers.earth/super-admin"]) {
      expect(() => safeReturnPath(path)).toThrow();
    }
  });

  it("pins both origins and refuses shared or missing Google configuration", () => {
    expect(adminRedirect("test", origin)).toBe(callback);
    expect(adminRedirect("production", "https://explorers.earth")).toBe("https://explorers.earth" + prefix + "/auth/callback/google");
    for (const bad of ["http://staging.invalid", "https://explorers.earth", "https://explorers.earth:443",
      "https://other@host", "https://example.invalid/"]) expect(() => adminRedirect("test", bad)).toThrow();
    expect(() => adminRedirect("production", origin)).toThrow();
    const options = { keys, origin, clientId: "creator", creatorClientId: "creator", clientSecret: "token" };
    for (const patch of [{}, {clientId: ""}, {creatorClientId: ""}, {clientId: "admin",clientSecret: ""}]) {
      expect(() => createAdminAuth({ ...options, ...patch, pool: {} as never })).toThrow();
    }
  });

  function app() {
    const start = vi.fn(async () => ({ location: new URL("https://accounts.google.com/o/oauth2/v2/auth?state=" + "A".repeat(43)), browserBinding: binding }));
    const finish = vi.fn(async () => ({ purpose: "sign_in", returnPath: "/super-admin", attemptId: randomUUID(),
      grantId: randomUUID(), grantVersion: "1", verifiedAt: new Date() } as const));
    const handoff = vi.fn(async () => {});
    const api = express().use(prefix, adminAuthRouter({ origin, auth: { startAdminAuth: start, finishAdminAuth: finish, discardAdminAuth: vi.fn() }, handoff }));
    return { api, start, finish, handoff };
  }

  it("requires POST from the exact origin and rejects browser-selected proof or challenge types", async () => {
    const { api, start } = app();
    for (const supplied of ["", origin + ".invalid", "null"]) {
      await request(api).post(prefix + "/auth/start").set("Origin", supplied).send({}).expect(403);
    }
    await request(api).post(prefix + "/auth/start").set("Origin", origin).send({ purpose: "inspection" }).expect(403);
    await request(api).get(prefix + "/auth/start").expect(405);
    await request(api).head(prefix + "/auth/callback/google").expect(405);
    await request(api).post(prefix + "/auth/callback/google").expect(405);
    await request(api).get(prefix + "/auth/callback/claim").expect(404);
    expect(start).not.toHaveBeenCalled();
  });

  it("supports a top-level form redirect without losing a second pending tab", async () => {
    const { api, start, finish } = app();
    const begin = () => request(api).post(prefix + "/auth/start").set("Origin", origin).type("form").send({returnPath:"/super-admin"});
    const one = await begin().expect(303);
    start.mockResolvedValueOnce({ location:new URL("https://accounts.google.com/o/oauth2/v2/auth?state=" + "B".repeat(43)), browserBinding: "Y".repeat(43) });
    const two = await begin().expect(303);
    const first = one.headers["set-cookie"][0].split(";")[0];
    const second = two.headers["set-cookie"][0].split(";")[0];
    expect(first.split("=")[0]).not.toEqual(second.split("=")[0]);
    const callbackFor = (state: string) => request(api).get(prefix + "/auth/callback/google?code=ok&state=" + state.repeat(43))
      .set("Cookie", first + "; " + second);
    const unknown = await callbackFor("C").expect(403);
    expect(unknown.headers["set-cookie"]).toBeUndefined();
    const done = await callbackFor("A").expect(303);
    expect(done.headers["set-cookie"][0].split("=")[0]).toBe(first.split("=")[0]);
    await callbackFor("B").expect(303);
    expect(finish.mock.calls).toHaveLength(2);
    await request(api).post(prefix + "/auth/start").set("Origin","https://other.invalid").type("form").send({returnPath:"/super-admin"}).expect(403);
    await request(api).post(prefix + "/auth/start").set("Origin",origin).type("form").send({purpose:"inspection"}).expect(403);
  });

  it("uses an isolated binding and hands off only the verified result before redirect", async () => {
    const { api, finish, handoff } = app();
    const start = await request(api).post(prefix + "/auth/start").set("Origin", origin)
      .set("Cookie","creator_session=ordinary").send({}).expect(303);
    const cookie = start.headers["set-cookie"][0];
    for (const part of ["__Secure-ee_admin_attempt_", "Path=" + prefix + "/auth", "HttpOnly", "Secure", "SameSite=Lax", "Max-Age=300"]) {
      expect(cookie).toContain(part);
    }
    expect(cookie).not.toMatch(/Domain=|creator_session/);
    expect(start.headers["cache-control"]).toContain("no-store");
    const path = prefix + "/auth/callback/google?code=secret&state=" + "A".repeat(43);
    await request(api).get(path).set("Cookie", "creator_session=" + binding).expect(403);
    await request(api).get(path).set("Cookie", cookie.split(";")[0] + "; " + cookie.split(";")[0]).expect(403);
    expect(finish).not.toHaveBeenCalled();
    const response = await request(api).get(path).set("Cookie", cookie.split(";")[0]).expect(303);
    expect(response.headers.location).toBe("/super-admin");
    expect(response.headers["referrer-policy"]).toBe("no-referrer");
    expect(finish).toHaveBeenCalledWith(new URL(origin + path), binding, null);
    expect(handoff).toHaveBeenCalledOnce();
    expect(response.text).not.toContain("secret");
    expect(response.headers["set-cookie"][0]).toContain("Expires=");
    finish.mockRejectedValueOnce(new Error("private token"));
    const fail = await request(api).get(path).set("Cookie", cookie.split(";")[0]).expect(503);
    expect(fail.text).not.toMatch(/token|secret|founder/i);
    expect(handoff).toHaveBeenCalledOnce();
  });
});
