import {base,test,expect} from "./fixtures";

test("[X01] open the gated worldwide Explore list",async({session})=>{
  const owner=await session("owner");
  const page=await owner.newPage();
  await page.setViewportSize({width:390,height:844});
  await page.goto("/explore");
  await expect(page.getByRole("heading",{name:"Explore",exact:true})).toBeVisible();
  await expect(page.getByRole("button",{name:"Items",exact:true})).toHaveAttribute("aria-pressed","true");
  await page.getByRole("button",{name:"books",exact:true}).click();
  await page.getByRole("button",{name:"Lists",exact:true}).click();
  await expect(page.getByRole("button",{name:"books",exact:true})).toHaveAttribute("aria-pressed","true");
  await expect(page.getByText("No recommendations match these filters.")).toBeVisible();
  const sorted=page.waitForResponse(response=>new URL(response.url()).searchParams.get("sort")==="recent"&&
    new URL(response.url()).pathname===base+"/public/explore");
  await page.getByLabel("Sort",{exact:true}).selectOption("recent");
  expect((await sorted).ok()).toBe(true);
  await expect(page.getByRole("button",{name:"books",exact:true})).toHaveAttribute("aria-pressed","true");
  const places=page.waitForResponse(response=>{
    const url=new URL(response.url());
    return url.pathname===base+"/public/explore"&&url.searchParams.has("viewport");
  });
  await page.getByRole("button",{name:"Items",exact:true}).click();
  await page.getByRole("button",{name:"books",exact:true}).click();
  await page.getByRole("button",{name:"Map view",exact:true}).click();
  await expect(page.getByTestId("provider-map")).toBeVisible();
  expect((await places).ok()).toBe(true);
  await expect(page.getByRole("button",{name:"Your account"})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(390);
  await page.setViewportSize({width:1360,height:900});
  const results=await page.getByRole("region",{name:"Explore results"}).boundingBox();
  const map=await page.getByRole("region",{name:"Recommendation map"}).boundingBox();
  expect(results!.x+results!.width).toBeLessThan(map!.x);
  const result=await owner.request.get(base+"/public/explore");
  expect((await result.json()).list.scope).toBe("worldwide");
});
