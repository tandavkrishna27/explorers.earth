import { base, test, expect } from "./fixtures";

import { listFixture } from "./list-fixture";

// Recommendation and catalog subsets. Scheduling and dated subjects are M4 journeys.
test("[E01] recommend privately and recover the same draft",async({session})=>{
  const ctx=await session("owner");
  const other=await session("other");
  const guest=await session("guest");
  const endpoint=base+"/experience-recommendations";
  expect((await guest.request.get(endpoint)).status()).toBe(401);
  const placeList=await listFixture(ctx,"places");
  const page=await ctx.newPage();
  await page.goto("/recommendations?listId="+placeList.id);
  const panel=page.getByRole("region",{name:"Experiences",exact:true});
  const search=panel.getByRole("searchbox",{name:"Experience title"});
  await search.fill("Hampta");
  await panel.getByRole("button",{name:"Hampta course"}).click();
  const lists=panel.getByRole("combobox",{name:"Experiences list"});
  await expect(lists).toHaveValue("");
  await expect(lists.locator("option")).toHaveCount(1);
  await panel.getByLabel("New private list name").fill(placeList.title);
  const note=panel.getByLabel("Note",{exact:true});
  await note.fill("First <tip> & advice");
  const save=panel.getByRole("button",{name:"Save recommendation"});
  // Lose the response after the real transaction. Retry must reuse its receipt.
  await page.route("**"+endpoint, async route=>{
    const response=await route.fetch();
    expect(response.status()).toBe(200);
    await route.abort();
  },{times:1});
  await save.click();
  await expect(panel.getByRole("alert")).toBeVisible();
  await expect(note).toHaveValue("First <tip> & advice");
  await save.click();
  await expect(panel.getByText("Recommendation saved")).toBeVisible();
  const read=async()=> (await ctx.request.get(endpoint)).json();
  const first=await read();
  expect(first.lists).toHaveLength(1);
  expect(first.items).toHaveLength(1);
  expect(first.items[0].note).toBe("First <tip> & advice");
  const id=first.lists[0].id;
  expect(id).not.toBe(placeList.id);
  await page.goto("/recommendations?listId="+id);
  await search.fill("Morning walk");
  await panel.getByRole("button",{name:"Create new"}).click();
  await expect(lists).toHaveValue(id);
  await panel.getByLabel("Family").selectOption("outdoor");
  await panel.getByLabel("Self-guided").check();
  await panel.getByText("Plan details (optional)").click();
  await panel.getByLabel("Steps").fill("Trailhead\nViewpoint");
  await panel.getByLabel("Packing list").fill("Bottle");
  await save.click();
  await expect(panel.getByText("Recommendation saved")).toBeVisible();
  await page.reload();
  await expect(panel.getByText("Morning walk",{exact:true})).toBeVisible();
  const final=await read();
  expect(final.items).toHaveLength(2);
  expect(final.items[1]).toMatchObject({listId:id,title:"Morning walk",selfGuided:true});
  expect((await (await other.request.get(endpoint)).json()).items).toEqual([]);
  expect((await (await other.request.get(base+"/experience-catalog?intent=recommend&q=Morning")).json()).items).toEqual([]);
});

test("[E02] aliases and unassigned provider suggestions",async({session})=>{
  const ctx=await session("owner");
  const page=await ctx.newPage();
  await page.goto("/recommendations");
  const panel=page.getByRole("region",{name:"Experiences",exact:true});
  const search=panel.getByRole("searchbox",{name:"Experience title"});
  await search.fill("Hamta");
  await panel.getByRole("button",{name:"Hampta Pass"}).click();
  await expect(panel.getByLabel("Selected title")).toHaveValue("Hampta Pass");
  await expect(panel.getByLabel("Selected provider")).toHaveCount(0);
  await panel.getByRole("searchbox",{name:"Provider name"}).fill("Phase Two");
  await expect(panel.getByRole("button",{name:/Phase Two @/})).toBeVisible();
  await panel.getByText("Suggest a missing provider").click();
  await panel.getByLabel("Provider suggestion").fill("Unconfirmed provider");
  await panel.getByRole("button",{name:"Use suggestion"}).click();
  await expect(panel.getByLabel("Selected provider")).toContainText("Suggested only");
  const catalog=await (await ctx.request.get(base+"/experience-catalog?intent=recommend&q=Hamta")).json();
  await panel.getByLabel("New private list name").fill("Mountain walks");
  await panel.getByRole("button",{name:"Save recommendation"}).click();
  await expect(panel.getByText("Recommendation saved")).toBeVisible();
  await page.reload();
  const saved=await (await ctx.request.get(base+"/experience-recommendations")).json();
  expect(saved.items).toHaveLength(1);
  expect(saved.items[0]).toMatchObject({targetId:catalog.items[0].targetId,providerSuggestion:"Unconfirmed provider",suggestedProvider:null});
  const read=await ctx.request.get(base+"/experience-catalog/providers?q=Unconfirmed");
  expect(await read.json()).toEqual({items:[],nextCursor:null});
  expect((await ctx.request.get(base+"/experience-catalog?intent=publish&q=Hamta")).status()).toBe(400);
});

test("[E03] host defaults exclude originals",async({session})=>{
  const page=await (await session("owner")).newPage();
  await page.goto("/recommendations");
  const panel=page.getByRole("region",{name:"Experience catalog"});
  const search=panel.getByRole("searchbox",{name:"Experience title"});
  await search.fill("Hampta");
  await expect(panel.getByRole("button",{name:"Hampta course"})).toBeVisible();
  await panel.getByRole("button",{name:"Host",exact:true}).click();
  await search.fill("Hampta");
  await expect(panel.getByRole("button",{name:"Hampta Pass"})).toBeVisible();
  await expect(panel.getByRole("button",{name:"Hampta course"})).toHaveCount(0);
  await panel.getByRole("button",{name:"Hampta Pass"}).click();
  await expect(panel.getByText("Reviewed route")).toBeVisible();
  await expect(panel.getByText("Typical duration · 5 days")).toBeVisible();
  await panel.getByRole("button",{name:"Change experience"}).click();
  await search.fill("New trail");
  await expect(panel.getByText("No matches found.")).toBeVisible();
  await panel.getByRole("button",{name:"Create new"}).click();
  await expect(panel.getByLabel("Selected title")).toHaveValue("New trail");
});

test("[E06] catalog artwork falls back to family",async({session})=>{
  const page=await (await session("owner")).newPage();
  await page.route("**/experience-art/hampta-pass.svg",route=>route.abort());
  await page.goto("/recommendations");
  await page.getByRole("region",{name:"Experience catalog"}).getByRole("searchbox",{name:"Experience title"}).fill("Hamta");
  const cover=page.getByRole("button",{name:"Hampta Pass"}).locator("img");
  await expect(cover).toHaveAttribute("data-cover-source","family");
  await expect.poll(()=>cover.evaluate(img=>(img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
});

async function hostEditor(page: import("@playwright/test").Page) {
  await page.goto("/recommendations");
  const host = page.getByRole("region", { name: "Hosted by me" });
  const click = (name: string) => host.getByRole("button", { name, exact: true }).click();
  const save = async () => {
    await click("Save draft");
    await expect(host.getByText("Draft saved")).toBeVisible();
  };
  await click("Host");
  return { host, click, save };
}

test("[E03] edit shared defaults and reopen the private offering", async ({ session }) => {
  const ctx = await session("owner");
  const page = await ctx.newPage();
  const { host, click, save } = await hostEditor(page);
  await host.getByLabel("Experience title").fill("Hampta");
  await expect(host.getByRole("button", { name: "Hampta Pass" })).toBeVisible();
  await expect(host.getByRole("button", { name: "Hampta course" })).toHaveCount(0);
  await click("Hampta Pass");
  await expect(host.getByLabel("Summary")).toHaveValue("Reviewed route");
  await host.getByLabel("Title", { exact: true }).fill("Sunset crossing");
  await host.getByLabel("Summary").fill("Our route");
  await click("Plan");
  await expect(host.getByLabel("Amount")).toHaveValue("5");
  await save();
  await page.reload();
  await click("Edit Sunset crossing");
  await expect(host.getByLabel("Summary")).toHaveValue("Our route");
  const other = await session("other");
  expect((await (await other.request.get(base + "/offerings")).json()).items).toEqual([]);
});

test("[E04] resume a timed route with a stop and photo after reordering", async ({ session }) => {
  const ctx = await session("owner");
  const page = await ctx.newPage();
  const { host, click, save } = await hostEditor(page);
  await click("Start blank");
  await host.getByLabel("Title").fill("Ridge walk");
  await host.getByLabel("Family").selectOption("outdoor");
  await click("Add location");
  await host.getByLabel("Type").selectOption("stop");
  await host.getByLabel("Location name").fill("Lookout");
  await click("Plan");
  await host.getByLabel("Duration").selectOption("flexible");
  await save();
  await page.reload();
  await click("Edit Ridge walk");
  await click("Plan");
  await expect(host.getByLabel("Duration")).toHaveValue("flexible");
  await host.getByLabel("Duration").selectOption("hour");
  await host.getByLabel("Amount").fill("2");
  await host.getByLabel("Extra minutes").fill("30");
  await click("Add step");
  await host.getByLabel("Step title").fill("View");
  await host.getByLabel("Stop").selectOption({ label: "Lookout" });
  const buffer = await page.screenshot({ clip: { x: 0, y: 0, width: 32, height: 32 } });
  await host.getByLabel("Step photo").setInputFiles({ name: "ridge.png", mimeType: "image/png", buffer });
  await expect(host.getByRole("button", { name: "Remove step photo" })).toBeVisible();
  await click("Add step");
  await host.getByLabel("Step title").last().fill("Start");
  await host.getByRole("group", { name: "Step 2" }).getByText("Move up").click();
  for (const label of ["Languages", "Skill level", "Accessibility", "Equipment"]) {
    await host.getByLabel(label).fill("Sample " + label);
  }
  await click("Add packing item");
  await host.getByLabel("Item", { exact: true }).fill("Water");
  const gear = await listFixture(ctx, "products");
  await host.getByLabel("Find a product or list").fill(gear.title);
  await host.getByRole("button", { name: /My list of products/ }).click();
  await save();
  await page.reload();
  await click("Edit Ridge walk");
  await click("Plan");
  const step = host.getByRole("group", { name: "Step 2" });
  await expect(step.getByLabel("Step title")).toHaveValue("View");
  await expect(step.getByLabel("Stop").locator("option:checked")).toHaveText("Lookout");
  await expect(step.getByText("Remove step photo")).toBeVisible();
  await expect(host.getByLabel("Extra minutes")).toHaveValue("30");
  await expect(host.getByLabel("Item", { exact: true })).toHaveValue("Water");
  await expect(host.getByText("Remove packing link")).toBeVisible();
  await expect(host.getByLabel("Equipment")).toHaveValue("Sample Equipment");
});

test("[E05] keep public areas and venues separate from online arrangements", async ({ session }) => {
  const page = await (await session("owner")).newPage();
  const { host, click, save } = await hostEditor(page);
  await click("Start blank");
  await host.getByLabel("Title").fill("Surf class");
  await host.getByLabel("Family").selectOption("classes");
  await host.getByLabel("Delivery").selectOption("online");
  await host.getByLabel("Online method").fill("Video call");
  await save();
  await host.getByLabel("Delivery").selectOption("hybrid");
  for (const [type, name] of [["area", "Coast"], ["stop", "Harbour"], ["venue", "North beach"], ["venue", "South beach"]]) {
    await click("Add location");
    await host.getByRole("combobox", { name: "Type" }).last().selectOption(type);
    await host.getByLabel("Location name").last().fill(name);
  }
  await save();
  await page.reload();
  await click("Edit Surf class");
  await expect(host.getByLabel("Online method")).toHaveValue("Video call");
  await expect(host.getByLabel("Location name")).toHaveCount(4);
  await expect(host.getByLabel("Location name").last()).toHaveValue("South beach");
  await click("Plan");
  await expect(host.getByLabel("Duration")).toHaveValue("");
  for (const name of ["Access", "Preview"]) await expect(host.getByRole("button", { name })).toBeDisabled();
  await click("Dates");
  await click("Single day");
  await host.getByLabel("Start date").fill("2030-01-10");
  await host.getByLabel("Start time").fill("06:00");
  await host.getByLabel("End time").fill("09:00");
  await host.getByLabel("Time zone").fill("Asia/Makassar");
  await host.getByLabel("Location for this date").selectOption({ label: "South beach" });
  await host.getByLabel("Joining instructions").fill("Private surf link");
  await click("Review dates");
  await expect(host.getByText(/2030-01-10 06:00 Asia\/Makassar UTC\+08:00/)).toBeVisible();
  await click("Save dates");
  await expect(host.getByText("Dates saved")).toBeVisible();
  const ctx = page.context();
  const { items: [item] } = await (await ctx.request.get(base + "/offerings")).json();
  const url = base + "/offerings/" + item.offeringId;
  const offering = await (await ctx.request.get(url)).json();
  expect(JSON.stringify(offering)).not.toContain("Private surf link");
  const { items: [run] } = await (await ctx.request.get(url + "/runs")).json();
  expect(run.venueId).toBe(offering.draft.locations[3].id);
  expect(run.start.instant).toBe("2030-01-09T22:00:00.000Z");
  const other = await session("other");
  const denied = await other.request.get(url + "/runs");
  expect([403, 404]).toContain(denied.status());
  expect(await denied.text()).not.toContain("Private surf link");
  await page.reload();
  await click("Edit Surf class");
  await click("Dates");
  await host.getByRole("button", { name: /2030-01-10/ }).click();
  await expect(host.getByLabel("Joining instructions")).toHaveValue("Private surf link");
  await click("Cancel");
  await click("Single day");
  await host.getByLabel("Start date").fill("2030-01-11");
  await host.getByLabel("Start time").fill("06:00");
  await host.getByLabel("End time").fill("09:00");
  await host.getByLabel("Time zone").fill("Asia/Makassar");
  await host.getByLabel("Location for this date").selectOption({ label: "North beach" });
  await expect(host.getByLabel("Joining instructions")).toHaveValue("");
  await host.getByLabel("Pickup instructions").fill("Private pickup");
  await click("Review dates");
  await click("Save dates");
  await expect(host.getByText("Dates saved")).toBeVisible();
  const { items } = await (await ctx.request.get(url + "/runs")).json();
  expect(items).toHaveLength(2);
  expect(items).toEqual(expect.arrayContaining([
    expect.objectContaining({ venueId: offering.draft.locations[2].id, logistics: { pickup: "Private pickup" } }),
    expect.objectContaining({ venueId: run.venueId, logistics: { joining: "Private surf link" } }),
  ]));
});

test("[E07] preview a calendar shift and reopen the same session", async ({ session }) => {
  const page = await (await session("owner")).newPage();
  const { host, click, save } = await hostEditor(page);
  await click("Start blank");
  await host.getByLabel("Title").fill("Retreat");
  await host.getByLabel("Family").selectOption("wellness");
  await host.getByLabel("Delivery").selectOption("online");
  await host.getByLabel("Online method").fill("Video");
  await save();
  await click("Dates");
  await click("Multiple days");
  await host.getByLabel("Start date").fill("2027-06-29");
  await host.getByLabel("Number of days").fill("5");
  await host.getByLabel("Start time").fill("00:00");
  await host.getByLabel("End time").fill("18:00");
  await host.getByLabel("Time zone").fill("Asia/Kathmandu");
  await click("Add session");
  const group = host.getByRole("group", { name: "Session 1" });
  await group.getByLabel("Session title").fill("Yoga");
  await group.getByLabel("Start date").fill("2027-07-01");
  await group.getByLabel("End date").fill("2027-07-01");
  await group.getByLabel("Start time").fill("09:00");
  await group.getByLabel("End time").fill("10:00");
  await click("Review dates");
  await expect(host.getByText(/2027-07-03 18:00 Asia\/Kathmandu UTC\+05:45/)).toBeVisible();
  await click("Save dates");
  await expect(host.getByText("Dates saved")).toBeVisible();
  const read = async () => {
    const api = page.context().request;
    const { items: [item] } = await (await api.get(base + "/offerings")).json();
    const { items: [run] } = await (await api.get(base + "/offerings/" + item.offeringId + "/runs")).json();
    return run;
  };
  const first = await read();
  await host.getByRole("button", { name: /2027-06-29/ }).click();
  await host.getByLabel("Start date").first().fill("2027-07-01");
  await click("Review dates");
  await expect(host.getByText(/2027-07-03 09:00 Asia\/Kathmandu/)).toBeVisible();
  expect((await read()).revision).toBe(first.revision);
  await click("Save dates");
  await expect(host.getByText("Dates saved")).toBeVisible();
  await page.reload();
  await click("Edit Retreat");
  await click("Dates");
  await host.getByRole("button", { name: /2027-07-01/ }).click();
  await expect(group.getByLabel("Start date")).toHaveValue("2027-07-03");
  expect((await read()).sessions[0].id).toBe(first.sessions[0].id);
  await click("Cancel");
  await click("Multiple days");
  await host.getByLabel("Start date").fill("2027-03-14");
  await host.getByLabel("Number of days").fill("25");
  await host.getByLabel("Start time").fill("02:30");
  await host.getByLabel("End time").fill("18:00");
  await host.getByLabel("Time zone").fill("America/New_York");
  await host.getByLabel("Repeat description").fill("Weekly");
  await click("Review dates");
  await expect(host.getByText(/doesn’t exist/)).toBeVisible();
  await host.getByLabel("Start date").fill("2027-11-07");
  await host.getByLabel("Start time").fill("01:30");
  await click("Review dates");
  await host.getByLabel("Start offset").selectOption("-05:00");
  await click("Review dates");
  await expect(host.getByText(/2027-12-01 18:00 America\/New_York UTC-05:00/)).toBeVisible();
  await click("Save dates");
  await expect(host.getByText("Dates saved")).toBeVisible();
  await host.getByRole("button", { name: /2027-11-07/ }).click();
  await expect(host.getByLabel("Number of days")).toHaveValue("25");
  await expect(host.getByLabel("Repeat description")).toHaveValue("Weekly");
  await expect(host.getByLabel("Session title")).toHaveCount(0);
});

test("[E06] replace and remove a cover across all family defaults", async ({ session }) => {
  const page = await (await session("owner")).newPage();
  const { host, click, save } = await hostEditor(page);
  await click("Start blank");
  await host.getByLabel("Title").fill("Garden tour");
  const cover = host.locator("img[data-cover-source]");
  await expect(cover).toHaveAttribute("data-cover-source", "generic");
  for (const family of ["tours", "outdoor", "food", "classes", "wellness", "visits", "events", "nature"]) {
    await host.getByLabel("Family").selectOption(family);
    await expect(cover).toHaveAttribute("src", "/experience-art/" + family + ".svg");
    await expect.poll(() => cover.evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  }
  let previous = "";
  for (const x of [0, 80]) {
    const buffer = await page.screenshot({ clip: { x, y: 0, width: 32, height: 32 } });
    await host.getByLabel("Cover", { exact: true }).setInputFiles({ name: "garden.png", mimeType: "image/png", buffer });
    await expect(host.getByRole("button", { name: "Remove cover" })).toBeVisible();
    await save();
    await expect(cover).toHaveAttribute("data-cover-source", "media");
    await expect.poll(() => cover.evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    const src = await cover.getAttribute("src");
    expect(src).not.toEqual(previous);
    previous = src!;
  }
  await page.route("**/media/*/content", route => route.fulfill({ status: 404 }));
  await page.reload();
  await click("Edit Garden tour");
  await expect(cover).toHaveAttribute("data-cover-source", "family");
  await click("Remove cover");
  await save();
  await page.reload();
  await click("Edit Garden tour");
  await expect(host.getByText("Remove cover")).toHaveCount(0);
  await expect(cover).toHaveAttribute("data-cover-source", "family");
});
