import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const skip = new Set(["node_modules", "dist", "build", "coverage", "playwright-report", "test-results"]);

export function references(source: string) {
  const memberships: number[] = [];
  const bindings: number[] = [];
  source.split("\n").forEach((line, i) => {
    for (const match of line.matchAll(/\b(account_memberships|accountMemberships|initial_account_bindings|initialAccountBindings)\b/gi)) {
      const lines = /^account/i.test(match[0]) ? memberships : bindings;
      lines.push(i + 1);
    }
  });
  return { memberships, bindings };
}

export function inventory() {
  const paths: string[] = [];
  function visit(dir: string) {
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
      const path = dir ? dir + "/" + entry.name : entry.name;
      if (entry.isDirectory()) {
        if (!entry.name.startsWith(".") && !skip.has(entry.name)) visit(path);
      } else if (entry.isFile() && (/\.(?:[mc]?[jt]sx?|sql|py|sh|ps1)$/i.test(path)
        || path === "fixtures/db/music-runtime-table-manifest.json")) {
        if (path !== "tunes/scripts/inventory-account-access.ts"
          && path !== "tunes/server/test/admin/accountAccessInventory.test.ts") paths.push(path);
      }
    }
  }
  visit("");
  const result: Record<string, ReturnType<typeof references>> = {};
  for (const path of paths.sort()) {
    const refs = references(readFileSync(join(root, path), "utf8"));
    if (refs.memberships.length || refs.bindings.length) result[path] = refs;
  }
  return result;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const json = JSON.stringify(inventory(), null, 2) + "\n";
  if (process.argv.includes("--write")) writeFileSync(join(root, "docs/architecture/account-access-inventory.json"), json);
  else process.stdout.write(json);
}
