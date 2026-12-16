import type { Pool, PoolClient } from "pg";
import { categoryKeys } from "../../../shared/explorersContract";

type Setting = { category: string; displayOrder: number; pinnedOrder: number | null; isPublic: boolean };
type Snapshot = { accountId: string; categories: readonly Setting[] };
export class SettingsConflict extends Error {
  constructor() { super("revision"); }
}

// Freeze the legacy contract when the shared enum grows.
const legacy = ["places", "guides", "movies", "books", "games", "apps", "products", "people"] as const satisfies readonly (typeof categoryKeys)[number][];
function shape(rows: readonly Setting[]) {
  const keys = new Set(rows.map(row => row.category));
  if (keys.size !== rows.length || !legacy.every(key => keys.has(key))) throw new SettingsConflict();
  if (keys.size === legacy.length) return "legacy";
  if (keys.size === legacy.length + 1 && keys.has("music")) return "retired";
  if (keys.size === legacy.length + 1 && keys.has("experiences")) return "expanded";
  throw new SettingsConflict();
}

export function mergeSettings(current: Snapshot & {revision: number}, incoming: Snapshot, expectedRevision: number): Setting[] {
  if (current.accountId !== incoming.accountId || current.revision !== expectedRevision) throw new SettingsConflict();
  const stored = shape(current.categories);
  const submitted = shape(incoming.categories);
  const rows = incoming.categories.filter(row => row.category !== "music");
  if (submitted === "expanded" && stored !== "expanded") throw new SettingsConflict();
  if (stored === "expanded" && submitted !== "expanded") {
    const ninth = current.categories.find(row => row.category === "experiences")!;
    if (ninth.isPublic || ninth.pinnedOrder !== null) throw new SettingsConflict();
    rows.push(ninth);
  }
  const pins = rows.flatMap(row => row.pinnedOrder === null ? [] : [row.pinnedOrder]);
  if (new Set(rows.map(row => row.displayOrder)).size !== rows.length || new Set(pins).size !== pins.length)
    throw new SettingsConflict();
  return rows;
}

// Caller holds the publisher row lock. Retain existing positions, visibility and pins,
// including profiles seeded with only part of the original category set.
export async function completeCategorySettings(client: PoolClient, accountId: string) {
  const result = await client.query(`WITH missing AS (
    SELECT k, row_number() OVER (ORDER BY ord) AS rn
    FROM unnest($2::text[]) WITH ORDINALITY AS keys(k,ord)
    WHERE NOT EXISTS (SELECT FROM account_category_settings WHERE account_id=$1 AND category=k)
  ), slots AS (
    SELECT pos, row_number() OVER (ORDER BY pos) AS rn FROM generate_series(0,8) AS positions(pos)
    WHERE NOT EXISTS (SELECT FROM account_category_settings WHERE account_id=$1 AND display_order=pos)
  ) INSERT INTO account_category_settings(account_id,category,display_order,is_public)
    SELECT $1,k,pos,false FROM missing JOIN slots USING(rn) RETURNING category`,
    [accountId, [...legacy, "experiences"]]);
  return result.rowCount ?? 0;
}

// Owner maintenance only. Persist the returned cursor after commit. A retry is safe.
export async function backfillCategories(pool: Pool, after: string | null, limit = 100) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new RangeError("Invalid batch size");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout = '3s'");
    const {rows} = await client.query<{id:string}>(`SELECT id FROM creator_accounts a
      WHERE ($1::uuid IS NULL OR a.id > $1) AND a.status IN ('active','suspended')
        AND (EXISTS (SELECT FROM account_category_settings s WHERE s.account_id=a.id)
          OR EXISTS (SELECT FROM initial_account_bindings b WHERE b.account_id=a.id))
        AND NOT EXISTS (SELECT FROM account_category_settings s WHERE s.account_id=a.id AND s.category='experiences')
      ORDER BY a.id LIMIT $2 FOR UPDATE`,[after,limit]);
    let inserted = 0;
    for (const {id} of rows) inserted += await completeCategorySettings(client,id);
    await client.query("COMMIT");
    return {inserted, next: rows.length === limit ? rows[rows.length-1].id : null};
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
}
