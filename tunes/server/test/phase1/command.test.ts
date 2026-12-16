import { randomUUID } from "node:crypto";
import express from "express";
import pg from "pg";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { contentBodyParser, phase1Authoring } from "../../application/contentBodyParser";
import { createExplorersAuth, resolveExplorersAuthConfig } from "../../auth/betterAuth";
import { phase1Command } from "../../http/phase1Command";
import { setupCanonicalTerminator } from "../../middleware/canonicalTerminator";

import { acquireLocks } from "../../application/phase1/locks";

it("locks mixed catalogs once in the account maintenance order", async () => {
  const acquired: string[] = [];
  const client = { query: async (_sql: string, [catalog]: string[]) => { acquired.push(catalog); } };
  await acquireLocks(client as unknown as pg.PoolClient, {
    taxonomy: ["games", "apps", "books", "places", "people", "products", "people", "movies"],
  });
  expect(acquired).toEqual(["people", "places", "apps", "books", "games", "products", "movies"]);
});

const path = "/api/explorers/v1/fixture";

it("only admits large offering drafts on create and exact UUID edits",async()=>{
  const app=express();
  app.use(contentBodyParser(phase1Authoring));
  app.use((_req,res)=>{res.sendStatus(204)});
  setupCanonicalTerminator(app);
  const path="/api/explorers/v1/offerings", edit=path+"/"+randomUUID();
  const valid={summary:"a".repeat(65536)}, huge={summary:"a".repeat(1048576)};
  await request(app).post(edit+"/runs").send(valid).expect(204);
  await request(app).patch("/api/explorers/v1/runs/"+randomUUID()).send(valid).expect(204);
  await request(app).post(path).send(valid).expect(204);
  await request(app).patch(edit).send(valid).expect(204);
  await request(app).patch(edit+"/other").send(valid).expect(413);
  await request(app).patch(path+"/invalid").send(valid).expect(413);
  await request(app).post(edit).send(valid).expect(413);
  for(const response of [await request(app).post(path).send(huge),await request(app).patch(edit).send(huge)]) {
    expect(response.status).toBe(413);
    expect(response.body.error.code).toBe("RESOURCE_TOO_LARGE");
  }
});

describe("command body limits", () => {
  const app = express();
  app.use(contentBodyParser([{ method: "PATCH", path }]));
  app.use((_req, res) => { res.sendStatus(204); });
  setupCanonicalTerminator(app);

  it("raises the limit only for the admitted method and path", async () => {
    const body = { text: "x".repeat(64 * 1024) };
    await request(app).patch(path).send(body).expect(204);
    await request(app).post(path).send(body).expect(413);
    await request(app).patch(path + "/child").send(body).expect(413);
    await request(app).patch(path).send({ text: "x".repeat(1024 * 1024) }).expect(413);
  });

  it.each(["recommendations", "collections"])("preserves the existing %s byte limit", async resource => {
    const url = "/api/explorers/v1/" + resource;
    await request(app).post(url).send({ text: "x".repeat(64 * 1024) }).expect(204);
    const result = await request(app).post(url).set("X-Request-ID", "large")
      .send({ text: "x".repeat(1024 * 1024) }).expect(413);
    expect(result.headers["cache-control"]).toBe("no-store");
    expect(result.headers["x-request-id"]).toBe("large");
    expect(result.body.error).toMatchObject({ code: "RESOURCE_TOO_LARGE", requestId: "large" });
  });
});

describe("Phase 1 HTTP admission", () => {
  const config = resolveExplorersAuthConfig({
    EXPLORERS_PUBLIC_ORIGIN: "http://127.0.0.1:51474", EXPLORERS_AUTH_SECRET: "test-only-secret-".repeat(3),
    GOOGLE_CLIENT_ID: "fixture", GOOGLE_CLIENT_SECRET: "fixture",
  });
  // All requests here must be rejected before any database round-trip.
  const pool = new pg.Pool({ host: "127.0.0.1", port: 1 });
  const auth = createExplorersAuth(pool, config);
  const app = express();
  app.use(contentBodyParser());
  const options = {
    auth, pool, config, body: z.object({ amount: z.number().int().nonnegative() }),
    params: z.object({ id: z.uuid() }), execute: async () => ({ ok: true }),
  };
  app.post(path + "/:id", phase1Command({ ...options, enabled: true }));
  app.post(path, phase1Command({ ...options, enabled: false }));
  setupCanonicalTerminator(app);
  const post = (id: string = randomUUID()) => request(app).post(path + "/" + id)
    .set("Origin", config.baseURL).set("Idempotency-Key", randomUUID()).set("X-Request-ID", "request-1");

  it("rejects disabled commands without exposing a route or allowing a browser override", async () => {
    await request(app).post(path).set("X-Phase1-Enabled", "true").send({ amount: 5 }).expect(404);
  });

  it("requires exact origin and browser integrity", async () => {
    await post().unset("Origin").send({ amount: 5 }).expect(403);
    await post().set("Origin", config.baseURL + ".example").send({ amount: 5 }).expect(403);
    await post().set("Sec-Fetch-Site", "cross-site").send({ amount: 5 }).expect(403);
    await post().unset("Idempotency-Key").send({ amount: 5 }).expect(422);
    await post().set("Idempotency-Key", "bad").send({ amount: 5 }).expect(422);
    await post().type("form").send({ amount: 5 }).expect(422);
  });

  it("rejects unknown input, invalid scope and ownership even with a stripping schema", async () => {
    await post("wrong").send({ amount: 5 }).expect(422);
    await post().query({ accountId: "mine" }).send({ amount: 5 }).expect(422);
    for (const key of ["userId", "accountId", "ownerId", "extra"]) {
      const result = await post().send({ amount: 5, [key]: "private" }).expect(422);
      expect(result.text).not.toContain("private");
      expect(result.body.error).toMatchObject({ code: "INVALID_INPUT", requestId: "request-1" });
      expect(result.headers["x-request-id"]).toBe("request-1");
      expect(result.headers["cache-control"]).toBe("no-store");
    }
    const invalid = await post().send({ amount: -1 }).expect(422);
    expect(invalid.body.error.fields).toEqual(["amount"]);
  });

  it("denies missing, duplicate and conflicting credentials", async () => {
    await post().send({ amount: 0 }).expect(401);
    const name = (await auth.$context).authCookies.sessionToken.name;
    await post().set("cookie", name + "=a; " + name + "=b").send({ amount: 0 }).expect(401);
    for (const key of ["Authorization", "X-User-Id", "X-Account-Id"]) {
      await post().set(key, "spoofed").send({ amount: 0 }).expect(401);
    }
  });
});
