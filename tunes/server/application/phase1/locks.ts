import type { PoolClient } from "pg";
import { lockContentCategories, type CONTENT_CATEGORIES } from "../../db/explorers-content-lock";

type Category = typeof CONTENT_CATEGORIES[number];
const stages = ["parent", "policy", "invitation", "capacity", "attendance"] as const;
type RowLock = {
  stage: typeof stages[number];
  /** Stable resource kind and primary key. The domain supplies the corresponding row lock. */
  key: string;
  lock: (client: PoolClient) => Promise<unknown>;
};

export type LockPlan = {
  taxonomy?: readonly Exclude<Category, "guides" | "experiences">[];
  logins?: readonly string[];
  accounts?: readonly string[];
  categories?: readonly { accountId: string; category: Category }[];
  rows?: readonly RowLock[];
};

export function extendPlan(plan: LockPlan, extra: LockPlan): LockPlan {
  return {
    taxonomy: [...plan.taxonomy ?? [], ...extra.taxonomy ?? []],
    logins: [...plan.logins ?? [], ...extra.logins ?? []],
    accounts: [...plan.accounts ?? [], ...extra.accounts ?? []],
    categories: [...plan.categories ?? [], ...extra.categories ?? []],
    rows: [...plan.rows ?? [], ...extra.rows ?? []],
  };
}

export async function acquireLocks(client: PoolClient, plan: LockPlan): Promise<void> {
  // Match accountLifecycleMaintenance before taking any account locks.
  // Movies is the additional catalog covered by 0067, and is always last.
  const order = ["people", "places", "apps", "books", "games", "products", "movies"];
  for (const catalog of [...new Set(plan.taxonomy)].sort((a,b) => order.indexOf(a) - order.indexOf(b))) {
    await client.query("SELECT public.lock_explorers_taxonomy_catalog($1)", [catalog]);
  }
  if (plan.logins?.length) {
    // Compatible with the FK key-share lock already taken by a command reservation.
    await client.query(`SELECT id FROM public.auth_user WHERE id=ANY($1::text[])
      ORDER BY id COLLATE "C" FOR NO KEY UPDATE`, [plan.logins]);
  }
  const categories = new Map<string, string[]>();
  for (const { accountId, category } of plan.categories ?? []) {
    const id = accountId.toLowerCase();
    const group = categories.get(id) ?? [];
    group.push(category);
    categories.set(id, group);
  }
  const accounts = [...plan.accounts ?? [], ...categories.keys()];
  if (accounts.length) {
    await client.query("SELECT id FROM public.creator_accounts WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE", [accounts]);
  }
  for (const accountId of [...categories.keys()].sort()) {
    await lockContentCategories(client, accountId, categories.get(accountId)!);
  }
  for (const stage of stages) {
    const locks = new Map(plan.rows?.filter(row => row.stage === stage).map(row => [row.key, row.lock]));
    for (const key of [...locks.keys()].sort()) await locks.get(key)!(client);
  }
}
