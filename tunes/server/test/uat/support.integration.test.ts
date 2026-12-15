import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { adminApi } from "../../admin/auth/attempts";
import { workspaceDatabase } from "../admin/workspaceDatabase";
import { launchPilot } from "./pilotHost";
import { supportScenario } from "./supportScenario";

const built = existsSync(resolve("../explorers-earth/dist/super-admin/index.html"));

describe.skipIf(!built)("U06 synthetic support browser rehearsal", () => {
  const state = workspaceDatabase();

  it("keeps linked requesters separate through a follow-up, resolution and reopening", async () => {
    const fixture = state();
    const {db,fixture:{linked,creator}} = fixture;
    const scenario = await supportScenario(fixture);
    const {primary,guest,reader,other} = scenario;
    try {
      const pilot = await launchPilot(fixture,false,false,scenario.keys);
      try {
        const page = await pilot.context.newPage();
        page.setDefaultTimeout(8_000);
        const errors:string[] = [];
        page.on("pageerror",error => errors.push(error.name));
        const link = (name:string) => page.getByRole("link",{name,exact:true});
        const button = (name:string) => page.getByRole("button",{name,exact:true});
        const text = (body:string) => page.getByText(body,{exact:true});
        const title = (name:string) => page.getByRole("heading",{name,exact:true});
        const field = (name:string) => page.getByLabel(name,{exact:true});
        const row = (subject:string) => page.getByRole("link").filter({hasText:subject});
        const update = async (id:string, action:string, status:string) => {
          const path = adminApi+"/inbox/"+id;
          const [saved,refresh] = await Promise.all([
            page.waitForResponse(r => new URL(r.url()).pathname === path+"/update"),
            page.waitForResponse(r => new URL(r.url()).pathname === path),
            button(action).click(),
          ]);
          expect(saved.status()).toBe(200);
          expect(await saved.json()).toEqual({ok:true});
          expect(refresh.status()).toBe(200);
          expect(refresh.headers()["cache-control"]).toContain("no-store");
          expect(await refresh.json()).toMatchObject({id,status});
          await text("Update saved.").waitFor();
        };

        await page.goto(pilot.origin+"/super-admin/inbox");
        await button("Continue with Google").click();
        await button("Test founder").click();
        await link("Needs review (2)").waitFor();
        await page.getByRole("navigation",{name:"Inbox views"}).getByRole("link",{name:"All open"}).click();
        await link("New").click();
        const signedRow = row(primary.subject);
        await signedRow.waitFor();
        expect(await signedRow.textContent()).toContain("Complaint");
        await signedRow.click();
        await title(primary.subject).waitFor();
        await text(primary.body).waitFor();
        await text("river-club@example.invalid").waitFor();
        const thread = page.url();
        expect(new URL(thread).search).toBe("?status=new");
        for (const [action,path] of [["View user","/users/"+creator],["View account","/accounts/"+linked]]) {
          await link(action).click();
          await title("River Club").waitFor();
          expect(new URL(page.url()).pathname).toBe("/super-admin"+path);
          await link("Back to message").click();
          await title(primary.subject).waitFor();
          expect(page.url()).toBe(thread);
        }
        await link("Back to results").click();
        await signedRow.waitFor();
        expect(new URL(page.url()).search).toBe("?status=new");
        expect(await signedRow.evaluate(el => document.activeElement === el)).toBe(true);

        await row(guest.subject).click();
        await title(guest.subject).waitFor();
        await text(guest.email).waitFor();
        expect(await button("Reply").count()).toBe(0);
        expect(await link("View account").count()).toBe(0);
        await button("Link").click();
        await field("Primary ticket ID").fill(primary.id);
        await button("Review link").click();
        await update(guest.id,"Link investigation","new");
        await update(guest.id,"Mark reviewed","in_review");
        await link(primary.subject).click();
        await title(primary.subject).waitFor();
        expect(await page.getByText(guest.body).count()).toBe(0);
        await update(primary.id,"Start review","in_review");
        const note = "Founder only: compare with guest report";
        await field("Private note").fill(note);
        await update(primary.id,"Save note","in_review");
        await text(note).waitFor();
        await button("Reply").click();
        const reply = "Thanks for reporting the listing.";
        await field("Reply to requester").fill(reply);
        await button("Preview reply").click();
        const dialog = page.getByRole("dialog");
        expect(await dialog.textContent()).toContain("river-club@example.invalid");
        expect(await dialog.textContent()).not.toContain(note);
        await button("Cancel").click();
        expect((await reader()).messages.map(m => m.body)).toEqual([primary.body]);
        await button("Preview reply").click();
        await update(primary.id,"Send reply","in_review");
        await text(reply).waitFor();
        expect((await reader()).messages.map(m => m.body)).toEqual([primary.body,reply]);
        await expect(other()).rejects.toMatchObject({status:404});

        await button("Waiting").click();
        await field("Private waiting reason").fill("Founder only: check progress");
        await page.getByRole("combobox",{name:"Waiting for",exact:true}).selectOption("founder");
        const deadline = new Date(Date.now()+3_600_000).toISOString().slice(0,16);
        await field("Follow up (UTC)").fill(deadline);
        await update(primary.id,"Set follow-up","waiting");
        await link("Today").click();
        await title("Investigations needing review · 0").waitFor();
        // Advance only the synthetic ticket deadline, without waiting for real time to pass.
        const due = await db.query("UPDATE ops.tickets SET next_review_at=now()-interval '1 minute' WHERE id=$1 AND next_review_at=$2",
          [primary.id,deadline+":00Z"]);
        expect(due.rowCount).toBe(1);
        await link("Inbox").click();
        await link("Follow-ups").click();
        await signedRow.getByText(/Overdue/).waitFor();
        expect(await signedRow.textContent()).toContain("2 threads");
        await link("Today").click();
        await title("Investigations needing review · 1").waitFor();
        await text(primary.subject).waitFor();
        await link("Review ticket").click();
        await title(primary.subject).waitFor();

        await button("Resolve").click();
        const resolution = "We confirmed that the listing is now visible.";
        await field("Requester-visible resolution summary").fill(resolution);
        expect(await button("Review resolution").isDisabled()).toBe(true);
        await page.getByRole("checkbox",{name:/I verified the outcome/}).check();
        await button("Review resolution").click();
        await update(primary.id,"Resolve ticket","resolved");
        const resolved = await reader();
        expect(resolved.status).toBe("resolved");
        expect(resolved.messages.map(m => m.body)).toEqual([primary.body,reply,resolution]);
        await update(primary.id,"Reopen","in_review");
        expect((await reader()).status).toBe("in_review");
        expect((await db.query("SELECT FROM ops.ticket_messages WHERE ticket_id=$1 AND erase_after IS NOT NULL",[primary.id])).rowCount).toBe(0);
        expect((await db.query("SELECT FROM ops.actions")).rowCount).toBe(0);
        expect(pilot.externalRequests()).toBe(0);
        expect(errors).toEqual([]);
      } finally { await pilot.close(); }
    } finally { await scenario.close(); }
  },90_000);
});
