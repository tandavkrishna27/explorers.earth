import { createHmac, randomUUID } from "node:crypto";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { pin, seal } from "../../admin/auth/keys";
import { adminApi, createAdminAuth } from "../../admin/auth/attempts";
import { createSessions, sessionCookie } from "../../admin/auth/sessions";
import { parseConfig } from "../../admin/config";
import { createAdminApp } from "../../admin/main";
import { metricEndpoints } from "../../admin/metrics";
import { workspaceEndpoints } from "../../admin/workspace";
import { resolveExplorersAuthConfig } from "../../auth/betterAuth";
import { createCanonicalApp } from "../../auth/canonicalApp";
import { workspaceDatabase } from "./workspaceDatabase";

const origin = "https://report-isolation.test.invalid";

const publicApi = "/api/explorers/v1";
const creatorConfig = resolveExplorersAuthConfig({
  EXPLORERS_PUBLIC_ORIGIN: "http://127.0.0.1:51474",
  EXPLORERS_AUTH_SECRET: "report-isolation-synthetic-secret-".repeat(4),
  GOOGLE_CLIENT_ID: "fixture-client",
  GOOGLE_CLIENT_SECRET: "fixture-secret",
});

async function publicWorkload({ db, fixture, guest }: ReturnType<ReturnType<typeof workspaceDatabase>>) {
  const { app, auth } = createCanonicalApp(guest, creatorConfig);
  const creator = request(app);
  const authContext = await auth.$context;
  await db.query("INSERT INTO auth_account(id,account_id,provider_id,user_id,updated_at) VALUES($1,$2,'google',$3,now())",
    [randomUUID(), "synthetic-google-creator", fixture.creator]);
  await db.query("INSERT INTO account_presentation(account_id) VALUES ($1)", [fixture.linked]);
  await db.query(`INSERT INTO account_category_settings(account_id,category,is_public,display_order)
    VALUES ($1,'books',true,0)`, [fixture.linked]);
  return async () => {
    const session = await authContext.internalAdapter.createSession(fixture.creator, false);
    const signature = createHmac("sha256", creatorConfig.secret).update(session.token).digest("base64");
    const cookie = authContext.authCookies.sessionToken.name + "=" + session.token + "." + signature;
    const ownerHeaders = { Cookie: cookie, Origin: creatorConfig.baseURL };
    const guestPath = publicApi + "/public/profiles/river-club/collections/books";
    await Promise.all([
      creator.get(publicApi + "/me").set("Cookie", cookie).expect(200),
      creator.get(guestPath).expect(200),
    ]);
    const saved = await creator.post(publicApi + "/collections")
      .set(ownerHeaders).set("Idempotency-Key", randomUUID())
      .send({ category: "books", title: "Reading", slug: "reading-" + randomUUID() }).expect(201);
    const { id, revision } = saved.body.collection;
    const published = await creator.patch(publicApi + "/collections/" + id)
      .set(ownerHeaders).set("Idempotency-Key", randomUUID())
      .send({ expectedRevision: revision, publicationState: "published", visibility: "public" }).expect(200);
    expect(published.body.collection).toMatchObject({ publicationState: "published", visibility: "public" });
  };
}

describe("Reporting pool isolation", () => {
  const state = workspaceDatabase();

  it("Blocked reporting leaves ordinary reads available", async () => {
    const { db, fixture, reader, command, aggregate, closeAggregate, guest } = state();
    const config = parseConfig({
      origin, creatorClientId: "ordinary", clientId: "admin", clientSecret: "test-only",
      reader: "postgresql://ops_reader_login:demo@postgres:5432/fixture",
      command: "postgresql://ops_command_login:distinct@postgres:5432/fixture",
      keys: { environment: "test", pinVersion: 1, encryptionVersion: 1,
        pins: { 1: "ab".repeat(32) }, encryption: { 1: "cd".repeat(32) } },
      capabilities: ["records", "analytics", "operations"],
    });
    const host = request(createAdminApp({ config, command, reader, aggregate, ready: async () => true,
      endpoints: workspaceEndpoints(config, command) }));
    const founder = { issuer: "https://accounts.google.com", subject: "isolated-founder", email: "founder@example.invalid" };
    const grant = fixture.founder.grantId;
    const sessions = createSessions({ ...config, reader, command, aggregate });
    const auth = createAdminAuth({ ...config, pool: command }, {
      authorization: async ({ state }) => new URL(origin + "/provider?state=" + state),
      verify: async () => founder,
    });
    async function signIn() {
      const start = await auth.startAdminAuth({ purpose: "sign_in", origin });
      const callback = new URL(origin + adminApi + "/auth/callback/google?code=local&state=" +
        start.location.searchParams.get("state"));
      const receipt = await auth.finishAdminAuth(callback, start.browserBinding, null);
      return sessionCookie + "=" + await sessions.issue(receipt, null, "");
    }

    await db.query(`UPDATE ops.admin_grants SET google_subject_digest=$2, verified_email_digest=$3,
      verified_email_ciphertext=$4 WHERE id=$1`, [grant, pin(config.keys, "google_subject", founder.subject),
      pin(config.keys, "verified_email", founder.email), seal(config.keys, "admin_grants.verified_email_ciphertext", grant, founder.email)]);
    const cookie = await signIn();
    const session = (await host.get(adminApi + "/session").set("Cookie", cookie).expect(200)).body;
    const proof = { Cookie: cookie, Origin: origin, "X-Admin-Session": session.sessionId,
      "X-Admin-Generation": session.generation, "X-Admin-CSRF": session.csrf };
    const accountPath = adminApi + "/accounts/" + fixture.linked;
    const runPublic = await publicWorkload(state());
    const reportRead = ({ method, path }: typeof metricEndpoints[number]) => {
      const url = adminApi + path.replace(":id", fixture.linked);
      if (method === "GET") return host.get(url).set(proof);
      const input = path === "/analytics/traffic" || path === "/analytics/accounts/:id"
        ? { range: "90", mode: "traffic", target: "list", category: "books" }
        : path === "/analytics/growth-series" ? { range: "90" } : { range: "90", category: "books" };
      return host.post(url).set(proof).send(input);
    };

    const reports = [];
    for (const route of metricEndpoints) {
      const response = await reportRead(route);
      expect(response.status, route.method + " " + route.path).toBe(200);
      reports.push(response);
    }
    for (const report of reports) expect(Date.parse(report.body.asOf)).toBeGreaterThan(0);

    const occupied = await aggregate.connect();
    try {
      const blocked = Promise.all(metricEndpoints.map(route => reportRead(route)));
      await expect.poll(() => aggregate.waitingCount, { timeout: 1_000 }).toBe(4);
      const publicFlow = runPublic();
      const [ordinaryRead] = await Promise.all([host.get(accountPath).set(proof), signIn(), publicFlow]);
      expect(ordinaryRead.status).toBe(200);
      expect(ordinaryRead.body).toMatchObject({ id: fixture.linked });
      const failures = await blocked;
      for (const [index, failure] of failures.entries()) {
        expect(failure.status, metricEndpoints[index].path).toBe(503);
        expect(failure.body).toEqual({ code: "UNAVAILABLE", requestId: expect.any(String) });
      }
    } finally {
      occupied.release();
    }

    const reportsInPeak = metricEndpoints.filter(route => route.method === "POST");
    const benchmark: { run: number; scenario: string; p95Ms: number; p99Ms: number; publicPoolHeadroom: number }[] = [];

    async function sample(run: number, scenario: string) {
      const timings: number[] = [];
      let maxPublicClients = 0;
      const measureConnections = setInterval(() => {
        maxPublicClients = Math.max(maxPublicClients, guest.totalCount - guest.idleCount);
      }, 2);
      try {
        for (let i = 0; i < 12; i++) {
          const report = scenario === "disabled" ? Promise.resolve() :
            reportRead(reportsInPeak[i % reportsInPeak.length]).expect(200).then(() => undefined);
          const start = performance.now();
          await Promise.all([runPublic().then(() => { timings.push(performance.now() - start); }), report]);
        }
      } finally {
        clearInterval(measureConnections);
      }
      timings.sort((a, b) => a - b);
      const quantile = (q: number) => Number(timings[Math.ceil(q * timings.length) - 1].toFixed(2));
      benchmark.push({ run, scenario, p95Ms: quantile(0.95), p99Ms: quantile(0.99),
        publicPoolHeadroom: 4 - maxPublicClients });
    }

    await db.query("SELECT ops.capture_metrics('test')");
    const analyticsRoute = reportsInPeak.find(route => route.path === "/analytics")!;
    const lastKnown = (await reportRead(analyticsRoute).expect(200)).body.snapshots;
    expect(lastKnown).toContainEqual(expect.objectContaining({ capturedAt: expect.any(String) }));
    for (let run = 1; run <= 3; run++) {
      await sample(run, "disabled");
      await sample(run, "peak filters");
      const { rows: [failed] } = await db.query(`INSERT INTO ops.job_runs(environment,job_key,state,started_at,finished_at)
        VALUES('test','reporting','failed',now(),now()) RETURNING id`);
      try {
        await sample(run, "failed worker");
        await reportRead(analyticsRoute).expect(200).expect(response => expect(response.body.snapshots).toEqual(lastKnown));
      } finally {
        await db.query("DELETE FROM ops.job_runs WHERE id=$1", [failed.id]);
      }
    }
    console.table(benchmark);

    await closeAggregate();
    for (const route of metricEndpoints) await reportRead(route).expect(503);
    await host.get(accountPath).set(proof).expect(200);
    await host.get("/internal/ready").expect(200);
  }, 90_000);
});
