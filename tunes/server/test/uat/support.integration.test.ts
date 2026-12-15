import { reviewSupport } from "./reviewSupport";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { workspaceDatabase } from "../admin/workspaceDatabase";
import { launchPilot } from "./pilotHost";
import { supportScenario } from "./supportScenario";

const built = existsSync(resolve("../explorers-earth/dist/super-admin/index.html"));

describe.skipIf(!built)("U06 synthetic support browser rehearsal", () => {
  const state = workspaceDatabase();

  it("keeps linked requesters separate through a follow-up, resolution and reopening", async () => {
    const fixture = state();
    const {db} = fixture;
    const scenario = await supportScenario(fixture);
    try {
      const pilot = await launchPilot(fixture,false,false,scenario.keys);
      try {
        const page = await pilot.context.newPage();
        page.setDefaultTimeout(8_000);
        const errors:string[] = [];
        page.on("pageerror",error => errors.push(error.name));
        await page.goto(pilot.origin+"/super-admin/inbox");
        await page.getByRole("button",{name:"Continue with Google"}).click();
        await page.getByRole("button",{name:"Test founder"}).click();
        await reviewSupport(page,fixture,scenario);
        expect((await db.query("SELECT FROM ops.actions")).rowCount).toBe(0);
        expect(pilot.externalRequests()).toBe(0);
        expect(errors).toEqual([]);
      } finally { await pilot.close(); }
    } finally { await scenario.close(); }
  },90_000);
});
