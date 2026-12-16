import { base, test, expect } from "./fixtures";

// Catalog subset only. Scheduling and dated subjects are M4 journeys.
test("[E02] aliases and unassigned provider suggestions",async({session})=>{
  const ctx=await session("owner");
  const page=await ctx.newPage();
  await page.goto("/recommendations");
  const panel=page.getByRole("region",{name:"Experience catalog"});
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
  await page.getByRole("searchbox",{name:"Experience title"}).fill("Hamta");
  const cover=page.getByRole("button",{name:"Hampta Pass"}).locator("img");
  await expect(cover).toHaveAttribute("data-cover-source","family");
  await expect.poll(()=>cover.evaluate(img=>(img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
});
