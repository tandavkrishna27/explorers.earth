import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { inventory, references } from "../../../scripts/inventory-account-access";

describe("H2a account access inventory", () => {
  it("counts quoted, qualified, repeated and Drizzle references without index suffixes", () => {
    expect(references('JOIN "public"."ACCOUNT_MEMBERSHIPS" JOIN account_memberships\r\n'
      + 'initialAccountBindings accountMemberships account_memberships_user_account_idx\n'
      + 'initial_account_bindings')).toEqual({ memberships: [1, 1, 2], bindings: [2, 3] });
  });

  it("requires review when a table use appears, moves or disappears", { timeout: 30000 }, () => {
    const docs = new URL("../../../../docs/architecture/", import.meta.url);
    const snapshot = JSON.parse(readFileSync(new URL("account-access-inventory.json", docs), "utf8"));
    const notes = readFileSync(new URL("account-access-inventory.md", docs), "utf8");
    const current = inventory();
    expect(current["tunes/server/auth/initialAccount.ts"]).toBeDefined();
    expect(current).toEqual(snapshot);
    for (const path of Object.keys(current)) {
      if (!path.startsWith("tunes/server/test/")) expect(notes).toContain("`" + path + "`");
    }
  });
});
