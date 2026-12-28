import {readFile} from "node:fs/promises";
import jsQR from "jsqr";
import type {Response} from "@playwright/test";
import {base,test,expect,command} from "./fixtures";
import {itinerary,visit} from "./guide-seed";
import {GUIDE_SECTION_BLOCK_V3} from "../../../tunes/shared/explorersGuideContract";

test("[T01] atomic Guide creation and day boundaries on a phone",async({session})=>{
  const context=await session("owner");
  const page=await context.newPage();
  await page.setViewportSize({width:390,height:844});
  await page.goto("/recommendations/guides?new=1");
  const themeDialog=page.getByRole("dialog",{name:"New guide"});
  await themeDialog.getByRole("radio",{name:"Collection",exact:true}).check();
  await themeDialog.getByLabel("Guide name",{exact:true}).fill("Phase 1 Collection Guide");
  await expect(themeDialog.getByRole("radio",{name:"Collection",exact:true}))
    .toHaveAccessibleDescription("A list of places and ideas without a day-by-day plan.");
  await expect(themeDialog.getByLabel("Days")).toHaveCount(0);
  const themeCreated=page.waitForResponse(response=>response.url().endsWith("/api/explorers/v1/guides")&&response.request().method()==="POST");
  await themeDialog.getByRole("button",{name:"Create guide"}).click();
  const themeResult=await (await themeCreated).json();
  expect(themeResult.affectedSectionIds).toEqual([]);
  await expect(page).toHaveURL(new RegExp("/recommendations/guides/"+themeResult.collectionId+"$"));
  const collectionHeader=page.getByRole("banner").filter({has:page.getByRole("heading",{name:"Phase 1 Collection Guide",exact:true})});
  await expect(collectionHeader).toContainText(/Collection\s*·\s*0 stops/);
  await expect(page.getByRole("tab",{name:"Items",exact:true})).toBeVisible();
  await expect(page.getByRole("button",{name:/Add day|Add to Day/})).toHaveCount(0);
  const themeOpener=page.getByRole("button",{name:"Add item",exact:true});
  const firstThemeDialog=page.getByRole("dialog",{name:"Add item",exact:true});
  const themeInput=firstThemeDialog.getByRole("combobox",{name:"Add item",exact:true});
  const themeSource=firstThemeDialog.getByRole("combobox",{name:"Add",exact:true});
  const themePlanPath=base+"/collections/"+themeResult.collectionId+"/guide/plan";
  const themePlan=async()=>{
    const response=await context.request.get(themePlanPath);
    expect(response.ok()).toBeTruthy();
    return (await response.json()).plan;
  };
  const firstThemeRequests:string[]=[];
  const collectThemeWrite=(request:import("@playwright/test").Request)=>{
    if(request.method()==="PATCH"&&new URL(request.url()).pathname===themePlanPath)firstThemeRequests.push(request.method());
  };
  page.on("request",collectThemeWrite);
  await themeOpener.click();
  await expect(firstThemeDialog).toBeVisible();
  await expect(themeInput).toBeFocused();
  await expect(themeSource.locator("option")).toHaveText(["All sources","Place","Experience","My lists","Manual place","Note"]);
  await themeInput.fill("Abandoned theme note");
  await firstThemeDialog.getByRole("button",{name:"Cancel",exact:true}).click();
  await expect(firstThemeDialog).toHaveCount(0);
  await expect(themeOpener).toBeFocused();
  expect(firstThemeRequests).toEqual([]);
  expect((await themePlan()).sectionCount).toBe(0);

  const rejectFirstThemeSave=async(route:import("@playwright/test").Route)=>{
    if(route.request().method()!=="PATCH"){await route.continue();return;}
    await route.abort("failed");
  };
  await page.route("**"+themePlanPath,rejectFirstThemeSave);
  await themeOpener.click();
  await themeSource.selectOption("note");
  await themeInput.fill("Pack a field journal");
  await firstThemeDialog.getByRole("option",{name:/Add as a note/}).click();
  await expect(firstThemeDialog.getByRole("alert").filter({hasText:"Could not add this item. Try again."})).toBeVisible();
  await expect(themeInput).toHaveValue("Pack a field journal");
  expect((await themePlan()).sectionCount).toBe(0);
  await page.unroute("**"+themePlanPath,rejectFirstThemeSave);
  const firstThemeSaved=page.waitForResponse(response=>new URL(response.url()).pathname===themePlanPath&&response.request().method()==="PATCH");
  await firstThemeDialog.getByRole("option",{name:/Add as a note/}).click();
  expect((await firstThemeSaved).ok()).toBeTruthy();
  await expect(firstThemeDialog).toHaveCount(0);
  await expect(page.getByRole("button",{name:"Actions for Pack a field journal",exact:true})).toBeVisible();
  expect(firstThemeRequests).toHaveLength(2);
  page.off("request",collectThemeWrite);
  await page.reload();
  await expect(page.getByRole("button",{name:"Actions for Pack a field journal",exact:true})).toBeVisible();
  const storedTheme=await themePlan();
  expect(storedTheme.details.numberOfDays).toBeNull();
  expect(storedTheme.sectionCount).toBe(1);
  expect(storedTheme.sections[0].blocks).toMatchObject({version:"guide-section-blocks/v3",items:[{kind:"note",text:"Pack a field journal"}]});

  const noteAction=page.getByRole("button",{name:"Actions for Pack a field journal",exact:true});
  const editedNote=page.getByRole("form",{name:"Edit note"});
  const openNote=async()=>{
    await noteAction.click();
    await page.getByRole("menuitem",{name:"Edit note",exact:true}).click();
    await expect(editedNote.getByRole("textbox",{name:"Note",exact:true})).toBeFocused();
  };
  await openNote();
  await editedNote.getByRole("textbox",{name:"Note",exact:true}).fill("Unsaved note edit");
  await editedNote.getByRole("button",{name:"Cancel",exact:true}).click();
  await expect(noteAction).toBeFocused();
  expect((await themePlan()).collectionRevision).toBe(storedTheme.collectionRevision);
  await openNote();
  const changedNote="Pack a weatherproof field journal";
  await editedNote.getByRole("textbox",{name:"Note",exact:true}).fill(changedNote);
  const noteSaved=page.waitForResponse(response=>new URL(response.url()).pathname===themePlanPath&&response.request().method()==="PATCH");
  await editedNote.getByRole("button",{name:"Save note",exact:true}).click();
  expect((await noteSaved).ok()).toBeTruthy();
  await expect(page.getByRole("button",{name:"Actions for "+changedNote,exact:true})).toBeFocused();
  const changedTheme=await themePlan();
  expect(changedTheme.sections[0].blocks.items).toEqual([{...storedTheme.sections[0].blocks.items[0],text:changedNote}]);
  await page.reload();
  await expect(page.getByRole("button",{name:"Actions for "+changedNote,exact:true})).toBeVisible();
  for(const days of [1,7,25,60]){
    await page.goto("/recommendations/guides?new=1");
    const dialog=page.getByRole("dialog",{name:"New guide"});
    const title="Phase 1 Guide "+days;
    await dialog.getByLabel("Guide name",{exact:true}).fill(title);
    await expect(dialog.getByLabel(/Start date/)).toHaveCount(0);
    await expect(dialog.getByRole("button",{name:"Create guide"})).toBeDisabled();
    await dialog.getByRole("textbox",{name:/^Destination(?: \(optional\))?$/}).fill("Ubud");
    for(const invalid of ["0","61"]){
      await dialog.getByLabel("Days").fill(invalid);
      await expect(dialog.getByRole("button",{name:"Create guide"})).toBeDisabled();
    }
    await dialog.getByLabel("Days").fill(String(days));
    const created=page.waitForResponse(response=>response.url().endsWith("/api/explorers/v1/guides")&&response.request().method()==="POST");
    await dialog.getByRole("button",{name:"Create guide"}).click();
    const response=await created;
    expect(response.ok()).toBeTruthy();
    const result=await response.json();
    expect(result.affectedSectionIds).toHaveLength(days);
    await expect(page).toHaveURL(new RegExp("/recommendations/guides/"+result.collectionId+"$"));
    await expect(page.getByRole("heading",{level:1,name:title})).toBeVisible();
    const reloadReads:string[]=[];
    const recordReload=(response:Response)=>{
      const pathname=new URL(response.url()).pathname;
      if(response.request().method()==="GET"&&pathname.startsWith(base+"/")&&reloadReads.length<60)
        reloadReads.push(response.status()+" "+pathname.slice(base.length).replace(/[0-9a-f-]{36}/g,":id"));
    };
    page.on("response",recordReload);
    try{
      await page.reload();
      await expect(page.getByRole("heading",{level:1,name:title})).toBeVisible();
    }catch(error){
      throw new Error("Guide "+days+" reload reads: "+reloadReads.join(", "),{cause:error});
    }finally{
      page.off("response",recordReload);
    }
    const plan=await context.request.get(base+"/collections/"+result.collectionId+"/guide/plan");
    expect(plan.ok()).toBeTruthy();
    const stored=(await plan.json()).plan;
    expect(stored.sectionCount).toBe(days);
    expect(stored.details.startDate).toBeNull();
    expect(stored.details.place.name).toBe("Ubud");
    expect(stored.sections.every((day:{blocks:{version:string}})=>day.blocks.version===GUIDE_SECTION_BLOCK_V3)).toBe(true);
    if(days===7){
      const planPath=base+"/collections/"+result.collectionId+"/guide/plan";
      const getOrder=async()=> (await (await context.request.get(planPath)).json()).plan.sections.map((row:{id:string})=>row.id);
      const original=await getOrder();
      const desktop=await context.newPage();
      await desktop.setViewportSize({width:1280,height:900});
      try {
        await desktop.goto(page.url());
        const source=desktop.getByRole("button",{name:"Reorder Day 1",exact:true});
        const target=desktop.getByRole("region",{name:"Day 3",exact:true}).getByRole("heading",{name:"Day 3",exact:true});
        await desktop.getByRole("region",{name:"Day 2",exact:true}).evaluate(day=>day.scrollIntoView({block:"center",behavior:"instant"}));
        await target.hover();
        await source.hover();
        const from=await source.boundingBox(),to=await target.boundingBox();
        if(!from||!to)throw new Error("Could not locate both Guide day drag endpoints");
        const end={x:to.x+to.width/2,y:to.y+to.height/2};
        const events:string[]=[];
        await desktop.exposeFunction("recordGuideDrag",(event:string)=>events.push(event));
        await desktop.evaluate(()=>{
          const report=(window as unknown as {recordGuideDrag:(event:string)=>void}).recordGuideDrag;
          for(const type of ["pointerdown","dragstart","drop"]){
            document.addEventListener(type,event=>{
              const card=event.target instanceof Element?event.target.closest("section[aria-label]"):null;
              report(type+" "+(card?.getAttribute("aria-label")??"outside a day card"));
            },true);
          }
        });
        await desktop.mouse.move(from.x+from.width/2,from.y+from.height/2);
        await desktop.mouse.down();
        await desktop.mouse.move(end.x,end.y,{steps:14});
        await desktop.mouse.move(end.x+2,end.y+2);
        await desktop.mouse.up();
        const move=desktop.getByRole("dialog",{name:"Move to day",exact:true});
        try{
          await expect(move.getByRole("list",{name:"Proposed Guide day order"}).getByRole("listitem")).toHaveCount(3);
        }catch(error){
          throw new Error("Guide day gesture events: "+events.join(", "),{cause:error});
        }
        await move.getByRole("button",{name:"Cancel",exact:true}).click();
        await expect(source).toBeFocused();
        expect(await getOrder()).toEqual(original);
      }finally{
        await desktop.close();
      }
      const dayOptions=page.getByRole("button",{name:"Day 1 options",exact:true});
      await dayOptions.click();
      await page.getByRole("menuitem",{name:"Swap with another day",exact:true}).click();
      const swap=page.getByRole("dialog",{name:"Swap with another day",exact:true});
      await swap.getByRole("combobox",{name:"Destination day"}).selectOption(original[2]);
      await expect(swap.getByRole("list",{name:"Proposed Guide day order"}).getByRole("listitem")).toHaveCount(2);
      const ordered=page.waitForResponse(response=>response.request().method()==="PATCH"&&new URL(response.url()).pathname===planPath);
      await swap.getByRole("button",{name:"Apply day order",exact:true}).click();
      const orderResponse=await ordered;
      expect(orderResponse.ok(),await orderResponse.text()).toBe(true);
      await expect(swap).toHaveCount(0);
      expect(await getOrder()).toEqual([original[2],original[1],original[0],...original.slice(3)]);
    }
  }

  const catalog=await context.request.get(base+"/experience-catalog?intent=recommend&q=Hampta");
  expect(catalog.ok()).toBeTruthy();
  const catalogItems:{title:string;targetId:string}[]=(await catalog.json()).items;
  const initialExperience=catalogItems.find(item=>item.title==="Hampta Pass");
  const replacement=catalogItems.find(item=>item.title==="Hampta course");
  expect(initialExperience).toBeDefined();
  expect(replacement).toBeDefined();
  await page.goto("/recommendations/guides?new=1");
  const experienceGuide=page.getByRole("dialog",{name:"New guide"});
  await experienceGuide.getByLabel("Guide name",{exact:true}).fill("Typed Experience Guide");
  await experienceGuide.getByRole("textbox",{name:/^Destination(?: \(optional\))?$/}).fill("Hampta");
  await experienceGuide.getByLabel("Days").fill("2");
  const experienceGuideCreated=page.waitForResponse(response=>response.url().endsWith(base+"/guides")&&response.request().method()==="POST");
  await experienceGuide.getByRole("button",{name:"Create guide"}).click();
  const createdExperienceGuide=await experienceGuideCreated;
  expect(createdExperienceGuide.ok(),await createdExperienceGuide.text()).toBeTruthy();
  const {collectionId,affectedSectionIds}=await createdExperienceGuide.json();
  expect(affectedSectionIds).toHaveLength(2);
  const apiPath=base+"/collections/"+collectionId+"/guide/plan";
  const isPlanWrite=(request:{method():string;url():string})=>request.method()==="PATCH"&&new URL(request.url()).pathname===apiPath;
  const readPlan=async()=>{
    const response=await context.request.get(apiPath);
    expect(response.ok()).toBeTruthy();
    return (await response.json()).plan;
  };
  await expect(page).toHaveURL(new RegExp("/recommendations/guides/"+collectionId+"$"));
  await expect(page.getByRole("heading",{level:1,name:"Typed Experience Guide"})).toBeVisible();
  await expect(page.getByText("Trips from this Guide",{exact:true})).toHaveCount(0);
  const narrowDay=page.getByRole("region",{name:"Day 1",exact:true});
  const narrowAdd=narrowDay.getByRole("button",{name:"+ Add to Day 1",exact:true});
  await page.setViewportSize({width:320,height:740});
  await narrowDay.getByRole("button",{name:"Day 1 options",exact:true}).click();
  await page.getByRole("menuitem",{name:"Rename day",exact:true}).click();
  const rename=page.getByRole("dialog",{name:"Rename Day 1",exact:true});
  await rename.getByLabel("Day title",{exact:true}).fill("Ubud ridge walk and market");
  await rename.getByRole("button",{name:"Save title",exact:true}).click();
  const longHeading=narrowDay.getByRole("heading",{name:"Day 1, Ubud ridge walk and market",exact:true});
  await expect(longHeading).toBeVisible();
  const position=await longHeading.boundingBox(),addPosition=await narrowAdd.boundingBox();
  expect(position?.width).toBeGreaterThan(125);
  expect(position?.height).toBeLessThan(95);
  expect(addPosition?.y).toBeGreaterThanOrEqual((position?.y??0)+(position?.height??0));
  const initialPlan=await readPlan();
  const dayOptions=narrowDay.getByRole("button",{name:"Day 1 options",exact:true});
  await dayOptions.click();
  await page.getByRole("menuitem",{name:"Delete day",exact:true}).click();
  const removeDay=page.getByRole("dialog",{name:"Remove Day 1?",exact:true});
  await expect(removeDay).toBeVisible();
  await removeDay.getByRole("button",{name:"Cancel",exact:true}).click();
  await expect(dayOptions).toBeFocused();
  expect(await readPlan()).toEqual(initialPlan);
  expect(initialPlan.sections.map((day:{blocks:{version:string}})=>day.blocks.version)).toEqual([GUIDE_SECTION_BLOCK_V3,GUIDE_SECTION_BLOCK_V3]);
  await narrowAdd.click();
  const addDialog=page.getByRole("dialog",{name:"Add to Day 1",exact:true});
  await addDialog.getByRole("combobox",{name:"Add",exact:true}).selectOption("manual");
  await addDialog.getByLabel("Place name",{exact:true}).fill("Discarded stop");
  await page.keyboard.press("Escape");
  await expect(addDialog).toHaveCount(0);
  await expect(narrowAdd).toBeFocused();
  expect((await readPlan()).collectionRevision).toBe(initialPlan.collectionRevision);
  await page.setViewportSize({width:390,height:844});
  await narrowAdd.click();
  await addDialog.getByRole("combobox",{name:"Add",exact:true}).selectOption("experiences");
  await page.getByRole("combobox",{name:"Add to Day 1",exact:true}).fill("Hampta");
  const addedResponse=page.waitForResponse(response=>isPlanWrite(response.request()));
  await page.getByRole("option",{name:/Hampta Pass/}).click();
  expect((await addedResponse).ok()).toBeTruthy();
  await expect(addDialog).toHaveCount(0);
  const firstAction=page.getByRole("button",{name:"Actions for Hampta Pass",exact:true});
  await expect(firstAction).toBeVisible();
  const added=await readPlan(),initial=added.sections[0].blocks.items[0];
  expect(initial).toMatchObject({kind:"experience",targetId:initialExperience?.targetId,snapshot:{title:"Hampta Pass"}});
  const chooseReplacement=async()=>{
    await firstAction.click();
    await page.getByRole("menuitem",{name:"Edit Experience",exact:true}).click();
    const search=page.getByRole("combobox",{name:"Search Experiences",exact:true});
    await expect(search).toBeFocused();
    await search.fill("Hampta");
    await page.getByRole("option",{name:/Hampta course/}).click();
    await expect(page.getByText("Selected: Hampta course",{exact:true})).toBeVisible();
  };
  let replacements=0;
  page.on("request",request=>{if(isPlanWrite(request))replacements+=1;});
  await chooseReplacement();
  await page.getByRole("button",{name:"Cancel",exact:true}).click();
  await expect(firstAction).toBeFocused();
  expect(replacements).toBe(0);
  expect((await readPlan()).collectionRevision).toBe(added.collectionRevision);
  await chooseReplacement();
  const replacedResponse=page.waitForResponse(response=>isPlanWrite(response.request()));
  await page.getByRole("button",{name:"Save Experience",exact:true}).click();
  expect((await replacedResponse).ok()).toBeTruthy();
  await page.reload();
  await expect(page.getByRole("button",{name:"Actions for Hampta course",exact:true})).toBeVisible();
  expect(replacements).toBe(1);
  const saved=await readPlan();
  expect(saved.sections[0].blocks.items[0]).toMatchObject({kind:"experience",targetId:replacement?.targetId,snapshot:{title:"Hampta course"}});
  expect(saved.sections[0].blocks.items[0].localId).not.toBe(initial.localId);
  expect(saved.sections[1]).toEqual(added.sections[1]);

  const editDetails=page.getByRole("button",{name:"Edit Guide details",exact:true});
  const detailsDialog=page.getByRole("dialog",{name:"Edit Guide details",exact:true});
  await editDetails.click();
  await expect(detailsDialog.getByLabel("Guide name",{exact:true})).toBeFocused();
  await detailsDialog.getByLabel("Guide name",{exact:true}).fill("Abandoned Guide title");
  await detailsDialog.getByRole("button",{name:"Cancel",exact:true}).click();
  await expect(editDetails).toBeFocused();
  expect((await readPlan()).collectionRevision).toBe(saved.collectionRevision);
  await editDetails.click();
  await detailsDialog.getByLabel("Guide name",{exact:true}).fill("Hampta workshop itinerary");
  await detailsDialog.getByLabel("Description",{exact:true}).fill("A two-day route with a workshop.");
  const detailsSaved=page.waitForResponse(response=>isPlanWrite(response.request()));
  await detailsDialog.getByRole("button",{name:"Save Guide details",exact:true}).click();
  const detailsResponse=await detailsSaved;
  expect(detailsResponse.ok(),await detailsResponse.text()).toBeTruthy();
  await page.reload();
  await expect(page.getByRole("heading",{level:1,name:"Hampta workshop itinerary"})).toBeVisible();
  await expect(page.getByText("A two-day route with a workshop.",{exact:true})).toBeVisible();
  expect((await readPlan()).sections).toEqual(saved.sections);

  const coverPng=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==","base64");
  const guideCoverTrigger=page.getByRole("button",{name:"Change cover image",exact:true});
  const guideCover=page.getByRole("dialog",{name:"Guide cover",exact:true});
  await guideCoverTrigger.click();
  await guideCover.getByLabel("Choose Guide cover image").setInputFiles({name:"cancelled-cover.png",mimeType:"image/png",buffer:coverPng});
  await expect(guideCover.getByRole("img",{name:"Selected Guide cover preview"})).toBeVisible();
  await guideCover.getByRole("button",{name:"Cancel",exact:true}).click();
  await expect(guideCoverTrigger).toBeFocused();
  expect((await readPlan()).coverMediaId).toBeNull();
  await guideCoverTrigger.click();
  await guideCover.getByLabel("Choose Guide cover image").setInputFiles({name:"guide-cover.png",mimeType:"image/png",buffer:coverPng});
  const coverSaved=page.waitForResponse(response=>isPlanWrite(response.request()));
  await guideCover.getByRole("button",{name:"Save cover",exact:true}).click();
  const coverResponse=await coverSaved;
  expect(coverResponse.ok(),await coverResponse.text()).toBeTruthy();
  const attached=await readPlan();
  expect(attached.coverMediaId).toBeTruthy();
  expect(attached.sections).toEqual(saved.sections);
  await page.reload();
  await expect(page.getByRole("button",{name:"Actions for Hampta course",exact:true})).toBeVisible();
  expect((await readPlan()).coverMediaId).toBe(attached.coverMediaId);
  const coverBytes=await context.request.get(base+"/media/"+attached.coverMediaId+"/content");
  expect(coverBytes.status()).toBe(200);
  expect(await coverBytes.body()).toEqual(coverPng);
});


test("[T02] copy a Guide and revoke its scanned restricted link",async({session})=>{
  const owner=await session("owner");
  const guest=await session("guest");
  const page=await owner.newPage();
  await page.goto("/recommendations/guides?new=1");
  const dialog=page.getByRole("dialog",{name:"New guide"});
  await dialog.getByRole("radio",{name:"Collection",exact:true}).check();
  await dialog.getByLabel("Guide name",{exact:true}).fill("Bali ideas");
  await dialog.getByRole("textbox",{name:/^Destination(?: \(optional\))?$/}).fill("Ubud");
  await dialog.getByRole("button",{name:"Create guide"}).click();
  await expect(page.getByRole("heading",{name:"Bali ideas",exact:true})).toBeVisible();
  const original=page.url();
  const copied=page.waitForResponse(response=>response.url().endsWith("/api/explorers/v1/copies")&&response.request().method()==="POST");
  await page.getByRole("button",{name:"Make a copy"}).click();
  const result=await copied;
  expect(result.ok()).toBe(true);
  const {draftId}=await result.json();
  await expect(page).toHaveURL(new RegExp("/recommendations/guides/"+draftId+"$"));
  expect(page.url()).not.toBe(original);
  await page.getByRole("tab",{name:"Share",exact:true}).click();
  const visibility=page.getByRole("dialog",{name:"Guide visibility"});
  await page.getByRole("button",{name:"Publish Guide",exact:true}).click();
  await visibility.getByLabel("Audience",{exact:true}).selectOption("link");
  await visibility.getByRole("button",{name:"Save visibility",exact:true}).click();
  await page.getByRole("button",{name:"Get link",exact:true}).click();
  await page.getByRole("dialog",{name:"Create Guide viewer link?"}).getByRole("button",{name:"Create link",exact:true}).click();
  const url=await page.getByLabel("Restricted link").inputValue();
  const pending=page.waitForEvent("download");
  await page.getByRole("button",{name:"Download QR",exact:true}).click();
  const png=await readFile(await (await pending).path());
  const image=await page.evaluate(async bytes=>{
    const img=new Image();
    img.src="data:image/png;base64,"+bytes;
    await img.decode();
    const canvas=document.createElement("canvas");
    canvas.width=img.width;canvas.height=img.height;
    const context=canvas.getContext("2d")!;
    context.drawImage(img,0,0);
    return {rgba:Array.from(context.getImageData(0,0,img.width,img.height).data),width:img.width,height:img.height};
  },png.toString("base64"));
  expect(jsQR(new Uint8ClampedArray(image.rgba),image.width,image.height)?.data).toBe(url);
  const visitor=await guest.newPage();
  await visitor.goto(url);
  await expect(visitor.getByRole("heading",{name:"Bali ideas",exact:true})).toBeVisible();
  await page.getByRole("button",{name:"Change visibility",exact:true}).click();
  await visibility.getByLabel("Audience",{exact:true}).selectOption("private");
  await visibility.getByRole("button",{name:"Save visibility",exact:true}).click();
  await expect(visibility).toHaveCount(0);
  await expect(page.getByRole("button",{name:"Publish Guide",exact:true})).toBeVisible();
  const parsed=new URL(url);
  const targetId=parsed.pathname.split("/").pop();
  const revoked=await command(guest.request,"post","/links/exchange",{targetId,token:parsed.hash.slice(1)});
  expect(revoked.status()).toBe(404);
  const afterRevocation=await guest.newPage();
  await afterRevocation.goto(url);
  await expect(afterRevocation.getByText(/unavailable/i).first()).toBeVisible();
  await expect(afterRevocation.getByRole("heading",{name:"Bali ideas",exact:true})).toHaveCount(0);
});

test("[T03] save separate Guide advice and update travel after moving a visit", async ({session}) => {
  const owner = await session("owner");
  const guide = await itinerary(owner);
  await guide.add(1, visit("Lodge", 1));
  const cafe = visit("corner-cafe", 2);
  await guide.add(1, {...cafe, place: {...cafe.place, name: "Corner Café"}});
  await guide.add(1, {kind: "note", text: "Meet the group at 08:00", timeLabel: "morning"});
  await guide.add(1, visit("Park", 3));
  const page = await owner.newPage();
  await page.goto(guide.path);

  async function openSection(name: "Tips" | "Stay" | "Budget" | "Transport") {
    await page.getByRole("tab", {name: new RegExp("^(\\+ )?" + name + "$")}).click();
    const panel = page.getByRole("region", {name, exact: true});
    await expect(panel).toBeVisible();
    return panel;
  }

  async function editPracticalDay(dayNumber:number,action:string) {
    const day=page.getByRole("region",{name:"Day "+dayNumber,exact:true});
    await expect(day).toBeVisible();
    await day.getByRole("button",{name:action,exact:true}).click();
    const editor=page.getByRole("dialog",{name:action+" · Day "+dayNumber,exact:true});
    await expect(editor).toBeVisible();
    return editor;
  }

  async function closeEditor(dialog:ReturnType<typeof page.getByRole>){
    await dialog.getByRole("button",{name:"Close dialog",exact:true}).click();
    await expect(dialog).toHaveCount(0);
  }

  async function save(button: ReturnType<typeof page.getByRole>, method: string, path: RegExp) {
    const pending = page.waitForResponse(response =>
      response.request().method() === method && path.test(new URL(response.url()).pathname));
    await button.click();
    const response = await pending;
    expect(response.ok(), await response.text()).toBe(true);
  }

  const sectionWrite = /\/guide\/sections\/[^/]+$/;
  const readLegacyGuide=async()=>{
    const response=await owner.request.get(base+"/collections/"+guide.id+"/guide");
    expect(response.ok()).toBeTruthy();
    return (await response.json()).guide;
  };
  const beforePlaceEdit=await readLegacyGuide();
  const cafeVisit=beforePlaceEdit.sections[0].blocks.items.find((item:{kind:string;place?:{name:string}})=>item.kind==="place"&&item.place?.name==="Corner Café");
  expect(cafeVisit).toBeDefined();
  const cafeAction=page.getByRole("button",{name:"Actions for Corner Café",exact:true});
  const cafeForm=page.getByRole("region",{name:"Edit place",exact:true});
  const openCafe=async()=>{
    await cafeAction.click();
    await page.getByRole("menuitem",{name:"Edit place",exact:true}).click();
    await expect(cafeForm.getByLabel("Place name")).toBeFocused();
  };
  await openCafe();
  await cafeForm.getByLabel("Address (optional)").fill("Unsaved entrance");
  await cafeForm.getByRole("button",{name:"Cancel",exact:true}).click();
  await expect(cafeAction).toBeFocused();
  expect((await readLegacyGuide()).revision).toBe(beforePlaceEdit.revision);
  await openCafe();
  await cafeForm.getByLabel("Address (optional)").fill("Library courtyard entrance");
  await save(cafeForm.getByRole("button",{name:"Save place",exact:true}),"PATCH",sectionWrite);
  await expect(cafeAction).toBeFocused();
  const editedLegacy=await readLegacyGuide();
  expect(editedLegacy.sections[0].blocks.items).toEqual(beforePlaceEdit.sections[0].blocks.items.map((item:{localId:string;place?:unknown})=>
    item.localId===cafeVisit.localId?{...item,place:{...cafeVisit.place,formattedAddress:"Library courtyard entrance"}}:item));

  const tips = await openSection("Tips");
  const firstDayTips=await editPracticalDay(1,"Edit tips");
  await firstDayTips.getByLabel("Corner Café visit tip").fill("Ask for the house-roasted coffee.");
  // The visit tip and the Guide-wide advice use separate writes.
  await save(firstDayTips.locator("form").filter({has: page.getByLabel("Corner Café visit tip")})
    .getByRole("button", {name: "Save visit tip"}), "PATCH", sectionWrite);
  await firstDayTips.getByLabel("Tip title",{exact:true}).fill("Bring a map");
  await firstDayTips.getByLabel("Tip advice").fill("Download it before leaving the lodge.");
  await save(firstDayTips.getByRole("button",{name:"Add day tip"}),"PATCH",sectionWrite);
  await expect(firstDayTips).not.toContainText("Meet the group at 08:00");
  await closeEditor(firstDayTips);
  await tips.getByRole("button",{name:"Edit Guide advice",exact:true}).click();
  const advice=page.getByRole("dialog",{name:"Edit Guide advice",exact:true});
  await advice.getByLabel("Guide advice").fill("Pack a rain jacket.");
  await save(advice.getByRole("button",{name:"Save advice"}),"PUT",/\/guide$/);
  await expect(advice).toHaveCount(0);

  await openSection("Stay");
  const stay=await editPracticalDay(1,"Edit stays");
  await stay.getByLabel("Place for this stay").selectOption({label: "Lodge"});
  await stay.getByLabel("Notes", {exact: true}).fill("One overnight booking");
  await stay.getByLabel("Checkout day (optional)").selectOption({label:"Day 2"});
  await save(stay.getByRole("button", {name: "Add stay"}), "PATCH", sectionWrite);
  await expect(stay.getByLabel("Stay notes")).toHaveValue("One overnight booking");
  await closeEditor(stay);
  await expect(page.getByRole("region",{name:"Day 1",exact:true}).getByText(/Check out Day 2/)).toBeVisible();

  await openSection("Budget");
  const budget=await editPracticalDay(1,"Edit expenses");
  const lodgeStay = budget.locator("form").filter({has: page.getByLabel("Lodge stay amount", {exact: true})});
  await lodgeStay.getByLabel("Lodge stay amount", {exact: true}).fill("90");
  await lodgeStay.getByLabel("Lodge stay currency", {exact: true}).fill("USD");
  await save(lodgeStay.getByRole("button", {name: "Save cost"}), "PATCH", sectionWrite);
  await expect(budget.getByText("Day subtotal · USD 90.00", {exact: true})).toBeVisible();
  await expect(budget.getByLabel("Lodge visit amount", {exact: true})).toHaveValue("");
  await closeEditor(budget);

  await openSection("Transport");
  async function saveLeg(transport:ReturnType<typeof page.getByRole>,from: string, to: string, minutes: string) {
    await transport.getByRole("combobox", {name: /^From\b/}).selectOption({label: from});
    await transport.getByRole("combobox", {name: /^To\b/}).selectOption({label: to});
    await transport.getByLabel("Minutes", {exact: true}).fill(minutes);
    await save(transport.getByRole("button", {name: "Save leg"}), "PATCH", sectionWrite);
    await expect(transport.getByText(from + " → " + to, {exact: true})).toBeVisible();
  }
  const transport=await editPracticalDay(1,"Edit legs");
  await saveLeg(transport,"Lodge", "Corner Café", "12");
  await saveLeg(transport,"Corner Café", "Park", "8");
  const firstLeg=transport.getByRole("listitem").filter({hasText:"Lodge → Corner Café"});
  await firstLeg.getByRole("button",{name:"Edit leg",exact:true}).click();
  await expect(transport.getByLabel("Minutes",{exact:true})).toHaveValue("12");
  await transport.getByLabel("Minutes",{exact:true}).fill("15");
  await save(transport.getByRole("button",{name:"Save leg",exact:true}),"PATCH",sectionWrite);
  await expect(firstLeg).toContainText("15 min");

  await page.reload();
  await openSection("Tips");
  await expect(tips.getByText("Pack a rain jacket.",{exact:true})).toBeVisible();
  const restoredTips=await editPracticalDay(1,"Edit tips");
  await expect(restoredTips.getByLabel("Corner Café visit tip")).toHaveValue("Ask for the house-roasted coffee.");
  await expect(restoredTips.locator("form").filter({has:page.getByRole("button",{name:"Remove tip Bring a map"})})
    .getByLabel("Tip advice")).toHaveValue("Download it before leaving the lodge.");
  await closeEditor(restoredTips);
  await page.getByRole("tab", {name: "Itinerary", exact: true}).click();
  const dayOne = page.getByRole("region", {name: "Day 1", exact: true});
  await dayOne.getByRole("button", {name: "Actions for Corner Café"}).click();
  await dayOne.getByRole("menuitem", {name: "Move to day…"}).click();
  await save(dayOne.getByRole("menuitem", {name: "Day 2"}), "PATCH", /\/guide\/days\/[^/]+\/items\/[^/]+\/position$/);
  await expect(dayOne.getByText("Corner Café", {exact: true})).toHaveCount(0);

  await page.getByRole("tab", {name: "Day 1", exact: true}).click();
  await openSection("Transport");
  const movedTransport=await editPracticalDay(1,"Edit legs");
  await expect(movedTransport.getByRole("button", {name: "Remove leg"})).toHaveCount(0);
  await saveLeg(movedTransport,"Lodge", "Park", "16");
  await closeEditor(movedTransport);
  await openSection("Budget");
  const restoredBudget=await editPracticalDay(1,"Edit expenses");
  await expect(restoredBudget.getByText("Day subtotal · USD 90.00",{exact:true})).toBeVisible();
  await closeEditor(restoredBudget);
  await expect(page.getByRole("region",{name:"Day 2",exact:true}).getByText("No expenses recorded")).toBeVisible();
  await openSection("Tips");
  const movedTips=await editPracticalDay(2,"Edit tips");
  await expect(movedTips.getByLabel("Corner Café visit tip")).toHaveValue("Ask for the house-roasted coffee.");
  await closeEditor(movedTips);
  await page.getByRole("tab", {name: "Itinerary", exact: true}).click();
  const dayTwo = page.getByRole("region", {name: "Day 2", exact: true});
  const workspace=page.getByRole("tablist",{name:"Guide workspace"});
  await workspace.getByRole("tab",{name:"Map",exact:true}).click();
  await page.getByLabel("Filter map by day").selectOption({label:"Day 2"});
  const mappedStops=page.getByRole("list",{name:"Mapped Guide stops"});
  const showStops=page.getByRole("button",{name:"Show stop list",exact:true});
  await expect(showStops.or(mappedStops)).toBeVisible();
  if(await showStops.isVisible())await showStops.click();
  await expect(mappedStops.getByRole("button")).toHaveCount(1);
  await mappedStops.getByRole("button",{name:"Day 2 · Corner Café",exact:true}).click();
  await page.getByRole("button",{name:"View in Plan",exact:true}).click();
  await expect(workspace.getByRole("tab",{name:"Plan",exact:true})).toHaveAttribute("aria-selected","true");
  await expect(dayTwo.getByRole("listitem").filter({hasText:"Corner Café"})).toBeFocused();
  await workspace.getByRole("tab",{name:"Map",exact:true}).click();
  await expect(page.getByLabel("Filter map by day").locator("option:checked")).toHaveText("Day 2");
  await workspace.getByRole("tab",{name:"Plan",exact:true}).click();
  await dayTwo.getByRole("button", {name: "Actions for Corner Café"}).click();
  await save(dayTwo.getByRole("menuitem", {name: "Remove from guide"}), "DELETE", /\/guide\/days\/[^/]+\/items\/[^/]+$/);

  const reader = await session("owner");
  const planResponse = await reader.request.get(base + "/collections/" + guide.id + "/guide");
  expect(planResponse.ok()).toBe(true);
  const {guide: saved} = await planResponse.json();
  const [first, second] = saved.sections;
  expect(saved.details.tipsNotes).toEqual([{type: "paragraph", children: [{type: "text", text: "Pack a rain jacket."}]}]);
  expect(first.blocks.items.map((item: {kind: string; localId: string}) => item.kind)).toEqual(["place", "note", "place"]);
  expect(first.blocks.transport.segments).toMatchObject([{
    fromLocalId: first.blocks.items[0].localId, toLocalId: first.blocks.items[2].localId, estimatedMinutes: 16,
  }]);
  expect(first.blocks.stay.accommodations).toMatchObject([{name: "Lodge", tips: "One overnight booking"}]);
  expect(first.blocks.budget.entries).toMatchObject([{
    localId: first.blocks.stay.accommodations[0].localId, budgetAmount: "90", budgetCurrency: "USD",
  }]);
  expect(second.blocks.items).toEqual([]);

  await page.getByRole("tab",{name:"Itinerary",exact:true}).click();
  await page.getByRole("button",{name:"Day 1 options",exact:true}).click();
  await page.getByRole("menuitem",{name:"Swap with another day",exact:true}).click();
  const swap=page.getByRole("dialog",{name:"Swap with another day",exact:true});
  await swap.getByRole("combobox",{name:"Destination day"}).selectOption(second.id);
  await expect(swap.getByText(/Choose or clear the affected checkout/)).toBeVisible();
  await expect(swap.getByRole("button",{name:"Apply day order",exact:true})).toBeDisabled();
  await swap.getByRole("button",{name:"Cancel",exact:true}).click();
  await openSection("Stay");
  const repairStay=await editPracticalDay(1,"Edit stays");
  const savedStay=repairStay.locator("form").filter({has:page.getByRole("heading",{name:"Lodge",exact:true})});
  await savedStay.getByLabel("Checkout day (optional)").selectOption({label:"Day 1"});
  await save(savedStay.getByRole("button",{name:"Save stay",exact:true}),"PATCH",sectionWrite);
  await closeEditor(repairStay);
  const {guide:repaired}=await (await reader.request.get(base+"/collections/"+guide.id+"/guide")).json();
  expect(repaired.sections[0].blocks.stay.checkoutDays).toEqual([{localId:first.blocks.stay.accommodations[0].localId,sectionId:first.id}]);

  await page.getByRole("tab",{name:"Itinerary",exact:true}).click();
  await page.getByRole("button",{name:"Day 1 options",exact:true}).click();
  await page.getByRole("menuitem",{name:"Swap with another day",exact:true}).click();
  await swap.getByRole("combobox",{name:"Destination day"}).selectOption(second.id);
  const swapped=page.waitForResponse(response=>response.request().method()==="PATCH"&&
    new URL(response.url()).pathname===base+"/collections/"+guide.id+"/guide/sections/order");
  await swap.getByRole("button",{name:"Apply day order",exact:true}).click();
  const swapResponse=await swapped;
  expect(swapResponse.ok(),await swapResponse.text()).toBe(true);
  await expect(swap).toHaveCount(0);
  const {guide:afterSwap}=await (await reader.request.get(base+"/collections/"+guide.id+"/guide")).json();
  expect(afterSwap.sections.map((row:{id:string})=>row.id)).toEqual([second.id,first.id]);
  expect(afterSwap.sections[1].blocks).toEqual(repaired.sections[0].blocks);
});

test("[T04] save a Guide estimate and standalone charges by currency",async({session})=>{
  const owner=await session("owner");
  const page=await owner.newPage();
  await page.goto("/recommendations/guides?new=1");
  const create=page.getByRole("dialog",{name:"New guide"});
  await create.getByLabel("Guide name",{exact:true}).fill("Bali expense plan");
  await create.getByRole("textbox",{name:/^Destination(?: \(optional\))?$/}).fill("Ubud");
  await create.getByLabel("Days").fill("1");
  await create.getByRole("button",{name:"Create guide"}).click();
  await expect(page.getByRole("heading",{name:"Bali expense plan",exact:true})).toBeVisible();
  const collectionId=new URL(page.url()).pathname.split("/").at(-1);
  const planPath=base+"/collections/"+collectionId+"/guide/plan";
  const planWrite=(response:Response)=>response.request().method()==="PATCH"&&new URL(response.url()).pathname===planPath;
  async function openBudget(){
    await page.getByRole("tab",{name:/^(\+ )?Budget$/}).click();
    const budget=page.getByRole("region",{name:"Budget",exact:true});
    await expect(budget).toBeVisible();
    return budget;
  }
  const openEstimate=async()=>{
    const budget=await openBudget();
    await budget.getByRole("button",{name:"Edit estimate",exact:true}).click();
    return page.getByRole("dialog",{name:"Edit estimate",exact:true});
  };
  const openExpenses=async()=>{
    await page.getByRole("region",{name:"Day 1",exact:true}).getByRole("button",{name:"Edit expenses",exact:true}).click();
    return page.getByRole("dialog",{name:"Edit expenses · Day 1",exact:true});
  };
  const initialBudget=await openBudget();
  const estimateConsent=initialBudget.getByRole("checkbox",{name:"Show estimate on public page"});
  await expect(estimateConsent).not.toBeChecked();
  const estimateEditor=await openEstimate();
  await expect(estimateEditor.getByRole("checkbox")).toHaveCount(0);
  await estimateEditor.getByLabel("Guide estimate",{exact:true}).fill("800");
  await estimateEditor.getByLabel("Estimate currency",{exact:true}).fill("JPY");
  await estimateEditor.getByRole("combobox",{name:/Estimate basis/}).selectOption("per-person");
  const estimate=page.waitForResponse(planWrite);
  await estimateEditor.getByRole("button",{name:"Save estimate",exact:true}).click();
  const savedEstimate=await estimate;
  expect(savedEstimate.ok(),await savedEstimate.text()).toBe(true);
  expect(savedEstimate.request().postDataJSON()).toMatchObject({changes:[{type:"details"}]});
  await expect(estimateEditor).toHaveCount(0);
  await page.reload();
  const reloadedEstimate=await openEstimate();
  await expect(reloadedEstimate.getByRole("combobox",{name:/Estimate basis/})).toHaveValue("per-person");
  await reloadedEstimate.getByRole("button",{name:"Close dialog",exact:true}).click();
  const dayBudget=await openExpenses();
  for(const [name,amount,currency] of [["Locker","0.005","KWD"],["Towel","0.006","KWD"],["Rail pass","800","JPY"]]){
    await dayBudget.getByLabel("Expense name",{exact:true}).fill(name);
    await dayBudget.getByLabel("Expense amount",{exact:true}).fill(amount);
    await dayBudget.getByLabel("Expense currency",{exact:true}).fill(currency);
    const expense=page.waitForResponse(planWrite);
    await dayBudget.getByRole("button",{name:"Add expense",exact:true}).click();
    const saved=await expense;
    expect(saved.ok(),await saved.text()).toBe(true);
    expect(saved.request().postDataJSON()).toMatchObject({changes:[{type:"section"}]});
    await expect(dayBudget.getByLabel(name+" name",{exact:true})).toHaveValue(name);
  }
  await expect(dayBudget.getByText(/Day subtotal.*KWD 0\.011.*JPY 800|Day subtotal.*JPY 800.*KWD 0\.011/)).toBeVisible();
  await page.reload();
  const restored=await openEstimate();
  await expect(restored.getByRole("combobox",{name:/Estimate basis/})).toHaveValue("per-person");
  await restored.getByRole("button",{name:"Close dialog",exact:true}).click();
  const consentSaved=page.waitForResponse(planWrite);
  await estimateConsent.click();
  const savedConsent=await consentSaved;
  expect(savedConsent.ok(),await savedConsent.text()).toBe(true);
  expect(savedConsent.request().postDataJSON()).toMatchObject({
    changes:[{type:"details",details:{budgetEstimatePublic:true}}],
  });
  await page.reload();
  await openBudget();
  await expect(estimateConsent).toBeChecked();
  const restoredBudget=await openExpenses();
  await expect(restoredBudget.getByText(/Day subtotal.*KWD 0\.011.*JPY 800|Day subtotal.*JPY 800.*KWD 0\.011/)).toBeVisible();
  await restoredBudget.getByRole("button",{name:"Remove expense Locker",exact:true}).click();
  await expect(restoredBudget.getByText(/Day subtotal.*KWD 0\.006.*JPY 800|Day subtotal.*JPY 800.*KWD 0\.006/)).toBeVisible();
});
