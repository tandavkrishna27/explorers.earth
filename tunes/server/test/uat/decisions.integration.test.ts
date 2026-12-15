import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { adminApi } from "../../admin/auth/attempts";
import { workspaceDatabase } from "../admin/workspaceDatabase";
import { launchPilot } from "./pilotHost";

const built = existsSync(resolve("../explorers-earth/dist/super-admin/index.html"));

// The ordinary Q1 pilot remains read-only. This rehearsal explicitly opts in
// on its own disposable database and uses the built UI with real API calls.
describe.skipIf(!built)("R5b / H3 synthetic founder browser rehearsal", () => {
  const state = workspaceDatabase();

  it("cancels, confirms and verifies changes without altering the creator login or exposing ownership controls", async () => {
    const fixture = state();
    const {db,fixture:{linked,creator}} = fixture;
    await db.query("INSERT INTO account_presentation(account_id) VALUES ($1)",[linked]);
    const pilot = await launchPilot(fixture,false,true);
    try {
      const {origin,context} = pilot;
      const page = await context.newPage();
      page.setDefaultTimeout(8_000);
      const errors: string[] = [];
      page.on("pageerror",error => errors.push(error.name));
      const committed: string[] = [];
      page.on("request",req => {
        if (new URL(req.url()).pathname === adminApi + "/actions/commit") committed.push(req.postDataJSON().action);
      });
      const button = (name:string) => page.getByRole("button",{name,exact:true});
      const review = async (action:string) => {
        await button("Review profile").click();
        await button(action).click();
        const dialog = page.getByRole("dialog",{name:action,exact:true});
        await dialog.waitFor();
        return dialog;
      };
      const preview = async (reason:string) => {
        await page.getByRole("combobox",{name:"Reason",exact:true}).selectOption(reason);
        const response = page.waitForResponse(r => new URL(r.url()).pathname === adminApi+"/actions/preview");
        await button("Preview change").click();
        const result = await response;
        expect(result.status()).toBe(200);
        expect(result.headers()["cache-control"]).toContain("no-store");
        const details = await result.json();
        await page.getByLabel("Confirmation",{exact:true}).waitFor();
        expect(details.confirmation).toBe("river-club");
        return details.confirmation as string;
      };
      const apply = async (reason:string) => {
        const handle = await preview(reason);
        const field = page.getByLabel("Confirmation",{exact:true});
        await field.fill("wrong-profile");
        expect(await button("Apply change").isDisabled()).toBe(true);
        await field.fill(handle);
        const receipt = page.waitForResponse(r => new URL(r.url()).pathname === adminApi+"/actions/commit");
        const refresh = page.waitForResponse(r => new URL(r.url()).pathname === adminApi+"/accounts/"+linked);
        await button("Apply change").click();
        const response = await receipt;
        expect(response.status()).toBe(200);
        expect((await response.json()).state).toBe("applied");
        expect((await refresh).status()).toBe(200);
        await page.getByRole("dialog").waitFor({state:"hidden"});
        await button("Review profile").waitFor();
      };

      await page.goto(origin+"/super-admin/accounts");
      await button("Continue with Google").click();
      await button("Test founder").click();
      await page.getByRole("link",{name:/River Club/}).first().click();
      await page.getByRole("heading",{name:"River Club"}).waitFor();
      const draft = await review("Edit profile");
      await draft.getByLabel("Display name").fill("Discarded name");
      await preview("support");
      await button("Cancel").click();
      expect(committed).toEqual([]);
      expect((await db.query("SELECT display_name FROM creator_accounts WHERE id=$1",[linked])).rows[0].display_name).toBe("River Club");

      const profile = await review("Edit profile");
      await profile.getByLabel("Display name").fill("River Reading Club");
      await profile.getByLabel("Bio",{exact:true}).fill("Books for the river walk");
      await apply("support");
      await page.getByRole("heading",{name:"River Reading Club"}).waitFor();
      await page.getByText("Books for the river walk",{exact:true}).waitFor();

      const type = await review("Change account type");
      expect(await type.getByRole("combobox",{name:"Account type",exact:true}).locator("option").allTextContents())
        .toEqual(expect.arrayContaining(["Personal","Creator","Business"]));
      await type.getByRole("combobox",{name:"Account type",exact:true}).selectOption("Creator");
      await apply("correction");
      await review("Verify account");
      await apply("verification");
      await page.getByText("Verified",{exact:true}).first().waitFor();
      await review("Revoke verification");
      await apply("verification");
      await page.getByText("Unverified",{exact:true}).first().waitFor();

      const username = await review("Change username");
      await username.getByLabel("Username").fill("river-reading");
      await apply("correction");
      await page.getByText(/@river-reading/).first().waitFor();
      await page.reload();
      await page.getByRole("heading",{name:"River Reading Club"}).waitFor();
      await button("Review profile").click();
      await page.getByRole("dialog",{name:"Review profile"}).waitFor();
      expect(await button("Change username").count()).toBe(0);
      expect(await page.getByRole("button",{name:/connect login|replace login|claim profile/i}).count()).toBe(0);
      expect(committed).toEqual(["edit_profile","change_type","verify","revoke_verification","change_handle"]);
      const saved = await db.query(`SELECT a.handle,a.account_type,m.user_id FROM creator_accounts a
        JOIN account_memberships m ON m.account_id=a.id WHERE a.id=$1`,[linked]);
      expect(saved.rows).toEqual([{handle:"river-reading",account_type:"Creator",user_id:creator}]);
      expect((await db.query("SELECT FROM ops.audit_events WHERE event_type='decision_applied'")).rowCount).toBe(committed.length);
      expect((await db.query("SELECT FROM ops.tickets")).rowCount).toBe(0);
      expect(pilot.externalRequests()).toBe(0);
      expect(errors).toEqual([]);
    } finally {
      await pilot.close();
    }
  },90_000);
});
