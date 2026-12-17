import type {APIRequestContext,Page} from "@playwright/test";
import {base,command,test,expect,origin} from "./fixtures";
import {signIn} from "./google";

test("[X18] expand public opinions without duplicating authors or changing Saved",async({session})=>{
  const owner=await session("owner");
  const page=await owner.newPage();
  await page.goto("/explore");
  const book=page.getByRole("button",{name:"Explore reading fixture",exact:true});
  const readSaved=async()=>{
    const response=await owner.request.get(base+"/viewer/saved");
    expect(response.ok()).toBe(true);
    return (await response.json()).items;
  };
  const before=await readSaved();
  await page.getByRole("searchbox",{name:"Recommended by"}).fill("Maya Explorer");
  await page.getByRole("button",{name:/Maya Explorer · @/}).click();
  await book.click();
  const results=page.getByRole("region",{name:"Explore results"});
  await expect(results.getByText("Maya’s reading note")).toBeVisible();
  await expect(results.getByText("Alex’s reading note")).toBeHidden();
  await expect(results.getByText("6 recommenders",{exact:true})).toBeVisible();
  const toggle=results.getByRole("button",{name:"Also recommended by 5 others"});
  await toggle.focus();
  await page.keyboard.press("Enter");
  await expect(results.getByText("Alex’s reading note")).toBeVisible();
  const alex=results.getByRole("link",{name:"Alex Explorer",exact:true});
  await expect(alex).toHaveCount(1);
  const opinion=results.getByRole("listitem").filter({has:page.getByRole("link",{name:"Alex Explorer",exact:true})});
  await expect(opinion.getByRole("link",{name:/Explore reading list|second list/})).toHaveAttribute("href",/\/books\/(?:explore-reading-list|alex-second-list)$/);
  await results.getByRole("button",{name:"Show fewer recommendations"}).click();
  await expect(results.getByRole("button",{name:"Also recommended by 5 others"})).toBeFocused();
  await results.getByRole("button",{name:"Back to results"}).click();
  await expect(book).toBeFocused();
  await page.getByRole("button",{name:"Clear Maya Explorer"}).click();
  await book.click();
  await expect(results.getByText("6 recommenders",{exact:true})).toBeVisible();
  await expect(results.getByText("Alex’s reading note")).toBeVisible();
  expect(await readSaved()).toEqual(before);
});

test("[X19] preview up to four other recommenders and preserve keyboard focus",async({session})=>{
  const guest=await session("guest");
  const page=await guest.newPage();
  await page.goto("/explore");
  await page.getByRole("searchbox",{name:"Recommended by"}).fill("Maya Explorer");
  await page.getByRole("button",{name:/Maya Explorer · @/}).click();
  await page.getByRole("button",{name:"Explore reading fixture",exact:true}).click();

  const results=page.getByRole("region",{name:"Explore results"});
  const toggle=results.getByRole("button",{name:"Also recommended by 5 others",exact:true});
  await expect(toggle).toHaveAttribute("aria-expanded","false");
  const avatars=toggle.locator('[aria-hidden="true"] > span');
  await expect(avatars).toHaveCount(4);
  await expect(avatars.first()).toHaveText(/^[A-Z]$/);
  await expect(results.getByRole("listitem")).toHaveCount(1);

  await toggle.press("Enter");
  const expanded=results.getByRole("button",{name:"Show fewer recommendations"});
  await expect(expanded).toHaveAttribute("aria-expanded","true");
  await expect(expanded).toBeFocused();
  await expect(results.getByRole("listitem")).toHaveCount(6);

  await expanded.press("Enter");
  await expect(toggle).toBeFocused();
  await expect(results.getByRole("listitem")).toHaveCount(1);
});

test("[X26] retry map and detail independently without clearing results",async({session})=>{
  const owner=await session("owner");
  const page=await owner.newPage();
  await page.goto("/explore");
  const book=page.getByRole("button",{name:"Explore reading fixture",exact:true});
  await expect(book).toBeVisible();
  await page.route(url=>url.pathname===base+"/public/explore"&&url.searchParams.has("viewport"),
    route=>route.abort("connectionreset"),{times:1});
  await page.getByRole("button",{name:"Map view",exact:true}).click();
  const map=page.getByRole("region",{name:"Recommendation map"});
  await expect(map.getByRole("alert")).toContainText("Couldn’t load map markers.");
  await expect(book).toBeVisible();
  const retried=page.waitForResponse(response=>{
    const url=new URL(response.url());
    return url.pathname===base+"/public/explore"&&url.searchParams.has("viewport")&&response.ok();
  });
  await map.getByRole("button",{name:"Try again"}).click();
  await retried;
  await expect(map.getByRole("alert")).toHaveCount(0);
  await expect(book).toHaveCount(1);
  const isDetail=(url:URL)=>url.pathname.startsWith(base+"/public/explore/targets/");
  const disconnect=(route:import("@playwright/test").Route)=>route.abort("connectionreset");
  await page.route(isDetail,disconnect);
  await book.click();
  const results=page.getByRole("region",{name:"Explore results"});
  await expect(results.getByRole("alert")).toContainText("This recommendation is unavailable.");
  await page.unroute(isDetail,disconnect);
  await results.getByRole("button",{name:"Try again"}).click();
  await expect(results.getByRole("heading",{name:"Explore reading fixture",exact:true})).toBeVisible();
  await results.getByRole("button",{name:"Back to results"}).click();
  await expect(book).toHaveCount(1);
  await expect(book).toBeFocused();
});

test("[X25] widen an empty profile search only after the visitor asks",async({session})=>{
  const owner=await session("owner");
  const page=await owner.newPage();
  await page.goto("/explore");
  await page.getByRole("button",{name:"places",exact:true}).click();
  await page.getByRole("searchbox",{name:"Search recommendations"}).fill("Café");
  await page.getByRole("button",{name:"Search",exact:true}).click();
  const result=page.getByRole("button",{name:"Explorer Café",exact:true});
  await expect(result).toBeVisible();
  await page.getByRole("searchbox",{name:"Recommended by"}).fill("Alex Explorer");
  await page.getByRole("button",{name:/Alex Explorer · @/}).click();
  await page.getByRole("button",{name:"Map view",exact:true}).click();
  await page.getByRole("button",{name:"Search this area",exact:true}).click();
  await expect(result).toHaveCount(0);
  await expect(page.getByText("No recommendations match these filters.")).toBeVisible();
  await page.getByRole("button",{name:"Explore everyone here"}).click();
  await expect(result).toBeVisible();
  await expect(page.getByRole("searchbox",{name:"Search recommendations"})).toHaveValue("Café");
  await expect(page.getByRole("button",{name:"places",exact:true})).toHaveAttribute("aria-pressed","true");
  await expect(page.getByRole("button",{name:"Search worldwide"})).toBeVisible();
});

test("[X20] preview a recommender and return from their public list",async({session,accounts})=>{
  const guest=await session("guest");
  const page=await guest.newPage();
  await page.goto("/explore");
  await page.getByRole("button",{name:"books",exact:true}).click();
  const result=page.getByRole("button",{name:"Explore reading fixture",exact:true});
  await expect(result).toBeVisible();
  await page.getByRole("searchbox",{name:"Recommended by"}).fill("Maya Explorer");
  await page.getByRole("button",{name:"Preview Maya Explorer",exact:true}).click();
  const preview=page.getByRole("region",{name:"Public profile preview"});
  await expect(preview.getByRole("link",{name:"Open public profile"})).toHaveAttribute("href","/"+accounts.owner.handle);
  await expect(page.getByRole("button",{name:"Clear Maya Explorer"})).toHaveCount(0);
  await expect(result).toBeVisible();
  await preview.getByRole("button",{name:"Show their recommendations"}).click();
  await expect(page.getByRole("button",{name:"Clear Maya Explorer"})).toBeVisible();
  await result.click();
  await expect(page.getByText("Maya’s reading note")).toBeVisible();
  await page.getByRole("link",{name:"Explore reading list",exact:true}).click();
  await expect(page).toHaveURL(new RegExp("/"+accounts.owner.handle+"/books/explore-reading-list$"));
  await page.goBack();
  await expect(page.getByRole("button",{name:"books",exact:true})).toHaveAttribute("aria-pressed","true");
  await expect(page.getByRole("button",{name:"Clear Maya Explorer"})).toBeVisible();
  await expect(page.getByText("Maya’s reading note")).toBeVisible();
  await page.getByRole("link",{name:"Maya Explorer",exact:true}).click();
  await expect(page).toHaveURL(new RegExp("/"+accounts.owner.handle+"$"));
  await page.goBack();
  await expect(page.getByText("Maya’s reading note")).toBeVisible();
  await page.getByRole("button",{name:"Also recommended by 1 other"}).click();
  await page.getByRole("button",{name:"Show recommendations by Alex Explorer"}).click();
  await expect(page.getByRole("button",{name:"Clear Alex Explorer"})).toBeVisible();
  await result.click();
  await expect(page.getByText("Alex’s reading note")).toBeVisible();
  await expect(page.getByText("Maya’s reading note")).toBeHidden();
});

test("[X27] revalidate a previously public recommendation after its profile is hidden",async({session,accounts})=>{
  const owner=await session("owner");
  const guest=await session("guest");
  const page=await guest.newPage();
  await page.goto("/explore");
  const card=page.getByRole("button",{name:"Explore reading fixture",exact:true});
  await page.getByRole("searchbox",{name:"Recommended by"}).fill("Maya Explorer");
  await page.getByRole("button",{name:/Maya Explorer · @/}).click();
  const fetchDetail=page.waitForResponse(response=>new URL(response.url()).pathname.startsWith(base+"/public/explore/targets/"));
  await card.click();
  const detailUrl=new URL((await fetchDetail).url());
  await expect(page.getByText("Maya’s reading note")).toBeVisible();
  const me=await owner.request.get(base+"/me");
  const {account}=await me.json();
  const denied=await owner.request.patch(base+"/account",{headers:{Origin:origin,"X-Expected-Profile":accounts.owner.accountId},
    data:{expectedRevision:account.revision,publicProfile:false}});
  expect(denied.ok()).toBe(true);
  expect((await guest.request.get(detailUrl.pathname+detailUrl.search)).status()).toBe(404);
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("This recommendation is unavailable.");
  await expect(page.getByText("Maya’s reading note")).toHaveCount(0);
  await page.getByRole("button",{name:"Back to results"}).click();
  await expect(card).toHaveCount(0);
  await page.getByRole("button",{name:"Clear Maya Explorer"}).click();
  await card.click();
  await expect(page.getByText("Alex’s reading note")).toBeVisible();
  await expect(page.getByText("Maya’s reading note")).toHaveCount(0);
  await expect(page.getByText("1 recommender",{exact:true})).toBeVisible();
});

test("[X22] resume an Explore save after Google sign-in and require confirmation",async({session,accounts})=>{
  const guest=await session("guest");
  const page=await guest.newPage();
  await page.goto("/explore");
  const item=page.getByRole("button",{name:"Explore reading fixture",exact:true});
  await item.click();
  const save=page.getByRole("button",{name:"Save item",exact:true});
  await signIn(page,save,accounts.callbackCode,origin+"/explore");
  await expect(page.getByRole("heading",{name:"Explore reading fixture",exact:true})).toBeVisible();
  const saved=async()=> {
    const result=await page.request.get(base+"/viewer/saved");
    expect(result.ok()).toBe(true);
    return (await result.json()).items;
  };
  expect(await saved()).toEqual([]);
  await page.getByRole("button",{name:"Confirm save",exact:true}).click();
  await expect(page.getByRole("link",{name:"View saved"})).toBeVisible();
  expect(await saved()).toEqual([expect.objectContaining({title:"Explore reading fixture"})]);
});

async function openHostedDate(page:Page,title:string,targetId:string){
  const response=await page.request.get(base+"/public/hosted/"+targetId);
  expect(response.ok()).toBe(true);
  const {start}=await response.json();
  await page.goto("/explore");
  await page.getByRole("button",{name:"experiences",exact:true}).click();
  await page.getByRole("button",{name:title,exact:true}).click();
  const choices=page.getByRole("region",{name:"Hosted dates"});
  const date=choices.getByRole("button").filter({has:page.locator('time[datetime="'+start.instant+'"]')});
  await date.click();
  expect(new URL(page.url()).searchParams.get("date")).toBe(targetId);
  return {date:page.getByRole("region",{name:"Hosted date"}),instant:start.instant};
}

async function roster(request:APIRequestContext,targetId:string){
  const response=await request.get(base+"/participation/"+targetId+"/roster");
  expect(response.ok()).toBe(true);
  return (await response.json()).items;
}

async function timeline(request:APIRequestContext){
  const response=await request.get(base+"/viewer/timeline");
  expect(response.ok()).toBe(true);
  return (await response.json()).items;
}

test("[X22] recheck the selected hosted date after Google sign-in in the visitor zone",async({session,accounts})=>{
  const {lessonTargetId,secondLessonTargetId,requestTargetId}=accounts;
  if(!lessonTargetId||!secondLessonTargetId||!requestTargetId)throw Error("Missing hosted dates");
  const owner=await session("owner");
  const guest=await session("guest");
  const page=await guest.newPage();
  const devtools=await guest.newCDPSession(page);
  await devtools.send("Emulation.setTimezoneOverride",{timezoneId:"UTC"});
  const {date,instant}=await openHostedDate(page,"Sunrise surf lesson",lessonTargetId);
  await expect(date.getByText("Hosted by Maya Explorer")).toBeVisible();
  await expect(date.getByText("Asia/Makassar · UTC+08:00")).toBeVisible();
  await expect(date.locator("time").first()).toContainText("6:00 AM");
  await expect(date.locator("time").last()).toContainText("10:00 PM");
  const destination=page.url();
  // The current document has already rendered in UTC. The next document
  // observes a changed browser zone before any application code starts.
  await page.addInitScript(zone=>{
    const resolve=Intl.DateTimeFormat.prototype.resolvedOptions;
    Object.defineProperty(Intl.DateTimeFormat.prototype,"resolvedOptions",{value:function(this:Intl.DateTimeFormat){
      const options=resolve.call(this);
      return options.timeZone==="UTC"?{...options,timeZone:zone}:options;
    }});
  },"America/New_York");
  await signIn(page,date.getByRole("button",{name:"Join free",exact:true}),accounts.callbackCode,destination);
  expect(await page.evaluate(()=>Intl.DateTimeFormat().resolvedOptions().timeZone)).toBe("America/New_York");
  await expect(date.getByText("Hosted by Maya Explorer")).toBeVisible();
  await expect(date.locator("time").first()).toHaveAttribute("datetime",instant);
  await expect(date.locator("time").first()).toContainText("6:00 AM");
  await expect(date.locator("time").last()).toHaveAttribute("datetime",instant);
  await expect(date.locator("time").last()).toContainText("5:00 PM");
  await expect(date.getByRole("button",{name:"Confirm join",exact:true})).toBeVisible();
  expect(await roster(owner.request,lessonTargetId)).toEqual([]);
  expect(await timeline(page.request)).toEqual([]);
  await date.getByRole("button",{name:"Confirm join",exact:true}).click();
  await expect(date.getByText("You’re going.")).toBeVisible();
  expect(await roster(owner.request,lessonTargetId)).toEqual([expect.objectContaining({status:"confirmed"})]);
  expect(await roster(owner.request,secondLessonTargetId)).toEqual([]);
  expect(await timeline(page.request)).toEqual([expect.objectContaining({
    targetId:lessonTargetId,status:"confirmed",startsAt:new Date(instant).toISOString(),timeZone:"Asia/Makassar",
  })]);

  await date.getByRole("button",{name:"Back to recommendation"}).click();
  await expect(page.getByRole("button",{name:"experiences",exact:true})).toHaveAttribute("aria-pressed","true");
  await expect(page.getByRole("region",{name:"Hosted dates"}).getByRole("button")).toHaveCount(2);
  const request=await openHostedDate(page,"Sunset surf request",requestTargetId);
  await request.date.getByRole("button",{name:"Request to join",exact:true}).click();
  expect(await roster(owner.request,requestTargetId)).toEqual([]);
  await request.date.getByRole("button",{name:"Confirm request to join",exact:true}).click();
  await expect(request.date.getByText("Your request is pending.")).toBeVisible();
  expect(await roster(owner.request,requestTargetId)).toEqual([expect.objectContaining({status:"requested"})]);
  expect(await timeline(page.request)).toContainEqual(expect.objectContaining({targetId:requestTargetId,status:"requested"}));
});

test("[X23] recheck a hosted date filled during Google sign-in",async({session,accounts})=>{
  const {lessonTargetId,secondLessonTargetId}=accounts;
  if(!lessonTargetId||!secondLessonTargetId)throw Error("Missing hosted dates");
  const owner=await session("owner");
  const other=await session("other");
  const guest=await session("guest");
  const page=await guest.newPage();
  const {date}=await openHostedDate(page,"Sunrise surf lesson",lessonTargetId);
  const path="/participation/"+lessonTargetId;
  const status=await other.request.get(base+path+"/status");
  expect(status.ok()).toBe(true);
  const {scheduleRevision,accessRevision}=await status.json();
  await signIn(page,date.getByRole("button",{name:"Join free",exact:true}),accounts.callbackCode,page.url(),false,async()=>{
    const filled=await command(other.request,"post",path+"/decision",{
      action:"join",expectedScheduleRevision:scheduleRevision,expectedAccessRevision:accessRevision,
    });
    expect(filled.ok()).toBe(true);
  });
  await expect(date.getByText("Registration is unavailable.")).toBeVisible();
  await expect(date.getByRole("button",{name:/Join free|Confirm join/})).toHaveCount(0);
  expect(await roster(owner.request,lessonTargetId)).toEqual([expect.objectContaining({status:"confirmed"})]);
  expect(await roster(owner.request,secondLessonTargetId)).toEqual([]);
  expect(await timeline(page.request)).toEqual([]);
  expect(await timeline(other.request)).toEqual([expect.objectContaining({targetId:lessonTargetId,status:"confirmed"})]);
});


test("[X22] retry a cancelled sign-in and explicitly request the same hosted date",async({session,accounts})=>{
  const {lessonTargetId,requestTargetId}=accounts;
  if(!lessonTargetId||!requestTargetId)throw Error("Missing hosted dates");
  const owner=await session("owner");
  const visitor=await session("guest");
  const page=await visitor.newPage();
  const {date,instant}=await openHostedDate(page,"Sunset surf request",requestTargetId);
  const trigger=date.getByRole("button",{name:"Request to join",exact:true});
  const destination=page.url();

  await signIn(page,trigger,accounts.callbackCode,"/login?error=oauth_failed",true);
  expect((await page.request.get(base+"/viewer")).status()).toBe(401);
  expect(await roster(owner.request,requestTargetId)).toEqual([]);
  await page.goto(destination);
  await signIn(page,trigger,accounts.callbackCode,destination);

  const confirm=date.getByRole("button",{name:"Confirm request to join",exact:true});
  await expect(confirm).toBeVisible();
  await expect(date.locator("time").first()).toHaveAttribute("datetime",instant);
  expect(await roster(owner.request,requestTargetId)).toEqual([]);
  expect(await timeline(page.request)).toEqual([]);
  await confirm.click();
  await expect(date.getByText("Your request is pending.")).toBeVisible();
  expect(await roster(owner.request,requestTargetId)).toEqual([expect.objectContaining({status:"requested"})]);
  expect(await roster(owner.request,lessonTargetId)).toEqual([]);
  expect(await timeline(page.request)).toEqual([expect.objectContaining({
    targetId:requestTargetId,status:"requested",startsAt:new Date(instant).toISOString(),
  })]);
});


test("[X23] review a rescheduled hosted date before confirming after sign-in",async({session,accounts})=>{
  const {lessonTargetId,secondLessonTargetId}=accounts;
  if(!lessonTargetId||!secondLessonTargetId)throw Error("Missing hosted dates");
  const owner=await session("owner");
  const visitor=await session("guest");
  const page=await visitor.newPage();
  const {date,instant}=await openHostedDate(page,"Sunrise surf lesson",lessonTargetId);
  const original=await owner.request.get(base+"/public/hosted/"+lessonTargetId);
  expect(original.ok()).toBe(true);
  const {scheduleRevision}=await original.json();
  const path="/targets/"+lessonTargetId;
  const at=(time:string)=>({date:"2035-01-12",time,zone:"Asia/Makassar"});
  const change={action:"move",schedule:{expectedRevision:scheduleRevision,start:at("07:00"),end:at("11:00")}};
  await signIn(page,date.getByRole("button",{name:"Join free",exact:true}),accounts.callbackCode,page.url(),false,async()=>{
    const preview=await command(owner.request,"post",path+"/change-preview",{change});
    expect(preview.ok(),await preview.text()).toBe(true);
    const {token}=await preview.json();
    const applied=await command(owner.request,"post",path+"/change",{change,token});
    expect(applied.ok(),await applied.text()).toBe(true);
  });
  await expect(date.getByText("The schedule changed. Review the new time before continuing.")).toBeVisible();
  const time=date.locator("time").first();
  const updated=await time.getAttribute("datetime");
  expect(updated).not.toBe(instant);
  expect(new Date(updated!).toISOString()).toBe("2035-01-11T23:00:00.000Z");
  const confirm=date.getByRole("button",{name:"Confirm join",exact:true});
  await expect(confirm).toHaveCount(0);
  expect(await timeline(page.request)).toEqual([]);
  expect(await roster(owner.request,lessonTargetId)).toEqual([]);

  await date.getByRole("button",{name:"Join free",exact:true}).click();
  await confirm.click();
  await expect(date.getByText("You’re going.")).toBeVisible();
  expect(await timeline(page.request)).toEqual([expect.objectContaining({
    targetId:lessonTargetId,status:"confirmed",startsAt:new Date(updated!).toISOString(),
  })]);
  expect(await roster(owner.request,secondLessonTargetId)).toEqual([]);
});


test("[X23] withhold hosted dates when the organizer hides their profile during sign-in",async({session,accounts})=>{
  const {lessonTargetId,secondLessonTargetId}=accounts;
  if(!lessonTargetId||!secondLessonTargetId)throw Error("Missing hosted dates");
  const owner=await session("owner");
  const visitor=await session("guest");
  const page=await visitor.newPage();
  const {date}=await openHostedDate(page,"Sunrise surf lesson",lessonTargetId);
  const current=await owner.request.get(base+"/me");
  expect(current.ok()).toBe(true);
  const {account}=await current.json();
  await signIn(page,date.getByRole("button",{name:"Join free",exact:true}),accounts.callbackCode,page.url(),false,async()=>{
    const hidden=await owner.request.patch(base+"/account",{
      headers:{Origin:origin,"X-Expected-Profile":account.id},
      data:{expectedRevision:account.revision,publicProfile:false},
    });
    expect(hidden.ok(),await hidden.text()).toBe(true);
  });
  await expect(date.getByRole("alert")).toContainText("This date is unavailable.");
  await expect(date.getByRole("button",{name:/Join free|Confirm join/})).toHaveCount(0);
  expect(await timeline(page.request)).toEqual([]);
  expect((await page.request.get(base+"/public/hosted/"+lessonTargetId)).status()).toBe(404);
  await date.getByRole("button",{name:"Back to recommendation"}).click();
  await expect(page.getByRole("region",{name:"Hosted dates"})).toHaveCount(0);
  expect((await page.request.get(base+"/public/hosted/"+secondLessonTargetId)).status()).toBe(404);
  expect(await roster(owner.request,secondLessonTargetId)).toEqual([]);
});


test("[X23] close a cancelled hosted date during sign-in without switching dates",async({session,accounts})=>{
  const {lessonTargetId,secondLessonTargetId}=accounts;
  if(!lessonTargetId||!secondLessonTargetId)throw Error("Missing hosted dates");
  const owner=await session("owner");
  const page=await (await session("guest")).newPage();
  const {date,instant}=await openHostedDate(page,"Sunrise surf lesson",lessonTargetId);
  await signIn(page,date.getByRole("button",{name:"Join free",exact:true}),accounts.callbackCode,page.url(),false,async()=>{
    const path="/targets/"+lessonTargetId;
    const change={action:"cancel"};
    const preview=await command(owner.request,"post",path+"/change-preview",{change});
    expect(preview.ok(),await preview.text()).toBe(true);
    const {token}=await preview.json();
    const applied=await command(owner.request,"post",path+"/change",{change,token});
    expect(applied.ok(),await applied.text()).toBe(true);
  });
  await expect(date.getByRole("status")).toHaveText("This date has been cancelled.");
  await expect(date.locator("time").first()).toHaveAttribute("datetime",instant);
  await expect(date.getByRole("button",{name:/Join free|Confirm join/})).toHaveCount(0);
  expect(await timeline(page.request)).toEqual([]);
  expect(await roster(owner.request,lessonTargetId)).toEqual([]);
  await date.getByRole("button",{name:"Back to recommendation"}).click();
  const remaining=page.getByRole("region",{name:"Hosted dates"}).getByRole("button");
  await expect(remaining).toHaveCount(1);
  await remaining.click();
  expect(new URL(page.url()).searchParams.get("date")).toBe(secondLessonTargetId);
  expect(await roster(owner.request,secondLessonTargetId)).toEqual([]);
});


test("[X21] keep the recommender distinct from five hosts and open the selected date",async({session,accounts})=>{
  const {lessonTargetId,secondLessonTargetId}=accounts;
  if(!lessonTargetId||!secondLessonTargetId)throw Error("Missing hosted dates");
  const visitor=await session("guest");
  const page=await visitor.newPage();
  const title="Sunrise surf lesson";
  const {date}=await openHostedDate(page,title,secondLessonTargetId);
  await expect(date.getByText("Hosted by Alex Explorer",{exact:true})).toBeVisible();
  await expect(date.getByRole("link",{name:"Open full Experience"})).toHaveAttribute(
    "href","/"+accounts.other.handle+"/experiences/hosted/"+secondLessonTargetId);
  await date.getByRole("button",{name:"Back to recommendation"}).click();

  async function assertSources(){
    const hosts=page.getByRole("region",{name:"Hosted dates"}).getByRole("button");
    await expect(hosts).toHaveCount(5);
    await expect(hosts.nth(1)).toContainText("Hosted by Alex Explorer");
    await expect(page.getByText("1 recommender",{exact:true})).toBeVisible();
    await expect(page.getByRole("link",{name:"Maya Explorer",exact:true})).toBeVisible();
    await expect(page.getByRole("link",{name:"Alex Explorer",exact:true})).toHaveCount(0);
    return hosts;
  }

  await assertSources();
  await page.getByRole("button",{name:"Back to results",exact:true}).click();
  await page.getByRole("searchbox",{name:"Recommended by"}).fill("Maya Explorer");
  await page.getByRole("button",{name:"Maya Explorer · @"+accounts.owner.handle,exact:true}).click();
  await page.getByRole("button",{name:title,exact:true}).click();
  const hosts=await assertSources();
  await hosts.nth(1).click();
  expect(new URL(page.url()).searchParams.get("date")).toBe(secondLessonTargetId);
  await expect(date.getByText("Hosted by Alex Explorer",{exact:true})).toBeVisible();
  await date.getByRole("button",{name:"Back to recommendation"}).click();
  await page.getByRole("button",{name:"Back to results",exact:true}).click();
  await expect(page.getByRole("button",{name:"Clear Maya Explorer",exact:true})).toBeVisible();
  await expect(page.getByRole("button",{name:title,exact:true})).toBeFocused();
});
