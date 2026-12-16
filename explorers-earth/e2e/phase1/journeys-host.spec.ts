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
