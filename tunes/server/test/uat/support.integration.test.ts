import { reviewSupport } from "./reviewSupport";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { workspaceDatabase } from "../admin/workspaceDatabase";
import { launchPilot } from "./pilotHost";
import { founderSupportSocketPath } from "../../socket/supportGateway";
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

  it("recovers a built founder chat after the realtime transport drops", async () => {
    const fixture=state();
    const scenario=await supportScenario(fixture);
    try {
      await scenario.sendOtherChat("First standalone message");
      const pilot=await launchPilot(fixture,false,false,scenario.keys,false,false,false,{supportRealtime:true});
      try {
        const page=await pilot.context.newPage();
        page.setDefaultTimeout(12_000);
        const realtime=(url:string)=>new URL(url).pathname===founderSupportSocketPath+"/";
        await page.goto(pilot.origin+"/super-admin/inbox");
        await page.getByRole("button",{name:"Continue with Google"}).click();
        await page.getByRole("button",{name:"Test founder"}).click();
        await page.getByRole("link",{name:"Support chats",exact:true}).click();
        const admitted=()=>page.waitForEvent("websocket",connection=>realtime(connection.url())).then(async socket=>{
          await socket.waitForEvent("framereceived",frame=>String(frame.payload).startsWith("40{"));
          return socket;
        });
        const [socket]=await Promise.all([admitted(),page.getByRole("link",{name:/^Empty Signup/}).click()]);
        await page.getByText("First standalone message",{exact:true}).waitFor();
        const hint=socket.waitForEvent("framereceived",frame=>String(frame.payload)==='42["change"]');
        await scenario.sendOtherChat("Arrived while connected");
        await hint;
        await page.getByText("Arrived while connected",{exact:true}).waitFor();

        const closed=socket.waitForEvent("close");
        pilot.setSupportRealtimeAvailable(false);
        await closed;
        await scenario.sendOtherChat("Arrived during the outage");
        const reopening=admitted();
        pilot.setSupportRealtimeAvailable(true);
        await reopening;
        await page.getByText("Arrived during the outage",{exact:true}).waitFor();
        expect(await page.getByText("Arrived during the outage",{exact:true}).count()).toBe(1);
        expect(pilot.externalRequests()).toBe(0);
      } finally { await pilot.close(); }
    } finally { await scenario.close(); }
  },90_000);
});
