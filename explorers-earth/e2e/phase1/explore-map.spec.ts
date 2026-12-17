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
  await expect(page.getByRole("button",{name:"Explore reading list",exact:true})).toHaveCount(2);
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
  const smaller=page.getByRole("button",{name:"Show less of the results"});
  const larger=page.getByRole("button",{name:"Show more of the results"});
  await smaller.click();
  await expect(page.getByLabel("Sort",{exact:true})).toBeHidden();
  await expect(page.getByTestId("provider-map")).toBeVisible();
  await larger.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Sort",{exact:true})).toBeVisible();
  await larger.click();
  await expect(larger).toBeDisabled();
  const grip=await page.getByText("Results",{exact:true}).boundingBox();
  expect(grip).not.toBeNull();
  await page.mouse.move(grip!.x+5,grip!.y+5);
  await page.mouse.down();
  await page.mouse.move(grip!.x+5,grip!.y+60,{steps:5});
  await page.mouse.up();
  await expect(larger).toBeEnabled();
  await page.getByRole("button",{name:"List view",exact:true}).click();
  await expect(page.getByTestId("provider-map")).toBeHidden();
  await expect(page.getByRole("button",{name:"Items",exact:true})).toHaveAttribute("aria-pressed","true");
  await page.getByRole("button",{name:"Map view",exact:true}).click();
  await expect(page.getByTestId("provider-map")).toBeVisible();
  await page.setViewportSize({width:1360,height:900});
  const results=await page.getByRole("region",{name:"Explore results"}).boundingBox();
  const map=await page.getByRole("region",{name:"Recommendation map"}).boundingBox();
  expect(results!.x+results!.width).toBeLessThan(map!.x);
  await page.getByRole("button",{name:"Search this area",exact:true}).click();
  await expect(page.getByText("Showing recommendations in the selected area.",{exact:false})).toBeVisible();
  await expect(page.getByRole("button",{name:"Explore reading fixture",exact:true})).toHaveCount(0);
  await page.getByRole("button",{name:"Search worldwide"}).click();
  await expect(page.getByRole("button",{name:"Explore reading fixture",exact:true})).toBeVisible();
  const person=page.getByRole("searchbox",{name:"Recommended by"});
  await person.fill("Maya Explorer");
  await page.getByRole("button",{name:/Maya Explorer · @/}).click();
  const item=page.getByRole("button",{name:"Explore reading fixture",exact:true});
  await item.click();
  await expect(page.getByText("Maya’s reading note")).toBeVisible();
  await expect(page.getByText("Alex’s reading note")).toBeHidden();
  await page.getByRole("button",{name:"Also recommended by 1 other"}).click();
  await expect(page.getByText("Alex’s reading note")).toBeVisible();
  await page.getByRole("button",{name:"Save item",exact:true}).click();
  await expect(page.getByRole("link",{name:"View saved"})).toBeVisible();
  await page.getByRole("button",{name:"Back to results"}).click();
  await expect(item).toBeFocused();
  await expect(page.getByRole("button",{name:"Clear Maya Explorer"})).toBeVisible();
  const result=await owner.request.get(base+"/public/explore");
  expect((await result.json()).list.scope).toBe("worldwide");
});

test("[X02] preserve headerless Explore controls and filters across layouts",async({session})=>{
  const owner=await session("owner");
  const page=await owner.newPage();
  await page.goto("/explore");
  await expect(page.getByRole("link",{name:"Explorers.earth",exact:true})).toBeVisible();
  await expect(page.getByRole("button",{name:"Your account"})).toBeVisible();
  await expect(page.getByRole("searchbox",{name:"Search recommendations"})).toHaveCount(1);
  await expect(page.getByRole("searchbox",{name:"Recommended by"})).toHaveCount(1);
  await expect(page.getByRole("combobox")).toHaveCount(1);
  await page.getByRole("button",{name:"books",exact:true}).click();
  await page.getByRole("button",{name:"Lists",exact:true}).click();
  await page.getByLabel("Sort",{exact:true}).selectOption("recent");
  await page.getByRole("button",{name:"Map view",exact:true}).click();
  const results=await page.getByRole("region",{name:"Explore results"}).boundingBox();
  const map=await page.getByRole("region",{name:"Recommendation map"}).boundingBox();
  expect(results!.x+results!.width).toBeLessThan(map!.x);
  await page.setViewportSize({width:320,height:720});
  await expect(page.getByRole("button",{name:"Your account"})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(320);
  await page.getByRole("button",{name:"List view",exact:true}).click();
  await expect(page.getByRole("button",{name:"books",exact:true})).toHaveAttribute("aria-pressed","true");
  await expect(page.getByRole("button",{name:"Lists",exact:true})).toHaveAttribute("aria-pressed","true");
  await expect(page.getByLabel("Sort",{exact:true})).toHaveValue("recent");
  await expect(page.getByRole("button",{name:"Explore reading list",exact:true})).toHaveCount(2);
});

test("[X05] open the same public Place from a marker and a result",async({session})=>{
  const owner=await session("owner");
  const page=await owner.newPage();
  await page.goto("/explore");
  await page.getByRole("button",{name:"places",exact:true}).click();
  await page.getByRole("button",{name:"Map view",exact:true}).click();
  const map=page.getByRole("region",{name:"Recommendation map"});
  const marker=map.getByRole("button",{name:"Explorer Café",exact:true});
  await expect(marker).toBeVisible();
  await marker.focus();
  await page.keyboard.press("Enter");
  const preview=map.getByRole("region",{name:"Mapped recommendations"});
  await expect(preview).toBeVisible();
  await preview.getByRole("button",{name:"Close",exact:true}).click();
  await expect(preview).toBeHidden();
  await expect(marker).toBeFocused();
  await marker.click();
  await preview.getByRole("button",{name:"Explorer Café",exact:true}).click();
  const results=page.getByRole("region",{name:"Explore results"});
  await expect(results.getByRole("heading",{name:"Explorer Café",exact:true})).toBeVisible();
  await expect(results.getByText("Bali",{exact:true})).toBeVisible();
  await results.getByRole("button",{name:"Back to results"}).click();
  await results.getByRole("button",{name:"Explorer Café",exact:true}).click();
  await expect(results.getByRole("heading",{name:"Explorer Café",exact:true})).toBeVisible();
  await expect(results.getByText("Bali",{exact:true})).toBeVisible();
});

test("[X03] resize the mobile Explore sheet and restore the selected Place",async({session})=>{
  const owner=await session("owner");
  const page=await owner.newPage();
  await page.setViewportSize({width:390,height:844});
  await page.goto("/explore");
  await page.getByRole("button",{name:"places",exact:true}).click();
  await page.getByRole("button",{name:"Map view",exact:true}).click();
  const smaller=page.getByRole("button",{name:"Show less of the results"});
  const larger=page.getByRole("button",{name:"Show more of the results"});
  await smaller.click();
  await expect(smaller).toBeDisabled();
  await expect(page.getByLabel("Sort",{exact:true})).toBeHidden();
  await larger.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Sort",{exact:true})).toBeVisible();
  const grip=await page.getByText("Results",{exact:true}).boundingBox();
  expect(grip).not.toBeNull();
  await page.mouse.move(grip!.x+5,grip!.y+5);
  await page.mouse.down();
  await page.mouse.move(grip!.x+5,grip!.y-55,{steps:5});
  await page.mouse.up();
  await expect(larger).toBeDisabled();
  await smaller.click();
  await smaller.click();
  const map=page.getByRole("region",{name:"Recommendation map"});
  await map.getByRole("button",{name:"Explorer Café",exact:true}).click();
  const preview=map.getByRole("region",{name:"Mapped recommendations"});
  await expect(preview.getByRole("button",{name:"Explorer Café",exact:true})).toBeVisible();
  await page.getByRole("button",{name:"List view",exact:true}).click();
  await expect(preview).toBeHidden();
  await expect(page.getByRole("button",{name:"places",exact:true})).toHaveAttribute("aria-pressed","true");
  await page.getByRole("button",{name:"Map view",exact:true}).click();
  await expect(preview.getByRole("button",{name:"Explorer Café",exact:true})).toBeVisible();
});

async function moveFixtureMap(page:import("@playwright/test").Page,bounds:[number,number,number,number],zoom:number){
  const [west,south,east,north]=bounds;
  const response=page.waitForResponse(result=>{
    const url=new URL(result.url());
    return url.pathname===base+"/public/explore"&&url.searchParams.get("zoom")===String(zoom)&&
      url.searchParams.get("viewport")===bounds.map(value=>value.toFixed(4)).join(",");
  });
  await page.getByTestId("provider-map").evaluate((node,detail)=>{
    node.dispatchEvent(new CustomEvent("fixture-camera",{detail}));
  },{bounds:{west,south,east,north},center:{lat:(south+north)/2,lng:(west+east)/2},zoom});
  const result=await response;
  expect(result.ok()).toBe(true);
  return (await result.json()).map.groups as {targetIds:string[]}[];
}

test("[X07] preserve the Place detail and filters while changing map areas",async({session})=>{
  const owner=await session("owner");
  const page=await owner.newPage();
  await page.goto("/explore");
  await page.getByRole("button",{name:"places",exact:true}).click();
  await page.getByRole("searchbox",{name:"Search recommendations"}).fill("Café");
  await page.getByRole("button",{name:"Search",exact:true}).click();
  await page.getByRole("button",{name:"Map view",exact:true}).click();
  const map=page.getByRole("region",{name:"Recommendation map"});
  const results=page.getByRole("region",{name:"Explore results"});
  const bali:[number,number,number,number]=[114.9,-0.2,115.2,0.2];
  await moveFixtureMap(page,bali,12);
  await map.getByRole("button",{name:"Explorer Café",exact:true}).click();
  await map.getByRole("region",{name:"Mapped recommendations"}).getByRole("button",{name:"Explorer Café",exact:true}).click();
  await expect(results.getByRole("heading",{name:"Explorer Café",exact:true})).toBeVisible();
  const farther:[number,number,number,number]=[115.4,-0.2,115.8,0.2];
  expect(await moveFixtureMap(page,farther,12)).toHaveLength(0);
  await expect(results.getByRole("heading",{name:"Explorer Café",exact:true})).toBeVisible();
  await page.getByRole("button",{name:"Search this area",exact:true}).click();
  await expect(results.getByRole("heading",{name:"Explorer Café",exact:true})).toBeVisible();
  await results.getByRole("button",{name:"Back to results"}).click();
  await expect(results.getByText("No recommendations match these filters.")).toBeVisible();
  await expect(page.getByRole("searchbox",{name:"Search recommendations"})).toHaveValue("Café");
  await expect(page.getByRole("button",{name:"places",exact:true})).toHaveAttribute("aria-pressed","true");
  await moveFixtureMap(page,bali,12);
  await expect(results.getByText("No recommendations match these filters.")).toBeVisible();
  await page.getByRole("button",{name:"Search this area",exact:true}).click();
  await expect(results.getByRole("button",{name:"Explorer Café",exact:true})).toBeVisible();
});

test("[X04] retain distinct Place counts as the map zooms in and out",async({session})=>{
  const owner=await session("owner");
  const page=await owner.newPage();
  await page.goto("/explore");
  await page.getByRole("button",{name:"places",exact:true}).click();
  await page.getByRole("button",{name:"Map view",exact:true}).click();
  const world:[number,number,number,number]=[60,-10,125,35];
  const regional=await moveFixtureMap(page,world,2);
  const stableIds=regional.flatMap(group=>group.targetIds).sort();
  expect(new Set(stableIds).size).toBe(5);
  expect(regional.some(group=>group.targetIds.length>1)).toBe(true);
  const delhi:[number,number,number,number]=[77.15,28.57,77.28,28.76];
  const city=await moveFixtureMap(page,delhi,14);
  expect(city).toHaveLength(3);
  expect(city.every(group=>group.targetIds.length===1)).toBe(true);
  await page.setViewportSize({width:768,height:900});
  const wideAgain=await moveFixtureMap(page,world,3);
  expect(wideAgain.flatMap(group=>group.targetIds).sort()).toEqual(stableIds);
  const regionalAgain=await moveFixtureMap(page,world,2);
  expect(regionalAgain).toEqual(regional);
});

test("[X06] step through coincident Places and reach the last result",async({session})=>{
  const owner=await session("owner");
  const page=await owner.newPage();
  await page.goto("/explore");
  await page.getByRole("button",{name:"places",exact:true}).click();
  await page.getByRole("button",{name:"Map view",exact:true}).click();
  const area:[number,number,number,number]=[114.9,-0.2,115.2,0.2];
  const markers=await moveFixtureMap(page,area,17);
  expect(markers.filter(group=>group.targetIds.length===2)).toHaveLength(1);
  const map=page.getByRole("region",{name:"Recommendation map"});
  await map.getByRole("button",{name:"2 mapped recommendations",exact:true}).click();
  const preview=map.getByRole("region",{name:"Mapped recommendations"});
  await expect(preview.getByRole("status")).toHaveText("1 of 2");
  await expect(preview.getByRole("button",{name:"Previous place"})).toBeDisabled();
  await preview.getByRole("button",{name:"Next place"}).click();
  await expect(preview.getByRole("status")).toHaveText("2 of 2");
  await expect(preview.getByRole("button",{name:"Next place"})).toBeDisabled();
  const last=preview.getByRole("button",{name:/^(Explorer Café|Second Café)$/});
  const title=await last.innerText();
  await last.click();
  const results=page.getByRole("region",{name:"Explore results"});
  await expect(results.getByRole("heading",{name:title,exact:true})).toBeVisible();
  await results.getByRole("button",{name:"Back to results"}).click();
  await page.getByRole("button",{name:"List view",exact:true}).click();
  await results.getByRole("button",{name:title,exact:true}).click();
  await expect(results.getByRole("heading",{name:title,exact:true})).toBeVisible();
});

test("[X16] map only reviewed public Experience stops",async({session})=>{
  const owner=await session("owner");
  const page=await owner.newPage();
  await page.goto("/explore");
  await page.getByRole("button",{name:"experiences",exact:true}).click();
  await page.getByRole("button",{name:"Map view",exact:true}).click();
  const map=page.getByRole("region",{name:"Recommendation map"});
  const results=page.getByRole("region",{name:"Explore results"});
  await expect(map.getByTestId("provider-map")).toBeVisible();
  expect(await moveFixtureMap(page,[114,-1,116,1],12)).toHaveLength(1);
  await expect(map.getByRole("button",{name:"Sunrise surf lesson",exact:true})).toBeVisible();
  await map.getByRole("button",{name:"Search this area",exact:true}).click();
  await expect(results.getByRole("button",{name:"Sunrise surf lesson",exact:true})).toBeVisible();

  expect(await moveFixtureMap(page,[76,-1,78,1],12)).toHaveLength(0);
  await expect(map.getByRole("button",{name:"Sunrise surf lesson",exact:true})).toHaveCount(0);
  await map.getByRole("button",{name:"Search this area",exact:true}).click();
  await expect(results.getByText("No recommendations match these filters.")).toBeVisible();
  await results.getByRole("button",{name:"Search worldwide",exact:true}).click();
  await expect(results.getByRole("button",{name:"Sunrise surf lesson",exact:true})).toBeVisible();
});


test("[X17] keep repeated Experience stops distinct from area and private logistics",async({session})=>{
  const visitor=await session("guest");
  const page=await visitor.newPage();
  await page.goto("/explore");
  await page.getByRole("button",{name:"experiences",exact:true}).click();
  await page.getByRole("button",{name:"Map view",exact:true}).click();
  const map=page.getByRole("region",{name:"Recommendation map"});
  const results=page.getByRole("region",{name:"Explore results"});
  await expect(map.getByTestId("provider-map")).toBeVisible();

  const all=await moveFixtureMap(page,[-1,-1,7,1],2);
  const targetIds=all.flatMap(group=>group.targetIds);
  expect(new Set(targetIds).size).toBe(1);
  const equator=await moveFixtureMap(page,[-1,-1,1,1],17);
  expect(equator).toEqual([expect.objectContaining({latitude:0,longitude:0,targetIds:[targetIds[0]]})]);
  const marker=map.getByRole("button",{name:"Sunrise surf lesson",exact:true});
  await marker.click();
  await map.getByRole("region",{name:"Mapped recommendations"})
    .getByRole("button",{name:"Sunrise surf lesson",exact:true}).click();
  await expect(results.getByRole("heading",{name:"Sunrise surf lesson",exact:true})).toBeVisible();
  await results.getByRole("region",{name:"Hosted dates"}).getByRole("button").first().click();
  const date=results.getByRole("region",{name:"Hosted date"});
  await expect(date.getByRole("button",{name:"Join free",exact:true})).toBeVisible();
  await expect(date.getByText("Fixture meeting")).toHaveCount(0);
  await date.getByRole("button",{name:"Back to recommendation"}).click();
  await results.getByRole("button",{name:"Back to results"}).click();

  const second=await moveFixtureMap(page,[2,-1,4,1],17);
  expect(second).toEqual([expect.objectContaining({latitude:0,longitude:3,targetIds:equator[0].targetIds})]);
  expect(await moveFixtureMap(page,[5,-1,7,1],17)).toEqual([]);
  await map.getByRole("button",{name:"Search this area",exact:true}).click();
  await expect(results.getByText("No recommendations match these filters.")).toBeVisible();
  await results.getByRole("button",{name:"Search worldwide",exact:true}).click();
  await expect(results.getByRole("button",{name:"Sunrise surf lesson",exact:true})).toBeVisible();
});
