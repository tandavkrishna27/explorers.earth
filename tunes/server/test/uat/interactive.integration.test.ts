import { reviewPrivateAccess } from "./reviewPrivateAccess";
import { reviewDailyWork } from "./reviewDailyWork";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { it, describe, expect } from "vitest";
import { holdFixtures } from "../admin/holdFixtures";
import { workspaceDatabase } from "../admin/workspaceDatabase";
import { adminApi } from "../../admin/auth/attempts";
import { launchPilot } from "./pilotHost";
import { seedPilotData } from "./pilotData";

const manual = process.env.EE_ADMIN_WALKTHROUGH === "interactive";
const built = existsSync(resolve("../explorers-earth/dist/super-admin/index.html"));
describe.skipIf(!built && !manual)("Q1 founder walkthrough on the built dashboard",()=>{
  const state=workspaceDatabase();
  it(manual ? "opens the local founder walkthrough" : "rehearses sign-in choices, access, isolation and closing the pilot",async()=>{
    const fixture=state();
    await seedPilotData(fixture.db,fixture.fixture);
    // A pre-existing decision lets the founder rehearse a review without
    // enabling commands or changing the public walkthrough examples.
    const {rows:[winter]}=await fixture.db.query(
      "SELECT id FROM public.collections WHERE account_id=$1 AND slug='winter-reading'",[fixture.fixture.linked]);
    await holdFixtures(state).hide("list",winter.id);
    const pilot=await launchPilot(fixture,manual);
    try {
      const {context,origin,guide}=pilot;
      expect(new URL(guide.url()).pathname).toBe("/walkthrough");
      if(manual) {
        await pilot.waitForFounder();
        return;
      }
      const caseIds = ["U01","U02","U03","U04","U05"];
      expect(await guide.locator("details .number").allTextContents()).toEqual(caseIds);
      await guide.getByText("0 of 5 reviewed",{exact:true}).waitFor();
      expect(await guide.locator("progress").getAttribute("max")).toBe("5");
      // Context cookies are isolated. The server cannot serve records or the
      // identity selector to another browser on this machine.
      const outsider=await pilot.browser.newContext();
      try {
        for(const path of ["/walkthrough","/super-admin","/pilot-identity",adminApi+"/session"]) {
          const page=await outsider.newPage();
          expect((await page.goto(origin+path))?.status()).toBe(404);
          await page.close();
        }
      } finally { await outsider.close(); }
      const open=guide.getByRole("link",{name:"Open dashboard",exact:true}).first();
      const tab=context.waitForEvent("page");
      await open.click();
      const page=await tab;
      page.setDefaultTimeout(8000);
      await reviewPrivateAccess(page,guide,origin,winter,fixture.fixture.linked);
      await reviewDailyWork(page);
      await guide.getByLabel("U01 observations").fill("Synthetic run only");
      const download=guide.waitForEvent("download",{timeout:5000});
      await guide.getByRole("button",{name:"Download notes"}).click();
      const receipt=await download;
      const notes=readFileSync(await receipt.path(),"utf8");
      expect([...notes.matchAll(/^(U\d{2}) · .* · Pending$/gm)].map(match => match[1])).toEqual(caseIds);
      expect(notes).toContain("Synthetic run only");
      expect(notes).toContain("Build "+process.env.MUSIC_C10_STANDALONE_POSTGRES_COMMIT!.slice(0,12));
      expect(notes).toMatch(/Run [a-f0-9]{8}/);
      await guide.getByText(/Saved .*review-notes-.*\.txt/).waitFor({timeout:6000});
      expect(notes).not.toContain("Winter reading shortlist");
      await receipt.delete();
      for(const path of ["/internal/ready","/provider","/super-admin/assets/missing.js"]) {
        const check=await page.evaluate(async route=>(await fetch(route)).status,path);
        expect(check,path).toBe(404);
      }
      expect(await page.evaluate(async route=>(await fetch(route,{method:"POST",headers:{"content-type":"application/json"},body:"{}"})).status,
        adminApi+"/actions/commit")).toBe(404);
      await page.getByRole("button",{name:"Lock",exact:true}).click();
      await page.getByRole("button",{name:"Continue with Google"}).waitFor();
      expect((await fixture.db.query("SELECT FROM ops.admin_sessions WHERE revoked_at IS NULL")).rowCount).toBe(0);
      expect((await fixture.db.query("SELECT FROM ops.tickets")).rowCount).toBe(0);
      expect((await fixture.db.query("SELECT action_type FROM ops.actions")).rows).toEqual([{action_type:"hide"}]);
      expect((await fixture.db.query("SELECT target_id FROM ops.visibility_holds WHERE released_at IS NULL")).rows)
        .toEqual([{target_id:winter.id}]);
      expect(pilot.externalRequests()).toEqual(0);
    } finally { await pilot.close(); }
  },manual ? 65*60_000 : 90_000);
});
