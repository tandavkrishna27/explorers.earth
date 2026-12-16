import {base,test,expect} from "./fixtures";

test("[T08] create and time a private Trip departure",async({session})=>{
  const owner=await session("owner");
  const page=await owner.newPage();
  await page.setViewportSize({width:390,height:844});
  await page.goto("/recommendations/guides/trips");
  await page.getByLabel("Trip title").fill("Bali sunrise");
  await page.getByLabel("Start date").fill("2035-01-10");
  await page.getByLabel("End date").fill("2035-01-11");
  await page.getByLabel("Time zone").fill("Asia/Makassar");
  const created=page.waitForResponse(response=>response.url().endsWith("/api/explorers/v1/trips")&&response.request().method()==="POST");
  await page.getByRole("button",{name:"Create trip",exact:true}).click();
  const receipt=await (await created).json();
  await expect(page.getByRole("heading",{name:"Bali sunrise"})).toBeVisible();
  expect((await (await owner.request.get(base+"/trips/"+receipt.tripId+"/plan")).json()).startsAt).toBeNull();
  await page.getByRole("button",{name:"Edit schedule"}).click();
  await page.getByLabel("Departure time (optional)").fill("06:00");
  await page.getByRole("button",{name:"Save schedule"}).click();
  await expect(page.locator("time").first()).toHaveAttribute("datetime",/^2035-01-09T22:00:00/);
  await page.reload();
  await expect(page.getByRole("heading",{name:"Bali sunrise"})).toBeVisible();
  await page.getByRole("button",{name:"Save itinerary as a new Guide"}).click();
  await expect(page).toHaveURL(new RegExp("/recommendations/guides/[0-9a-f-]+$"));
  await expect(page.getByRole("heading",{name:"Bali sunrise",exact:true})).toBeVisible();
  await expect(page.getByRole("button",{name:"Edit schedule"})).toHaveCount(0);
});
