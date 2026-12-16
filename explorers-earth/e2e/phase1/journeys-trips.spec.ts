import {base,test,expect,command} from "./fixtures";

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
  await page.getByRole("button",{name:"Share",exact:true}).click();
  await page.getByLabel("Audience",{exact:true}).selectOption("link");
  await page.getByRole("button",{name:"Save audience"}).click();
  await page.getByRole("button",{name:"Get link"}).click();
  const url=await page.getByRole("textbox",{name:"Restricted link"}).inputValue();
  const guest=await session("guest");
  const guestPage=await guest.newPage();
  await guestPage.goto(url);
  await expect(guestPage.getByRole("heading",{name:"Bali sunrise",exact:true})).toBeVisible();
  await page.getByRole("button",{name:"Revoke link"}).click();
  await expect(page.getByText("Previous links and QR codes are disabled.")).toBeVisible();
  const checked=await command(guest.request,"post","/links/exchange",{targetId:receipt.targetId,token:new URL(url).hash.slice(1)});
  expect(checked.status()).toBe(404);
  await page.getByRole("button",{name:"Save itinerary as a new Guide"}).click();
  await expect(page).toHaveURL(new RegExp("/recommendations/guides/[0-9a-f-]+$"));
  await expect(page.getByRole("heading",{name:"Bali sunrise",exact:true})).toBeVisible();
  await expect(page.getByRole("button",{name:"Edit schedule"})).toHaveCount(0);

  const guideId=new URL(page.url()).pathname.split("/").pop();

  await page.goto("/recommendations/guides/trips");
  await page.getByLabel("Trip title").fill("Return to Bali");
  await page.getByLabel("Start from one of my Guides").check();
  const picker=page.getByLabel("Choose a Guide");
  await expect(picker.locator("option").filter({hasText:"Bali sunrise"})).toHaveCount(1);

  await picker.selectOption({label:"Bali sunrise"});
  await page.getByRole("button",{name:"Create trip",exact:true}).click();
  await expect(page.getByRole("heading",{name:"Return to Bali",exact:true})).toBeVisible();
  const tripId=new URL(page.url()).pathname.split("/").pop();
  const copiedPlan=await (await owner.request.get(base+"/trips/"+tripId+"/plan")).json();
  expect(copiedPlan.sourceGuideId).toBe(guideId);
  expect(copiedPlan.itineraryId).not.toBe(guideId);
  await page.getByRole("button",{name:"Edit day",exact:true}).click();
  await page.getByLabel("Day title").fill("A new stop");
  await page.getByRole("button",{name:"Save day",exact:true}).click();
  await expect(page.getByRole("heading",{name:"A new stop"})).toBeVisible();

  await page.goto("/recommendations/guides?new=1");
  const dialog=page.getByRole("dialog",{name:"New guide"});
  await dialog.getByLabel("Title").fill("Sixty days in Bali");
  await dialog.getByLabel("Days").fill("60");
  await dialog.getByRole("button",{name:"Create guide"}).click();
  await expect(page.getByRole("heading",{name:"Sixty days in Bali",exact:true})).toBeVisible();
  await page.getByRole("link",{name:"Create trip",exact:true}).click();
  await page.getByLabel("Trip title").fill("Sixty-day Trip");
  await page.getByRole("button",{name:"Create trip",exact:true}).click();
  await expect(page.getByRole("status").filter({hasText:"Showing 15 of 60 days"})).toBeVisible();
  for(const count of [30,45]){
    await page.getByRole("button",{name:"Load more days"}).click();
    await expect(page.getByRole("status").filter({hasText:"Showing "+count+" of 60 days"})).toBeVisible();
  }
  await page.getByRole("button",{name:"Load more days"}).click();
  await expect(page.getByRole("heading",{name:"Day 60",exact:true})).toBeVisible();
  await page.reload();
  await expect(page.getByRole("status").filter({hasText:"Showing 15 of 60 days"})).toBeVisible();
  await page.getByRole("button",{name:"Save itinerary as a new Guide"}).click();
  await expect(page).toHaveURL(new RegExp("/recommendations/guides/[0-9a-f-]+$"));
  await expect(page.getByRole("heading",{name:"Sixty-day Trip",exact:true})).toBeVisible();
  const exportedId=new URL(page.url()).pathname.split("/").pop();
  const exported=await (await owner.request.get(base+"/collections/"+exportedId+"/guide/plan")).json();
  expect(exported.plan.sectionCount).toBe(60);
});
