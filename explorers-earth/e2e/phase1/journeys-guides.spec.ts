import {readFile} from "node:fs/promises";
import jsQR from "jsqr";
import {base,test,expect,command} from "./fixtures";

test("[T01] atomic Guide creation and day boundaries on a phone",async({session})=>{
  const context=await session("owner");
  const page=await context.newPage();
  await page.setViewportSize({width:390,height:844});
  await page.goto("/recommendations/guides?new=1");
  const themeDialog=page.getByRole("dialog",{name:"New guide"});
  await themeDialog.getByRole("radio",{name:"Theme"}).check();
  await themeDialog.getByLabel("Title").fill("Phase 1 Theme Guide");
  await expect(themeDialog.getByLabel("Days")).toHaveCount(0);
  const themeCreated=page.waitForResponse(response=>response.url().endsWith("/api/explorers/v1/guides")&&response.request().method()==="POST");
  await themeDialog.getByRole("button",{name:"Create guide"}).click();
  expect((await (await themeCreated).json()).affectedSectionIds).toEqual([]);
  for(const days of [1,7,25,60]){
    await page.goto("/recommendations/guides?new=1");
    const dialog=page.getByRole("dialog",{name:"New guide"});
    const title="Phase 1 Guide "+days;
    await dialog.getByLabel("Title").fill(title);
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
    await page.reload();
    await expect(page.getByRole("heading",{level:1,name:title})).toBeVisible();
    const plan=await context.request.get(base+"/collections/"+result.collectionId+"/guide/plan");
    expect(plan.ok()).toBeTruthy();
    expect((await plan.json()).plan.sectionCount).toBe(days);
  }
});


test("[T02] copy a Guide and revoke its scanned restricted link",async({session})=>{
  const owner=await session("owner");
  const guest=await session("guest");
  const page=await owner.newPage();
  await page.goto("/recommendations/guides?new=1");
  const dialog=page.getByRole("dialog",{name:"New guide"});
  await dialog.getByRole("radio",{name:"Theme"}).check();
  await dialog.getByLabel("Title").fill("Bali ideas");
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
  await page.getByLabel("Audience",{exact:true}).selectOption("link");
  await page.getByRole("button",{name:"Save audience",exact:true}).click();
  await page.getByRole("button",{name:"Get link",exact:true}).click();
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
  await page.getByLabel("Audience",{exact:true}).selectOption("private");
  await page.getByRole("button",{name:"Save audience",exact:true}).click();
  await expect(page.getByRole("button",{name:"Save audience",exact:true})).toHaveCount(0);
  const parsed=new URL(url);
  const targetId=parsed.pathname.split("/").pop();
  const revoked=await command(guest.request,"post","/links/exchange",{targetId,token:parsed.hash.slice(1)});
  expect(revoked.status()).toBe(404);
  const afterRevocation=await guest.newPage();
  await afterRevocation.goto(url);
  await expect(afterRevocation.getByText(/unavailable/i).first()).toBeVisible();
  await expect(afterRevocation.getByRole("heading",{name:"Bali ideas",exact:true})).toHaveCount(0);
});
