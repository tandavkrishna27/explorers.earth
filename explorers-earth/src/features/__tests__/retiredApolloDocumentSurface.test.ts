/**
 * Dynamic Playwright imports and text-based fixture scanners can need GraphQL documents
 * that an import graph would mark unused. Keep those dependencies listed explicitly.
 * When a browser journey moves to a native fixture, remove the old document with its
 * consumer and check that the retired dependency stays removed.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const appRoot = resolve(__dirname, "../../..");

const read = (relative: string): string => readFileSync(resolve(appRoot, relative), "utf8");

/** Documents kept alive solely by a Playwright spec, which no feature-branch lane runs. */
const E2E_REFERENCED = [
  // Dynamically imported by path, so neither `tsc` nor an import-graph sweep sees it.
  { module: "src/features/AppsAndTools/api/query.ts", document: "PUBLIC_APP_DATA", consumer: "e2e/public-shell-continuity.spec.ts" },
] as const;

const RETIRED_DOCUMENTS = [
  { module: "src/features/AppsAndTools/api/query.ts", document: "APP_LISTS_BY_ACCOUNT" },
  { module: "src/features/Games/api/query.ts", document: "GAME_LISTS_BY_ACCOUNT" },
  { module: "src/features/Movies/api/query.ts", document: "MOVIE_LISTS_BY_ACCOUNT" },
] as const;

/**
 * Operations a source scanner requires, each **exactly once**. The scanners are
 * `tunes/scripts/music-fixture-profile.ts`,
 * `tunes/server/test/contracts/music-fixture-services.test.ts`,
 * `e2e/music-harness-contract.spec.ts`, `e2e/contained-auth-session.spec.ts` and
 * `scripts/music-public-prebrowser-qualification.mjs`. They throw on a count other than
 * one, so a *duplicate* is as much a failure as an absence - hence the exact count here.
 */
const SCANNER_REQUIRED = [
  { module: "src/features/Settings/api/mutation.ts", operation: "UpdateAccount" },
  { module: "src/features/Settings/api/mutation.ts", operation: "UsersPermissionsUser" },
  { module: "src/features/PublicHome/api/query.ts", operation: "PublicCategoryListCounts" },
  { module: "src/features/navigation/categoryNavigationApi.ts", operation: "CategoryNavigationAccount" },
] as const;

describe("retired Apollo document surface", () => {
  it("scans real files, so nothing below can pass vacuously", () => {
    // VACUITY GUARD (non-empty): emptying a table must fail, not quietly assert nothing.
    expect(E2E_REFERENCED.length, "E2E_REFERENCED emptied").toBeGreaterThan(0);
    expect(SCANNER_REQUIRED.length, "SCANNER_REQUIRED emptied").toBeGreaterThan(0);
    for (const { module } of [...E2E_REFERENCED, ...SCANNER_REQUIRED]) {
      expect(existsSync(resolve(appRoot, module)), module).toBe(true);
      // VACUITY GUARD (non-empty): a truncated module would satisfy nothing below either.
      expect(read(module).length, `${module} is empty`).toBeGreaterThan(0);
    }
    // VACUITY GUARD (path): the whole point of this gate is the consumer half of each pair.
    // `e2e/apps.spec.ts` was moved without updating its entry and the pair went silently
    // vacuous for several commits. An existence assertion makes the next move fail by name.
    for (const { consumer } of E2E_REFERENCED) {
      expect(existsSync(resolve(appRoot, consumer)), consumer).toBe(true);
      expect(read(consumer).length, `${consumer} is empty`).toBeGreaterThan(0);
    }
  });

  it("retired list documents and their browser references stay removed", () => {
    const e2eRoot = resolve(appRoot, "e2e");
    expect(existsSync(e2eRoot), "e2e/ missing").toBe(true);
    const specs = readdirSync(e2eRoot, { recursive: true, encoding: "utf8" })
      .filter(entry => entry.endsWith(".ts") || entry.endsWith(".tsx") || entry.endsWith(".mjs"));
    expect(specs.length, "no specs found under e2e/").toBeGreaterThan(0);
    const specSources = specs.map(path => ({ path, source: read(`e2e/${path}`) }));
    expect(RETIRED_DOCUMENTS.length, "RETIRED_DOCUMENTS emptied").toBeGreaterThan(0);
    for (const { module, document } of RETIRED_DOCUMENTS) {
      expect(read(module), module).not.toContain(`export const ${document}`);
      const consumers = specSources.filter(spec => spec.source.includes(document)).map(spec => spec.path);
      expect(consumers, `${document} has a browser consumer again`).toEqual([]);
    }
  });

  describe("documents named by a Playwright spec stay in place", () => {
    for (const { module, document, consumer } of E2E_REFERENCED) {
      it(`${document} is exported by ${module.split("/features/")[1]} for ${consumer.split("/").pop()}`, () => {
        expect(read(module)).toContain(`export const ${document}`);
      });

      it(`${consumer.split("/").pop()} still needs ${document}`, () => {
        // The other half of the pair. If the spec stopped using it, this entry and the
        // document should both go - that is the decision this test exists to force.
        expect(read(consumer)).toContain(document);
      });
    }
  });

  describe("operations a source scanner requires exist exactly once", () => {
    for (const { module, operation } of SCANNER_REQUIRED) {
      it(`${module.split("/features/")[1]} declares ${operation} exactly once`, () => {
        // Mirrors the scanners' own rule. They live in `tunes/` and in `e2e/`, neither of
        // which this app's unit lane runs, so the rule is restated here rather than
        // trusted to them.
        const matches = read(module).match(new RegExp(`\\b(?:query|mutation)\\s+${operation}\\b`, "g")) ?? [];
        expect(matches).toHaveLength(1);
      });
    }
  });
});
