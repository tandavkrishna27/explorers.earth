import {signIn} from "./google";
import type {BrowserContext} from "@playwright/test";
import {base,command,expect,test} from "./fixtures";
import {listFixture} from "./list-fixture";

async function post(ctx:BrowserContext,path:string,data:object) {
  const result=await command(ctx.request,"post",path,data);
  expect(result.ok(),path+" returned "+result.status()).toBeTruthy();
  return result.json();
}
async function movie(ctx:BrowserContext,title="Same title") {
  return (await post(ctx,"/entities/resolve",{kind:"manual",category:"movies",details:{title}})).entity.id;
}
async function connections(ctx:BrowserContext,path:string) {
  const res=await ctx.request.get(base+path+"/connections");
  expect(res.status()).toBe(200);
  return res.json();
}
const published = {visibility:"public", publicationState:"published"};
async function save(ctx:BrowserContext,id:string,data:object) {
  const response=await command(ctx.request,"put","/viewer/saved/"+id,data);
  expect(response.ok(), "Save returned "+response.status()).toBeTruthy();
  return response.json();
}

test("[R06] save a book with selected tips and live collections",async({session,owner,accounts})=>{
  const ctx=await session("owner"), visitor=await session("other");
  const {entity}=await post(ctx,"/entities/resolve",{kind:"manual",category:"books",details:{title:"Cloud atlas"}});
  async function book(source:BrowserContext,slug:string) {
    const {collection}=await post(source,"/collections",{category:"books",title:"Shelf "+slug,slug,...published});
    const {recommendation}=await post(source,"/recommendations",{category:"books",entityId:entity.id,
      collectionId:collection.id,expectedCollectionRevision:collection.revision,publicationState:"published",
      note:{version:1,format:"quill-html",html:"<p>Opinion "+slug+"</p>"}});
    return {collectionId:collection.id,id:recommendation.id};
  }
  const first=await book(ctx,"first"),second=await book(visitor,"second");
  const page=await visitor.newPage();
  await page.goto("/"+owner.handle+"/books/first");
  await page.getByRole("button",{name:/Cloud atlas/}).first().click();
  await page.getByRole("button",{name:"Save item",exact:true}).click();
  await expect(page.getByText("View saved",{exact:true})).toBeVisible();
  const library=async()=> (await (await visitor.request.get(base+"/viewer/saved")).json()).items;
  expect(await library()).toMatchObject([{sources:[]}]);
  await page.getByRole("button",{name:"Save tip",exact:true}).click();
  await expect(page.getByText("View saved",{exact:true})).toHaveCount(2);
  for(const item of [second,second]) await save(visitor,item.id,{kind:"recommendation",collectionId:item.collectionId});
  const guide=await post(ctx,"/collections",{category:"guides",title:"City guide",slug:"city-guide",...published});
  await save(visitor,guide.collection.id,{kind:"collection"});
  await save(visitor,first.collectionId,{kind:"collection"});
  expect(await library()).toHaveLength(3);
  await page.goto("/recommendations/saved");
  await expect(page.getByRole("article")).toHaveCount(3);
  await expect(page.getByText("Opinion first")).toBeVisible();
  await expect(page.getByText("Opinion second")).toBeVisible();
  await expect(page.getByRole("heading",{name:"City guide"})).toBeVisible();
  await expect(page.getByRole("heading",{name:"Shelf first"})).toBeVisible();
  const guest=await session("guest"), returning=await guest.newPage();
  await returning.goto("/"+owner.handle+"/books/first");
  await returning.getByRole("button",{name:/Cloud atlas/}).first().click();
  await signIn(returning,returning.getByRole("button",{name:"Save tip",exact:true}),accounts.callbackCode,"/recommendations/saved");
  await expect(returning.getByText(/Nothing saved/)).toBeVisible();
  await returning.getByRole("button",{name:"Confirm save"}).click();
  await expect(returning.getByText("Opinion first")).toBeVisible();
  const mine=await (await guest.request.get(base+"/viewer/saved")).json();
  expect(mine.items).toMatchObject([{sources:[{collectionId:first.collectionId,recommendationId:first.id}]}]);
  await returning.goto("/home");
  await returning.getByRole("button",{name:"Sign out",exact:true}).click();
  await expect(returning).toHaveURL("/login");
  for(const denied of [guest,await session("guest")]){
    expect((await denied.request.get(base+"/viewer/saved")).status()).toBe(401);
    const privatePage=await denied.newPage();
    await privatePage.goto("/recommendations/saved");
    await expect(privatePage.getByRole("button",{name:"Sign in with Google"})).toBeVisible();
    await expect(privatePage.getByRole("article")).toHaveCount(0);
  }
  expect(await library()).toHaveLength(3);
});

test("[R07] highlight two dishes on one restaurant",async({session})=>{
  const ctx=await session("owner");
  const {collection}=await post(ctx,"/collections",{category:"places",title:"Cafes",slug:"cafes",...published});
  const {entity}=await post(ctx,"/entities/resolve",{kind:"manual",category:"places",details:{title:"Meridian",latitude:1,longitude:2}});
  const {recommendation}=await post(ctx,"/recommendations",{category:"places",entityId:entity.id,collectionId:collection.id,
    expectedCollectionRevision:collection.revision,publicationState:"published",connections:{dishes:[{label:"Soup"},{label:"Cake"}]}});
  const page=await ctx.newPage();
  await page.goto("/recommendations/places/"+collection.id+"/edit/"+recommendation.id);
  for(const label of ["Soup","Cake"]){
    const row=page.locator("li").filter({hasText:label});
    await row.getByRole("button",{name:"Save dish"}).click();
    await expect(row.getByText("View saved")).toBeVisible();
  }
  await page.goto("/recommendations/saved");
  await expect(page.getByRole("article")).toHaveCount(1);
  await expect(page.getByRole("heading",{name:"Meridian"})).toBeVisible();
  await expect(page.getByText("Soup")).toBeVisible();
  await expect(page.getByText("Cake")).toBeVisible();
  const products=await listFixture(ctx,"products");
  const product=await post(ctx,"/entities/resolve",{kind:"manual",category:"products",
    details:{title:"Coffee beans",productUrl:"https://shop.example/coffee"}});
  const tip=await post(ctx,"/recommendations",{category:"products",entityId:product.entity.id,
    collectionId:products.id,expectedCollectionRevision:products.revision,publicationState:"published"});
  const target=await connections(ctx,"/recommendations/"+tip.recommendation.id);
  const place=await connections(ctx,"/recommendations/"+recommendation.id);
  await post(ctx,"/targets/"+place.targetId+"/connections",{links:[{targetId:target.targetId,collectionId:products.id}]});
  await save(ctx,tip.recommendation.id,{kind:"recommendation",collectionId:products.id});
  const catalog=await (await ctx.request.get(base+"/experience-catalog?intent=recommend&q=Hamta")).json();
  await save(ctx,catalog.items[0].targetId,{kind:"target"});
  await page.reload();
  await expect(page.getByRole("article")).toHaveCount(3);
  await expect(page.getByRole("heading",{name:"Coffee beans"})).toBeVisible();
  await expect(page.getByRole("heading",{name:"Hampta Pass"})).toBeVisible();
});

test("[R08] preserve private notes and recheck copied links",async({session,owner})=>{
  const ctx=await session("owner"),visitor=await session("other");
  const {collection}=await post(ctx,"/collections",{category:"movies",title:"Cinema",slug:"cinema",...published});
  const {recommendation}=await post(ctx,"/recommendations",{category:"movies",entityId:await movie(ctx,"Quiet film"),
    collectionId:collection.id,expectedCollectionRevision:collection.revision,publicationState:"published"});
  const path="/collections/"+collection.id;
  const revision=async()=> (await (await ctx.request.get(base+path+"/editable?status=active")).json()).collection.revision;
  const second=(await post(ctx,"/recommendations",{category:"movies",entityId:await movie(ctx,"Night sky"),
    collectionId:collection.id,expectedCollectionRevision:await revision(),publicationState:"published"})).recommendation;
  const page=await visitor.newPage();
  await page.goto("/"+owner.handle+"/movies/cinema");
  const click=(name:string)=>page.getByRole("button",{name,exact:true}).click();
  await click("Save list");
  await page.getByText("View saved",{exact:true}).click();
  await page.getByLabel("Private note").fill("Weekend plan");
  await click("Save note");
  await expect(page.getByText("Changes saved.")).toBeVisible();
  await click("Share original");
  await expect(page.getByLabel("Original link")).toHaveValue(new URL("/"+owner.handle+"/movies/cinema",page.url()).href);
  await click("Make a copy");
  const draft=page.getByRole("article").filter({hasText:"Private copy"});
  await expect(draft.getByText("Quiet film")).toBeVisible();
  await expect(draft.getByRole("link",{name:"Add my recommendation"})).toHaveAttribute("href",/^\/recommendations\/movies\/[a-f0-9-]+\/add$/);
  const first=draft.locator("section").first();
  await expect(first.getByLabel("Private note")).toHaveValue("");
  await first.getByLabel("Private note").fill("Own plan");
  await first.getByRole("button",{name:"Save note"}).click();
  await expect(page.getByText("Changes saved.")).toBeVisible();
  expect((await command(ctx.request,"patch",path+"/order",{expectedRevision:await revision(),
    orderedRecommendationIds:[second.id,recommendation.id]})).ok()).toBeTruthy();
  await page.reload();
  await expect(first.getByText("Quiet film")).toBeVisible();
  const current=await ctx.request.get(base+"/recommendations/"+recommendation.id+"/editable?status=active");
  recommendation.revision=(await current.json()).recommendation.revision;
  expect((await command(ctx.request,"delete","/recommendations/"+recommendation.id,{expectedRevision:recommendation.revision})).ok()).toBeTruthy();
  await page.reload();
  await expect(draft.getByText("Entry unavailable")).toBeVisible();
  await expect(first.getByLabel("Private note")).toHaveValue("Own plan");
  await expect(draft.getByText("Night sky")).toBeVisible();
  expect((await command(ctx.request,"patch",path,{expectedRevision:await revision(),visibility:"private"})).ok()).toBeTruthy();
  await page.reload();
  await expect(draft.getByText("Entry unavailable")).toHaveCount(2);
  await expect(draft.getByText("Night sky")).toHaveCount(0);
  await expect(first.getByLabel("Private note")).toHaveValue("Own plan");
  await expect(page.getByRole("button",{name:"Share original"})).toHaveCount(0);
  await expect(page.getByLabel("Private note").first()).toHaveValue("Weekend plan");
  const author=await ctx.newPage();
  await author.goto("/recommendations/saved");
  await expect(author.getByText(/Nothing saved/)).toBeVisible();
});
