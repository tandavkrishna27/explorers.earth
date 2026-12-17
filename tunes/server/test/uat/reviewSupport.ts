import { randomUUID } from "node:crypto";
import { expect } from "vitest";
import type { Page } from "../../../../explorers-earth/node_modules/playwright";
import { adminApi } from "../../admin/auth/attempts";
import type { supportScenario } from "./supportScenario";
import type { workspaceDatabase } from "../admin/workspaceDatabase";

export async function reviewSupport(page: Page, fixture: ReturnType<ReturnType<typeof workspaceDatabase>>,
  scenario: Awaited<ReturnType<typeof supportScenario>>,userName="River Club") {
  const {db,fixture:{linked,creator}} = fixture;
  const {primary,guest,reader,other,requesterPreview,otherPreview} = scenario;

  const link = (name:string) => page.getByRole("link",{name,exact:true});
  const button = (name:string) => page.getByRole("button",{name,exact:true});
  const text = (body:string) => page.getByText(body,{exact:true});
  const title = (name:string) => page.getByRole("heading",{name,exact:true,level:1});
  const field = (name:string) => page.getByLabel(name,{exact:true});
  const row = (subject:string) => page.locator("[data-live-queue]").getByRole("link").filter({hasText:subject});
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
    await title(action==="View user"?userName:"River Club").waitFor();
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
  expect(await button("Open conversation preview").count()).toBe(0);
  expect(await link("View account").count()).toBe(0);
  await page.getByText("More actions",{exact:true}).click();
  await button("Link related ticket").click();
  await field("Primary ticket ID").fill(primary.id);
  await button("Review link").click();
  await update(guest.id,"Link investigation","new");
  await update(guest.id,"Mark reviewed","in_review");
  await link(primary.subject).click();
  await title(primary.subject).waitFor();
  expect(await page.getByText(guest.body).count()).toBe(0);
  await update(primary.id,"Start review","in_review");
  const requesterBeforeNote=await requesterPreview();
  const previousViewport=page.viewportSize();
  await page.setViewportSize({width:390,height:844});
  await button("Details").click();
  const composer=page.getByRole("group",{name:"Ticket composer",exact:true});
  const noteMode=composer.getByRole("button",{name:"Private note",exact:true});
  expect(await noteMode.getAttribute("aria-pressed")).toBe("true");
  await composer.getByRole("button",{name:"Save note",exact:true}).waitFor();
  const note = "Founder only: compare with guest report";
  await field("Private note").fill(note);
  await update(primary.id,"Save note","in_review");
  const privateNotes=page.getByRole("region",{name:"Private ticket notes",exact:true});
  await privateNotes.getByText(note,{exact:true}).waitFor();
  expect(await requesterPreview()).toEqual(requesterBeforeNote);
  const preview=page.getByRole("region",{name:"Requester conversation",exact:true});
  expect(await preview.getByText(note,{exact:true}).count()).toBe(0);
  const chat = preview.getByRole("region",{name:"Chat controls",exact:true});
  await preview.getByRole("button",{name:"Reply to "+primary.subject,exact:true}).click();
  const reply = "Thanks for reporting the listing.";
  await chat.getByRole("textbox",{name:"Message to requester",exact:true}).fill(reply);
  await button("Preview reply").click();
  const dialog = page.getByRole("dialog");
  expect(await dialog.textContent()).toContain(primary.subject);
  expect(await dialog.textContent()).not.toContain(note);
  await button("Cancel").click();
  expect((await reader()).messages.map(m => m.body)).toEqual([primary.body]);
  await button("Preview reply").click();
  const firstReply=page.waitForResponse(response=>new URL(response.url()).pathname===adminApi+"/inbox/"+primary.id+"/update");
  await button("Send reply").click();
  expect((await firstReply).status()).toBe(200);
  await preview.getByText(reply,{exact:true}).waitFor();
  expect((await reader()).messages.map(m => m.body)).toEqual([primary.body,reply]);
  await expect(other()).rejects.toMatchObject({status:404});
  expect((await requesterPreview()).items.map(item=>item.body)).toEqual([primary.body,reply]);
  expect(await otherPreview()).toMatchObject({items:[],tickets:[],unread:false});
  if(previousViewport)await page.setViewportSize(previousViewport);

  await button("Schedule follow-up").click();
  await field("Private waiting reason").fill("Founder only: check progress");
  await page.getByRole("combobox",{name:"Waiting for",exact:true}).selectOption("founder");
  const deadline = new Date(Date.now()+3_600_000).toISOString().slice(0,16);
  await field("Follow up (UTC)").fill(deadline);
  await update(primary.id,"Set follow-up","waiting");
  await link("Today").click();
  await page.getByRole("heading",{name:"Investigations needing review · 0",exact:true}).waitFor();
  // Advance only the synthetic ticket deadline, without waiting for real time to pass.
  const due = await db.query("UPDATE ops.tickets SET next_review_at=now()-interval '1 minute' WHERE id=$1 AND next_review_at=$2",
    [primary.id,deadline+":00Z"]);
  expect(due.rowCount).toBe(1);
  await link("Inbox").click();
  await link("Follow-ups").click();
  await signedRow.getByText(/Overdue/).waitFor();
  expect(await signedRow.textContent()).toContain("2 threads");
  await link("Today").click();
  await page.getByRole("heading",{name:"Investigations needing review · 1",exact:true}).waitFor();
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
  await text("Browse ticket history").click();
  await page.getByRole("combobox",{name:"Ticket history filter",exact:true}).selectOption("resolved");
  const history=page.getByRole("navigation",{name:"Ticket history",exact:true});
  await history.getByRole("link",{name:primary.subject+" · Resolved",exact:true}).waitFor();
  const resolved = await reader();
  expect(resolved.status).toBe("resolved");
  expect(resolved.messages.map(m => m.body)).toEqual([primary.body,reply,resolution]);
  await update(primary.id,"Reopen","in_review");
  expect((await reader()).status).toBe("in_review");
  expect((await db.query("SELECT FROM ops.ticket_messages WHERE ticket_id=$1 AND erase_after IS NOT NULL",[primary.id])).rowCount).toBe(0);

  const secondary = await scenario.submitAnotherTicket();
  const beforeTargetedReply = await reader();
  await page.setViewportSize({width:390,height:844});
  const secondaryCard=preview.getByRole("article",{name:secondary.subject,exact:true});
  await button("Refresh conversation").click();
  await preview.getByRole("article",{name:primary.subject,exact:true}).waitFor();
  await preview.getByText(secondary.body,{exact:true}).waitFor();
  expect(await preview.getByText(guest.body,{exact:true}).count()).toBe(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  await secondaryCard.getByRole("link",{name:"Open actions for "+secondary.subject}).click();
  await title(secondary.subject).waitFor();
  expect(new URL(page.url()).pathname).toBe("/super-admin/inbox/"+secondary.id);
  const actions=page.getByRole("region",{name:"Actions for this ticket"});
  await expect.poll(()=>actions.evaluate(element=>document.activeElement===element)).toBe(true);
  await preview.getByRole("button",{name:"Reply to "+secondary.subject,exact:true}).click();
  const targetedReply = "We are checking the duplicate listing.";
  await chat.getByRole("textbox",{name:"Message to requester",exact:true}).fill(targetedReply);
  await chat.getByRole("button",{name:"Preview reply",exact:true}).click();
  const sent=page.waitForResponse(response=>new URL(response.url()).pathname===adminApi+"/inbox/"+secondary.id+"/update");
  await button("Send reply").click();
  expect((await sent).status()).toBe(200);
  await preview.getByText(targetedReply,{exact:true}).waitFor();
  expect((await secondary.read()).messages.map(message=>message.body)).toEqual([secondary.body,targetedReply]);
  expect(await reader()).toEqual(beforeTargetedReply);
  const publicTimeline = await requesterPreview();
  expect(publicTimeline.items.map(item=>item.body)).toContain(targetedReply);
  expect(publicTimeline.items.map(item=>item.body)).not.toContain(note);
  expect(await otherPreview()).toMatchObject({items:[],tickets:[],unread:false});
  const send = chat.getByRole("button",{name:"Send",exact:true});
  const generalReply = "Both listings are now with our team.";
  await chat.getByRole("textbox",{name:"Message to requester",exact:true}).fill(generalReply);
  await send.click();
  const generalMessage = preview.locator("article").filter({has:page.getByText(generalReply,{exact:true})}).last();
  await generalMessage.getByText(generalReply,{exact:true}).waitFor();
  expect((await scenario.requesterChat()).messages.map(message=>message.body)).toEqual([generalReply]);
  const disconnected=await scenario.catchUp();
  expect(disconnected).toMatchObject({snapshot:true,state:"open",messages:[{body:generalReply,version:1}]});
  expect(await scenario.otherChat()).toMatchObject({messages:[]});
  await generalMessage.getByRole("button",{name:"Correct reply",exact:true}).click();
  const corrected = "The duplicate listing is now with our team.";
  await chat.getByRole("textbox",{name:"Corrected text",exact:true}).fill(corrected);
  const correction=page.waitForResponse(response=>response.url().endsWith("/chat/commands") &&
    response.request().postDataJSON()?.operation==="correct");
  await chat.getByRole("button",{name:"Save correction",exact:true}).click();
  const correctedResponse=await correction;
  expect(correctedResponse.status(),await correctedResponse.text()).toBe(200);
  expect(await correctedResponse.json()).toMatchObject({ok:true,version:2});
  await preview.locator("article.s-message").getByText(corrected,{exact:true}).waitFor();
  expect((await scenario.requesterChat()).messages).toMatchObject([{body:corrected,edited:true,version:2}]);
  await chat.getByRole("button",{name:"Close chat",exact:true}).click();
  await chat.getByRole("button",{name:"Confirm close chat",exact:true}).click();
  await chat.getByText("Chat closed",{exact:true}).waitFor();
  const otherTab=await scenario.catchUp();
  expect(otherTab).toMatchObject({snapshot:true,state:"closed"});
  const addNote=page.getByRole("region",{name:"Add conversation note",exact:true});
  await addNote.getByRole("button",{name:"Add conversation note",exact:true}).click();
  const privateChatNote = "Only support staff can see my investigation notes.";
  await addNote.getByRole("textbox",{name:"Conversation note",exact:true}).fill(privateChatNote);
  await addNote.getByRole("button",{name:"Save private note",exact:true}).click();
  await page.getByRole("region",{name:"Other private notes"}).getByText(privateChatNote,{exact:true}).waitFor();
  expect(await preview.getByText(privateChatNote,{exact:true}).count()).toBe(0);
  expect(await scenario.requesterChat()).toMatchObject({state:"closed",messages:[{body:corrected}]});
  expect(await scenario.catchUp(otherTab.cursor)).toMatchObject({cursor:otherTab.cursor,snapshot:false,messages:[]});
  expect(await reader()).toEqual(beforeTargetedReply);
  expect((await secondary.read()).messages.map(message=>message.body)).toEqual([secondary.body,targetedReply]);
  const requesterReply = "Thanks for checking on the listing.";
  const sendKey = randomUUID();
  expect(await scenario.sendChat(requesterReply,sendKey)).toEqual(await scenario.sendChat(requesterReply,sendKey));
  await preview.getByRole("button",{name:"Refresh conversation",exact:true}).click();
  await preview.getByText(requesterReply,{exact:true}).waitFor();
  await chat.getByText("Chat open",{exact:true}).waitFor();
  expect((await scenario.requesterChat()).messages.map(message=>message.body)).toEqual([corrected,requesterReply]);
  const recovered=await scenario.catchUp(disconnected.cursor);
  expect(recovered).toMatchObject({snapshot:false,pending:false,state:"open",messages:[
    {id:disconnected.messages[0].id,body:corrected,version:2},
    {body:requesterReply,version:1},
  ]});
  expect(await scenario.catchUp(recovered.cursor)).toMatchObject({cursor:recovered.cursor,messages:[]});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  if(previousViewport)await page.setViewportSize(previousViewport);
}
