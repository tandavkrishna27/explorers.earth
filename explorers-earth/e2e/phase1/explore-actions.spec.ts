import {base,test,expect} from "./fixtures";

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
  const opinion=alex.locator("..");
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
