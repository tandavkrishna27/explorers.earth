import pg from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { checkAdminRoute, readAdminRouteSnapshot, runAdminRouteCheck } from "../../../scripts/check-super-admin-route";
import { PublicContentService } from "../../application/publicContent";
import { PostgresPublicProfileGateway } from "../../publicProfile/postgresPublicProfileGateway";

let pool: pg.Pool;
let db: pg.PoolClient;
let guest: PostgresPublicProfileGateway;
const accounts: string[] = [];
const free = { current: 0, activeHolds: 0, redirectingHolds: 0 };

beforeAll(async () => {
  pool = new pg.Pool({ connectionString: process.env.DATABASE_URL_TEST, max: 2 });
  db = await pool.connect();
  guest = new PostgresPublicProfileGateway(pool);
});
afterEach(async () => {
  await db.query("DELETE FROM collections WHERE account_id = ANY($1::uuid[])", [accounts]);
  // Collection writes, including deletes, leave a revision tied to the account (0031).
  await db.query("DELETE FROM account_category_content_state WHERE account_id = ANY($1::uuid[])", [accounts]);
  await db.query("DELETE FROM creator_accounts WHERE id = ANY($1::uuid[])", [accounts]);
  accounts.length = 0;
});
afterAll(async () => {
  db?.release();
  await pool?.end();
});

async function seedAccount(handle: string, state: "public" | "private" | "suspended" | "incomplete" = "public") {
  const { rows: [account] } = await db.query<{ id: string }>(`
    INSERT INTO creator_accounts (handle, display_name, account_type, public_profile, onboarding_status, status, suspended_at)
    VALUES ($1, 'River Club', 'Creator', $2, $3, $4, CASE WHEN $4 = 'suspended' THEN now() END)
    RETURNING id`, [handle, state !== "private", state === "incomplete" ? state : "complete", state === "suspended" ? state : "active"]);
  accounts.push(account.id);
  await db.query("INSERT INTO account_presentation (account_id) VALUES ($1)", [account.id]);
  return account.id;
}

async function seedHandleHold(accountId: string, interval = "1 day", handle = "super-admin") {
  await db.query(`INSERT INTO account_handle_holds (account_id, handle_key, created_at, held_until)
    VALUES ($1, $2, now() - interval '1 day', now() + $3::interval)`, [accountId, handle, interval]);
}

describe("F01: preflight on the migrated database", () => {
  it("takes the inventory in one read-only repeatable snapshot and releases it", async () => {
    const settings: unknown[] = [];
    const observed = {
      async query(text: string, params?: unknown[]) {
        const result = await db.query(text, params);
        if (result.command === "SELECT") {
          const state = await db.query(`SELECT current_setting('transaction_read_only') AS readonly,
            current_setting('transaction_isolation') AS isolation`);
          settings.push(...state.rows);
        }
        return result;
      },
    } as pg.PoolClient;
    expect(await checkAdminRoute(observed)).toEqual(free);
    expect(settings).toEqual([{ readonly: "on", isolation: "repeatable read" }]);
    await seedAccount("super-admin");
    expect((await checkAdminRoute(db)).current).toBe(1);
  });

  it("reports a free route while the availability check still refuses the exact name", async () => {
    expect(await checkAdminRoute(db)).toEqual(free);
    const service = new PublicContentService(pool, "fixture-only");
    expect(await service.handleAvailable({ handle: "SUPER-ADMIN" })).toEqual({ available: false });
    expect(await service.handleAvailable({ handle: "super-admin-walks" })).toEqual({ available: true });
  });

  it.each(["public", "private", "suspended", "incomplete"] as const)("blocks a %s current holder without changing guest access", async (state) => {
    await seedAccount("super-admin", state);
    expect(await checkAdminRoute(db)).toEqual({ current: 1, activeHolds: 0, redirectingHolds: 0 });
    const account = await guest.resolveAccount("SUPER-ADMIN");
    if (state === "public") expect(account?.username).toBe("super-admin");
    else expect(account).toBeUndefined();
  });

  it.each(["private", "suspended", "incomplete"] as const)("blocks an active hold with a %s destination even without a redirect", async (state) => {
    await seedHandleHold(await seedAccount("river-club", state));
    expect(await checkAdminRoute(db)).toEqual({ current: 0, activeHolds: 1, redirectingHolds: 0 });
    expect(await guest.resolveHandleRedirect("super-admin")).toBeUndefined();
  });

  it("counts a retained alias once and keeps its existing redirect", async () => {
    await seedHandleHold(await seedAccount("river-club"));
    expect(await checkAdminRoute(db)).toEqual({ current: 0, activeHolds: 1, redirectingHolds: 1 });
    expect(await guest.resolveHandleRedirect("SUPER-ADMIN")).toBe("river-club");
  });

  it("excludes self-redirects while reporting both blockers", async () => {
    await seedHandleHold(await seedAccount("super-admin"));
    expect(await checkAdminRoute(db)).toEqual({ current: 1, activeHolds: 1, redirectingHolds: 0 });
  });

  it.each([
    ["1 microsecond", 1],
    ["0 seconds", 0],
    ["-1 microsecond", 0],
  ] as const)("compares expiry at database precision with %s remaining", async (interval, live) => {
    const account = await seedAccount("river-club");
    // Use the same transaction timestamp for fixture and aggregate without a JS Date round trip.
    await db.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
    try {
      await seedHandleHold(account, interval);
      expect(await readAdminRouteSnapshot(db)).toEqual({ current: 0, activeHolds: live, redirectingHolds: live });
    } finally {
      await db.query("ROLLBACK");
    }
  });

  it("ignores neighboring handles, expired aliases and category-scoped list slugs", async () => {
    const id = await seedAccount("super-admin-walks");
    await seedHandleHold(id, "-1 second");
    await seedHandleHold(id, "1 day", "super-admin-tours");
    await db.query("INSERT INTO account_category_settings (account_id, category, is_public, display_order) VALUES ($1, 'places', true, 0)", [id]);
    await db.query(`INSERT INTO collections (account_id, category, title, slug, display_order, visibility, publication_state)
      VALUES ($1, 'places', 'Walks', 'super-admin', 0, 'public', 'published')`, [id]);
    expect(await checkAdminRoute(db)).toEqual(free);
    expect(await guest.resolveHandleRedirect("super-admin")).toBeUndefined();
    expect(await guest.resolveDetail("super-admin-walks", "places", "super-admin")).toMatchObject({
      recommendationLists: [{ slug: "super-admin", account: { username: "super-admin-walks" } }],
    });
  });

  it("runs the operator check against the fixture and reports only aggregate data", async () => {
    await seedHandleHold(await seedAccount("river-club"));
    const result = await runAdminRouteCheck({ ADMIN_ROUTE_ENV: "test", ADMIN_ROUTE_DATABASE_URL: process.env.DATABASE_URL_TEST });
    expect(result).toEqual({ exitCode: 2, report: {
      environment: "test", checkedAt: expect.any(String), current: 0, activeHolds: 1, redirectingHolds: 1,
    } });
  });
});
