import {base,origin,test,expect,command} from "./fixtures";
import type {Request,Response,Route} from "@playwright/test";
import {ownerCollectionPageSchema} from "../../../tunes/shared/explorersOwnerContentContract";
import {readFile} from "node:fs/promises";
import jsQR from "jsqr";
import {guideEmptySectionBlocks} from "../../../tunes/shared/explorersGuideContract";
import type {TripReceipt} from "../../../tunes/shared/phase1/trips";
import {signIn} from "./google";

test("[T05] create private Trips from blank, Guides and Saved",async({accounts,session})=>{
  const curator=await session("owner");
  const traveler=await session("other");
  const guest=await session("guest");
  const page=await traveler.newPage();
  let tripPosts=0;
  page.on("request",request=>{
    if(request.method()==="POST"&&new URL(request.url()).pathname===base+"/trips")tripPosts++;
  });
  const tripsPath="/recommendations/guides/trips";
  const publicTitle="Bali coastal itinerary";
  const privateNote="Source-only planning notes";
  const stop={kind:"place",localId:"reef",timeLabel:null,place:{
    localId:"reef",placeId:"reef",name:"Coral reef lookout",formattedAddress:null,
    geometry:{location:{lat:-8.65,lng:115.2}},types:[],tips:null,photos:[],
    priceLevel:null,priceRange:null,customBudget:null,budgetAmount:null,budgetCurrency:null,source:"manual",verified:false,
  }};
  async function guide(ctx:typeof curator,title:string,guideType:"itinerary"|"collection",transportVisible=true){
    const returnStop={...stop,localId:"reef-return",place:{...stop.place,localId:"reef-return",placeId:"reef-return",name:"Return reef lookout",geometry:{location:{lat:-8.64,lng:115.21}}}};
    const response=await command(ctx.request,"post","/guides",{
      title,description:null,details:{guideType,multiCity:false,numberOfDays:guideType==="itinerary"?1:null,
        estimatedBudget:"75.00",budgetCurrency:"USD",budgetType:null,budgetTier:null,
        startDate:null,bestTimeToVisit:[],categories:[],tags:[],tipsNotes:null,place:{},locationEntityId:null,
        publicSections:{transport:transportVisible,stay:true,tips:true}},
      sections:[{title:"Reef ideas",description:privateNote,blocks:{...guideEmptySectionBlocks,
        items:transportVisible?[stop,{kind:"note",localId:"private-note",timeLabel:null,text:privateNote}]:
          [stop,returnStop,{kind:"note",localId:"private-note",timeLabel:null,text:privateNote}],
        transport:{segments:transportVisible?[]:[{fromLocalId:"reef",toLocalId:"reef-return",mode:"walk",distanceKm:1.5,estimatedMinutes:18}]},
        packingList:{items:[{localId:"packing-hat",label:"Pack a hat",done:true}]}}}],
    });
    expect(response.ok(),await response.text()).toBe(true);
    return response.json();
  }
  const original=await guide(curator,publicTitle,"itinerary",false);
  const theme=await guide(traveler,"My reef Theme","collection");
  const readSource=async()=>{
    const response=await curator.request.get(base+"/collections/"+original.collectionId+"/guide/plan");
    expect(response.ok()).toBe(true);
    return (await response.json()).plan;
  };
  const before=await readSource();
  const copiedSource=()=>({kind:"guide",guideId:original.collectionId,
    expectedRevision:before.collectionRevision,expectedLegacyRevision:before.legacyRevision});
  const directCopy=()=>command(traveler.request,"post","/trips",{title:"Must stay unavailable",source:copiedSource()});
  expect((await directCopy()).status()).toBe(404);
  expect((await traveler.request.get(base+"/trips/sources/"+original.collectionId)).status()).toBe(404);
  const published=await command(curator.request,"patch","/collections/"+original.collectionId,{
    expectedRevision:before.collectionRevision,visibility:"public",publicationState:"published",
  });
  expect(published.ok(),await published.text()).toBe(true);
  const slug=(await published.json()).collection.slug;
  const publicPath="/"+accounts.owner.handle+"/guides/"+slug;

  async function create(title:string,date?:string){
    await page.getByLabel("Trip title").fill(title);
    if(date){
      await page.getByLabel("Start date").fill(date);
      await page.getByLabel("End date").fill(date);
      await page.getByLabel("Time zone").selectOption("Asia/Makassar");
    }
    const pending=page.waitForResponse(response=>new URL(response.url()).pathname===base+"/trips"&&
      response.request().method()==="POST");
    await page.getByRole("button",{name:"Create trip",exact:true}).click();
    const response=await pending;
    expect(response.ok(),await response.text()).toBe(true);
    const receipt:TripReceipt=await response.json();
    await expect(page.getByRole("heading",{name:title,exact:true})).toBeVisible();
    const stored=await traveler.request.get(base+"/trips/"+receipt.tripId+"/plan");
    expect(stored.ok()).toBe(true);
    const plan=await stored.json();
    expect((await guest.request.get(base+"/public/trips/"+receipt.targetId+"/plan")).status()).toBe(404);
    expect((await curator.request.get(base+"/trips/"+receipt.tripId+"/plan")).status()).toBe(404);
    expect((await traveler.request.get(base+"/collections/"+receipt.itineraryId+"/guide/plan")).status()).toBe(404);
    return {receipt,plan};
  }

  await page.goto("/recommendations/guides");
  const listingTabs=page.getByRole("navigation",{name:"Guides and Trips"});
  await expect(listingTabs.getByRole("link",{name:"Guides"})).toHaveAttribute("aria-current","page");
  await expect(page.getByRole("button",{name:"New Guide",exact:true})).toBeVisible();
  await listingTabs.getByRole("link",{name:"Trips"}).click();
  await expect(listingTabs.getByRole("link",{name:"Trips"})).toHaveAttribute("aria-current","page");
  await expect(page.getByRole("region",{name:"Trip Top Picks"})).toBeVisible();
  await page.locator('[aria-label="Guide and Trip actions"]').getByRole("link",{name:"Create Trip",exact:true}).click();
  const blank=await create("From scratch");
  expect(blank.plan.sections[0].blocks.items).toEqual([]);
  const copies=[];
  for(const [month,date] of [["January","2035-01-15"],["February","2035-02-15"]]){
    await page.goto(publicPath);
    const publicGuideHost=page.getByRole("link",{name:"Hosted by @"+accounts.owner.handle});
    await expect(publicGuideHost).toHaveAttribute("href","/"+accounts.owner.handle);
    await expect(publicGuideHost).toHaveAccessibleDescription("Phase One");
    await expect(page.getByRole("button",{name:"Transport",exact:true})).toHaveCount(0);
    await expect(page.getByText(/1\.5 km|18 min/)).toHaveCount(0);
    await page.getByRole("link",{name:"Create Trip from Guide"}).click();
    await expect(page.getByText("Start with an independent copy of "+publicTitle+".")).toBeVisible();
    const copy=await create(month+" coastal departure",date);
    await expect(page.getByRole("link",{name:/Based on Bali coastal itinerary by/})).toHaveAttribute("href",publicPath);
    expect(copy.plan).toMatchObject({sourceGuideId:original.collectionId,estimatedBudgetText:"75.000",
      sections:[{description:null,blocks:{items:[
        expect.objectContaining({kind:"place",place:expect.objectContaining({name:stop.place.name})}),
        expect.objectContaining({kind:"place",place:expect.objectContaining({name:"Return reef lookout"})}),
      ],
        packingList:{items:[expect.objectContaining({label:"Pack a hat",done:false})]}}}]});
    expect(JSON.stringify(copy.plan)).not.toContain(privateNote);
    expect(copy.plan.sections[0].blocks.items[0].localId).not.toBe(stop.localId);
    copies.push(copy);
  }
  expect(new Set([original.collectionId,...copies.map(copy=>copy.receipt.itineraryId)]).size).toBe(3);
  expect((await readSource()).sections).toEqual(before.sections);

  // A verified return to the public Guide source restores the create form but never submits it.
  await page.goto(publicPath);
  await expect(page.getByRole("button", { name: "Journey", exact: true })).toHaveAttribute("aria-pressed", "true");
  const guideDays = page.getByRole("navigation", { name: "Guide itinerary days" });
  const guideDay = guideDays.getByRole("button", { name: "Day 1", exact: true });
  await guideDay.click();
  await expect(guideDay).toHaveAttribute("aria-pressed", "true");
  await expect(page).toHaveURL(/day=day-1/);
  await guideDays.getByRole("button", { name: "Overview", exact: true }).click();
  await expect(page).not.toHaveURL(/day=/);
  await page.getByRole("link",{name:"Create Trip from Guide"}).click();
  const resumeRoute=new URL(page.url()).pathname+new URL(page.url()).search;
  expect(resumeRoute).toBe(tripsPath+"?source="+original.collectionId);
  const postsBeforeResume=tripPosts;
  await page.evaluate(route=>sessionStorage.setItem("explorers-return-intent",JSON.stringify({
    route,action:"visit",createdAt:Date.now(),
  })),resumeRoute);
  await page.goto("/google-auth/callback");
  await expect(page).toHaveURL(resumeRoute);
  await expect(page.getByText("Start with an independent copy of "+publicTitle+".")).toBeVisible();
  expect(tripPosts).toBe(postsBeforeResume);
  const resumed=await create("Resumed coastal departure","2035-03-15");
  expect(resumed.plan).toMatchObject({sourceGuideId:original.collectionId,
    sections:[{blocks:{items:[
      expect.objectContaining({kind:"place",place:expect.objectContaining({name:stop.place.name})}),
      expect.objectContaining({kind:"place",place:expect.objectContaining({name:"Return reef lookout"})}),
    ]}}]});
  expect(tripPosts).toBe(postsBeforeResume+1);

  await page.goto(tripsPath+"?new=1");
  await page.getByLabel("Start from one of my Guides").check();
  await page.getByLabel("Choose a Guide").selectOption(theme.collectionId);
  const themeCopy=await create("Reef Theme departure");
  expect(themeCopy.plan).toMatchObject({sourceGuideId:theme.collectionId,startDate:null,
    sections:[{blocks:{items:[expect.objectContaining({kind:"place"})]}}]});
  const otherGuide=await guide(traveler,"My itinerary","itinerary");
  const ownerGuideReads:Promise<unknown>[]=[];
  const matchesOwnerGuideRead=(request:Request)=>{
    const url=new URL(request.url());
    return request.method()==="GET"&&url.pathname===base+"/collections"&&url.searchParams.get("category")==="guides";
  };
  const recordOwnerGuideRead=(response:Response)=>{
    if(!matchesOwnerGuideRead(response.request())||ownerGuideReads.length>=12)return;
    ownerGuideReads.push((async()=>{
      const status=response.status();
      const payload=await response.json().catch(()=>null);
      if(status!==200){
        const code=typeof payload?.error?.code==="string"&&/^[A-Z_]+$/.test(payload.error.code)?payload.error.code:undefined;
        const retryAfter=response.headers()["retry-after"];
        return {status,code,retryAfter:retryAfter&&/^\d+$/.test(retryAfter)?Number(retryAfter):undefined};
      }
      const parsed=ownerCollectionPageSchema.safeParse(payload);
      return parsed.success?{status,count:parsed.data.items.length,next:!!parsed.data.nextCursor,
        expectedOwner:parsed.data.items.every(list=>list.accountId===accounts.other.accountId),
        hasExpectedGuide:parsed.data.items.some(list=>list.id===otherGuide.collectionId)}
        :{status,issues:parsed.error.issues.slice(0,8).map(issue=>({path:issue.path,code:issue.code}))};
    })().catch(()=>({status:response.status(),readFailed:true})));
  };
  const recordOwnerGuideFailure=(request:Request)=>{
    if(matchesOwnerGuideRead(request)&&ownerGuideReads.length<12){
      const error=request.failure()?.errorText;
      ownerGuideReads.push(Promise.resolve({transportFailure:error&&/^net::[A-Z_]+$/.test(error)?error:"request failed"}));
    }
  };
  page.on("response",recordOwnerGuideRead);
  page.on("requestfailed",recordOwnerGuideFailure);
  try {
    await page.goto(tripsPath+"?new=1");
    await page.getByLabel("Start from one of my Guides").check();
    const guidePicker=page.getByLabel("Choose a Guide");
    await expect(guidePicker.getByRole("option",{name:"My itinerary",exact:true})).toBeAttached();
    await guidePicker.selectOption(otherGuide.collectionId);
  }catch(error){
    const evidence=await Promise.all(ownerGuideReads);
    throw new Error("Second own Guide picker responses: "+JSON.stringify(evidence),{cause:error});
  }finally{
    page.off("response",recordOwnerGuideRead);
    page.off("requestfailed",recordOwnerGuideFailure);
  }
  expect((await create("My itinerary departure")).plan.sourceGuideId).toBe(otherGuide.collectionId);

  await page.goto(publicPath);
  await page.getByRole("button",{name:"Save Guide",exact:true}).click();
  await expect(page.getByRole("link",{name:"View saved"})).toBeVisible();
  await page.goto(tripsPath+"?new=1");
  await page.getByLabel("Start from Saved").check();
  await page.getByRole("checkbox",{name:new RegExp(publicTitle)}).check();
  const saved=await create("From my Saved shelf");
  expect(saved.plan.sections[0].blocks.items).toEqual([
    expect.objectContaining({kind:"list",snapshot:{title:publicTitle}}),
  ]);

  const latest=await readSource();
  const unavailable=await command(curator.request,"patch","/collections/"+original.collectionId,{
    expectedRevision:latest.collectionRevision,visibility:"private",publicationState:"draft",
  });
  expect(unavailable.ok(),await unavailable.text()).toBe(true);
  expect((await directCopy()).status()).toBe(404);
  const savedSources=await traveler.request.get(base+"/trips/sources/saved?offset=0");
  expect(savedSources.ok()).toBe(true);
  expect((await savedSources.json()).items).toEqual([]);
  const inaccessibleSaved=await command(traveler.request,"post","/trips",{
    title:"Unavailable Saved source",source:{kind:"saved",targetIds:[saved.plan.sections[0].blocks.items[0].targetId]},
  });
  expect(inaccessibleSaved.status()).toBe(404);
  const retained=await traveler.request.get(base+"/trips/"+copies[0].receipt.tripId+"/plan");
  expect(retained.ok()).toBe(true);
  expect(await retained.json()).toMatchObject({sourceCredit:null,sections:[{blocks:{items:[
    expect.objectContaining({kind:"place",place:expect.objectContaining({name:stop.place.name})}),
    expect.objectContaining({kind:"place",place:expect.objectContaining({name:"Return reef lookout"})}),
  ]}}]});

  await page.goto("/recommendations/guides?new=1");
  await page.getByLabel("Guide name",{exact:true}).fill("Ordered route draft");
  await page.getByRole("combobox",{name:"Destination type"}).selectOption("route");
  await page.getByLabel("Destination",{exact:true}).nth(0).fill("Goa");
  await page.getByLabel("Destination",{exact:true}).nth(1).fill("Kochi");
  await page.getByRole("button",{name:"Add route destination"}).click();
  await page.getByLabel("Destination",{exact:true}).nth(2).fill("Mysuru");
  const createdGuide=page.waitForResponse(response=>new URL(response.url()).pathname===base+"/guides"&&response.request().method()==="POST");
  await page.getByRole("button",{name:"Create guide"}).click();
  const guideResponse=await createdGuide;
  expect(guideResponse.ok(),await guideResponse.text()).toBe(true);
  const {collectionId:routeGuideId}=await guideResponse.json();
  await expect(page.getByRole("heading",{name:"Ordered route draft"})).toBeVisible();
  await page.reload();
  await page.getByRole("button",{name:"Edit Guide details"}).click();
  const guideDetails=page.getByRole("dialog",{name:"Edit Guide details"});
  await expect(guideDetails).toBeVisible();
  await guideDetails.getByRole("button",{name:"Move Mysuru up"}).click();
  const saveRoute=page.waitForResponse(response=>new URL(response.url()).pathname===base+"/collections/"+routeGuideId+"/guide/plan"&&response.request().method()==="PATCH");
  await guideDetails.getByRole("button",{name:"Save Guide details"}).click();
  expect((await saveRoute).ok()).toBe(true);
  await page.reload();
  const savedRoute=await traveler.request.get(base+"/collections/"+routeGuideId+"/guide/plan");
  expect(savedRoute.ok()).toBe(true);
  expect((await savedRoute.json()).plan.details).toMatchObject({multiCity:true,place:{
    starting:{Place_Name:"Goa"},intermediateCities:[expect.objectContaining({Place_Name:"Mysuru"})],ending:{Place_Name:"Kochi"},
  }});
});

test("[T05] return to the same public Guide before saving",async({accounts,session})=>{
  const owner=await session("owner");
  const guest=await session("guest");
  const title="Bali coast and forest Guide";
  const place={kind:"place",localId:"coastal-lookout",timeLabel:null,place:{
    localId:"coastal-lookout",placeId:"coastal-lookout",name:"Coastal lookout",formattedAddress:null,
    geometry:{location:{lat:-8.65,lng:115.20}},types:[],tips:null,photos:[],priceLevel:null,priceRange:null,
    customBudget:null,budgetAmount:null,budgetCurrency:null,source:"manual",verified:false,
  }};
  const returnVisit={...place,localId:"coastal-return",place:{
    ...place.place,localId:"coastal-return",name:"Coastal lookout return",
  }};
  const version="guide-section-blocks/v3";
  const created=await command(owner.request,"post","/guides",{title,description:null,details:{
    guideType:"itinerary",numberOfDays:2,multiCity:false,estimatedBudget:null,budgetCurrency:null,budgetType:null,
    bestTimeToVisit:[],categories:[],tags:[],tipsNotes:null,place:{},locationEntityId:null,
  },sections:[
    {title:"Coastal lookout",description:null,blocks:{...guideEmptySectionBlocks,version,items:[place,returnVisit]}},
    {title:"Forest morning",description:null,blocks:{...guideEmptySectionBlocks,version,items:[{
      ...place,localId:"forest-trail",timeLabel:"morning",place:{...place.place,localId:"forest-trail",
        placeId:"forest-trail",name:"Forest trail",tips:"Visit before the midday heat."},
    }]}},
  ]});
  expect(created.ok(),await created.text()).toBe(true);
  const {collectionId,collectionRevision}=await created.json();
  const published=await command(owner.request,"patch","/collections/"+collectionId,{
    expectedRevision:collectionRevision,visibility:"public",publicationState:"published",
  });
  expect(published.ok(),await published.text()).toBe(true);
  const {slug}=(await published.json()).collection;
  const guidePath="/"+accounts.owner.handle+"/guides/"+slug;
  const path=guidePath+"?day=day-2&section=tips";
  const projected=await guest.request.get(base+"/profiles/"+accounts.owner.handle+"/recommendations/guides/"+slug);
  expect(projected.ok(),await projected.text()).toBe(true);
  expect((await projected.json()).guides[0].guide_sections[0].Plan_Items).toHaveLength(2);
  const savedPath=base+"/viewer/saved";
  const savedWrites:{path:string;kind:string;scope?:string;hasViewerIntent:boolean}[]=[];
  const page=await guest.newPage();
  page.on("request",request=>{
    const {pathname}=new URL(request.url());
    if(request.method()==="PUT"&&pathname.startsWith(savedPath+"/")){
      const {kind,scope}=request.postDataJSON();
      savedWrites.push({path:pathname,kind,scope,hasViewerIntent:Boolean(request.headers()["x-viewer-intent"])});
    }
  });
  const readerContext=async()=>{
    await expect(page).toHaveURL(path);
    await expect(page.getByRole("heading",{name:title,exact:true})).toBeVisible();
    await expect(page.getByRole("button",{name:"Tips",exact:true})).toHaveAttribute("aria-pressed","true");
    await expect(page.getByRole("navigation",{name:"Guide itinerary days"})
      .getByRole("button",{name:"Day 2",exact:true})).toHaveAttribute("aria-pressed","true");
  };
  const library=async()=>{
    const response=await page.request.get(savedPath);
    expect(response.status()).toBe(200);
    return (await response.json()).items;
  };
  const save=page.getByRole("button",{name:"Save Guide",exact:true});
  const confirm=page.getByRole("button",{name:"Confirm save",exact:true});

  await page.goto(guidePath+"?day=day-1");
  const returnButton=page.getByRole("button",{name:"View details for Coastal lookout return",exact:true});
  await returnButton.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog",{name:"Coastal lookout return",exact:true})).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(returnButton).toBeFocused();
  await expect(page.getByRole("navigation",{name:"Guide itinerary days"})
    .getByRole("button",{name:"Day 1",exact:true})).toHaveAttribute("aria-pressed","true");

  await page.goto(path);
  await readerContext();
  await signIn(page,save,accounts.callbackCode,"/login?error=oauth_failed",true);
  expect((await page.request.get(savedPath)).status()).toBe(401);
  expect(savedWrites).toEqual([]);

  await page.goto(path);
  await signIn(page,save,accounts.callbackCode,path);
  await readerContext();
  await expect(page.getByRole("heading",{name:"Save this Guide?",exact:true})).toBeVisible();
  await expect(confirm).toBeVisible();
  expect(await library()).toEqual([]);
  expect(savedWrites).toEqual([]);
  await page.getByRole("button",{name:"Cancel",exact:true}).click();
  await expect(confirm).toHaveCount(0);
  await expect(save).toBeFocused();
  await readerContext();
  expect(await library()).toEqual([]);
  expect(savedWrites).toEqual([]);

  await page.goto("/home");
  const signOut=page.waitForResponse(origin+"/api/auth/sign-out");
  await page.getByRole("button",{name:"Sign out",exact:true}).click();
  expect((await signOut).status()).toBe(200);
  await expect(page).toHaveURL("/login");
  expect((await page.request.get(savedPath)).status()).toBe(401);

  await page.goto(path);
  await expect(confirm).toHaveCount(0);
  await signIn(page,save,accounts.secondCode,path);
  await readerContext();
  await expect(confirm).toBeVisible();
  expect(await library()).toEqual([]);
  expect(savedWrites).toEqual([]);
  const saved=page.waitForResponse(response=>new URL(response.url()).pathname===savedPath+"/"+collectionId
    &&response.request().method()==="PUT");
  await confirm.click();
  expect((await saved).status()).toBe(200);
  expect(savedWrites).toEqual([{path:savedPath+"/"+collectionId,kind:"collection",scope:"public-guide",hasViewerIntent:true}]);
  await readerContext();
  await expect(page.getByText("Guide saved.",{exact:true})).toBeVisible();
  await page.getByRole("link",{name:"View saved",exact:true}).click();
  await expect(page).toHaveURL("/recommendations/saved");
  await expect(page.getByRole("heading",{name:title,exact:true})).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading",{name:title,exact:true})).toHaveCount(1);
  expect(await library()).toEqual([expect.objectContaining({collectionId,title})]);
  expect(savedWrites).toHaveLength(1);
});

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

  const coverPng=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==","base64");
  const sourceCoverUpload=await owner.request.post(base+"/media",{
    headers:{Origin:origin,"Content-Type":"image/png","X-Media-Purpose":"collection","X-File-Name":"guide-cover.png"},
    data:coverPng,
  });
  expect(sourceCoverUpload.ok(),await sourceCoverUpload.text()).toBe(true);
  const {media:{id:sourceCoverId}}=await sourceCoverUpload.json();
  const sourceCoverPath=base+"/media/"+sourceCoverId+"/content";
  const created = await command(owner.request, "post", "/guides", {
    title: "Bali surf template",
    description: null,
    coverMediaId:sourceCoverId,
    details: { guideType: "itinerary", multiCity: true, numberOfDays: 2, estimatedBudget: "125", budgetCurrency: "USD",
      budgetType: null, budgetTier: null, startDate: null, bestTimeToVisit: [], categories: [], tags: [],
      tipsNotes: null, place: { isMultiCity: true,
        starting: { Place_Id: "", Place_Name: "Ubud", Place_Address: "", Geometry: null },
        intermediateCities: [],
        ending: { Place_Id: "", Place_Name: "Amed", Place_Address: "", Geometry: null },
      }, locationEntityId: null },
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
  const inheritedTitle="Guide surf reading";
  const inherited=await command(owner.request,"post","/collections",{category:"books",title:inheritedTitle,slug:"guide-surf-reading",
    visibility:"public",publicationState:"published"});
  expect(inherited.status(),await inherited.text()).toBe(201);
  const {collection:inheritedList}=await inherited.json();
  async function categoryRevision(id:string){
    const detail=await owner.request.get(base+"/collections/"+id+"/editable?status=active");
    expect(detail.ok(),await detail.text()).toBe(true);
    return Number((await detail.json()).collection.categoryRevision);
  }
  const guideLink=await command(owner.request,"post","/collections/"+collectionId+"/links",{
    linkedCollectionId:inheritedList.id,expectedHostRevision:await categoryRevision(collectionId),
    expectedLinkedRevision:await categoryRevision(inheritedList.id),role:null,
  });
  expect(guideLink.status(),await guideLink.text()).toBe(201);

  async function copy(page: typeof january, title: string, month: string): Promise<TripReceipt> {
    await page.getByLabel("Trip title").fill(title);
    await page.getByLabel("Start date").fill("2035-" + month + "-10");
    await page.getByLabel("End date").fill("2035-" + month + "-11");
    await page.getByLabel("Time zone").selectOption("Asia/Makassar");
    const posted = page.waitForResponse(response =>
      new URL(response.url()).pathname === base + "/trips" && response.request().method() === "POST");
    await page.getByRole("button", { name: "Create trip", exact: true }).click();
    const response = await posted;
    expect(response.ok(), await response.text()).toBe(true);
    const receipt = await response.json();
    await expect(page).toHaveURL(new RegExp(tripsPath + "/" + receipt.tripId + "$"));
    await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
    const departure = page.getByRole("region", {name:"Departure",exact:true});
    const label=month==="01"?"Jan":"Feb";
    await expect(departure.getByText(label+" 10 – "+label+" 11, 2035",{exact:true})).toBeVisible();
    await expect(departure.getByText("Asia/Makassar",{exact:true})).toBeVisible();
    return receipt;
  }

  await january.goto(sourcePath);
  await january.getByRole("link", { name: "Create trip", exact: true }).click();
  const jan = await copy(january, "January Bali surf copy", "01");
  await january.getByRole("tab", { name: "Plan" }).click();
  await february.goto(tripsPath+"?new=1");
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
  for(const copyPlan of [januaryBefore,februaryBefore]){
    expect(copyPlan.relatedListBindings).toMatchObject([{collection:{id:inheritedList.id,title:inheritedTitle,publicPath:null}}]);
  }
  expect(januaryBefore.relatedListBindings[0].linkId).not.toBe(februaryBefore.relatedListBindings[0].linkId);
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
  const copiedLesson = surfDay.getByRole("listitem").filter({ has: january.getByText(lessonTitle, { exact: true }) });
  const differentDay = copiedLesson.getByText("Fixed hosted session takes place on a different itinerary day. Its event time and attendance stay unchanged.", { exact: true });
  await expect(differentDay).toBeVisible();
  await surfDay.getByRole("button", { name:"Day options", exact:true }).click();
  const moveDay = surfDay.getByRole("button", { name: "Move to day…" });
  const moveDialog = january.getByRole("dialog", { name: "Move to day" });
  await moveDay.click();
  await expect(moveDialog.getByLabel("Destination day")).toBeFocused();
  await moveDialog.getByLabel("Destination day").selectOption({ label: "Day 1 · 2035-01-10" });
  await expect(moveDialog.getByText("Surf day → Day 1 · 2035-01-10")).toBeVisible();
  await expect(moveDialog.getByText("Fixed Experience times and attendance stay the same.")).toBeVisible();
  await moveDialog.getByRole("button", { name: "Cancel" }).click();
  await expect(moveDay).toBeFocused();
  expect((await tripPlan(jan)).sections).toEqual(januaryBefore.sections);
  const swapDay = surfDay.getByRole("button", { name: "Swap with another day…" });
  const swapDialog = january.getByRole("dialog", { name: "Swap with another day" });
  await swapDay.click();
  await swapDialog.getByLabel("Destination day").selectOption({ label: "Day 1 · 2035-01-10" });
  await expect(swapDialog.getByText("Surf day → Day 1 · 2035-01-10")).toBeVisible();
  await expect(swapDialog.getByText("Reef scouting → Day 2 · 2035-01-11")).toBeVisible();
  await expect(swapDialog.getByText("Fixed Experience times and attendance stay the same.")).toBeVisible();
  await swapDialog.getByRole("button", { name: "Cancel" }).click();
  await expect(swapDay).toBeFocused();
  expect((await tripPlan(jan)).collectionRevision).toBe(januaryBefore.collectionRevision);
  await swapDay.click();
  await swapDialog.getByLabel("Destination day").selectOption({ label: "Day 1 · 2035-01-10" });
  await swapDialog.getByRole("button", { name: "Swap days", exact: true }).click();
  await expect(swapDialog).toHaveCount(0);
  await expect(january.getByRole("list", { name: "Itinerary days" }).getByRole("heading", { level: 3 }).first()).toHaveText("Surf day");
  await expect(differentDay).toHaveCount(0);

  const surfHandle = surfDay.getByRole("button", { name: "Reorder Surf day" });
  const reefHeading = january.getByRole("heading", { name: "Reef scouting", exact: true });
  const afterSwap = await tripPlan(jan);
  await surfHandle.dragTo(reefHeading);
  await expect(moveDialog.getByText("Surf day → Day 2 · 2035-01-11")).toBeVisible();
  await expect(moveDialog.getByText(lessonTitle + " · On a different itinerary day")).toBeVisible();
  await moveDialog.getByRole("button", { name: "Cancel" }).click();
  await expect(surfHandle).toBeFocused();
  expect((await tripPlan(jan)).collectionRevision).toBe(afterSwap.collectionRevision);
  await surfHandle.dragTo(reefHeading);
  await moveDialog.getByRole("button", { name: "Move day", exact: true }).click();
  await expect(differentDay).toBeVisible();
  await surfHandle.dragTo(reefHeading);
  await expect(moveDialog.getByText("Surf day → Day 1 · 2035-01-10")).toBeVisible();
  await moveDialog.getByRole("button", { name: "Move day", exact: true }).click();
  await expect(january.getByRole("list", { name: "Itinerary days" }).getByRole("heading", { level: 3 }).first()).toHaveText("Surf day");
  await expect(differentDay).toHaveCount(0);

  const planSections=january.getByRole("group",{name:"Plan sections"});
  await planSections.getByRole("button", { name: "Checklists", exact: true }).click();
  await expect(surfDay.getByLabel("Pack wetsuit")).not.toBeChecked();
  await planSections.getByRole("button", { name: "Budget", exact: true }).click();
  await january.getByRole("region",{name:"Day 1",exact:true}).getByRole("button",{name:"Edit expenses",exact:true}).click();
  const budget = january.getByRole("dialog", { name: "Edit expenses · Day 1", exact: true });
  await expect(budget.getByLabel(expense + " amount")).toHaveValue(/^(25|25\.00)$/);
  await budget.getByLabel(expense + " amount").fill("0");
  await budget.getByRole("button", { name: "Save expense" }).click();
  await expect(budget.getByText(/^Day subtotal · USD 0(?:\.00)?$/)).toBeVisible();
  await budget.getByRole("button",{name:"Close dialog",exact:true}).click();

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
  await expect(january.getByRole("list", { name: "Itinerary days" }).getByRole("heading", { level: 3 }).first()).toHaveText("Surf day");
  await expect(january.getByText(privateNote, { exact: true })).toHaveCount(0);
  await january.getByRole("tab", { name: "Trip" }).click();
  await january.getByRole("button", { name: "Edit departure" }).click();
  await january.getByLabel("Departure time (optional)").fill("06:00");
  await january.getByRole("button", { name: "Save schedule" }).click();
  await january.getByRole("button",{name:"Apply departure change"}).click();
  await expect(january.locator("time").first()).toHaveAttribute("datetime", /^2035-01-09T22:00:00/);
  await january.getByRole("tab", { name: "Guests" }).click();
  await expect(january.getByRole("region", { name: "Participant roster" }).getByText("No participants yet.")).toBeVisible();
  await january.getByRole("tab", { name: "Share" }).click();
  await january.getByRole("button",{name:"Publish Trip",exact:true}).click();
  const januaryVisibility=january.getByRole("dialog",{name:"Trip visibility"});
  await expect(januaryVisibility.getByLabel("Audience", { exact: true })).toHaveValue("private");
  await januaryVisibility.getByRole("button",{name:"Cancel",exact:true}).click();

  await february.reload();
  await expect(february.getByRole("tab", { name: "Trip" })).toHaveAttribute("aria-selected", "true");
  await february.getByRole("tab", { name: "Plan" }).click();
  await expect(february.getByRole("list", { name: "Itinerary days" }).getByRole("heading", { level: 3 }).first()).toHaveText("Reef scouting");
  const februaryLessonRow=february.locator('li[id^="trip-stop-"]').filter({has:february.getByText(lessonTitle,{exact:true})});
  await expect(februaryLessonRow.getByText("Fixed hosted session falls outside the Trip dates. Its event time and attendance stay unchanged.",
    {exact:true})).toBeVisible();
  expect((await tripPlan(feb)).sections).toEqual(februaryBefore.sections);
  expect((await tripPlan(jan)).sourceRevision).toBe(januaryBefore.sourceRevision);

  await january.getByRole("tab", { name: "Trip" }).click();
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
  const febSurfDay = february.getByRole("listitem").filter({
    has: february.getByRole("heading", { name: "Surf day", exact: true }),
  });
  await febSurfDay.getByRole("button", { name:"Day options", exact:true }).click();
  await febSurfDay.getByRole("button", { name: "Duplicate day…" }).click();
  const duplicateDay = february.getByRole("dialog", { name: "Duplicate day" });
  await expect(duplicateDay.getByText("Copy of Surf day → Day 3 · Unscheduled")).toBeVisible();
  await expect(duplicateDay.getByText("Fixed Experience times and attendance stay the same.")).toBeVisible();
  await duplicateDay.getByRole("button", { name: "Cancel" }).click();
  expect((await tripPlan(feb)).collectionRevision).toBe(februaryBefore.collectionRevision);
  await febSurfDay.getByRole("button", { name: "Duplicate day…" }).click();
  await duplicateDay.getByRole("button", { name: "Duplicate day", exact: true }).click();
  await expect(duplicateDay).toHaveCount(0);
  await february.reload();
  await expect(february.getByRole("heading", { name: "Surf day", exact: true })).toHaveCount(2);
  const februaryAfterDuplicate = await tripPlan(feb);
  expect(februaryAfterDuplicate.sections[1]).toEqual(februaryBefore.sections[1]);
  const duplicatedLesson = februaryAfterDuplicate.sections[2].blocks.items[0];
  expect(duplicatedLesson).toMatchObject({ kind: "experience", targetId: lessonId });
  expect(duplicatedLesson.localId).not.toBe(februaryLesson.localId);
  expect((await tripPlan(jan)).sections).toHaveLength(2);

  await february.getByRole("tab",{name:"Trip"}).click();
  const coverImage=february.getByRole("img",{name:"Trip cover image"});
  await expect(coverImage).toHaveAttribute("src",sourceCoverPath);
  await expect.poll(()=>coverImage.evaluate((image:HTMLImageElement)=>image.naturalWidth)).toBeGreaterThan(0);
  await february.getByRole("button",{name:"Edit departure"}).click();
  await february.getByLabel("Group departure area (optional)").fill("North Bali");
  await february.getByLabel("Departure time (optional)").fill("06:00");
  const originSave=february.waitForResponse(response=>new URL(response.url()).pathname===base+"/trips/"+feb.tripId
    &&response.request().method()==="PATCH");
  await february.getByRole("button",{name:"Save schedule"}).click();
  await february.getByRole("dialog",{name:"Review departure change"}).getByRole("button",{name:"Apply departure change"}).click();
  const originResponse=await originSave;
  expect(originResponse.ok(),await originResponse.text()).toBe(true);
  await february.reload();
  await expect(february.getByText("Group departure from North Bali",{exact:true})).toBeVisible();
  const originPlan=await tripPlan(feb);
  expect(originPlan).toMatchObject({groupOrigin:"North Bali",startDate:"2035-02-10",endDate:"2035-02-11",timeZone:"Asia/Makassar"});
  expect(originPlan.sections).toEqual(februaryAfterDuplicate.sections);
  expect((await tripPlan(jan)).groupOrigin).toBeNull();

  const destinationsRegion=february.getByRole("region",{name:"Trip summary"});
  const editDestinations=destinationsRegion.getByRole("button",{name:"Edit trip summary"});
  const destinationsDialog=february.getByRole("dialog",{name:"Edit Trip details"});
  await expect(destinationsRegion.getByText("Ubud → Amed",{exact:true})).toBeVisible();
  await editDestinations.click();
  await destinationsDialog.getByLabel("Destination 1",{exact:true}).fill("Temporary destination");
  await destinationsDialog.getByRole("button",{name:"Cancel",exact:true}).click();
  await expect(editDestinations).toBeFocused();
  expect((await tripPlan(feb)).tripRevision).toBe(originPlan.tripRevision);
  await editDestinations.click();
  const longUbud="Ubud Highlands and the Terraced Rice Fields of Central Bali";
  const longSidemen="SidemenValleyRiversideTrailAndTraditionalWeavingWorkshop";
  const longAmed="Amed Fishing Villages and the Eastern Coral Coast";
  const orderedDestinations=[longUbud,longSidemen,longAmed].join(" → ");
  await destinationsDialog.getByLabel("Destination 1",{exact:true}).fill(longUbud);
  await destinationsDialog.getByLabel("Destination 2",{exact:true}).fill(longAmed);
  await destinationsDialog.getByRole("button",{name:"Add destination",exact:true}).click();
  await destinationsDialog.getByLabel("Destination 3",{exact:true}).fill(longSidemen);
  await destinationsDialog.getByRole("button",{name:"Move destination 3 up",exact:true}).click();
  const destinationSave=february.waitForResponse(response=>new URL(response.url()).pathname===base+"/trips/"+feb.tripId+"/destinations"
    &&response.request().method()==="PATCH");
  await destinationsDialog.getByRole("button",{name:"Save Trip details",exact:true}).click();
  const destinationResponse=await destinationSave;
  expect(destinationResponse.ok(),await destinationResponse.text()).toBe(true);
  await expect(destinationsDialog).toHaveCount(0);
  await february.reload();
  await expect(destinationsRegion.getByText(orderedDestinations,{exact:true})).toBeVisible();
  await expect(february.getByText("Group departure from North Bali",{exact:true})).toBeVisible();
  expect((await tripPlan(feb)).sections).toEqual(originPlan.sections);
  const januarySummary=await (await owner.request.get(base+"/trips/targets/"+jan.targetId)).json();
  expect(januarySummary.destinationLabels).toEqual(["Ubud","Amed"]);
  const listing=await owner.newPage();
  await listing.goto(tripsPath);
  const tripCards=listing.getByLabel("Your Trips");
  await expect(tripCards.getByText(orderedDestinations,{exact:true})).toBeVisible();
  await expect(tripCards.locator('a[href="'+tripsPath+"/"+feb.tripId+'"]')).toBeVisible();
  await expect(tripCards.locator('a[href="'+tripsPath+"/"+jan.tripId+'"]')).toBeVisible();
  await expect(listing.getByRole("region",{name:"Topics"})).toHaveCount(0);
  await listing.close();

  const readingTitle="Bali Trip reading list";
  const readingSlug="bali-trip-reading";
  const reading=await command(owner.request,"post","/collections",{category:"books",title:readingTitle,slug:readingSlug,
    visibility:"public",publicationState:"published"});
  expect(reading.status(),await reading.text()).toBe(201);
  await february.getByRole("tab",{name:"Plan"}).click();
  const related=february.getByRole("region",{name:"Related lists"});
  const relatedPicker=february.getByRole("dialog",{name:"Attach a list"});
  await related.getByRole("button",{name:"Add related list"}).click();
  await relatedPicker.getByRole("button",{name:"Cancel"}).click();
  await expect(related.getByRole("button",{name:"Add related list"})).toBeFocused();
  await related.getByRole("button",{name:"Add related list"}).click();
  const addedList=february.waitForResponse(response=>new URL(response.url()).pathname===base+"/trips/"+feb.tripId+"/related-lists"
    &&response.request().method()==="PATCH");
  await relatedPicker.getByRole("option",{name:readingTitle,exact:true}).click();
  const addedListResponse=await addedList;
  expect(addedListResponse.ok(),await addedListResponse.text()).toBe(true);
  await february.reload();
  await expect(related.getByRole("link",{name:readingTitle,exact:true})).toBeVisible();
  await expect(related.getByRole("link",{name:inheritedTitle,exact:true})).toBeVisible();
  expect((await tripPlan(jan)).relatedListBindings).toEqual(januaryBefore.relatedListBindings);
  await february.getByRole("tab",{name:"Trip"}).click();

  const saveCover=february.waitForResponse(response=>new URL(response.url()).pathname===base+"/trips/"+feb.tripId+"/cover"
    &&response.request().method()==="PATCH");
  await february.getByLabel("Choose Trip cover image").setInputFiles({
    name:"trip-cover.png",mimeType:"image/png",buffer:coverPng,
  });
  await february.getByRole("dialog",{name:"Edit Trip cover"}).getByRole("button",{name:"Save cover",exact:true}).click();
  const coverResponse=await saveCover;
  expect(coverResponse.ok(),await coverResponse.text()).toBe(true);
  const {coverMediaId}=await coverResponse.json();
  await expect(coverImage).toHaveAttribute("src",new RegExp(coverMediaId+"/content$"));
  await expect.poll(()=>coverImage.evaluate((image:HTMLImageElement)=>image.naturalWidth)).toBeGreaterThan(0);
  expect((await guest.request.get(base+"/media/"+coverMediaId+"/content")).status()).toBe(404);
  await february.reload();
  await expect(coverImage).toBeVisible();
  const coverTarget="/targets/"+feb.targetId+"/access";
  const coverOwner=await (await owner.request.get(base+"/trips/targets/"+feb.targetId)).json();
  await expect(february.getByRole("link",{name:"Hosted by @"+accounts.owner.handle})).toHaveAccessibleDescription("Phase One");
  const tripTarget="/trips/targets/"+feb.targetId;
  const enabledParticipation=await command(owner.request,"patch",tripTarget+"/participation",{
    expectedRevision:coverOwner.revision,expectedAccessRevision:coverOwner.accessRevision,mode:"instant",capacity:6,
  });
  expect(enabledParticipation.ok(),await enabledParticipation.text()).toBe(true);
  const publishedCover=await command(owner.request,"patch",coverTarget,{
    expectedRevision:(await enabledParticipation.json()).accessRevision,audience:"public",
  });
  expect(publishedCover.ok(),await publishedCover.text()).toBe(true);
  const publicCoverPage=await guest.newPage();
  await publicCoverPage.setViewportSize({width:320,height:844});
  const publicImage=publicCoverPage.getByRole("img",{name:"Trip cover image"});
  const cover=publicCoverPage.locator('header[aria-label="Trip cover"]');
  const hostLink=cover.getByRole("link",{name:"Hosted by @"+accounts.owner.handle});
  const metadata=cover.getByText(orderedDestinations+" · 2 Days",{exact:true});

  async function readOwnerProfile(){
    const response=await owner.request.get(base+"/me");
    expect(response.ok()).toBe(true);
    return (await response.json()).account;
  }
  async function setOwnerDisplayName(displayName:string){
    const {id,revision}=await readOwnerProfile();
    const response=await owner.request.patch(base+"/account",{
      headers:{Origin:origin,"Idempotency-Key":crypto.randomUUID(),"X-Expected-Profile":id},
      data:{expectedRevision:revision,displayName},
    });
    expect(response.ok(),await response.text()).toBe(true);
  }
  const originalHostName=(await readOwnerProfile()).displayName;
  const longHostName="Phase One Eastern Bali Coast and Highland Community Expedition Organizers";
  await setOwnerDisplayName(longHostName);
  try {
    const readerResponse=publicCoverPage.waitForResponse(response=>new URL(response.url()).pathname===base+"/public/trips/"+feb.targetId);
    await publicCoverPage.goto("/"+accounts.owner.handle+"/guides/trips/"+feb.targetId);
    expect((await readerResponse).status(),"Public Trip summary at 320 CSS pixels").toBe(200);
    await expect(publicImage).toBeVisible();
    await publicCoverPage.getByRole("button",{name:"Details",exact:true}).click();
    await expect(publicCoverPage).toHaveURL(/section=details/);
    await expect(publicCoverPage.getByRole("main").getByText("Group departure from North Bali",{exact:true})).toBeVisible();
    await publicCoverPage.getByRole("button",{name:"Journey",exact:true}).click();
    await expect(publicCoverPage.getByRole("region",{name:"Related lists"}).getByRole("link",{name:new RegExp(readingTitle)}))
      .toHaveAttribute("href","/"+accounts.owner.handle+"/books/"+readingSlug);
    await expect(publicCoverPage.getByRole("main").getByText(inheritedTitle,{exact:true})).toHaveCount(0);
    await expect.poll(()=>publicImage.evaluate((image:HTMLImageElement)=>image.naturalWidth)).toBeGreaterThan(0);
    await expect(cover.getByRole("heading",{name:"February Bali surf copy",exact:true})).toBeVisible();
    await expect(hostLink).toHaveAccessibleDescription(longHostName);
    await expect(hostLink).toHaveAttribute("href","/"+accounts.owner.handle);
    await expect(metadata).toBeVisible();
    const hostName=cover.getByText(longHostName,{exact:true});
    await expect(hostName).toBeVisible();
    const join=cover.getByRole("button",{name:"Join",exact:true});
    await expect(join).toBeEnabled();
    await join.click({trial:true});
    const widths=await publicCoverPage.evaluate(()=>({
      viewport:window.innerWidth,document:document.documentElement.scrollWidth,body:document.body.scrollWidth,
    }));
    expect(widths).toEqual({viewport:320,document:320,body:320});
    for(const text of [metadata,hostName]){
      const visibleLines=await text.evaluate(element=>{
        const range=document.createRange();
        range.selectNodeContents(element);
        const cover=element.closest("header")!.getBoundingClientRect();
        return [...range.getClientRects()].filter(line=>line.width>0).map(line=>({
          fits:line.left>=cover.left&&line.right<=cover.right,
        }));
      });
      expect(visibleLines.length).toBeGreaterThan(1);
      expect(visibleLines.every(line=>line.fits)).toBe(true);
    }
  } finally {
    await setOwnerDisplayName(originalHostName);
  }
  await publicCoverPage.close();
  const imagePath=base+"/media/"+coverMediaId+"/content";
  const publicBytes=await guest.request.get(imagePath);
  expect(publicBytes.status()).toBe(200);
  expect((await guest.request.get(sourceCoverPath)).status()).toBe(404);
  const etag=publicBytes.headers().etag;
  expect(etag).toBeTruthy();
  const revokedCover=await command(owner.request,"patch",coverTarget,{
    expectedRevision:(await publishedCover.json()).revision,audience:"private",published:false,
  });
  expect(revokedCover.ok(),await revokedCover.text()).toBe(true);
  expect((await guest.request.get(imagePath,{headers:{"If-None-Match":etag}})).status()).toBe(404);
  await february.reload();
  await expect(coverImage).toBeVisible();
  await february.getByRole("button",{name:"Remove Trip cover"}).click();
  const removeCover=february.getByRole("dialog",{name:"Remove Trip cover"});
  await removeCover.getByRole("button",{name:"Cancel"}).click();
  await expect(coverImage).toBeVisible();
  await february.getByRole("button",{name:"Remove Trip cover"}).click();
  await expect(removeCover).toContainText("The Trip will use the original Guide cover while it’s available.");
  await removeCover.getByRole("button",{name:"Remove cover",exact:true}).click();
  await expect(coverImage).toHaveAttribute("src",sourceCoverPath);
  await february.getByRole("button",{name:"Remove Trip cover"}).click();
  await removeCover.getByRole("button",{name:"Remove cover",exact:true}).click();
  await expect(coverImage).toHaveCount(0);
  const coverReload=february.waitForResponse(response=>
    new URL(response.url()).pathname===base+"/trips/targets/"+feb.targetId);
  await february.reload();
  const reloadedCover=await coverReload;
  expect(reloadedCover.status(),"Organizer Trip summary after removing both covers").toBe(200);
  expect((await reloadedCover.json()).coverMediaId).toBeNull();
  await expect(february.getByRole("button",{name:"Add Trip cover"})).toBeVisible();
  await february.getByRole("tab",{name:"Plan"}).click();
  await related.getByRole("button",{name:"Remove related list "+readingTitle}).click();
  const removeList=february.getByRole("dialog",{name:"Remove related list"});
  await removeList.getByRole("button",{name:"Cancel"}).click();
  await expect(related.getByRole("link",{name:readingTitle,exact:true})).toBeVisible();
  await related.getByRole("button",{name:"Remove related list "+readingTitle}).click();
  await removeList.getByRole("button",{name:"Remove link",exact:true}).click();
  await expect(related.getByRole("link",{name:readingTitle,exact:true})).toHaveCount(0);
  await february.reload();
  await expect(related.getByRole("link",{name:inheritedTitle,exact:true})).toBeVisible();
  const siblingSummary=january.waitForResponse(response=>new URL(response.url()).pathname===base+"/trips/targets/"+jan.targetId);
  await january.goto(tripsPath+"/"+jan.tripId);
  const siblingResponse=await siblingSummary;
  expect(siblingResponse.status(),"January organizer summary").toBe(200);
  expect(await siblingResponse.json()).toMatchObject({coverMediaId:sourceCoverId});
  await expect(january.getByRole("heading",{name:"January Bali surf copy",exact:true})).toBeVisible();
  await expect(january.getByRole("img",{name:"Trip cover image"})).toHaveAttribute("src",sourceCoverPath);
  const lessonStatus=await other.request.get(base+"/participation/"+lessonId+"/status");
  expect(lessonStatus.status(),"Saved hosted lesson attendance").toBe(200);
  expect(await lessonStatus.json()).toMatchObject({targetId:lessonId,status:"confirmed"});
  await lessonPage.bringToFront();
  await lessonPage.reload();
  await expect(lessonPage.getByRole("heading",{name:lessonTitle,exact:true})).toBeVisible({timeout:25_000});
  await expect(attendance.getByRole("status")).toHaveText("You’re going.");
});

test("[T07] recover a 25-day Trip copy after source and page changes", async ({ session },testInfo) => {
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
  async function interceptNextTripCreate(handle: (route: Route) => Promise<void>) {
    let consumed = false;
    const intercept = async (route: Route) => {
      if (route.request().method() !== "POST" || consumed) return route.fallback();
      consumed = true;
      try {
        await handle(route);
      } finally {
        await page.unroute(tripCreate, intercept);
      }
    };
    await page.route(tripCreate, intercept);
  }

  await page.goto(tripPath + "?guide=" + collectionId);
  const create = page.getByRole("button", { name: "Create trip", exact: true });
  const failure = page.getByRole("alert").filter({ hasText: "Couldn’t load or save this trip." });
  await page.getByLabel("Trip title").fill(title);
  await interceptNextTripCreate(async route => {
    const { source } = route.request().postDataJSON();
    const edited = await command(owner.request, "patch", sourcePath, {
      expectedRevision: source.expectedRevision, expectedLegacyRevision: source.expectedLegacyRevision,
      changes: [{ type: "section", sectionId: affectedSectionIds[24], section: { ...days[24], title: "Bali stage 25 revised" } }],
    });
    expect(edited.ok(), await edited.text()).toBe(true);
    await route.continue();
  });
  const stale = page.waitForResponse(postTrip);
  await create.click();
  expect((await stale).status()).toBe(409);
  await expect(failure).toBeVisible();
  const empty = await owner.request.get(base + "/trips");
  expect(empty.ok()).toBe(true);
  expect((await empty.json()).items).toEqual([]);

  let committed: TripReceipt | undefined;
  let commitKey: string | undefined;
  await interceptNextTripCreate(async route => {
    const response = await route.fetch();
    expect(response.ok(), await response.text()).toBe(true);
    committed = await response.json();
    commitKey = route.request().headers()["idempotency-key"];
    await route.abort();
  });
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
  await page.getByRole("tab", { name: "Plan" }).click();
  const showing = page.getByRole("status").filter({ hasText: "Showing 15 of 25 days" });
  const loadMore = page.getByRole("button", { name: "Load more days" });
  await expect(showing).toBeVisible();

  const planPath = "/trips/" + trip.tripId + "/plan";
  const continuation=(url:URL)=>url.pathname===base+planPath&&url.searchParams.has("afterOrder");
  const activateLoadMore=async()=>{
    await loadMore.evaluate(button=>button.scrollIntoView({block:"center",behavior:"instant"}));
    if(testInfo.project.name.endsWith("-touch"))await loadMore.tap();
    else await loadMore.click();
  };
  await page.route(continuation,route=>route.abort(),{times:1});
  await activateLoadMore();
  await expect(page.getByRole("alert").filter({ hasText: "Couldn’t load more days. Try again." })).toBeVisible();
  await page.unroute(continuation);
  await expect(showing).toBeVisible();
  await expect(page.getByRole("heading", { name: "Bali stage 25 revised" })).toHaveCount(0);

  const editor = await owner.newPage();
  await editor.goto(tripPath + "/" + trip.tripId);
  await editor.getByRole("tab", { name: "Plan" }).click();
  const firstDay = editor.getByRole("listitem").filter({ has: editor.getByRole("heading", { name: days[0].title, exact: true }) });
  await firstDay.getByRole("button",{name:"Day options",exact:true}).click();
  await firstDay.getByRole("button", { name: "Edit day", exact: true }).click();
  const editFirstDay=editor.getByRole("dialog",{name:"Edit day",exact:true});
  await editFirstDay.getByLabel("Day title").fill("Bali stage 1 revised");
  await editFirstDay.getByRole("button", { name: "Save day", exact: true }).click();
  await expect(editor.getByRole("heading", { name: "Bali stage 1 revised" })).toBeVisible();

  const [conflict]=await Promise.all([
    page.waitForResponse(response=>continuation(new URL(response.url()))),activateLoadMore(),
  ]);
  expect(conflict.status()).toBe(409);
  await expect(page.getByText("This itinerary changed. The first page has been reloaded.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Bali stage 1 revised" })).toBeVisible();
  await activateLoadMore();
  await expect(page.getByRole("heading", { name: "Bali stage 25 revised" })).toBeVisible();
  const expected = days.map(day => day.title);
  expected[0] = "Bali stage 1 revised";
  expected[24] = "Bali stage 25 revised";
  await expect(page.getByRole("list", { name: "Itinerary days" }).getByRole("heading", { level: 3 })).toHaveText(expected);

  const listed = await owner.request.get(base + "/trips");
  expect(listed.ok()).toBe(true);
  expect((await listed.json()).items).toEqual([expect.objectContaining({ title, tripId: trip.tripId })]);
  const saved = await owner.request.get(base + planPath);
  expect(saved.ok()).toBe(true);
  expect(await saved.json()).toMatchObject({ sourceGuideId: collectionId, sectionCount: 25 });
  expect((await guest.request.get(base + "/public/trips/" + trip.targetId + "/plan")).status()).toBe(404);
});

test("[T08] create and time a private Trip departure",async({accounts,session})=>{
  const owner=await session("owner");
  const page=await owner.newPage();
  await page.setViewportSize({width:390,height:844});
  await page.goto("/recommendations/guides");
  const createLink=page.locator('[aria-label="Guide and Trip actions"]').getByRole("link",{name:"Create Trip",exact:true});
  const creation=page.getByRole("dialog",{name:"Create Trip"});
  let createWrites=0;
  page.on("request",request=>{
    if(request.method()==="POST"&&new URL(request.url()).pathname===base+"/trips")createWrites++;
  });
  const fillDeparture=async(title:string)=>{
    await creation.getByLabel("Trip title").fill(title);
    await creation.getByLabel("Start date").fill("2035-01-10");
    await creation.getByLabel("End date").fill("2035-01-11");
    await creation.getByLabel("Time zone").selectOption("Asia/Makassar");
    await creation.getByLabel("Departure time (optional)").fill("05:00");
    await creation.getByLabel("Group departure area (optional)").fill("East Bali");
  };
  await createLink.click();
  await fillDeparture("Discard Bali departure");
  await creation.getByRole("button",{name:"Cancel",exact:true}).click();
  await expect(creation).toHaveCount(0);
  await expect(page).toHaveURL(/\/recommendations\/guides$/);
  await expect(createLink).toBeFocused();
  expect(createWrites).toBe(0);
  await createLink.click();
  await expect(creation.getByLabel("Start date")).toHaveValue("");
  await expect(creation.getByLabel("Departure time (optional)")).toHaveCount(0);
  await fillDeparture("Bali sunrise");
  const created=page.waitForResponse(response=>response.url().endsWith("/api/explorers/v1/trips")&&response.request().method()==="POST");
  await creation.getByRole("button",{name:"Create trip",exact:true}).click();
  const response=await created;
  expect(response.ok(),await response.text()).toBe(true);
  const receipt=await response.json();
  await expect(page.getByRole("heading",{name:"Bali sunrise"})).toBeVisible();
  const initialPlan=await (await owner.request.get(base+"/trips/"+receipt.tripId+"/plan")).json();
  expect(initialPlan).toMatchObject({startDate:"2035-01-10",endDate:"2035-01-11",timeZone:"Asia/Makassar",
    departureTime:"05:00",groupOrigin:"East Bali"});
  expect(Date.parse(initialPlan.startsAt)).toBe(Date.parse("2035-01-09T21:00:00Z"));
  expect(createWrites).toBe(1);
  await expect(page.getByText("Group departure from East Bali",{exact:true})).toBeVisible();
  await page.getByRole("button",{name:"Edit departure"}).click();
  await page.getByLabel("Departure time (optional)").fill("06:00");
  await page.getByRole("button",{name:"Save schedule"}).click();
  const departureReview=page.getByRole("dialog",{name:"Review departure change"});
  await expect(departureReview.getByRole("region",{name:"Affected itinerary dates"})).toBeVisible();
  await departureReview.getByRole("button",{name:"Cancel",exact:true}).click();
  await expect(page.getByRole("button",{name:"Edit departure"})).toBeFocused();
  await page.getByRole("button",{name:"Edit departure"}).click();
  await page.getByLabel("Departure time (optional)").fill("06:00");
  await page.getByRole("button",{name:"Save schedule"}).click();
  await departureReview.getByRole("button",{name:"Apply departure change"}).click();
  await expect(page.locator("time").first()).toHaveAttribute("datetime",/^2035-01-09T22:00:00/);
  await page.getByRole("button",{name:"Edit Trip details"}).last().click();
  await page.getByRole("textbox",{name:"Trip title"}).fill("Bali sunrise with friends");
  await page.getByRole("button",{name:"Save Trip details"}).click();
  await expect(page.getByRole("heading",{name:"Bali sunrise with friends"})).toBeVisible();
  expect((await (await owner.request.get(base+"/trips/"+receipt.tripId+"/plan")).json()).startsAt).toMatch(/^2035-01-09T22:00:00/);
  await page.reload();
  await expect(page.getByRole("heading",{name:"Bali sunrise with friends"})).toBeVisible();
  await page.getByRole("tab",{name:"Share"}).click();

  const title="Bali sunrise with friends";
  const copyLink=page.getByRole("button",{name:"Copy link",exact:true});
  const downloadQr=page.getByRole("button",{name:"Download QR",exact:true});
  const getLink=page.getByRole("button",{name:"Get link",exact:true});
  const restrictedLink=page.getByRole("textbox",{name:"Restricted link"});
  const publicLink=page.getByRole("link",{name:"Open public Trip"});
  const visibility=page.getByRole("dialog",{name:"Trip visibility"});
  let namedInvitationPosts=0;
  let audienceWrites=0;
  page.on("request",request=>{
    if(request.method()==="POST"&&new URL(request.url()).pathname.endsWith("/invitations"))namedInvitationPosts++;
    if(request.method()==="PATCH"&&new URL(request.url()).pathname.endsWith("/"+receipt.targetId+"/access"))audienceWrites++;
  });
  await owner.grantPermissions(["clipboard-read","clipboard-write"],{origin});
  const changeAudience=async(audience:"public"|"link"|"invited")=>{
    await page.getByRole("button",{name:/^(Publish Trip|Change visibility)$/}).click();
    await visibility.getByLabel("Audience",{exact:true}).selectOption(audience);
    await visibility.getByRole("button",{name:"Save visibility",exact:true}).click();
    await expect(visibility).toHaveCount(0);
  };
  const decodeQr=async(png:Buffer,label:string)=>{
    const image=await page.evaluate(async bytes=>{
      const img=new Image();
      img.src="data:image/png;base64,"+bytes;
      await img.decode();
      const canvas=document.createElement("canvas");
      canvas.width=img.width+32;canvas.height=img.height+32;
      const context=canvas.getContext("2d")!;
      context.fillStyle="#fff";
      context.fillRect(0,0,canvas.width,canvas.height);
      context.drawImage(img,16,16);
      return {rgba:Array.from(context.getImageData(0,0,canvas.width,canvas.height).data),width:canvas.width,height:canvas.height};
    },png.toString("base64"));
    const decoded=jsQR(new Uint8ClampedArray(image.rgba),image.width,image.height);
    expect(decoded,`${label} QR raster ${image.width-32}×${image.height-32}`).not.toBeNull();
    return decoded!.data;
  };
  const expectCopied=async(expected:string)=>{
    await page.bringToFront();
    await copyLink.click();
    await expect.poll(async()=>await page.evaluate(()=>navigator.clipboard.readText())===expected).toBe(true);
  };
  const restrictedQr=async()=>{
    await getLink.click();
    await page.getByRole("dialog",{name:"Create Trip viewer link?"}).getByRole("button",{name:"Create link",exact:true}).click();
    await expect(restrictedLink).toBeVisible();
    const url=await restrictedLink.inputValue();
    const parsed=new URL(url);
    expect(parsed.origin+parsed.pathname).toBe(origin+"/recommendations/access/"+receipt.targetId);
    expect(parsed.search).toBe("");
    expect(/^#[\w-]{43}$/.test(parsed.hash)).toBe(true);
    await expectCopied(url);
    const pending=page.waitForEvent("download");
    await downloadQr.click();
    const decoded=await decodeQr(await readFile(await (await pending).path()),"Link-only Trip");
    expect(decoded===url).toBe(true);
    return decoded;
  };
  const guest=await session("guest");
  const guestPage=await guest.newPage();
  const publish=page.getByRole("button",{name:"Publish Trip",exact:true});
  await publish.click();
  await visibility.getByLabel("Audience",{exact:true}).selectOption("public");
  await visibility.getByRole("button",{name:"Cancel",exact:true}).click();
  await expect(publish).toBeFocused();
  expect(audienceWrites).toBe(0);
  await changeAudience("public");
  const publicUrl=origin+"/"+accounts.owner.handle+"/guides/trips/"+receipt.targetId;
  await expect(publicLink).toHaveAttribute("href",publicUrl);
  await expectCopied(publicUrl);
  const publicSymbol=publicLink.locator("xpath=..").locator("svg");
  await expect(publicSymbol).toHaveCount(1);
  // Keep the scanner's framing clear of the small viewport's fixed dashboard navigation.
  await publicSymbol.evaluate(symbol=>symbol.scrollIntoView({block:"center",inline:"nearest",behavior:"instant"}));
  const symbolFraming=await publicSymbol.evaluate(symbol=>{
    const {left,top,width,height}=symbol.getBoundingClientRect();
    const corners=[[left+2,top+2],[left+width-2,top+2],[left+2,top+height-2],[left+width-2,top+height-2]];
    return {size:[width,height],viewBox:symbol.getAttribute("viewBox"),paths:symbol.querySelectorAll("path").length,
      visibleCorners:corners.map(([x,y])=>symbol.contains(document.elementFromPoint(x,y)))};
  });
  const publicQr=await decodeQr(await publicSymbol.screenshot(),`Public Trip (${JSON.stringify(symbolFraming)})`);
  expect(publicQr).toBe(publicUrl);
  await guestPage.goto(publicQr);
  await expect(guestPage.getByRole("heading",{name:title,exact:true})).toBeVisible();

  const cardsPage=await owner.newPage();
  await cardsPage.setViewportSize({width:768,height:900});
  await cardsPage.goto("/recommendations/guides/trips");
  const listingCard=cardsPage.getByLabel("Your Trips").locator("article").filter({hasText:title});
  const cardSwitch=listingCard.getByRole("switch",{name:"Published: "+title});
  const cardMenu=listingCard.getByRole("button",{name:"More actions for "+title});
  await expect(cardSwitch).toBeChecked();
  await expect(cardMenu).toBeVisible();
  const cardRect=(await listingCard.boundingBox())!;
  const menuRect=(await cardMenu.boundingBox())!;
  expect(menuRect.y-cardRect.y).toBeLessThan(24);
  expect(cardRect.x+cardRect.width-menuRect.x-menuRect.width).toBeLessThan(24);
  const cardVisibility=cardsPage.getByRole("dialog",{name:"Trip visibility"});
  await cardSwitch.click();
  await expect(cardVisibility.getByLabel("Audience",{exact:true})).toHaveValue("private");
  await cardVisibility.getByRole("button",{name:"Cancel",exact:true}).click();
  await expect(cardSwitch).toBeFocused();
  expect((await guest.request.get(base+"/public/trips/"+receipt.targetId)).status()).toBe(200);
  await cardSwitch.click();
  await cardVisibility.getByRole("button",{name:"Save visibility",exact:true}).click();
  await expect(cardVisibility).toHaveCount(0);
  await expect(cardSwitch).not.toBeChecked();
  await expect(cardSwitch).toBeFocused();
  expect((await guest.request.get(base+"/public/trips/"+receipt.targetId)).status()).toBe(404);
  await cardSwitch.click();
  await expect(cardVisibility.getByLabel("Audience",{exact:true})).toHaveValue("public");
  await cardVisibility.getByRole("button",{name:"Save visibility",exact:true}).click();
  await expect(cardSwitch).toBeChecked();
  await cardsPage.close();
  await page.reload();
  await page.getByRole("tab",{name:"Share"}).click();

  await changeAudience("link");
  await expect(publicLink).toHaveCount(0);
  const publicApi=base+"/public/trips/"+receipt.targetId;
  expect((await guest.request.get(publicApi)).status()).toBe(404);
  await guestPage.reload();
  await expect(guestPage.getByText("This trip is unavailable.",{exact:true})).toBeVisible();
  const url=await restrictedQr();
  await guestPage.goto(url);
  await expect(guestPage.getByRole("heading",{name:title,exact:true})).toBeVisible();
  await page.getByRole("button",{name:"Revoke link"}).click();
  await page.getByRole("dialog",{name:"Revoke Trip viewer link?"}).getByRole("button",{name:"Revoke link",exact:true}).click();
  await expect(page.getByText("Previous links and QR codes are disabled.")).toBeVisible();
  const checked=await command(guest.request,"post","/links/exchange",{targetId:receipt.targetId,token:new URL(url).hash.slice(1)});
  expect(checked.status()).toBe(404);
  const freshQr=await restrictedQr();
  expect(freshQr!==url).toBe(true);
  await changeAudience("invited");
  await expect(page.getByRole("button",{name:"Invite by email"})).toBeVisible();
  for(const generic of [publicLink,getLink,copyLink,downloadQr,restrictedLink])await expect(generic).toHaveCount(0);
  expect(namedInvitationPosts).toBe(0);
  expect((await guest.request.get(publicApi)).status()).toBe(404);
  const revoked=await command(guest.request,"post","/links/exchange",{targetId:receipt.targetId,token:new URL(freshQr).hash.slice(1)});
  expect(revoked.status()).toBe(404);
  const afterNarrowing=await (await session("guest")).newPage();
  await afterNarrowing.goto(freshQr);
  await expect(afterNarrowing.getByText(/access unavailable/i)).toBeVisible();
  await expect(afterNarrowing.getByRole("heading",{name:title,exact:true})).toHaveCount(0);

  await page.getByRole("tab",{name:"Trip"}).click();
  await page.getByRole("button",{name:"Save itinerary as a new Guide"}).click();
  await expect(page).toHaveURL(new RegExp("/recommendations/guides/[0-9a-f-]+$"));
  await expect(page.getByRole("heading",{name:"Bali sunrise with friends",exact:true})).toBeVisible();
  await expect(page.getByRole("button",{name:"Edit departure"})).toHaveCount(0);

  const guideId=new URL(page.url()).pathname.split("/").pop();

  await page.goto("/recommendations/guides/trips?new=1");
  await page.getByLabel("Trip title").fill("Return to Bali");
  await page.getByLabel("Start from one of my Guides").check();
  const picker=page.getByLabel("Choose a Guide");
  await expect(picker.locator("option").filter({hasText:"Bali sunrise with friends"})).toHaveCount(1);

  await picker.selectOption({label:"Bali sunrise with friends"});
  await page.getByRole("button",{name:"Create trip",exact:true}).click();
  await expect(page.getByRole("heading",{name:"Return to Bali",exact:true})).toBeVisible();
  const tripId=new URL(page.url()).pathname.split("/").pop();
  const copiedPlan=await (await owner.request.get(base+"/trips/"+tripId+"/plan")).json();
  expect(copiedPlan.sourceGuideId).toBe(guideId);
  expect(copiedPlan.itineraryId).not.toBe(guideId);
  await page.getByRole("tab",{name:"Plan"}).click();
  await page.getByRole("button",{name:"Day options",exact:true}).click();
  await page.getByRole("button",{name:"Edit day",exact:true}).click();
  await page.getByLabel("Day title").fill("A new stop");
  await page.getByRole("button",{name:"Save day",exact:true}).click();
  await expect(page.getByRole("heading",{name:"A new stop"})).toBeVisible();
  const addToFirstDay=page.getByRole("button",{name:"Add to Day 1",exact:true});
  const firstDayPicker=page.getByRole("dialog",{name:"Add to Day 1",exact:true});
  await addToFirstDay.click();
  await firstDayPicker.getByLabel("Place name or note").fill("Bring water");
  await firstDayPicker.getByRole("button",{name:"Add itinerary entry"}).click();
  await expect(firstDayPicker).toHaveCount(0);
  await expect(page.getByText("Bring water",{exact:true})).toBeVisible();
  await page.reload();
  await page.getByRole("tab",{name:"Plan"}).click();
  await expect(page.getByText("Bring water",{exact:true})).toBeVisible();
  await addToFirstDay.click();
  await page.route("https://places.googleapis.com/v1/places:searchText",route=>route.fulfill({json:{
    places:[{id:"uat_zero_coordinate",displayName:{text:"Bali mapped stop"},formattedAddress:"Test address",
      location:{latitude:0,longitude:115},types:["point_of_interest"]}],
  }}));
  await firstDayPicker.getByRole("searchbox",{name:"Find a mapped place"}).fill("Bali mapped stop");
  await firstDayPicker.getByRole("button",{name:"Add mapped place"}).click();
  await expect(page.getByRole("region",{name:"Plan",exact:true}).getByText("Bali mapped stop",{exact:true})).toBeVisible();
  const mapped=(await (await owner.request.get(base+"/trips/"+tripId+"/plan")).json()).sections[0].blocks.items
    .find((item:{kind:string})=>item.kind==="place");
  expect(mapped.place.geometry.location).toEqual({lat:0,lng:115});
  const mapLink=new URL(page.url());
  mapLink.search="?tab=map";
  await page.goto(mapLink.toString());
  await expect(page.getByRole("tab",{name:"Map"})).toHaveAttribute("aria-selected","true");
  const showStops=page.getByRole("button",{name:"Show stop list",exact:true});
  const mappedStops=page.getByRole("list",{name:"Mapped Trip stops"});
  await expect(showStops.or(mappedStops)).toBeVisible();
  if(await showStops.isVisible()){
    const zoomIn=page.getByRole("button",{name:"Zoom in",exact:true});
    const zoomOut=page.getByRole("button",{name:"Zoom out",exact:true});
    const fit=page.getByRole("button",{name:"Fit stops",exact:true});
    await expect(zoomIn).toBeEnabled();
    await zoomIn.click();
    await zoomOut.click();
    await fit.click();
    await showStops.click();
  }
  await mappedStops.getByRole("button",{name:/Bali mapped stop/}).click();
  await page.getByRole("button",{name:"View in Plan"}).click();
  await expect(page.getByRole("tab",{name:"Plan"})).toHaveAttribute("aria-selected","true");
  await expect(page.getByRole("region",{name:"Plan",exact:true}).getByText("Bali mapped stop",{exact:true})).toBeVisible();
  await page.getByRole("tab",{name:"Map"}).click();
  await expect(page.getByRole("region",{name:"Selected map stop"}).getByText("Bali mapped stop",{exact:true})).toBeVisible();
  await page.getByRole("tab",{name:"Plan"}).click();
  await addToFirstDay.click();
  await firstDayPicker.getByLabel("Search in").selectOption("saved");
  await firstDayPicker.getByRole("searchbox",{name:"Find items to add"}).fill("Trip reading");
  await firstDayPicker.getByRole("button",{name:"Search",exact:true}).click();
  await expect(firstDayPicker.getByText("Private Trip reading",{exact:false})).toBeVisible();
  await firstDayPicker.getByRole("button",{name:"Add to day",exact:true}).click();
  await expect(page.getByText("Private Trip reading",{exact:true})).toBeVisible();
  await page.reload();
  await page.getByRole("tab",{name:"Plan"}).click();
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
  await page.getByLabel("Start date").fill("2035-03-10");
  await page.getByLabel("Time zone",{exact:true}).selectOption("Asia/Makassar");
  await expect(page.getByText("End date follows the itinerary: 2035-05-08")).toBeVisible();
  await expect(page.getByLabel("End date")).toHaveValue("");
  await page.getByRole("button",{name:"Create trip",exact:true}).click();
  await page.getByRole("tab",{name:"Plan"}).click();
  const sixtyTripId=new URL(page.url()).pathname.split("/").pop();
  const persistedSchedule=await owner.request.get(base+"/trips/"+sixtyTripId+"/plan");
  expect(persistedSchedule.ok()).toBe(true);
  expect(await persistedSchedule.json()).toMatchObject({startDate:"2035-03-10",endDate:"2035-05-08",timeZone:"Asia/Makassar"});
  await expect(page.getByRole("status").filter({hasText:"Showing 15 of 60 days"})).toBeVisible();
  for(const count of [30,45]){
    await page.getByRole("button",{name:"Load more days"}).click();
    await expect(page.getByRole("status").filter({hasText:"Showing "+count+" of 60 days"})).toBeVisible();
  }
  await page.getByRole("button",{name:"Load more days"}).click();
  await expect(page.getByRole("heading",{name:"Day 60",exact:true})).toBeVisible();
  await page.reload();
  await page.getByRole("tab",{name:"Plan"}).click();
  await expect(page.getByRole("status").filter({hasText:"Showing 15 of 60 days"})).toBeVisible();
  await page.getByRole("tab",{name:"Trip"}).click();
  const exportResult=page.waitForResponse(response=>new URL(response.url()).pathname===base+"/copies"
    &&response.request().method()==="POST",{timeout:20000});
  await page.getByRole("button",{name:"Save itinerary as a new Guide"}).click();
  const exportedResponse=await exportResult;
  expect(exportedResponse.ok(),await exportedResponse.text()).toBe(true);
  await expect(page).toHaveURL(new RegExp("/recommendations/guides/[0-9a-f-]+$"));
  await expect(page.getByRole("heading",{name:"Sixty-day Trip",exact:true})).toBeVisible();
  const exportedId=new URL(page.url()).pathname.split("/").pop();
  const exported=await (await owner.request.get(base+"/collections/"+exportedId+"/guide/plan")).json();
  expect(exported.plan.sectionCount).toBe(60);
});


test("[T09] scope invited Trip editing and preserve separate lesson attendance", async ({ accounts, mail, session }) => {
  test.setTimeout(120_000);
  const lessonTargetId = accounts.lessonTargetId;
  expect(lessonTargetId, "Published hosted lesson fixture").toBeTruthy();

  const owner = await session("owner");
  const friend = await session("other");
  const ownerPage = await owner.newPage();
  const friendPage = await friend.newPage();
  const tripsPath = "/recommendations/guides/trips";

  async function createTrip(title: string, date: string) {
    await ownerPage.goto(tripsPath+"?new=1");
    await ownerPage.getByLabel("Trip title").fill(title);
    await ownerPage.getByLabel("Start date").fill(date);
    await ownerPage.getByLabel("End date").fill(date);
    await ownerPage.getByLabel("Time zone").selectOption("Asia/Makassar");
    await ownerPage.getByRole("button", { name: "Create trip", exact: true }).click();
    await expect(ownerPage.getByRole("heading", { name: title, exact: true })).toBeVisible();
    return ownerPage.url();
  }

  const february = await createTrip("February Bali departure", "2035-02-10");
  const january = await createTrip("January Bali departure", "2035-01-10");
  await ownerPage.getByRole("button",{name:"Edit trip summary"}).click();
  await ownerPage.getByLabel("Overview summary").fill("A relaxed coastal trip with shared planning.");
  await ownerPage.getByLabel("Related post HTTPS URL").fill("https://example.invalid/coast-notes");
  await ownerPage.getByRole("button",{name:"Save Trip details"}).click();
  await expect(ownerPage.getByRole("dialog",{name:"Edit Trip details"})).toHaveCount(0);
  await ownerPage.getByRole("button",{name:"Edit what to expect"}).click();
  await ownerPage.getByLabel("What’s included",{exact:true}).fill("Local guide\nGround transport");
  await ownerPage.getByLabel("What’s excluded",{exact:true}).fill("International flights");
  await ownerPage.getByLabel("Optional activities",{exact:true}).fill("Surf lesson");
  await ownerPage.getByRole("button",{name:"Save expectations"}).click();
  await expect(ownerPage.getByRole("dialog",{name:"Edit what to expect"})).toHaveCount(0);
  await ownerPage.getByRole("button",{name:"Edit meeting details"}).click();
  await ownerPage.getByLabel("General area").fill("Central Bali");
  await ownerPage.getByLabel("Exact details audience").selectOption("confirmed");
  await ownerPage.getByLabel("Meeting place name").fill("North gate");
  await ownerPage.getByLabel("Latitude").fill("-8.65");
  await ownerPage.getByLabel("Longitude").fill("115.2");
  await ownerPage.getByLabel("Instructions").fill("Use the staff entrance. Code 8132.");
  const januaryId=new URL(january).pathname.split("/").pop();
  const savedOverview=ownerPage.waitForResponse(response=>new URL(response.url()).pathname===base+"/trips/"+januaryId&&response.request().method()==="PATCH");
  await ownerPage.getByRole("button",{name:"Save meeting details"}).click();
  expect((await savedOverview).ok()).toBe(true);
  await expect(ownerPage.getByRole("dialog",{name:"Edit meeting details"})).toHaveCount(0);
  await ownerPage.reload();
  await expect(ownerPage.getByRole("region",{name:"Trip summary"})).toContainText("A relaxed coastal trip with shared planning.");
  const januaryPlanAfterReload=await (await owner.request.get(base+"/trips/"+januaryId+"/plan")).json();
  const ownerOverviewAfterReload=await (await owner.request.get(base+"/trips/targets/"+januaryPlanAfterReload.targetId)).json();
  expect(ownerOverviewAfterReload.overview).toMatchObject({included:["Local guide","Ground transport"],excluded:["International flights"],optional:["Surf lesson"]});
  expect(ownerOverviewAfterReload.meeting).toMatchObject({generalArea:"Central Bali",detailAudience:"confirmed",placeName:"North gate",
    latitude:-8.65,longitude:115.2,instructions:"Use the staff entrance. Code 8132."});
  await ownerPage.getByRole("tab",{name:"Plan"}).click();
  await ownerPage.getByRole("button",{name:"Add day",exact:true}).click();
  const dayOne=ownerPage.getByRole("listitem").filter({has:ownerPage.getByRole("heading",{name:"Day 1",exact:true})});
  await dayOne.getByRole("button",{name:"Add to Day 1",exact:true}).click();
  const addToDayOne=ownerPage.getByRole("dialog",{name:"Add to Day 1",exact:true});
  await addToDayOne.getByLabel("Search in").selectOption("experiences");
  await addToDayOne.getByLabel("Find items to add").fill("Sunrise surf lesson");
  await addToDayOne.getByRole("button",{name:"Search",exact:true}).click();
  const lessonChoice=addToDayOne.getByRole("listitem").filter({hasText:"2035-01-10"});
  await lessonChoice.getByRole("button",{name:"Add to day"}).click();
  await expect(dayOne.getByText("Sunrise surf lesson",{exact:true})).toBeVisible();
  const schedulePath=base+"/trips/"+januaryId+"/plan";
  const beforeCancelResponse=await owner.request.get(schedulePath);
  expect(beforeCancelResponse.ok()).toBe(true);
  const {startDate,endDate,tripRevision,collectionRevision}=await beforeCancelResponse.json();
  await dayOne.getByRole("button",{name:"Day options",exact:true}).click();
  const changeDayOne=dayOne.getByRole("button",{name:"Change Day 1 date"});
  await changeDayOne.click();
  const dateDialog=ownerPage.getByRole("dialog",{name:"Change Day 1 date"});
  await expect(dateDialog.getByLabel("Day 1 date")).toBeFocused();
  await expect(dateDialog.getByText("Day 1: 2035-01-10 → 2035-01-10")).toBeVisible();
  await expect(dateDialog.getByText("Day 2: 2035-01-11 → 2035-01-11")).toBeVisible();
  let cancelWrites=0;
  const countScheduleWrites=(request:Request)=>{
    if(request.method()==="PATCH"&&new URL(request.url()).pathname===base+"/trips/"+januaryId)cancelWrites++;
  };
  ownerPage.on("request",countScheduleWrites);
  await dateDialog.getByLabel("Day 1 date").fill("2035-01-12");
  await expect(dateDialog.getByText("Day 1: 2035-01-10 → 2035-01-12")).toBeVisible();
  await dateDialog.getByRole("button",{name:"Cancel"}).click();
  await expect(ownerPage.getByRole("dialog",{name:"Change Day 1 date"})).toHaveCount(0);
  await expect(changeDayOne).toBeFocused();
  const afterCancelResponse=await owner.request.get(schedulePath);
  expect(afterCancelResponse.ok()).toBe(true);
  expect(await afterCancelResponse.json()).toMatchObject({startDate,endDate,tripRevision,collectionRevision});
  ownerPage.off("request",countScheduleWrites);
  expect(cancelWrites).toBe(0);
  await changeDayOne.click();
  await expect(dateDialog.getByLabel("Day 1 date")).toBeFocused();
  await expect(dateDialog.getByLabel("Day 1 date")).toHaveValue("2035-01-10");
  await dateDialog.getByLabel("Day 1 date").fill("2035-01-12");
  await dateDialog.getByRole("button",{name:"Save new Day 1 date"}).click();
  await expect(ownerPage.getByRole("dialog",{name:"Change Day 1 date"})).toHaveCount(0);
  await expect(dayOne.getByRole("button",{name:"Change Day 1 date"})).toHaveCount(0);
  await expect(dayOne.getByText("Fixed hosted session falls outside the Trip dates. Its event time and attendance stay unchanged.",{exact:true})).toBeVisible();
  expect(accounts.secondLessonTargetId,"A second eligible hosted date for the replacement journey").toBeTruthy();
  await dayOne.getByRole("button",{name:"Choose replacement"}).click();
  const replacementPicker=ownerPage.getByRole("dialog",{name:"Choose replacement session"});
  await replacementPicker.getByLabel("Find items to add").fill("Dawn paddle session");
  await replacementPicker.getByRole("button",{name:"Search",exact:true}).click();
  const secondLessonChoice=replacementPicker.getByRole("listitem").filter({hasText:"Dawn paddle session"});
  ownerPage.once("dialog",dialog=>dialog.accept());
  const replacementSaved=ownerPage.waitForResponse(response=>new URL(response.url()).pathname.startsWith(base+"/trips/"+januaryId+"/days/")&&new URL(response.url()).pathname.endsWith("/recommendations/replace")&&response.request().method()==="POST");
  await secondLessonChoice.getByRole("button",{name:"Replace hosted session"}).click();
  expect((await replacementSaved).ok()).toBe(true);
  await expect(dayOne.getByText("Dawn paddle session",{exact:true})).toBeVisible();
  ownerPage.once("dialog",dialog=>dialog.accept());
  const ideaSaved=ownerPage.waitForResponse(response=>new URL(response.url()).pathname.startsWith(base+"/trips/"+januaryId+"/days/")&&new URL(response.url()).pathname.endsWith("/blocks")&&response.request().method()==="PUT");
  await dayOne.getByRole("button",{name:"Keep as idea"}).click();
  expect((await ideaSaved).ok()).toBe(true);
  await expect(dayOne.getByText("Idea: Dawn paddle session",{exact:true})).toBeVisible();
  const shiftedPlan=await (await owner.request.get(base+"/trips/"+januaryId+"/plan")).json();
  expect(shiftedPlan).toMatchObject({startDate:"2035-01-12",endDate:"2035-01-13",sectionCount:2});
  await ownerPage.getByRole("tab",{name:"Trip"}).click();
  await ownerPage.getByRole("button", { name: "Edit departure" }).last().click();
  await ownerPage.getByLabel("Departure time (optional)").fill("06:00");
  await ownerPage.getByRole("button", { name: "Save schedule" }).click();
  await ownerPage.getByRole("button",{name:"Apply departure change"}).click();
  await ownerPage.getByRole("tab", { name: "Manage" }).click();
  await expect(ownerPage.locator("time").first()).toHaveAttribute("datetime", /^2035-01-11T22:00:00/);

  await ownerPage.getByRole("tab", { name: "Share" }).click();
  await ownerPage.getByRole("button",{name:"Publish Trip",exact:true}).click();
  const tripVisibility=ownerPage.getByRole("dialog",{name:"Trip visibility"});
  await tripVisibility.getByLabel("Audience", { exact: true }).selectOption("invited");
  await tripVisibility.getByRole("button", { name: "Save visibility" }).click();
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
  await day.getByRole("button",{name:"Day options",exact:true}).click();
  await day.getByRole("button", { name: "Edit day", exact: true }).click();
  const editInvitedDay=friendPage.getByRole("dialog",{name:"Edit day",exact:true});
  await editInvitedDay.getByLabel("Day title").fill("January reef walk");
  await editInvitedDay.getByLabel("Day notes").fill("Meet at the jetty");
  await editInvitedDay.getByRole("button", { name: "Save day", exact: true }).click();
  await expect(friendPage).toHaveURL(january);
  await expect(friendPage.getByRole("heading", { name: "January reef walk" })).toBeVisible();

  await friendPage.goto(february);
  await expect(friendPage.getByRole("alert")).toHaveText("Couldn’t load or save this trip. Check access and try again.");
  await expect(friendPage.getByRole("button", { name: "Edit day", exact: true })).toHaveCount(0);
  const februaryPage = await owner.newPage();
  await februaryPage.goto(february);
  await februaryPage.getByRole("tab", { name: "Plan" }).click();
  await expect(februaryPage.getByRole("heading", { name: "Day 1", exact: true })).toBeVisible();
  await februaryPage.getByRole("tab", { name: "Manage" }).click();
  await expect(februaryPage.getByRole("region", { name: "Trip management" })).toBeVisible();

  await ownerPage.reload();
  await ownerPage.getByRole("tab", { name: "Plan" }).click();
  await expect(ownerPage.getByRole("heading", { name: "January reef walk" })).toBeVisible();
  await expect(ownerPage.getByText("Meet at the jetty", { exact: true })).toBeVisible();
  await ownerPage.getByRole("tab", { name: "Guests" }).click();
  await expect(ownerPage.getByRole("tab", { name: "Guests" })).toHaveAttribute("aria-selected", "true");
  await ownerPage.getByRole("tab", { name: "Share" }).click();
  await ownerPage.getByRole("button", { name: "Manage invitations" }).click();
  await expect(ownerPage.getByText(/editor · accepted/)).toBeVisible();
  await ownerPage.getByRole("tab", { name: "Manage" }).click();
  await ownerPage.getByRole("button", { name: "Manage editor invitations" }).click();
  const team = ownerPage.getByRole("group", { name: "Editor access" });
  await expect(team.getByText(/editor · accepted/)).toBeVisible();
  await expect(team.getByLabel("Invitation role")).toHaveCount(0);
  await expect(ownerPage.getByRole("button", { name: "Cancel trip" })).toBeVisible();
  await ownerPage.getByRole("tab", { name: "Guests" }).click();
  const roster = ownerPage.getByRole("region", { name: "Participant roster" });
  await expect(roster.getByText("No participants yet.")).toBeVisible();
  const inviteGuest=roster.getByRole("button",{name:"Invite guest",exact:true});
  await inviteGuest.click();
  const guestInvite=ownerPage.getByRole("dialog",{name:"Invite guest",exact:true});
  await expect(guestInvite.getByLabel("Invite by email")).toBeFocused();
  expect(await guestInvite.evaluate(dialog=>getComputedStyle(dialog).backgroundColor)).not.toMatch(/^(transparent|rgba\(0, 0, 0, 0\))$/);
  await guestInvite.getByLabel("Invite by email").fill("discard@example.invalid");
  const escapeWrites:string[]=[];
  const recordEscape=(req:import("@playwright/test").Request)=>{
    if(req.method()==="POST"&&new URL(req.url()).pathname.endsWith("/invitations"))escapeWrites.push(req.method());
  };
  ownerPage.on("request",recordEscape);
  await ownerPage.keyboard.press("Escape");
  await expect(guestInvite).toHaveCount(0);
  await expect(inviteGuest).toBeFocused();
  ownerPage.off("request",recordEscape);
  expect(escapeWrites).toEqual([]);

  await ownerPage.getByRole("tab", { name: "Share" }).click();
  await ownerPage.getByRole("tab", { name: "Plan" }).click();
  await ownerPage.getByRole("button",{name:"Add to Day 1",exact:true}).click();
  await ownerPage.route("https://places.googleapis.com/v1/places:searchText", route => route.fulfill({ json: {
    places: [{ id: "uat_public_trip_place", displayName: { text: "Public reef lookout" }, formattedAddress: "Test address",
      location: { latitude: -8.65, longitude: 115.2 }, types: ["point_of_interest"] }],
  } }));
  await addToDayOne.getByRole("searchbox", { name: "Find a mapped place" }).fill("Public reef lookout");
  await addToDayOne.getByRole("button", { name: "Add mapped place" }).click();
  await expect(ownerPage.getByText("Public reef lookout", { exact: true })).toBeVisible();

  await ownerPage.getByRole("tab", { name: "Share" }).click();
  await ownerPage.getByRole("button",{name:"Change visibility",exact:true}).click();
  await tripVisibility.getByLabel("Audience", { exact: true }).selectOption("public");
  await tripVisibility.getByRole("button", { name: "Save visibility" }).click();
  const tripLink = ownerPage.getByRole("link", { name: "Open public Trip" });
  await expect(tripLink).toBeVisible();
  const publicTripPath = await tripLink.getAttribute("href");
  await ownerPage.getByRole("tab", { name: "Trip", exact: true }).click();
  await ownerPage.getByRole("button", { name: "Edit participation" }).click();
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
  await expect(friendPage.getByRole("link", { name: "Hosted by @" + accounts.owner.handle })).toHaveAttribute(
    "href", "/" + accounts.owner.handle);
  const publicCover = friendPage.getByRole("banner", { name: "Trip cover" });
  await friendPage.getByRole("button",{name:"Details",exact:true}).click();
  await expect(friendPage.getByRole("region",{name:"Trip summary"})).toContainText("A relaxed coastal trip with shared planning.");
  await expect(friendPage.getByRole("region",{name:"Meeting details"})).toContainText("Central Bali");
  await expect(friendPage.getByText("Use the staff entrance. Code 8132.",{exact:true})).toHaveCount(0);
  await friendPage.getByRole("button",{name:"Journey",exact:true}).click();
  const tripDays = friendPage.getByRole("navigation", {name:"Trip itinerary days"});
  await tripDays.getByRole("button", { name: /Jan 12/ }).click();
  await expect(friendPage.getByRole("heading", {name:"January reef walk"})).toBeVisible();
  await expect(friendPage).toHaveURL(/day=/);
  await friendPage.getByRole("button", { name: "Overview", exact: true }).click();
  await expect(friendPage).not.toHaveURL(/day=/);
  const publicPlaceCard = friendPage.getByRole("button", { name: "View details for Public reef lookout" });
  await expect(publicPlaceCard).toBeVisible();
  await publicPlaceCard.getByText("Public reef lookout", { exact: true }).click();
  await expect(friendPage.getByRole("dialog", { name: "Public reef lookout" })).toBeVisible();
  await friendPage.getByRole("dialog").getByRole("button").first().click();
  await expect(friendPage.getByRole("button", { name: "View details for Public reef lookout" })).toBeFocused();
  const mapLauncher = friendPage.getByRole("button", { name: "Open trip map" });
  await mapLauncher.click();
  await expect(friendPage.getByRole("dialog", { name: "Trip map" })).toBeVisible();
  await friendPage.keyboard.press("Escape");
  await expect(friendPage.getByRole("dialog", { name: "Trip map" })).toHaveCount(0);
  await expect(mapLauncher).toBeFocused();
  await mapLauncher.click();
  const tripMap = friendPage.getByRole("dialog", { name: "Trip map" });
  const mappedDetails = tripMap.getByRole("button", { name: "View details", exact: true });
  await mappedDetails.scrollIntoViewIfNeeded();
  await mappedDetails.click();
  await expect(friendPage.getByRole("dialog", { name: "Public reef lookout" })).toBeVisible();
  await friendPage.keyboard.press("Escape");
  await expect(friendPage.getByRole("dialog", { name: "Public reef lookout" })).toHaveCount(0);
  await expect(tripMap).toBeVisible();
  await expect(mappedDetails).toBeFocused();
  await friendPage.keyboard.press("Escape");
  await expect(tripMap).toHaveCount(0);
  await expect(mapLauncher).toBeFocused();
  for (const page of [friendPage, lessonPage]) {
    const participation = page.getByRole("region", { name: "Participation" });
    await participation.getByRole("button", { name: "Join", exact: true }).click();
    await participation.getByRole("button", { name: "Confirm join" }).click();
    await expect(participation.getByRole("status")).toHaveText("You’re going.");
  }

  await ownerPage.reload();
  await ownerPage.getByRole("tab", { name: "Guests" }).click();
  await expect(roster.getByText("confirmed", { exact: true })).toBeVisible();
  const tripParticipation = friendPage.getByRole("region", { name: "Participation" });
  await expect(tripParticipation.locator("xpath=ancestor::header[@aria-label='Trip cover']")).toHaveCount(1);
  await ownerPage.getByRole("tab", { name: "Manage" }).click();
  await ownerPage.getByRole("button", { name: "Cancel trip" }).click();
  const cancelTripDialog=ownerPage.getByRole("dialog",{name:"Cancel Trip?",exact:true});
  await expect(cancelTripDialog.getByText("Everyone with a confirmed place or pending request will be notified.")).toBeVisible();
  await cancelTripDialog.getByRole("button",{name:"Keep trip",exact:true}).click();
  await expect(cancelTripDialog).toHaveCount(0);
  await expect(ownerPage.getByRole("button",{name:"Cancel trip",exact:true})).toBeFocused();
  await expect(ownerPage.getByRole("button", { name: "Cancel trip" })).toBeVisible();
  await friendPage.reload();
  await expect(tripParticipation.getByRole("status")).toHaveText("You’re going.");
  await ownerPage.getByRole("button", { name: "Cancel trip" }).click();
  const cancelled = ownerPage.waitForResponse(response => new URL(response.url()).pathname.includes("/trips/targets/")
    && new URL(response.url()).pathname.endsWith("/cancel") && response.request().method() === "POST");
  await cancelTripDialog.getByRole("button",{name:"Confirm cancellation",exact:true}).click();
  expect((await cancelled).ok()).toBe(true);
  await expect(ownerPage.getByRole("region", { name: "Trip management" }).getByRole("status")).toHaveText("This trip was cancelled.");
  await friendPage.bringToFront();
  const cancelledReader=friendPage.waitForResponse(response=>
    new URL(response.url()).pathname===base+"/public/trips/"+new URL(publicTripPath!,origin).pathname.split("/").pop());
  await friendPage.reload();
  const cancelledReadback=await cancelledReader;
  expect(cancelledReadback.status(),"Cancelled Trip public summary").toBe(200);
  expect(await cancelledReadback.json()).toMatchObject({cancelled:true});
  await expect(friendPage.getByText("This trip was cancelled.", { exact: true })).toBeVisible();
  await lessonPage.bringToFront();
  await lessonPage.reload();
  await expect(lessonPage.getByRole("region", { name: "Participation" }).getByRole("status")).toHaveText("You’re going.");

  // The independent lifecycle setup below needs its own read budget. All fixture identities share one IP.
  const budgetResponse=await owner.request.get(base+"/trips");
  expect(budgetResponse.ok()||budgetResponse.status()===429).toBe(true);
  const budgetHeaders=budgetResponse.headers();
  const remaining=Number(budgetHeaders["ratelimit"]?.match(/remaining=(\d+)/)?.[1]);
  if(budgetResponse.status()===429||remaining<12){
    const reset=Number(budgetHeaders["retry-after"]??budgetHeaders["ratelimit"]?.match(/reset=(\d+)/)?.[1]);
    expect(reset).toBeGreaterThanOrEqual(0);
    expect(reset).toBeLessThanOrEqual(60);
    await new Promise(resolve=>setTimeout(resolve,(reset+1)*1000));
  }
  await ownerPage.goto(tripsPath+"?new=1");
  await ownerPage.getByLabel("Trip title").fill("Trip ended early");
  await ownerPage.getByLabel("Start date").fill("2020-01-10");
  await ownerPage.getByLabel("End date").fill("2020-01-11");
  await ownerPage.getByLabel("Time zone").selectOption("Asia/Makassar");
  await ownerPage.getByRole("button", { name: "Create trip", exact: true }).click();
  await expect(ownerPage.getByRole("heading", { name: "Trip ended early", exact: true })).toBeVisible();
  await ownerPage.getByRole("button", { name: "Edit departure" }).last().click();
  await ownerPage.getByLabel("Departure time (optional)").fill("06:00");
  const endingTripId=new URL(ownerPage.url()).pathname.split("/").at(-1);
  const endingSchedule=ownerPage.waitForResponse(response=>new URL(response.url()).pathname===base+"/trips/"+endingTripId
    &&response.request().method()==="PATCH");
  await ownerPage.getByRole("button", { name: "Save schedule" }).click();
  await ownerPage.getByRole("button",{name:"Apply departure change"}).click();
  const endingScheduleResponse=await endingSchedule;
  expect(endingScheduleResponse.ok(),await endingScheduleResponse.text()).toBe(true);
  expect(endingScheduleResponse.request().postDataJSON()).toMatchObject({schedule:{
    departure:{date:"2020-01-10",time:"06:00",zone:"Asia/Makassar"},
  }});
  const endedPlan=await owner.request.get(base+"/trips/"+endingTripId+"/plan");
  expect(endedPlan.ok(),await endedPlan.text()).toBe(true);
  expect((await endedPlan.json()).startsAt).toMatch(/^2020-01-09T22:00:00/);
  await expect(ownerPage.locator("time").first()).toHaveAttribute("datetime",/^2020-01-09T22:00:00/);
  await ownerPage.getByRole("tab", { name: "Manage" }).click();
  await expect(ownerPage.getByRole("button", { name: "End Trip early" })).toBeVisible();
  await ownerPage.getByRole("button", { name: "End Trip early" }).click();
  const endEarlyDialog=ownerPage.getByRole("dialog",{name:"End Trip early?",exact:true});
  await expect(endEarlyDialog.getByText(/confirmed places and history will stay intact/)).toBeVisible();
  await endEarlyDialog.getByRole("button", { name: "Keep Trip open" }).click();
  await expect(ownerPage.getByRole("button", { name: "End Trip early" })).toBeVisible();
  await ownerPage.getByRole("button", { name: "End Trip early" }).click();
  const endedEarly = ownerPage.waitForResponse(response => new URL(response.url()).pathname.endsWith("/end-early")
    && response.request().method() === "POST");
  await endEarlyDialog.getByRole("button", { name: "Confirm End Trip early" }).click();
  expect((await endedEarly).ok()).toBe(true);
  await expect(ownerPage.getByText("This trip ended early. Confirmed places and trip history are retained.", { exact: true })).toBeVisible();
});

test("[T09] archive and restore a Trip with confirmed guest history",async({accounts,mail,session})=>{
  const owner=await session("owner");
  const attendee=await session("other");
  const guest=await session("guest");
  const title="North coast private history fixture";
  const date="2035-04-06";
  const zone="Asia/Makassar";
  const created=await command(owner.request,"post","/trips",{title,source:{kind:"blank"}});
  expect(created.ok(),await created.text()).toBe(true);
  const trip:TripReceipt=await created.json();
  const tripPath="/trips/"+trip.tripId;
  const targetPath="/trips/targets/"+trip.targetId;
  const accessPath="/targets/"+trip.targetId+"/access";
  const ownerPath="/recommendations/guides/trips/"+trip.tripId;
  const readerPath="/"+accounts.owner.handle+"/guides/trips/"+trip.targetId;
  const publicSummaryPath=base+"/public/trips/"+trip.targetId;
  const scheduled=await command(owner.request,"patch",tripPath,{
    title,expectedTripRevision:trip.tripRevision,expectedCollectionRevision:trip.collectionRevision,
    schedule:{startDate:date,endDate:date,timeZone:zone,departure:{date,time:"06:00",zone}},
  });
  expect(scheduled.ok(),await scheduled.text()).toBe(true);
  async function summary(){
    const response=await owner.request.get(base+targetPath);
    expect(response.ok()).toBe(true);
    return response.json();
  }
  async function changeAudience(audience:"public"|"link"){
    const {accessRevision}=await summary();
    const response=await command(owner.request,"patch",accessPath,{expectedRevision:accessRevision,audience});
    expect(response.ok(),await response.text()).toBe(true);
  }
  await changeAudience("public");
  const {revision,accessRevision}=await summary();
  const enabled=await command(owner.request,"patch",targetPath+"/participation",{
    expectedRevision:revision,expectedAccessRevision:accessRevision,mode:"instant",capacity:3,
  });
  expect(enabled.ok(),await enabled.text()).toBe(true);
  const friendPage=await attendee.newPage();
  await friendPage.goto(readerPath);
  const participation=friendPage.getByRole("region",{name:"Participation"});
  await participation.getByRole("button",{name:"Join",exact:true}).click();
  await participation.getByRole("button",{name:"Confirm join",exact:true}).click();
  await expect(participation.getByRole("status")).toHaveText("You’re going.");
  const timeline="/timeline?target="+trip.targetId;
  await participation.getByRole("link",{name:"View in Timeline"}).click();
  await expect(friendPage).toHaveURL(timeline);
  await expect(friendPage.getByRole("heading",{name:title,exact:true})).toBeVisible();

  const invitation=await command(owner.request,"post","/targets/"+trip.targetId+"/invitations",{
    expectedRevision:(await summary()).accessRevision,email:"archive-pending@example.invalid",role:"participant",
  });
  expect(invitation.ok(),await invitation.text()).toBe(true);
  expect((await mail()).pending.map(invite=>invite.role)).toContain("participant");

  const page=await owner.newPage();
  const lifecycleWrites:string[]=[];
  page.on("request",request=>{
    if(new URL(request.url()).pathname===base+targetPath+"/lifecycle"&&request.method()==="POST"){
      lifecycleWrites.push(request.postDataJSON().action);
    }
  });
  await page.goto(ownerPath+"?tab=manage");
  const manage=page.getByRole("region",{name:"Trip management"});
  await manage.getByRole("button",{name:"Cancel trip",exact:true}).click();
  const cancelResponse=page.waitForResponse(response=>new URL(response.url()).pathname===base+targetPath+"/cancel"
    &&response.request().method()==="POST");
  await page.getByRole("dialog",{name:"Cancel Trip?",exact:true}).getByRole("button",{name:"Confirm cancellation",exact:true}).click();
  expect((await cancelResponse).ok()).toBe(true);
  await expect(manage.getByText("This trip was cancelled.",{exact:true})).toBeVisible();

  await page.getByRole("tab",{name:"Share",exact:true}).click();
  await page.getByRole("button",{name:/^(Publish Trip|Change visibility)$/}).click();
  const visibility=page.getByRole("dialog",{name:"Trip visibility"});
  await visibility.getByLabel("Audience",{exact:true}).selectOption("link");
  const linkAudience=page.waitForResponse(response=>new URL(response.url()).pathname===base+accessPath
    &&response.request().method()==="PATCH");
  await visibility.getByRole("button",{name:"Save visibility",exact:true}).click();
  expect((await linkAudience).status()).toBe(200);
  await page.getByRole("button",{name:"Get link",exact:true}).click();
  await page.getByRole("dialog",{name:"Create Trip viewer link?"}).getByRole("button",{name:"Create link",exact:true}).click();
  const priorLink=await page.getByRole("textbox",{name:"Restricted link"}).inputValue();
  const url=new URL(priorLink);
  expect(url.origin+url.pathname).toBe(origin+"/recommendations/access/"+trip.targetId);
  const proofRequest=()=>command(guest.request,"post","/links/exchange",{targetId:trip.targetId,token:url.hash.slice(1)});
  expect((await proofRequest()).status()).toBe(200);
  await page.getByRole("tab",{name:"Manage",exact:true}).click();

  const lifecycle=(action:"archive"|"restore")=>page.waitForResponse(response=>
    new URL(response.url()).pathname===base+targetPath+"/lifecycle"&&response.request().method()==="POST"
    &&response.request().postDataJSON().action===action);
  const archiveButton=manage.getByRole("button",{name:"Archive Trip",exact:true});
  const restoreButton=manage.getByRole("button",{name:"Restore Trip",exact:true});
  const archiveDialog=page.getByRole("dialog",{name:"Archive Trip"});
  await archiveButton.click();
  await archiveDialog.getByRole("button",{name:"Cancel",exact:true}).click();
  await expect(archiveDialog).toHaveCount(0);
  expect(lifecycleWrites).toEqual([]);
  await archiveButton.click();
  const archived=lifecycle("archive");
  await archiveDialog.getByRole("button",{name:"Confirm Archive Trip",exact:true}).click();
  expect((await archived).status()).toBe(200);
  await expect(restoreButton).toBeVisible();
  await page.reload();
  await expect(restoreButton).toBeVisible();
  expect(await summary()).toMatchObject({archived:true,cancelled:true,published:false,openForParticipation:false});
  expect((await guest.request.get(publicSummaryPath)).status()).toBe(404);
  expect((await guest.request.get(publicSummaryPath+"/plan")).status()).toBe(404);
  expect((await attendee.request.get(base+tripPath+"/plan")).status()).toBe(404);
  expect((await proofRequest()).status()).toBe(404);
  expect((await mail()).pending).toEqual([]);

  async function assertRedactedHistory(){
    const response=await attendee.request.get(base+"/viewer/timeline?targetId="+trip.targetId);
    expect(response.ok()).toBe(true);
    const {items}=await response.json();
    expect(items).toEqual([expect.objectContaining({targetId:trip.targetId,title:"Cancelled Trip",status:"cancelled",
      startsAt:null,endsAt:null,timeZone:null})]);
    await friendPage.reload();
    const entry=friendPage.getByRole("listitem").filter({has:friendPage.getByRole("heading",{name:"Cancelled Trip",exact:true})});
    await expect(entry).toContainText("Cancelled");
    await expect(entry).not.toContainText(title);
    await expect(entry.locator("time")).toHaveCount(0);
    await expect(entry.getByRole("button",{name:"Meeting details"})).toHaveCount(0);
  }
  await assertRedactedHistory();
  await restoreButton.click();
  const restored=lifecycle("restore");
  await page.getByRole("dialog",{name:"Restore Trip"}).getByRole("button",{name:"Confirm Restore Trip",exact:true}).click();
  expect((await restored).status()).toBe(200);
  await expect(archiveButton).toBeVisible();
  expect(lifecycleWrites).toEqual(["archive","restore"]);
  expect(await summary()).toMatchObject({archived:false,cancelled:true,audience:"private",published:false,openForParticipation:false});
  await assertRedactedHistory();
  expect((await guest.request.get(publicSummaryPath)).status()).toBe(404);
  expect((await attendee.request.get(base+tripPath+"/plan")).status()).toBe(404);

  await changeAudience("link");
  expect((await proofRequest()).status()).toBe(404);
  expect(await summary()).toMatchObject({openForParticipation:false});
  expect((await mail()).pending).toEqual([]);
  const revokedPage=await guest.newPage();
  await revokedPage.goto(priorLink);
  await expect(revokedPage.getByRole("alert")).toHaveText("Access unavailable. Check your account or request a new link.");
});

test("[T07] curate public Guide and Trip Top Picks across layouts",async({session,accounts},testInfo)=>{
  const organizer=await session("owner");
  const anonymous=await session("guest");
  const owner=await organizer.newPage();
  const visitor=await anonymous.newPage();
  const handle=accounts.owner.handle;
  const touch=testInfo.project.name.endsWith("-touch");

  async function write(method:"post"|"patch",path:string,data:unknown){
    const response=await command(organizer.request,method,path,data);
    expect(response.ok(),await response.text()).toBe(true);
    return response.json();
  }

  async function createTrip(title:string){
    return await write("post","/trips",{title,source:{kind:"blank"}}) as TripReceipt;
  }

  async function tripVisibility(targetId:string,audience:"private"|"public"){
    const response=await organizer.request.get(base+"/trips/targets/"+targetId);
    expect(response.ok()).toBe(true);
    await write("patch","/targets/"+targetId+"/access",{expectedRevision:(await response.json()).accessRevision,audience});
  }

  const coast=await createTrip("Coast Trip pick");
  const hills=await createTrip("Hills Trip pick");
  await createTrip("Private Trip fixture");
  await tripVisibility(coast.targetId,"public");
  await tripVisibility(hills.targetId,"public");

  const guideTitle="Piers of Ubud";
  const otherGuideTitle="Hills of Ubud";
  async function createPublicGuide(title:string){
    const guide=await write("post","/guides",{
      title,description:null,details:{guideType:"itinerary",multiCity:false,numberOfDays:1,
        estimatedBudget:null,budgetCurrency:null,budgetType:null,budgetTier:null,startDate:null,
        bestTimeToVisit:[],categories:[],tags:[],tipsNotes:null,place:{},locationEntityId:null},
      sections:[{title:"At the coast",description:null,blocks:{...guideEmptySectionBlocks,items:[
        {kind:"place",localId:"guide-top-stop",timeLabel:null,place:{
          localId:"guide-top-stop",placeId:"fixture-guide-top-stop",name:"Pier visit",formattedAddress:null,geometry:{location:{lat:-8.65,lng:115.2}},
          types:[],tips:null,photos:[],priceLevel:null,priceRange:null,customBudget:null,budgetAmount:null,budgetCurrency:null,source:"manual",verified:false,
        }},
      ]}}],
    });
    const plan=(await (await organizer.request.get(base+"/collections/"+guide.collectionId+"/guide/plan")).json()).plan;
    return await write("patch","/collections/"+guide.collectionId,{
      expectedRevision:plan.collectionRevision,visibility:"public",publicationState:"published",
    });
  }
  const published=await createPublicGuide(guideTitle);
  await createPublicGuide(otherGuideTitle);

  const profile=(await (await organizer.request.get(base+"/me")).json()).account;
  const settings=await organizer.request.patch(base+"/account",{
    headers:{Origin:origin,"Idempotency-Key":crypto.randomUUID(),"X-Expected-Profile":profile.id},
    data:{expectedRevision:profile.revision,tripProfile:{visible:true,pinnedOrder:null},
      categories:profile.categories.map((category:{category:string;isPublic:boolean})=>category.category==="guides"
        ?{...category,isPublic:true}:category)},
  });
  expect(settings.ok(),await settings.text()).toBe(true);

  await visitor.goto("/"+handle+"/guides");
  await expect(visitor.getByRole("list",{name:"Public Guides"}).getByRole("link",{name:new RegExp(guideTitle)})).toBeVisible();
  await expect(visitor.getByRole("region",{name:"Top Picks"})).toHaveCount(0);
  await expect(visitor.getByRole("textbox",{name:"Search guides, cities"})).toHaveCount(0);
  await expect(visitor.getByRole("button",{name:"Filters",exact:true})).toHaveCount(0);
  await expect(visitor.getByText("Travel Guides",{exact:true})).toHaveCount(0);

  const manager=owner.getByRole("dialog",{name:"Manage Top Picks"});
  const open=()=>owner.getByRole("button",{name:/Manage Top Picks/}).click();
  const save=async()=>{
    await manager.getByRole("button",{name:"Save Top Picks"}).click();
    await expect(manager).toHaveCount(0);
  };
  await owner.goto("/recommendations/guides");
  await open();
  await manager.getByRole("button",{name:"Pin "+guideTitle,exact:true}).click();
  await save();

  const publicHero=visitor.getByRole("region",{name:"Top Picks"});
  await visitor.reload();
  await expect(publicHero.getByRole("link",{name:new RegExp(guideTitle)}))
    .toHaveAttribute("href","/"+handle+"/guides/"+published.collection.slug);
  await expect(publicHero.getByRole("link").getByText("See details",{exact:true})).toBeVisible();
  await expect(publicHero.getByRole("button",{name:"Pause Top Picks"})).toHaveCount(0);
  await open();
  await manager.getByRole("button",{name:"Pin "+otherGuideTitle,exact:true}).click();
  await save();
  await visitor.reload();
  const otherGuidePick=publicHero.getByRole("button",{name:"Show "+otherGuideTitle,exact:true});
  await expect(otherGuidePick).toHaveAttribute("aria-pressed","true",{timeout:6500});
  await expect(publicHero.getByRole("link",{name:new RegExp(otherGuideTitle)})).toBeVisible();
  await expect(publicHero.getByRole("link",{name:new RegExp(guideTitle)})).toHaveCount(0);

  await visitor.goto("/"+handle+"/trips");
  const tripList=visitor.getByRole("list",{name:"Public Trips"});
  await expect(tripList.getByRole("link",{name:/Coast Trip pick/})).toBeVisible();
  await expect(tripList.getByRole("link",{name:/Hills Trip pick/})).toBeVisible();
  await expect(publicHero).toHaveCount(0);

  await owner.goto("/recommendations/guides/trips");
  await open();
  await expect(manager.getByRole("button",{name:"Pin Private Trip fixture",exact:true})).toBeDisabled();
  await manager.getByRole("button",{name:"Pin Coast Trip pick",exact:true}).click();
  await manager.getByRole("button",{name:"Close",exact:true}).click();
  await expect(manager).toHaveCount(0);
  expect((await (await organizer.request.get(base+"/trips")).json()).topPicks).toEqual([]);

  await open();
  await manager.getByRole("button",{name:"Pin Coast Trip pick",exact:true}).click();
  await manager.getByRole("button",{name:"Pin Hills Trip pick",exact:true}).click();
  await manager.getByRole("button",{name:"Move Hills Trip pick up",exact:true}).click();
  await save();
  await owner.reload();
  await open();
  const pinned=manager.getByRole("list",{name:/Pinned/});
  await expect(pinned.getByRole("listitem")).toHaveText([/Hills Trip pick/,/Coast Trip pick/]);
  await write("patch","/trips/top-picks",{previous:[hills.tripId,coast.tripId],ids:[coast.tripId,hills.tripId]});
  await manager.getByRole("button",{name:"Unpin Coast Trip pick",exact:true}).click();
  const stale=owner.waitForResponse(response=>new URL(response.url()).pathname===base+"/trips/top-picks"&&
    response.request().method()==="PATCH");
  await manager.getByRole("button",{name:"Save Top Picks"}).click();
  expect((await stale).status()).toBe(409);
  await expect(owner.getByText("Top Picks changed. Reopen Manage Top Picks to see the latest order.",{exact:true})).toBeVisible();
  await expect(manager).toHaveCount(0);
  await open();
  await expect(pinned.getByRole("listitem")).toHaveText([/Coast Trip pick/,/Hills Trip pick/]);
  await manager.getByRole("button",{name:"Move Hills Trip pick up",exact:true}).click();
  await save();

  await visitor.reload();
  await expect(publicHero.getByRole("heading",{level:3})).toHaveText("Hills Trip pick");
  const stack=publicHero.locator("[data-journey-picks-stack]");
  const front=stack.locator('[data-journey-pick][data-position="0"]');
  const next=stack.locator('[data-journey-pick][data-position="1"]');
  await expect(stack).toBeVisible();
  await expect.poll(async()=>{
    const lead=await front.boundingBox(), upcoming=await next.boundingBox();
    return Boolean(lead&&upcoming&&lead.height>400&&upcoming.x+upcoming.width>lead.x+lead.width);
  }).toBe(true);
  const showCoast=publicHero.getByRole("button",{name:"Show Coast Trip pick",exact:true});
  await expect(showCoast).toHaveAttribute("aria-pressed","true",{timeout:6500});
  const pause=publicHero.getByRole("button",{name:"Pause Top Picks",exact:true});
  if(touch)await pause.tap();else await pause.click();
  await expect(publicHero.getByRole("button",{name:"Play Top Picks",exact:true})).toBeVisible();
  const showHills=publicHero.getByRole("button",{name:"Show Hills Trip pick",exact:true});
  if(touch)await showHills.tap();else await showHills.click();
  await expect(showHills).toHaveAttribute("aria-pressed","true");
  await expect(tripList.getByRole("link",{name:/Coast Trip pick/})).toBeVisible();
  await expect(visitor.getByText("Private Trip fixture",{exact:true})).toHaveCount(0);
  if(touch)await showCoast.tap();else await showCoast.click();
  await expect(showCoast).toHaveAttribute("aria-pressed","true");
  const coastPick=publicHero.getByRole("link",{name:/Coast Trip pick/});
  if(touch)await coastPick.getByText("See details",{exact:true}).tap();else await coastPick.click();
  await expect(visitor.getByRole("heading",{level:1,name:"Coast Trip pick"})).toBeVisible();
  await visitor.goBack();
  await expect(coastPick).toBeFocused();
  await expect(showCoast).toHaveAttribute("aria-pressed","true");

  await visitor.emulateMedia({reducedMotion:"reduce"});
  await visitor.reload();
  await expect(showHills).toHaveAttribute("aria-pressed","true");
  await expect(pause).toHaveCount(0);
  await expect(publicHero.getByRole("button",{name:"Play Top Picks",exact:true})).toHaveCount(0);
  await tripVisibility(coast.targetId,"private");
  await visitor.reload();
  await expect(publicHero.getByRole("heading",{level:3})).toHaveText(["Hills Trip pick"]);
  await expect(tripList.getByRole("link",{name:/Coast Trip pick/})).toHaveCount(0);
  await visitor.goto("/"+handle+"/guides");
  await expect(publicHero.getByRole("link",{name:new RegExp(guideTitle)})).toBeVisible();
});
