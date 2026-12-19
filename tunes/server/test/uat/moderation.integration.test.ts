import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { adminApi } from "../../admin/auth/attempts";
import { workspaceDatabase } from "../admin/workspaceDatabase";
import { launchPilot } from "./pilotHost";
import { seedPilotData } from "./pilotData";

const built=existsSync(resolve("../explorers-earth/dist/super-admin/index.html"));

describe.skipIf(!built)("S6 founder moderation rehearsal on a disposable workspace",()=>{
  const state=workspaceDatabase();
  it("hides a list, retries verification without another decision, renews and restores it",async()=>{
    const fixture=state();
    const {db,guest,fixture:{linked}}=fixture;
    await seedPilotData(db,fixture.fixture);
    const {rows:[list]}=await db.query("SELECT id FROM public.collections WHERE account_id=$1 AND slug=$2",
      [linked,"reading-by-the-river"]);
    const checkGuest=async(visible:boolean)=>{
      const result=await guest.query("SELECT FROM public.guest_collections WHERE id=$1",[list.id]);
      expect(result.rowCount).toBe(visible?1:0);
    };
    await expect(launchPilot(fixture,true,true,undefined,true)).rejects.toThrow("Automated moderation rehearsal only");
    const pilot=await launchPilot(fixture,false,true,undefined,true);
    try {
      const {origin,context}=pilot;
      const page=await context.newPage();
      page.setDefaultTimeout(8_000);
      const button=(name:string)=>page.getByRole("button",{name,exact:true});
      const link=(name:string)=>page.getByRole("link",{name,exact:true});
      const text=(name:string)=>page.getByText(name,{exact:true});
      const errors:string[]=[], mutations:string[]=[], verifications:string[]=[];
      page.on("pageerror",e=>errors.push(e.name));
      page.on("request",r=>{
        const path=new URL(r.url()).pathname;
        if (path===adminApi+"/actions/commit") mutations.push(r.postDataJSON().action);
        if (path===adminApi+"/moderation/verify") verifications.push(r.postDataJSON().actionId);
      });
      // The write reaches PostgreSQL. A failed follow-up read may only retry verification.
      await page.route(origin+adminApi+"/moderation/verify",route=>route.fulfill({
        status:503,json:{error:"unavailable"},
      }),{times:1});
      const apply=async(action:string)=>{
        await button(action).click();
        await button("Preview change").click();
        const confirmation=page.getByLabel("Confirmation",{exact:true});
        await confirmation.fill("wrong-profile");
        expect(await button("Apply change").isDisabled()).toBe(true);
        await confirmation.fill("river-club");
        const response=page.waitForResponse(r=>new URL(r.url()).pathname===adminApi+"/actions/commit");
        await button("Apply change").click();
        const result=await response;
        expect(result.status()).toBe(200);
        expect(result.headers()["cache-control"]).toContain("no-store");
        const receipt=await result.json();
        expect(receipt).toMatchObject({state:"applied",target:{id:list.id,type:"list"}});
        return receipt.receiptId;
      };

      await page.goto(origin+"/super-admin/accounts");
      await button("Continue with Google").click();
      await button("Test founder").click();
      await page.getByRole("link",{name:/River Club/}).first().click();
      await page.getByRole("navigation",{name:"Account sections"}).getByRole("link",{name:"Content"}).click();
      await page.getByRole("link",{name:/Reading by the river/}).first().click();
      await checkGuest(true);
      const hidden=await apply("Hide list");
      await button("Retry verification").waitFor();
      await checkGuest(false);
      await page.reload();
      await button("Retry verification").waitFor();
      await button("Retry verification").click();
      await text("Guest visibility verified").waitFor();
      expect(mutations).toEqual(["hide"]);
      expect(verifications).toEqual([hidden,hidden]);

      await page.getByRole("navigation",{name:"Workspace"}).getByRole("link",{name:"Content",exact:true}).click();
      await link("All active").click();
      await page.getByRole("link",{name:/List.*River Club/}).click();
      await button("Renew review").click();
      await button("Cancel").click();
      expect((await db.query("SELECT version::text FROM ops.visibility_holds WHERE target_id=$1",[list.id])).rows)
        .toEqual([{version:"1"}]);
      await button("Renew review").click();
      await button("Renew for 7 days").click();
      await text("Review renewed").waitFor();
      await checkGuest(false);
      const restored=await apply("Restore visibility");
      await text("Guest visibility verified").waitFor();
      await checkGuest(true);
      expect(mutations).toEqual(["hide","restore"]);
      expect(verifications).toEqual([hidden,hidden,restored]);
      const {rows}=await db.query(`SELECT version::text,imposed_by_action_id,released_by_action_id,review_event_id IS NOT NULL AS reviewed
        FROM ops.visibility_holds WHERE target_id=$1`,[list.id]);
      expect(rows).toEqual([{version:"2",imposed_by_action_id:hidden,released_by_action_id:restored,reviewed:true}]);
      expect((await db.query("SELECT FROM ops.tickets")).rowCount).toBe(0);
      expect(pilot.externalRequests()).toBe(0);
      expect(errors).toEqual([]);
    } finally { await pilot.close(); }
  },90_000);
});
