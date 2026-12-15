import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { holdFixtures } from "../admin/holdFixtures";
import { workspaceDatabase } from "../admin/workspaceDatabase";
import { seedPilotData } from "./pilotData";
import { launchPilot } from "./pilotHost";
import { supportScenario } from "./supportScenario";

const manual = process.env.EE_ADMIN_WALKTHROUGH === "combined";
const built = existsSync(resolve("../explorers-earth/dist/super-admin/index.html"));

describe.skipIf(!built && !manual)("Combined founder walkthrough on synthetic accounts", () => {
  const state = workspaceDatabase();
  it(manual ? "opens the combined founder walkthrough" : "opens the seven checks, seeded Inbox and profile review together", async () => {
    const fixture = state();
    await seedPilotData(fixture.db,fixture.fixture);
    const {rows:[winter]} = await fixture.db.query(
      "SELECT id FROM public.collections WHERE account_id=$1 AND slug='winter-reading'",[fixture.fixture.linked]);
    await holdFixtures(state).hide("list",winter.id);
    const support = await supportScenario(fixture);
    try {
      const pilot = await launchPilot(fixture,manual,true,support.keys);
      try {
        if (manual) {
          await pilot.waitForFounder();
          return;
        }
        const {guide,context} = pilot;
        guide.setDefaultTimeout(8000);
        await guide.getByText("0 of 7 reviewed",{exact:true}).waitFor();
        expect(await guide.locator("details").count()).toBe(7);
        expect(await guide.locator("body").innerText()).not.toContain("Inbox unavailable");
        await guide.getByText("U06",{exact:true}).click();
        await guide.getByLabel("U06 result").selectOption("Blocked");
        await guide.getByText("1 of 7 reviewed",{exact:true}).waitFor();
        await guide.getByText("U07",{exact:true}).click();
        await guide.getByLabel("U07 observations").fill("Synthetic rehearsal only");

        const opened = context.waitForEvent("page");
        await guide.getByRole("link",{name:"Open dashboard",exact:true}).click();
        const page = await opened;
        page.setDefaultTimeout(8000);
        const button = (name:string) => page.getByRole("button",{name,exact:true});
        const link = (name:string) => page.getByRole("link",{name,exact:true});
        const heading = (name:string) => page.getByRole("heading",{name,exact:true});
        await button("Continue with Google").click();
        await button("Test founder").click();
        await heading("Investigations needing review · 2").waitFor();
        await link("Inbox").click();
        await page.getByRole("link").filter({hasText:support.guest.subject}).waitFor();
        await page.getByRole("link").filter({hasText:support.primary.subject}).click();
        await heading(support.primary.subject).waitFor();
        await button("Reply").waitFor();
        await link("View account").click();
        await heading("River Club").waitFor();
        await button("Review profile").click();
        await button("Edit profile").waitFor();
        expect(await button("Change username").count()).toBe(0);
        await page.getByRole("dialog").getByRole("button",{name:"Close",exact:true}).click();
        await link("Users & accounts").first().click();
        await page.getByRole("link",{name:/Mira Reads/}).first().click();
        await heading("Mira Reads").waitFor();
        await button("Review profile").click();
        for (const name of ["Edit profile","Change username","Change account type","Verify account"]) {
          await button(name).waitFor();
        }
        expect(await page.getByRole("button",{name:/connect login|replace login|claim profile/i}).count()).toBe(0);
        expect((await fixture.db.query("SELECT action_type FROM ops.actions")).rows).toEqual([{action_type:"hide"}]);
        expect(pilot.externalRequests()).toBe(0);
      } finally { await pilot.close(); }
    } finally { await support.close(); }
  }, manual ? 65*60_000 : 90_000);
});
