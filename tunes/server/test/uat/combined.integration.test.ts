import { randomUUID } from "node:crypto";
import { createSeedExecutor } from "../../mcp/seedTools";
import { editionFixture } from "../admin/seedContentFixture";
import { reviewCategoryGraph, reviewDirectory } from "./reviewDirectory";
import type { Page } from "../../../../explorers-earth/node_modules/playwright";
import { profileControls } from "./profileControls";
import { reviewPrivateAccess } from "./reviewPrivateAccess";
import { reviewSupport } from "./reviewSupport";
import { reviewDailyWork } from "./reviewDailyWork";
import { existsSync,readFileSync } from "node:fs";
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
  it(manual ? "opens the combined founder walkthrough" : "rehearses available journeys and retains all twelve pending founder results", async () => {
    const fixture = state();
    await seedPilotData(fixture.db,fixture.fixture);
    const {rows:[winter]} = await fixture.db.query(
      "SELECT id FROM public.collections WHERE account_id=$1 AND slug='winter-reading'",[fixture.fixture.linked]);
    await holdFixtures(state).hide("list",winter.id);
    const support = await supportScenario(fixture);
    try {
      // An internal synthetic client has no bearer credential and no network listener.
      const clientId=randomUUID();
      await fixture.db.query("UPDATE ops.seed_settings SET paused=false");
      await fixture.db.query("INSERT INTO ops.seed_clients(id,environment,write_enabled,scopes,expires_at) VALUES($1,'test',true,ARRAY['seed:read','seed:write','seed:submit'],now()+interval '1 hour')",[clientId]);
      const execute=createSeedExecutor(fixture.db);
      const meta={runId:randomUUID(),externalKey:"instagram:ana.fixture"};
      const identity={platform:"instagram",handle:"ana.fixture",url:"https://instagram.com/ana.fixture"};
      const example=editionFixture();
      await execute(clientId,"create_seed_profile",{...meta,requestKey:randomUUID(),expectedRevision:0,identity,
        payload:{accountType:"creator",name:"Ana Travels",username:"ana-travels",sources:[{field:"name",url:identity.url}]},
        content:example});
      await execute(clientId,"submit_for_review",{...meta,requestKey:randomUUID(),expectedRevision:1});
      const pilot = await launchPilot(fixture,manual,true,support.keys,false,support);
      try {
        if (manual) {
          await pilot.waitForFounder();
          return;
        }
        const {guide,context} = pilot;
        guide.setDefaultTimeout(8000);
        const caseIds = ["U01","U02","U03","U04","U05","U06","U07","U08","U09","U10","U11","U12"];
        expect(new URL(guide.url()).pathname).toBe("/hub/walkthrough");
        expect(await guide.locator("details .number").allTextContents()).toEqual(caseIds);
        await guide.getByText("0 of 12 reviewed",{exact:true}).waitFor();
        expect(await guide.locator("progress").getAttribute("max")).toBe("12");
        for (const id of ["U01","U02","U03","U05","U06","U08","U09","U10","U11","U12"]) {
          const summary = guide.getByText(id,{exact:true});
          const card = guide.locator("details").filter({has:summary});
          if (await card.getAttribute("open") === null) await summary.click();
          expect(await card.getByText("Availability: Blocked",{exact:true}).count()).toBe(1);
          expect(await card.getByRole("status",{name:"Founder result"}).innerText()).toBe("Pending");
          expect(await card.locator('option[value="Passed"]').evaluate((option:HTMLOptionElement) => option.disabled),id).toBe(true);
          await summary.click();
        }
        expect(await guide.getByLabel("U04 result").locator('option[value="Passed"]')
          .evaluate((option:HTMLOptionElement) => option.disabled)).toBe(false);
        expect(await guide.locator("body").innerText()).not.toContain("Inbox unavailable");
        await guide.getByText("U06",{exact:true}).click();
        await guide.getByLabel("U06 result").selectOption("Blocked");
        await guide.getByText("1 of 12 reviewed",{exact:true}).waitFor();
        await guide.getByLabel("U06 result").selectOption("Pending");
        await guide.getByText("U07",{exact:true}).click();
        await guide.getByLabel("U07 observations").fill("Synthetic rehearsal only");

        const opened = context.waitForEvent("page");
        await guide.getByRole("link",{name:"Open dashboard",exact:true}).click();
        const page = await opened;
        page.setDefaultTimeout(8000);
        const button = (name:string) => page.getByRole("button",{name,exact:true});
        const link = (name:string) => page.getByRole("link",{name,exact:true});
        const heading = (name:string) => page.getByRole("heading",{name,exact:true});
        const errors:string[]=[];
        page.on("pageerror",error=>errors.push(error.name));
        await reviewPrivateAccess(page,guide,pilot.origin,winter,fixture.fixture.linked);
        await reviewDailyWork(page,true);
        await reviewDirectory(page);
        const companion = randomUUID(), looseEntity = randomUUID();
        await fixture.db.query(`INSERT INTO public.collections(id,account_id,category,title,slug,display_order,visibility,publication_state)
          VALUES ($1,$2,'books','River companion list','river-companion-list',3,'public','published')`,[companion,fixture.fixture.linked]);
        const shared = await fixture.db.query<{recommendation_id:string}>(`INSERT INTO public.collection_items
          (collection_id,account_id,recommendation_id,category,display_order)
          SELECT $1,r.account_id,r.id,r.category,0 FROM public.recommendations r
          JOIN public.entities e ON e.id=r.entity_id
          WHERE r.account_id=$2 AND r.category='books' AND e.title='The Little Ferries'
          RETURNING recommendation_id`,[companion,fixture.fixture.linked]);
        expect(shared.rows).toHaveLength(1);
        await fixture.db.query("INSERT INTO public.entities(id,kind,title,origin) VALUES($1,'book','Unfiled river book','manual')",[looseEntity]);
        await fixture.db.query(`INSERT INTO public.recommendations(account_id,entity_id,category,publication_state)
          VALUES ($1,$2,'books','published')`,[fixture.fixture.linked,looseEntity]);
        await reviewCategoryGraph(page,fixture.fixture.linked,shared.rows[0].recommendation_id);
        await link("Inbox").click();
        await reviewSupport(page,fixture,support,"Alex Rivera");
        await link("Users & accounts").first().click();
        await page.getByRole("link",{name:/River Club/}).first().click();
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
        await page.getByRole("dialog").getByRole("button",{name:"Close",exact:true}).click();
        await reviewMira(page,fixture);
        await link("Audit").click();
        await button("Decisions").click();
        for (const action of ["Edit profile","Verify account","Change account type","Change username"]) {
          await page.locator("main summary").filter({hasText:action+" · Applied"}).first().waitFor();
        }
        await link("Seeding").click();
        await link("Seeding settings").click();
        await page.getByLabel("Reason for changing seeding").selectOption("maintenance");
        await button("Pause seeding").click();
        await page.getByText(/Paused by Founder.*Maintenance/).waitFor();
        await button("Resume seeding").click();
        await page.getByText(/Resumed by Founder.*Routine change/).waitFor();
        await link("Open review queue").click();
        await link("Run history").click();
        await page.getByText(meta.runId,{exact:true}).waitFor();
        await page.getByText("Saved revisions",{exact:true}).click();
        await link("Open saved revision 1").click();
        await heading("Ana Travels").waitFor();
        await button("Approve").waitFor();
        expect(await page.locator("main summary").filter({hasText:/My |Weekend/}).count()).toBe(8);
        await reviewSeedPublication(page);
        await link("Users & accounts").first().click();
        await page.getByRole("link",{name:/River Club/}).first().click();
        await page.getByRole("link",{name:"Account",exact:true}).click();
        await page.getByText("Preview account changes").click();
        await page.getByLabel("Proposed change").selectOption("delete");
        await page.getByText(/720 hours/).waitFor();
        const second=await context.newPage();
        second.setDefaultTimeout(8000);
        await second.goto(pilot.origin+"/super-admin/accounts");
        await second.getByRole("link",{name:/Mira Reads Books/}).first().click();
        await second.getByRole("heading",{name:"Mira Reads Books"}).waitFor();
        await page.bringToFront();
        await button("Lock").click();
        await second.bringToFront();
        const prompt=second.getByRole("button",{name:"Continue with Google"});
        await prompt.waitFor();
        await second.goBack();
        await second.reload();
        await prompt.waitFor();
        expect(await second.getByText(/Mira Reads Books/).count()).toBe(0);
        await button("Continue with Google").waitFor();
        const download=guide.waitForEvent("download");
        await guide.getByRole("button",{name:"Download notes"}).click();
        const notes=readFileSync(await (await download).path(),"utf8");
        const pendingChecks = [...notes.matchAll(/^(U\d{2}) · .* · Pending$/gm)].map(match => match[1]);
        expect(pendingChecks).toEqual(caseIds);
        expect(notes).toMatch(/U09 · .* · Pending\nAvailability: Blocked/);
        expect(notes).toContain("Synthetic rehearsal only");
        expect(notes).toContain("Release approval is pending");
        for (const value of ["Winter reading shortlist","river-club@example.invalid","guest@example.invalid",
          support.primary.body,support.guest.body,support.guest.email,"__Host-ee_pilot","X-Admin-Session","test-only"]) {
          expect(notes).not.toContain(value);
        }
        expect(errors).toEqual([]);
        expect(pilot.externalRequests()).toBe(0);
      } finally { await pilot.close(); }
    } finally { await support.close(); }
  }, manual ? 65*60_000 : 150_000);
});

async function reviewMira(page:Page,{db}:ReturnType<ReturnType<typeof workspaceDatabase>>){
  const lookup="SELECT a.id,a.display_name,a.handle,a.account_type,m.user_id FROM creator_accounts a JOIN account_memberships m ON m.account_id=a.id";
  const {rows:[before]}=await db.query(lookup+" WHERE a.handle='mira-reads'");
  const {review,preview,apply,button}=profileControls(page,before.id,before.handle);
  const draft=await review("Edit profile");
  await draft.getByLabel("Display name").fill("Mira Draft");
  await preview("support");
  await button("Cancel").click();
  expect((await db.query(lookup+" WHERE a.id=$1",[before.id])).rows).toEqual([before]);

  const editor=await review("Edit profile");
  await editor.getByLabel("Display name").fill("Mira Reads Books");
  await apply("support");
  await review("Verify account");
  await apply("verification");
  await page.getByText("Verified",{exact:true}).first().waitFor();
  const type=await review("Change account type");
  await type.getByRole("combobox",{name:"Account type",exact:true}).selectOption("Business");
  await apply("correction");
  await page.getByText("Unverified",{exact:true}).first().waitFor();
  const rename=await review("Change username");
  await rename.getByLabel("Username").fill("mira-books");
  await apply("correction");
  await page.reload();
  await page.getByText(/@mira-books/).first().waitFor();
  expect((await db.query(lookup+" WHERE a.id=$1",[before.id])).rows).toEqual([
    {...before,display_name:"Mira Reads Books",account_type:"Business",handle:"mira-books"}
  ]);
  const events=await db.query("SELECT outcome_code FROM ops.audit_events WHERE event_type='decision_applied' AND target_ref=$1 ORDER BY occurred_at",[before.id]);
  expect(events.rows.map(row=>row.outcome_code)).toEqual(["edit_profile","verify","change_type","change_handle"]);
}

async function reviewSeedPublication(page:Page){
  const username="ana-travels";
  const review=page.url();
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  await button("Approve").click();
  await page.getByRole("dialog").getByRole("checkbox").check();
  await page.getByLabel("Confirmation").fill(username);
  await button("Confirm approval").click();
  await button("Publish in test").click();
  await page.getByLabel("Confirmation").fill(username);
  await button("Confirm publication").click();
  await page.getByRole("link",{name:"View test publication"}).waitFor();
  await page.goto(new URL("/super-admin/seeding/accounts",review).href);
  const inventoryRow = page.getByRole("region",{name:"Ana Travels",exact:true});
  await inventoryRow.getByText(/Published revision/).waitFor();
  await inventoryRow.getByText("Unclaimed",{exact:true}).waitFor();
  await inventoryRow.getByRole("link",{name:"View test publication"}).click();
  const [guest]=await Promise.all([
    page.context().waitForEvent("page",{timeout:8000}),
    page.getByRole("link",{name:"Open visitor view"}).click(),
  ]);
  guest.setDefaultTimeout(8000);
  await guest.getByRole("link",{name:"Claim this profile"}).click();
  await guest.getByLabel("Email").fill("guest@example.invalid");
  await guest.getByLabel("Message").fill("Please help me claim Ana Travels.");
  await guest.getByRole("button",{name:"Send request"}).click();
  await guest.getByRole("heading",{name:"Request received"}).waitFor();
  await page.bringToFront();
  await page.goto(new URL("/super-admin/inbox",review).href);
  await page.getByRole("link").filter({hasText:"Claim help for @"+username}).click();
  await page.getByText(/Please help me claim Ana Travels/).first().waitFor();
  await page.goto(review);
  await button("Withdraw from test").click();
  await page.getByLabel("Confirmation").fill(username);
  await button("Confirm withdrawal").click();
  await page.getByText(/^Withdrawn revision [0-9]+$/).waitFor();
  expect((await guest.goto(new URL("/"+username,review).href))?.status()).toBe(404);
  await guest.close();
  await page.goto(new URL("/super-admin/seeding/accounts",review).href);
  await inventoryRow.getByText(/Withdrawn revision/).waitFor();
  expect(await inventoryRow.getByRole("link",{name:"View test publication"}).count()).toBe(0);
}
