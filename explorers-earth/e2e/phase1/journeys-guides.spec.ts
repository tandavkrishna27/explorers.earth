import {base,test,expect} from "./fixtures";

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
