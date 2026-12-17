import {base,test,expect} from "./fixtures";
import type {Locator,Page} from "@playwright/test";

async function tabTo(page:Page, target:Locator){
  for(let step=0;step<60;step++){
    if(await target.evaluate(node=>node===document.activeElement))return;
    await page.keyboard.press("Tab");
  }
  await expect(target).toBeFocused();
}

test("[D03] use Explore search and return from previews with the keyboard",async({session})=>{
  const visitor=await session("guest");
  const page=await visitor.newPage();
  await page.goto("/explore");
  const search=page.getByRole("searchbox",{name:"Search recommendations"});
  const author=page.getByRole("searchbox",{name:"Recommended by"});
  const preview=page.getByRole("button",{name:"Preview Maya Explorer"});
  await expect(search).toBeVisible();
  await tabTo(page,search);
  await page.keyboard.type("Explore reading");
  await page.keyboard.press("Enter");
  await tabTo(page,author);
  await page.keyboard.type("Maya Explorer");
  await expect(preview).toBeVisible();
  await tabTo(page,preview);
  await page.keyboard.press("Enter");
  const panel=page.getByRole("region",{name:"Public profile preview"});
  await expect(panel).toBeVisible();
  await tabTo(page,panel.getByRole("button",{name:"Show their recommendations"}));
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(preview).toBeFocused();
  const book=page.getByRole("button",{name:"Explore reading fixture",exact:true});
  await tabTo(page,book);
  await page.keyboard.press("Enter");
  const heading=page.getByRole("heading",{name:"Explore reading fixture",exact:true});
  await expect(heading).toBeFocused();
  const back=page.getByRole("button",{name:"Back to results"});
  await tabTo(page,back);
  await page.keyboard.press("Enter");
  await expect(book).toBeFocused();
  await expect(search).toHaveValue("Explore reading");
});


test("[D01] keep Explore search and detail controls within four viewport widths",async({session})=>{
  const visitor=await session("guest");
  const page=await visitor.newPage();
  await page.goto("/explore");
  const search=page.getByRole("searchbox",{name:"Search recommendations"});
  const result=page.getByRole("button",{name:"Explore reading fixture",exact:true});
  const back=page.getByRole("button",{name:"Back to results",exact:true});
  await search.fill("Explore reading");
  await search.press("Enter");
  await expect(result).toBeVisible();
  for(const width of [320,390,768,1360]){
    await page.setViewportSize({width,height:844});
    await expect(search).toBeVisible();
    await result.click();
    await expect(page.getByRole("heading",{name:"Explore reading fixture",exact:true})).toBeVisible();
    const bounds=await back.boundingBox();
    expect(bounds).not.toBeNull();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x+bounds!.width).toBeLessThanOrEqual(width);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await back.click();
    await expect(result).toBeFocused();
  }
  await expect(search).toHaveValue("Explore reading");
});


test("[D05] retain Explore search draft through resize and detail retry",async({session})=>{
  const visitor=await session("guest");
  const page=await visitor.newPage();
  await page.goto("/explore");
  const results=page.getByRole("region",{name:"Explore results"});
  const search=page.getByRole("searchbox",{name:"Search recommendations"});
  const book=results.getByRole("button",{name:"Explore reading fixture",exact:true});
  await search.fill("Explore reading");
  await search.press("Enter");
  await expect(book).toBeVisible();

  const draft="A walking and reading list to finish planning when this connection returns";
  await search.fill(draft);
  const detailRequest=(url:URL)=>url.pathname.startsWith(base+"/public/explore/targets/");
  const disconnected=(route:import("@playwright/test").Route)=>route.abort("connectionreset");
  await page.route(detailRequest,disconnected);
  await book.click();
  await expect(results.getByRole("alert")).toContainText("This recommendation is unavailable.");
  await page.setViewportSize({width:390,height:844});
  await page.getByRole("button",{name:"Map view",exact:true}).click();
  const retry=results.getByRole("button",{name:"Try again",exact:true});
  await expect(retry).toHaveCount(1);
  await expect(retry).toBeVisible();
  await page.unroute(detailRequest,disconnected);
  await retry.click();
  await expect(results.getByRole("heading",{name:"Explore reading fixture",exact:true})).toBeVisible();
  await page.setViewportSize({width:844,height:390});
  await page.getByRole("button",{name:"List view",exact:true}).click();
  const back=results.getByRole("button",{name:"Back to results",exact:true});
  await expect(back).toHaveCount(1);
  await back.click();
  await expect(book).toBeFocused();
  await expect(search).toHaveValue(draft);
});
