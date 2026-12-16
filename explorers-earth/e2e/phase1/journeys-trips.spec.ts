import {base,test,expect,command} from "./fixtures";
import {guideEmptySectionBlocks} from "../../../tunes/shared/explorersGuideContract";
import type {TripReceipt} from "../../../tunes/shared/phase1/trips";

test("[T06] keep January and February Trip copies independent", async ({ accounts, session }) => {
  const lessonId = accounts.lessonTargetId;
  expect(lessonId, "Published hosted lesson fixture").toBeTruthy();
  const owner = await session("owner");
  const other = await session("other");
  const guest = await session("guest");
  const january = await owner.newPage();
  const february = await owner.newPage();
  const lessonPage = await other.newPage();
  const tripsPath = "/recommendations/guides/trips";
  const lessonTitle = "Sunrise surf lesson";
  const expense = "Surf equipment";
  const privateNote = "Private pickup and contact instructions";

  await lessonPage.goto("/" + accounts.owner.handle + "/experiences/hosted/" + lessonId);
  const attendance = lessonPage.getByRole("region", { name: "Participation" });
  await attendance.getByRole("button", { name: "Join", exact: true }).click();
  await attendance.getByRole("button", { name: "Confirm join" }).click();
  await expect(attendance.getByRole("status")).toHaveText("You’re going.");

  const created = await command(owner.request, "post", "/guides", {
    title: "Bali surf template",
    description: null,
    details: { guideType: "itinerary", multiCity: false, numberOfDays: 2, estimatedBudget: "125", budgetCurrency: "USD",
      budgetType: null, budgetTier: null, startDate: null, bestTimeToVisit: [], categories: [], tags: [],
      tipsNotes: null, place: {}, locationEntityId: null },
    sections: [
      { title: "Reef scouting", description: null, blocks: guideEmptySectionBlocks },
      { title: "Surf day", description: privateNote, blocks: {
        ...guideEmptySectionBlocks, version: "guide-section-blocks/v3",
        items: [
          { kind: "note", localId: "personal-note", text: privateNote, timeLabel: null },
          { kind: "experience", localId: "source-lesson", targetId: lessonId, timeLabel: null, snapshot: { title: lessonTitle } },
        ],
        packingList: { items: [{ localId: "source-wetsuit", label: "Pack wetsuit", done: true }] },
        budget: { entries: [], standalone: [{ localId: "source-expense", name: expense, budgetAmount: "25", budgetCurrency: "USD" }] },
      } },
    ],
  });
  expect(created.ok(), await created.text()).toBe(true);
  const { collectionId, affectedSectionIds } = await created.json();
  const sourcePath = "/recommendations/guides/" + collectionId;

  async function copy(page: typeof january, title: string, month: string): Promise<TripReceipt> {
    await page.getByLabel("Trip title").fill(title);
    await page.getByLabel("Start date").fill("2035-" + month + "-10");
    await page.getByLabel("End date").fill("2035-" + month + "-11");
    await page.getByLabel("Time zone").fill("Asia/Makassar");
    const posted = page.waitForResponse(response =>
      new URL(response.url()).pathname === base + "/trips" && response.request().method() === "POST");
    await page.getByRole("button", { name: "Create trip", exact: true }).click();
    const response = await posted;
    expect(response.ok(), await response.text()).toBe(true);
    const receipt = await response.json();
    await expect(page).toHaveURL(new RegExp(tripsPath + "/" + receipt.tripId + "$"));
    await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
    await expect(page.getByText("2035-" + month + "-10 – 2035-" + month + "-11 · Asia/Makassar")).toBeVisible();
    return receipt;
  }

  await january.goto(sourcePath);
  await january.getByRole("link", { name: "Create trip", exact: true }).click();
  const jan = await copy(january, "January Bali surf copy", "01");
  await february.goto(tripsPath);
  await february.getByLabel("Start from one of my Guides").check();
  const picker = february.getByLabel("Choose a Guide");
  await expect(picker.locator("option", { hasText: "Bali surf template" })).toHaveCount(1);
  await picker.selectOption(collectionId);
  const feb = await copy(february, "February Bali surf copy", "02");

  async function tripPlan(trip: TripReceipt) {
    const response = await owner.request.get(base + "/trips/" + trip.tripId + "/plan");
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  }

  expect(new Set([jan.itineraryId, feb.itineraryId, collectionId]).size).toBe(3);
  const januaryBefore = await tripPlan(jan);
  const februaryBefore = await tripPlan(feb);
  expect(januaryBefore.sourceGuideId).toBe(collectionId);
  expect(februaryBefore.sourceGuideId).toBe(collectionId);
  expect(januaryBefore.sourceRevision).toBe(februaryBefore.sourceRevision);
  expect(new Set([januaryBefore.sections[1].id, februaryBefore.sections[1].id, affectedSectionIds[1]]).size).toBe(3);
  const januaryLesson = januaryBefore.sections[1].blocks.items[0];
  const februaryLesson = februaryBefore.sections[1].blocks.items[0];
  expect(januaryLesson).toMatchObject({ kind: "experience", targetId: lessonId });
  expect(februaryLesson).toMatchObject({ kind: "experience", targetId: lessonId });
  expect(new Set([januaryLesson.localId, februaryLesson.localId, "source-lesson"]).size).toBe(3);

  const surfDay = january.getByRole("listitem").filter({ has: january.getByRole("heading", { name: "Surf day", exact: true }) });
  const differentDay = january.getByText(lessonTitle + " takes place on a different itinerary day.", { exact: true });
  await expect(differentDay).toBeVisible();
  await surfDay.getByText("Day options", { exact: true }).click();
  await surfDay.getByRole("button", { name: "Move day up" }).click();
  await expect(january.getByRole("heading", { level: 3 }).first()).toHaveText("Surf day");
  await expect(differentDay).toHaveCount(0);

  await surfDay.getByText("Edit itinerary details", { exact: true }).click();
  await surfDay.getByRole("button", { name: "checklists", exact: true }).click();
  await expect(surfDay.getByLabel("Pack wetsuit")).not.toBeChecked();
  await surfDay.getByRole("button", { name: "budget", exact: true }).click();
  const budget = surfDay.getByRole("region", { name: "Budget", exact: true });
  await expect(budget.getByLabel(expense + " amount")).toHaveValue(/^(25|25\.00)$/);
  await budget.getByLabel(expense + " amount").fill("0");
  await budget.getByRole("button", { name: "Save expense" }).click();
  await expect(budget.getByText(/^Day subtotal · USD 0(?:\.00)?$/)).toBeVisible();

  const sourcePlanPath = "/collections/" + collectionId + "/guide/plan";
  const readSource = await owner.request.get(base + sourcePlanPath);
  expect(readSource.ok()).toBe(true);
  const { plan: original } = await readSource.json();
  const { blocks, description } = original.sections[1];
  const sourceSaved = await command(owner.request, "patch", sourcePlanPath, {
    expectedRevision: original.collectionRevision, expectedLegacyRevision: original.legacyRevision,
    changes: [{ type: "section", sectionId: affectedSectionIds[1], section: { title: "Revised surf day", blocks, description } }],
  });
  expect(sourceSaved.ok(), await sourceSaved.text()).toBe(true);

  await january.reload();
  await expect(january.getByRole("heading", { level: 3 }).first()).toHaveText("Surf day");
  await expect(january.getByText(privateNote, { exact: true })).toHaveCount(0);
  await january.getByRole("button", { name: "Edit schedule" }).click();
  await january.getByLabel("Departure time (optional)").fill("06:00");
  await january.getByRole("button", { name: "Save schedule" }).click();
  await expect(january.locator("time").first()).toHaveAttribute("datetime", /^2035-01-09T22:00:00/);
  await january.getByRole("button", { name: "Manage people" }).click();
  await expect(january.getByRole("region", { name: "Participant roster" }).getByText("No participants yet.")).toBeVisible();
  await january.getByRole("button", { name: "Share", exact: true }).click();
  await expect(january.getByLabel("Audience", { exact: true })).toHaveValue("private");

  await february.reload();
  await expect(february.getByRole("heading", { level: 3 }).first()).toHaveText("Reef scouting");
  await expect(february.getByText(lessonTitle + " falls outside the Trip dates.", { exact: true })).toBeVisible();
  expect((await tripPlan(feb)).sections).toEqual(februaryBefore.sections);
  expect((await tripPlan(jan)).sourceRevision).toBe(januaryBefore.sourceRevision);

  const exportPending = january.waitForResponse(response => new URL(response.url()).pathname === base + "/copies" &&
    response.request().method() === "POST");
  await january.getByRole("button", { name: "Save itinerary as a new Guide" }).click();
  const exportResponse = await exportPending;
  expect(exportResponse.ok(), await exportResponse.text()).toBe(true);
  await expect(january).toHaveURL(/\/recommendations\/guides\/[0-9a-f-]+$/);
  await expect(january.getByRole("heading", { name: "January Bali surf copy", exact: true })).toBeVisible();
  await expect(january.getByText(lessonTitle, { exact: true })).toBeVisible();
  const exportedId = new URL(january.url()).pathname.split("/").pop();
  expect([collectionId, jan.itineraryId, feb.itineraryId]).not.toContain(exportedId);
  const exportedResponse = await owner.request.get(base + "/collections/" + exportedId + "/guide/plan");
  expect(exportedResponse.ok()).toBe(true);
  const { plan: exported } = await exportedResponse.json();
  expect(exported.details).toMatchObject({ startDate: null, estimatedBudget: "125.00", budgetCurrency: "USD" });
  expect(exported.sections.map((day: { title: string }) => day.title)).toEqual(["Surf day", "Reef scouting"]);
  expect(exported.sections.map((day: { blocks: { version: string } }) => day.blocks.version))
    .toEqual(["guide-section-blocks/v3", "guide-section-blocks/v3"]);
  expect(exported.sections[0].id).not.toBe(januaryBefore.sections[1].id);
  expect(exported.sections[0]).toMatchObject({ title: "Surf day", description: null, blocks: {
    items: [expect.objectContaining({ targetId: lessonId })],
    budget: { standalone: [expect.objectContaining({ name: expense, budgetAmount: "0", budgetCurrency: "USD" })] },
  } });
  const sourceResponse = await owner.request.get(base + sourcePlanPath);
  expect(sourceResponse.ok()).toBe(true);
  const { plan: source } = await sourceResponse.json();
  expect(source.sections[1]).toMatchObject({ title: "Revised surf day", description: privateNote, blocks: {
    packingList: { items: [{ localId: "source-wetsuit", label: "Pack wetsuit", done: true }] },
    budget: { standalone: [expect.objectContaining({ name: expense, budgetAmount: "25" })] },
  } });

  for (const trip of [jan, feb]) {
    expect((await guest.request.get(base + "/public/trips/" + trip.targetId)).status()).toBe(404);
    expect((await guest.request.get(base + "/public/trips/" + trip.targetId + "/plan")).status()).toBe(404);
    expect((await other.request.get(base + "/trips/" + trip.tripId + "/plan")).status()).toBe(404);
  }
  expect((await other.request.get(base + "/collections/" + exportedId + "/guide/plan")).status()).toBe(404);
  await lessonPage.reload();
  await expect(attendance.getByRole("status")).toHaveText("You’re going.");
});

test("[T07] recover a 25-day Trip copy after source and page changes", async ({ session }) => {
  const owner = await session("owner");
  const guest = await session("guest");
  const page = await owner.newPage();
  const title = "Twenty-five days in Bali";
  const days = Array.from({ length: 25 }, (_, index) => ({
    title: "Bali stage " + (index + 1), description: null, blocks: guideEmptySectionBlocks,
  }));
  const created = await command(owner.request, "post", "/guides", {
    title, description: null,
    details: { guideType: "itinerary", multiCity: false, numberOfDays: 25, estimatedBudget: null, budgetCurrency: null,
      budgetType: null, budgetTier: null, startDate: null, bestTimeToVisit: [], categories: [], tags: [],
      tipsNotes: null, place: {}, locationEntityId: null },
    sections: days,
  });
  expect(created.ok(), await created.text()).toBe(true);
  const { collectionId, affectedSectionIds } = await created.json();
  const sourcePath = "/collections/" + collectionId + "/guide/plan";
  const tripPath = "/recommendations/guides/trips";
  const tripCreate = "**" + base + "/trips";
  const postTrip = (response: { url(): string; request(): { method(): string } }) =>
    new URL(response.url()).pathname === base + "/trips" && response.request().method() === "POST";

  await page.goto(tripPath + "?guide=" + collectionId);
  const create = page.getByRole("button", { name: "Create trip", exact: true });
  const failure = page.getByRole("alert").filter({ hasText: "Couldn’t load or save this trip." });
  await page.getByLabel("Trip title").fill(title);
  await page.route(tripCreate, async route => {
    const { source } = route.request().postDataJSON();
    const edited = await command(owner.request, "patch", sourcePath, {
      expectedRevision: source.expectedRevision, expectedLegacyRevision: source.expectedLegacyRevision,
      changes: [{ type: "section", sectionId: affectedSectionIds[24], section: { ...days[24], title: "Bali stage 25 revised" } }],
    });
    expect(edited.ok(), await edited.text()).toBe(true);
    await route.continue();
  }, { times: 1 });
  const stale = page.waitForResponse(postTrip);
  await create.click();
  expect((await stale).status()).toBe(409);
  await expect(failure).toBeVisible();
  const empty = await owner.request.get(base + "/trips");
  expect(empty.ok()).toBe(true);
  expect((await empty.json()).items).toEqual([]);

  let committed: TripReceipt | undefined;
  let commitKey: string | undefined;
  await page.route(tripCreate, async route => {
    const response = await route.fetch();
    expect(response.ok(), await response.text()).toBe(true);
    committed = await response.json();
    commitKey = route.request().headers()["idempotency-key"];
    await route.abort();
  }, { times: 1 });
  await create.click();
  await expect(failure).toBeVisible();
  expect(committed).toBeDefined();
  expect(commitKey).toBeTruthy();
  const replay = page.waitForResponse(postTrip);
  await create.click();
  const replayed = await replay;
  expect(replayed.ok(), await replayed.text()).toBe(true);
  expect(replayed.request().headers()["idempotency-key"]).toBe(commitKey);
  expect(await replayed.json()).toEqual(committed);
  const trip = committed!;
  await expect(page).toHaveURL(new RegExp(tripPath + "/" + trip.tripId + "$"));
  const showing = page.getByRole("status").filter({ hasText: "Showing 15 of 25 days" });
  const loadMore = page.getByRole("button", { name: "Load more days" });
  await expect(showing).toBeVisible();

  const planPath = "/trips/" + trip.tripId + "/plan";
  await page.route(url => url.pathname === base + planPath && url.searchParams.has("afterOrder"),
    route => route.abort(), { times: 1 });
  await loadMore.click();
  await expect(page.getByRole("alert").filter({ hasText: "Couldn’t load more days. Try again." })).toBeVisible();
  await expect(showing).toBeVisible();
  await expect(page.getByRole("heading", { name: "Bali stage 25 revised" })).toHaveCount(0);

  const editor = await owner.newPage();
  await editor.goto(tripPath + "/" + trip.tripId);
  const firstDay = editor.getByRole("listitem").filter({ has: editor.getByRole("heading", { name: days[0].title, exact: true }) });
  await firstDay.getByRole("button", { name: "Edit day", exact: true }).click();
  await firstDay.getByLabel("Day title").fill("Bali stage 1 revised");
  await firstDay.getByRole("button", { name: "Save day", exact: true }).click();
  await expect(editor.getByRole("heading", { name: "Bali stage 1 revised" })).toBeVisible();

  const conflict = page.waitForResponse(response => new URL(response.url()).pathname === base + planPath &&
    new URL(response.url()).searchParams.has("afterOrder"));
  await loadMore.click();
  expect((await conflict).status()).toBe(409);
  await expect(page.getByText("This itinerary changed. The first page has been reloaded.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Bali stage 1 revised" })).toBeVisible();
  await loadMore.click();
  await expect(page.getByRole("heading", { name: "Bali stage 25 revised" })).toBeVisible();
  const expected = days.map(day => day.title);
  expected[0] = "Bali stage 1 revised";
  expected[24] = "Bali stage 25 revised";
  await expect(page.getByRole("heading", { level: 3 })).toHaveText(expected);

  const listed = await owner.request.get(base + "/trips");
  expect(listed.ok()).toBe(true);
  expect((await listed.json()).items).toEqual([expect.objectContaining({ title, tripId: trip.tripId })]);
  const saved = await owner.request.get(base + planPath);
  expect(saved.ok()).toBe(true);
  expect(await saved.json()).toMatchObject({ sourceGuideId: collectionId, sectionCount: 25 });
  expect((await guest.request.get(base + "/public/trips/" + trip.targetId + "/plan")).status()).toBe(404);
});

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
  await page.getByText("Edit itinerary details",{exact:true}).click();
  await page.getByLabel("Place name or note").fill("Bring water");
  await page.getByRole("button",{name:"Add itinerary entry"}).click();
  await expect(page.getByText("Bring water",{exact:true})).toBeVisible();
  await page.reload();
  await page.getByText("Edit itinerary details",{exact:true}).click();
  await expect(page.getByText("Bring water",{exact:true})).toBeVisible();
  await page.route("https://places.googleapis.com/v1/places:searchText",route=>route.fulfill({json:{
    places:[{id:"uat_zero_coordinate",displayName:{text:"Bali mapped stop"},formattedAddress:"Test address",
      location:{latitude:0,longitude:115},types:["point_of_interest"]}],
  }}));
  await page.getByRole("searchbox",{name:"Find a mapped place"}).fill("Bali mapped stop");
  await page.getByRole("button",{name:"Add mapped place"}).click();
  await expect(page.getByText("Bali mapped stop",{exact:true})).toBeVisible();
  const mapped=(await (await owner.request.get(base+"/trips/"+tripId+"/plan")).json()).sections[0].blocks.items
    .find((item:{kind:string})=>item.kind==="place");
  expect(mapped.place.geometry.location).toEqual({lat:0,lng:115});
  await page.getByLabel("Search in").selectOption("saved");
  await page.getByRole("searchbox",{name:"Find items to add"}).fill("Trip reading");
  await page.getByRole("button",{name:"Search",exact:true}).click();
  await expect(page.getByText("Private Trip reading",{exact:false})).toBeVisible();
  await page.getByRole("button",{name:"Add to day"}).click();
  await expect(page.getByText("Private Trip reading",{exact:true})).toBeVisible();
  await page.reload();
  await page.getByText("Edit itinerary details",{exact:true}).click();
  await expect(page.getByText("Private Trip reading",{exact:true})).toBeVisible();

  const guide=await command(owner.request,"post","/guides",{
    title:"Sixty days in Bali",description:null,
    details:{guideType:"itinerary",multiCity:false,numberOfDays:60,estimatedBudget:null,budgetCurrency:null,budgetType:null,
      budgetTier:null,startDate:null,bestTimeToVisit:[],categories:[],tags:[],tipsNotes:null,place:{},locationEntityId:null},
    sections:Array.from({length:60},()=>({title:"",description:null,blocks:guideEmptySectionBlocks})),
  });
  expect(guide.ok()).toBe(true);
  await page.goto("/recommendations/guides/trips?guide="+(await guide.json()).collectionId);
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


test("[T09] scope invited Trip editing and preserve separate lesson attendance", async ({ accounts, mail, session }) => {
  const lessonTargetId = accounts.lessonTargetId;
  expect(lessonTargetId, "Published hosted lesson fixture").toBeTruthy();

  const owner = await session("owner");
  const friend = await session("other");
  const ownerPage = await owner.newPage();
  const friendPage = await friend.newPage();
  const tripsPath = "/recommendations/guides/trips";

  async function createTrip(title: string, date: string) {
    await ownerPage.goto(tripsPath);
    await ownerPage.getByLabel("Trip title").fill(title);
    await ownerPage.getByLabel("Start date").fill(date);
    await ownerPage.getByLabel("End date").fill(date);
    await ownerPage.getByLabel("Time zone").fill("Asia/Makassar");
    await ownerPage.getByRole("button", { name: "Create trip", exact: true }).click();
    await expect(ownerPage.getByRole("heading", { name: title, exact: true })).toBeVisible();
    return ownerPage.url();
  }

  const february = await createTrip("February Bali departure", "2035-02-10");
  const january = await createTrip("January Bali departure", "2035-01-10");
  await ownerPage.getByRole("button", { name: "Edit schedule" }).click();
  await ownerPage.getByLabel("Departure time (optional)").fill("06:00");
  await ownerPage.getByRole("button", { name: "Save schedule" }).click();
  await expect(ownerPage.locator("time").first()).toHaveAttribute("datetime", /^2035-01-09T22:00:00/);

  await ownerPage.getByRole("button", { name: "Share", exact: true }).click();
  await ownerPage.getByLabel("Audience", { exact: true }).selectOption("invited");
  await ownerPage.getByRole("button", { name: "Save audience" }).click();
  await expect(ownerPage.getByRole("button", { name: "Manage invitations" })).toBeVisible();
  await ownerPage.getByLabel("Email address").fill(accounts.other.userId + "@example.invalid");
  await ownerPage.getByLabel("Invitation role").selectOption("editor");
  await ownerPage.getByRole("button", { name: "Invite by email" }).click();
  await expect(ownerPage.getByText(/editor · pending/)).toBeVisible();
  const editorInvite = (await mail()).pending.find(invite => invite.role === "editor");
  expect(editorInvite).toBeDefined();

  await friendPage.goto("/recommendations/invite#" + editorInvite!.token);
  await expect(friendPage.getByRole("heading", { name: "January Bali departure" })).toBeVisible();
  await expect(friendPage.getByText(/invited as an editor/)).toBeVisible();
  await friendPage.getByRole("button", { name: "Accept", exact: true }).click();
  await expect(friendPage.getByRole("button", { name: "Give up editor access" })).toBeVisible();

  await friendPage.getByRole("link", { name: "Edit Trip itinerary" }).click();
  await expect(friendPage).toHaveURL(january);
  await expect(friendPage.getByRole("heading", { name: "January Bali departure", exact: true })).toBeVisible();
  await expect(friendPage.getByRole("region", { name: "Trip management" })).toHaveCount(0);
  const day = friendPage.getByRole("listitem").filter({ has: friendPage.getByRole("heading", { name: "Day 1", exact: true }) });
  await day.getByRole("button", { name: "Edit day", exact: true }).click();
  await day.getByLabel("Day title").fill("January reef walk");
  await day.getByLabel("Day notes").fill("Meet at the jetty");
  await day.getByRole("button", { name: "Save day", exact: true }).click();
  await expect(friendPage).toHaveURL(january);
  await expect(friendPage.getByRole("heading", { name: "January reef walk" })).toBeVisible();

  await friendPage.goto(february);
  await expect(friendPage.getByRole("alert")).toHaveText("Couldn’t load or save this trip. Check access and try again.");
  await expect(friendPage.getByRole("button", { name: "Edit day", exact: true })).toHaveCount(0);
  const februaryPage = await owner.newPage();
  await februaryPage.goto(february);
  await expect(februaryPage.getByRole("heading", { name: "Day 1", exact: true })).toBeVisible();
  await expect(februaryPage.getByRole("region", { name: "Trip management" })).toBeVisible();

  await ownerPage.reload();
  await expect(ownerPage.getByRole("heading", { name: "January reef walk" })).toBeVisible();
  await expect(ownerPage.getByText("Meet at the jetty", { exact: true })).toBeVisible();
  await expect(ownerPage.getByRole("button", { name: "Overview" })).toHaveAttribute("aria-pressed", "true");
  await ownerPage.getByRole("button", { name: "Share", exact: true }).click();
  await ownerPage.getByRole("button", { name: "Manage invitations" }).click();
  await expect(ownerPage.getByText(/editor · accepted/)).toBeVisible();
  await ownerPage.getByRole("button", { name: "Manage", exact: true }).click();
  await expect(ownerPage.getByRole("button", { name: "Cancel trip" })).toBeVisible();
  await ownerPage.getByRole("button", { name: "Manage people" }).click();
  const roster = ownerPage.getByRole("region", { name: "Participant roster" });
  await expect(roster.getByText("No participants yet.")).toBeVisible();

  await ownerPage.getByRole("button", { name: "Share", exact: true }).click();
  await ownerPage.getByLabel("Audience", { exact: true }).selectOption("public");
  await ownerPage.getByRole("button", { name: "Save audience" }).click();
  const tripLink = ownerPage.getByRole("link", { name: "Open public Trip" });
  await expect(tripLink).toBeVisible();
  const publicTripPath = await tripLink.getAttribute("href");
  await ownerPage.getByRole("button", { name: "Manage people" }).click();
  await ownerPage.getByRole("combobox", { name: "Participation", exact: true }).selectOption("instant");
  await ownerPage.getByLabel("Capacity", { exact: true }).fill("4");
  const participationSaved = ownerPage.waitForResponse(response =>
    response.url().endsWith("/participation") && response.request().method() === "PATCH");
  await ownerPage.getByRole("button", { name: "Save participation" }).click();
  expect((await participationSaved).ok()).toBe(true);

  const lesson = await friend.request.get(base + "/public/hosted/" + lessonTargetId);
  expect(lesson.ok(), "Published hosted lesson response").toBe(true);
  expect(await lesson.json()).toMatchObject({ title: "Sunrise surf lesson", host: { handle: accounts.owner.handle } });
  const lessonPage = await friend.newPage();
  await lessonPage.goto("/" + accounts.owner.handle + "/experiences/hosted/" + lessonTargetId);
  await expect(lessonPage.getByRole("heading", { name: "Sunrise surf lesson" })).toBeVisible();
  await friendPage.goto(publicTripPath!);
  await expect(friendPage.getByRole("heading", { name: "January Bali departure" })).toBeVisible();
  for (const page of [friendPage, lessonPage]) {
    const participation = page.getByRole("region", { name: "Participation" });
    await participation.getByRole("button", { name: "Join", exact: true }).click();
    await participation.getByRole("button", { name: "Confirm join" }).click();
    await expect(participation.getByRole("status")).toHaveText("You’re going.");
  }

  await ownerPage.reload();
  await ownerPage.getByRole("button", { name: "Manage people" }).click();
  await expect(roster.getByText("confirmed", { exact: true })).toBeVisible();
  const tripParticipation = friendPage.getByRole("region", { name: "Participation" });
  await tripParticipation.getByRole("button", { name: "Withdraw", exact: true }).click();
  await tripParticipation.getByRole("button", { name: "Confirm withdraw" }).click();
  await expect(tripParticipation.getByRole("status")).toHaveText("You withdrew.");
  await lessonPage.reload();
  await expect(lessonPage.getByRole("region", { name: "Participation" }).getByRole("status")).toHaveText("You’re going.");
  await ownerPage.reload();
  await ownerPage.getByRole("button", { name: "Manage people" }).click();
  await expect(roster.getByText("withdrawn", { exact: true })).toBeVisible();
});
