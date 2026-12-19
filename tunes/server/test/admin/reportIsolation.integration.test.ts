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

async function preparePublicWorkload({ db, fixture, guest }: ReturnType<ReturnType<typeof workspaceDatabase>>) {
  await db.query("INSERT INTO auth_account(id,account_id,provider_id,user_id,updated_at) VALUES($1,$2,'google',$3,now())",
    [randomUUID(), "synthetic-google-creator", fixture.creator]);
  await db.query("INSERT INTO account_presentation(account_id) VALUES ($1)", [fixture.linked]);
  await db.query(`INSERT INTO account_category_settings(account_id,category,is_public,display_order)
    VALUES ($1,'books',true,0)`, [fixture.linked]);
  const sample = (await db.query<{id:string}>(`INSERT INTO public.collections
    (account_id,category,title,slug,display_order,visibility,publication_state)
    VALUES ($1,'books','Report fixture books','report-fixture-books',0,'public','published') RETURNING id`,[fixture.linked])).rows[0];
  await db.query(`WITH books AS (
    INSERT INTO public.entities(kind,origin,title)
    SELECT 'book','manual','Report fixture book '||i FROM generate_series(1,60) i RETURNING id
  ), recommendations AS (
    INSERT INTO public.recommendations(account_id,entity_id,category,publication_state)
    SELECT $1,id,'books','published' FROM books RETURNING id
  ) INSERT INTO public.collection_items(collection_id,recommendation_id,account_id,category,display_order)
   SELECT $2,id,$1,'books',(row_number() OVER (ORDER BY id)-1)::integer FROM recommendations`,[fixture.linked,sample.id]);
  await db.query(`INSERT INTO public.analytics_events
    (account_id,client_event_id,event_type,page,category,collection_id,occurred_at,canonical_path,utm,country_code,consent_version)
    SELECT $1,'report-load-'||d.day||'-'||n.event,'view','public-books','books',$2,
      date_trunc('day',now(),'UTC')-d.day*interval '1 day'+n.event*interval '1 minute',
      '/river-club/books/report-fixture-books',
      CASE WHEN n.event % 5 = 0 THEN '{"utm_source":"qr_code_scan","utm_medium":"qr_code"}'::jsonb ELSE '{}'::jsonb END,
      (ARRAY['IN','GB','US','CA',NULL])[1+(n.event % 5)],'explorers-anonymous-v1'
    FROM generate_series(1,90) d(day) CROSS JOIN generate_series(1,120) n(event)`,[fixture.linked,sample.id]);

  // Owner writes advance River Club's public revision. Use a stable profile for
  // the guest read so the benchmark measures pool isolation without page restarts.
  const publicReader = randomUUID();
  await db.query(`INSERT INTO creator_accounts
    (id,handle,display_name,account_type,onboarding_status,public_profile)
    VALUES ($1,'report-reader','Report Reader','Business','complete',true)`, [publicReader]);
  await db.query("INSERT INTO account_presentation(account_id) VALUES ($1)", [publicReader]);
  await db.query(`INSERT INTO account_category_settings(account_id,category,is_public,display_order)
    VALUES ($1,'books',true,0)`, [publicReader]);
  await db.query(`INSERT INTO collections
    (account_id,category,title,slug,display_order,visibility,publication_state)
    VALUES ($1,'books','Stable public reading','stable-public-reading',0,'public','published')`, [publicReader]);

  return async function newWorkload() {
    const { app, auth } = createCanonicalApp(guest, creatorConfig);
    const creator = request(app);
    const authContext = await auth.$context;
    return async function runPublic() {
      const session = await authContext.internalAdapter.createSession(fixture.creator, false);
      const signature = createHmac("sha256", creatorConfig.secret).update(session.token).digest("base64");
      const cookie = authContext.authCookies.sessionToken.name + "=" + session.token + "." + signature;
      const ownerHeaders = { Cookie: cookie, Origin: creatorConfig.baseURL };
      const guestPath = publicApi + "/public/profiles/report-reader/collections/books";
      const [,guestPage,search] = await Promise.all([
        creator.get(publicApi + "/me").set("Cookie", cookie).expect(200),
        creator.get(guestPath).expect(200),
        creator.get(publicApi + "/public/recommendations/search").query({ category: "books", query: "report fixture book", limit: 12 }).expect(200),
      ]);
      expect(guestPage.body.items).toEqual([expect.objectContaining({ slug: "stable-public-reading" })]);
      expect(search.body.items).toHaveLength(12);
      const saved = await creator.post(publicApi + "/collections")
        .set(ownerHeaders).set("Idempotency-Key", randomUUID())
        .send({ category: "books", title: "Reading", slug: "reading-" + randomUUID() }).expect(201);
      const { id, revision } = saved.body.collection;
      const published = await creator.patch(publicApi + "/collections/" + id)
        .set(ownerHeaders).set("Idempotency-Key", randomUUID())
        .send({ expectedRevision: revision, publicationState: "published", visibility: "public" }).expect(200);
      expect(published.body.collection).toMatchObject({ publicationState: "published", visibility: "public" });
    };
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
    const newWorkload = await preparePublicWorkload(state());
    const runPublic = await newWorkload();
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
    const scenarios = ["no report requests", "concurrent report filters", "failed worker record"] as const;
    type Scenario = typeof scenarios[number];
    const samplesPerRound = 36;
    // Repeat the same request mix and counts at each level. The larger batch uses
    // the full public pool size while reports share a separate one-client pool.
    const publicPoolSize = guest.options.max ?? 4;
    const levels = [1, publicPoolSize];

    await db.query("SELECT ops.capture_metrics('test')");
    const analyticsRoute = reportsInPeak.find(route => route.path === "/analytics")!;
    const lastKnown = (await reportRead(analyticsRoute).expect(200)).body.snapshots;
    expect(lastKnown).toContainEqual(expect.objectContaining({ capturedAt: expect.any(String) }));

    for (const concurrency of levels) {
      const observations = new Map(scenarios.map(scenario => [
        scenario, { timings: [] as number[], minPoolHeadroom: publicPoolSize, maxPublicWaiters: 0 },
      ]));

      async function sample(scenario: Scenario) {
        const observation = observations.get(scenario)!;
        // Use a fresh HTTP host for each sample to start with the same rate limits.
        const run = await newWorkload();
        await run();
        const observePool = () => {
          observation.minPoolHeadroom = Math.min(observation.minPoolHeadroom,
            publicPoolSize - (guest.totalCount - guest.idleCount));
          observation.maxPublicWaiters = Math.max(observation.maxPublicWaiters, guest.waitingCount);
        };
        const timer = setInterval(observePool, 2);
        try {
          for (let i = 0; i < samplesPerRound; i += concurrency) {
            const batchSize = Math.min(concurrency, samplesPerRound - i);
            const batch = Array.from({ length: batchSize }, (_, offset) => {
              const index = i + offset;
              const started = performance.now();
              const publicFlow = run().then(() => { observation.timings.push(performance.now() - started); });
              const report = scenario === "no report requests" ? Promise.resolve() :
                reportRead(reportsInPeak[index % reportsInPeak.length]).expect(200);
              return [publicFlow, report];
            }).flat();
            observePool();
            // Drain the full batch before releasing the failure fixture or tearing down the pools.
            for (const result of await Promise.allSettled(batch)) {
              if (result.status === "rejected") throw result.reason;
            }
          }
        } finally {
          clearInterval(timer);
        }
      }

      for (let round = 0; round < scenarios.length; round++) {
        // Rotate order to balance warm-up and growth of the shared synthetic catalog.
        for (const offset of scenarios.keys()) {
          const scenario = scenarios[(offset + round) % scenarios.length];
          if (scenario !== "failed worker record") {
            await sample(scenario);
            continue;
          }
          const { rows: [failed] } = await db.query(`INSERT INTO ops.job_runs(environment,job_key,state,started_at,finished_at)
            VALUES('test','reporting','failed',now(),now()) RETURNING id`);
          try {
            await sample(scenario);
            await reportRead(analyticsRoute).expect(200).expect(response => expect(response.body.snapshots).toEqual(lastKnown));
          } finally {
            await db.query("DELETE FROM ops.job_runs WHERE id=$1", [failed.id]);
          }
        }
      }

      const benchmark = scenarios.map(scenario => {
        const { timings, minPoolHeadroom, maxPublicWaiters } = observations.get(scenario)!;
        expect(timings).toHaveLength(samplesPerRound * scenarios.length);
        timings.sort((a, b) => a - b);
        const quantile = (q: number) => Number(timings[Math.ceil(q * timings.length) - 1].toFixed(2));
        return { scenario, concurrency, samples: timings.length, p95Ms: quantile(0.95), p99Ms: quantile(0.99),
          minPoolHeadroom, maxPublicWaiters };
      });
      const baseline = benchmark[0];
      console.log("Local synthetic reporting rehearsal (pool counts sampled every 2 ms)");
      console.table(benchmark.map(row => ({ ...row,
        p95ChangePct: Number((100 * (row.p95Ms / baseline.p95Ms - 1)).toFixed(1)),
        p99ChangePct: Number((100 * (row.p99Ms / baseline.p99Ms - 1)).toFixed(1)),
      })));
    }

    await closeAggregate();
    for (const route of metricEndpoints) await reportRead(route).expect(503);
    await host.get(accountPath).set(proof).expect(200);
    await host.get("/internal/ready").expect(200);
  }, 150_000);
});
