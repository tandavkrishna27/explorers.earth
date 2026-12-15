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
      const visit=async(choice:string)=>{
        await page.goto(origin+"/super-admin/accounts");
        await page.getByRole("button",{name:"Continue with Google"}).click();
        await page.getByRole("button",{name:choice,exact:true}).click();
      };
      await visit("Different account");
      await page.getByRole("heading",{name:"Access unavailable"}).waitFor();
      await visit("Test founder");
      await page.getByRole("link",{name:/River Club/}).first().click();
      await page.getByRole("heading",{name:"River Club"}).waitFor();
      const library=page.getByRole("navigation",{name:"Account sections"}).getByRole("link",{name:"Content"});
      await library.click();
      const visible=page.getByText("Reading by the river",{exact:true}).first();
      const draft=page.getByText("Winter reading shortlist",{exact:true}).first();
      await visible.waitFor();
      expect(await draft.count()).toBe(0);
      const inspect=async()=>{
        await page.getByRole("button",{name:"Inspect as founder"}).click();
        await page.getByLabel("Purpose").selectOption("support");
        await page.getByRole("button",{name:"Open inspection"}).click();
      };
      await inspect();
      const verify=page.getByRole("button",{name:"Verify with Google"});
      const end=page.getByRole("button",{name:"End inspection"});
      await verify.or(end).waitFor();
      if(await verify.isVisible()){
        await verify.click();
        await page.getByRole("button",{name:"Test founder",exact:true}).click();
        await library.click();
        await inspect();
      }
      await draft.waitFor();
      await end.click();
      await draft.waitFor({state:"detached"});
      await visible.waitFor();
      await page.getByRole("link",{name:"Links & QR"}).click();
      await page.getByRole("button",{name:"Show QR code"}).click();
      await page.getByRole("button",{name:"Download QR code"}).click();
      await guide.getByText(/Saved .*review-qr-.*\.png/).waitFor({timeout:6000});
      await page.getByRole("link",{name:"Today",exact:true}).first().click();
      const due=page.getByRole("link",{name:/Due restrictions/});
      await due.waitFor();
      expect(await due.innerText()).toContain("1");
      const response=page.waitForResponse(r=>new URL(r.url()).pathname===adminApi+"/holds/query" &&
        r.request().postDataJSON()?.status==="due");
      await due.click();
      const queue=await response;
      expect(queue.status()).toBe(200);
      expect(queue.headers()["cache-control"]).toContain("no-store");
      expect(await queue.json()).toMatchObject({total:1,items:[{type:"list",targetId:winter.id,due:true}]});
      expect(await queue.text()).not.toContain("Winter reading shortlist");
      await page.getByRole("link",{name:/List.*River Club/}).click();
      await page.getByRole("heading",{name:"Restriction details"}).waitFor();
      await page.getByRole("button",{name:"Inspect as founder"}).waitFor();
      expect(await draft.count()).toBe(0);
      await inspect();
      await draft.waitFor();
      await end.click();
      await draft.waitFor({state:"detached"});
      await page.getByRole("link",{name:"Back to reviews"}).click();
      await page.getByRole("link",{name:/List.*River Club/}).waitFor();
      await reviewDailyWork(page);
      await guide.getByLabel("U01 observations").fill("Synthetic run only");
      const download=guide.waitForEvent("download",{timeout:5000});
      await guide.getByRole("button",{name:"Download notes"}).click();
      const receipt=await download;
      const notes=readFileSync(await receipt.path(),"utf8");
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
