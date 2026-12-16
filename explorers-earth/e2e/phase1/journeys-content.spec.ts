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
async function add(ctx:BrowserContext,list:string,entityId:string,text:string,revision=1) {
  return (await post(ctx,"/recommendations",{category:"movies",entityId,collectionId:list,
    expectedCollectionRevision:revision,note:{version:1,format:"quill-html",html:"<p>"+text+"</p>"}})).recommendation;
}
async function read(ctx:BrowserContext,id:string) {
  const res=await ctx.request.get(base+"/recommendations/"+id+"/editable?status=active");
  expect(res.status()).toBe(200);
  return (await res.json()).recommendation;
}

test("[R01] edit reorder archive and restore",async({session})=>{
  const ctx=await session("owner"), list=await listFixture(ctx,"movies");
  // Subject access alone must not enable the new connection endpoints.
  expect((await ctx.request.get(base+"/collections/"+list.id+"/connections")).status()).toBe(404);
  const a=await add(ctx,list.id,await movie(ctx,"First film"),"Initial");
  const b=await add(ctx,list.id,await movie(ctx,"Second film"),"Second",2);
  const page=await ctx.newPage();
  for(const text of ["First edit","Second edit"]){
    await page.goto(list.path+"/edit/"+a.id);
    await page.locator(".bio-editor .ql-editor").fill(text);
    await page.getByRole("button",{name:"Save",exact:true}).click();
    await expect(page).toHaveURL(url=>url.pathname===list.path);
    expect((await read(ctx,a.id)).note.html).toContain(text);
  }
  const path="/collections/"+list.id;
  const current=await ctx.request.get(base+path+"/editable?status=active");
  const order=await command(ctx.request,"patch",path+"/order",{expectedRevision:(await current.json()).collection.revision,orderedRecommendationIds:[b.id,a.id]});
  expect(order.status()).toBe(200);
  const revision=(await order.json()).collection.revision;
  expect((await command(ctx.request,"delete",path,{expectedRevision:revision})).ok()).toBeTruthy();
  await post(ctx,path+"/restore",{expectedRevision:revision+1});
  await page.reload();
  await expect(page.getByText("First film",{exact:true}).first()).toBeVisible();
  expect((await read(ctx,a.id)).note.html).toContain("Second edit");
});

test("[R02] exact repeat and distinct manual item",async({session})=>{
  const ctx=await session("owner"), list=await listFixture(ctx,"movies");
  const id=await movie(ctx);
  const [a,b]=await Promise.all([add(ctx,list.id,id,"First"),add(ctx,list.id,id,"Second")]);
  expect(b.id).toBe(a.id);
  const original=await read(ctx,a.id);
  expect((await add(ctx,list.id,id,"Overwrite")).id).toBe(a.id);
  expect((await read(ctx,a.id)).note).toEqual(original.note);
  const different=await movie(ctx);
  expect(different).not.toBe(id);
  expect((await add(ctx,list.id,different,"Different",2)).id).not.toBe(a.id);
  const page=await ctx.newPage();
  await page.goto(list.path);
  await expect(page.getByText("Same title",{exact:true})).toHaveCount(2);
});

test("[R03] independent authors and lists",async({session})=>{
  const a=await session("owner"), b=await session("other");
  const first=await listFixture(a,"movies"),second=await listFixture(a,"movies"),other=await listFixture(b,"movies");
  const entity=await movie(a,"Shared film");
  const one=await add(a,first.id,entity,"First author");
  const two=await add(a,second.id,entity,"Another list");
  const theirs=await add(b,other.id,entity,"Other author");
  expect(new Set([one.id,two.id,theirs.id]).size).toBe(3);
  const page=await b.newPage();
  await page.goto(other.path+"/edit/"+theirs.id);
  await expect(page.locator(".bio-editor .ql-editor")).toHaveText("Other author");
  expect((await b.request.get(base+"/recommendations/"+one.id+"/editable?status=active")).status()).toBe(404);
  expect((await command(a.request,"delete","/recommendations/"+one.id,{expectedRevision:one.revision})).ok()).toBeTruthy();
  expect((await read(a,two.id)).note.html).toContain("Another list");
  await page.reload();
  await expect(page.locator(".bio-editor .ql-editor")).toHaveText("Other author");
});

async function connections(ctx:BrowserContext,path:string) {
  const res=await ctx.request.get(base+path+"/connections");
  expect(res.status()).toBe(200);
  return res.json();
}

test("[R04] create a place with references and dishes",async({session})=>{
  const ctx=await session("owner"), list=await listFixture(ctx,"places");
  const products=await listFixture(ctx,"products");
  const page=await ctx.newPage();
  await page.goto(list.path+"/add");
  await page.getByRole("button",{name:/add manually/i}).click();
  await page.getByLabel("Place name").fill("Café Meridian");
  const click=(name:string)=>page.getByRole("button",{name,exact:true}).click();
  await click("New reference");
  await page.getByLabel("Reference title").fill("Cancelled");
  await click("Cancel reference");
  for(const [type,label] of [["book","Island stories"],["experience","Coffee class"],["app","Temporary"]]){
    await click("New reference");
    await page.getByRole("combobox",{name:"Reference type"}).selectOption(type);
    await page.getByLabel("Reference title").fill(label);
    await click("Add reference");
  }
  await click("Unlink Temporary");
  for(const dish of ["Soup","Cake"]){
    await page.getByLabel("Dish name").fill(dish);
    await click("Add dish");
  }
  await page.getByLabel("Find an item or list").fill(products.title);
  await page.getByRole("button",{name:/My list of products/}).click();
  await expect(page.getByLabel("Place name")).toHaveValue("Café Meridian");
  const response=page.waitForResponse(r=>r.url().endsWith(base+"/recommendations") && r.request().method()==="POST");
  await click("Save");
  const saved=await response;
  expect(saved.ok(),String(saved.status())).toBe(true);
  const id=(await saved.json()).recommendation.id;
  const path="/recommendations/"+id;
  const detail=await connections(ctx,path);
  expect(detail.edges.map((e:{title:string})=>e.title).sort()).toEqual(["Coffee class","Island stories",products.title]);
  expect(detail.dishes.map((d:{label:string})=>d.label).sort()).toEqual(["Cake","Soup"]);
  const book=detail.edges.find((e:{title:string})=>e.title==="Island stories");
  expect((await command(ctx.request,"delete","/connections/"+book.id,{})).ok()).toBeTruthy();
  expect((await connections(ctx,path)).edges).toHaveLength(2);
});

test("[R05] navigate one hop with explicit membership",async({session})=>{
  const ctx=await session("owner"), other=await session("other"), guest=await session("guest");
  const a=await listFixture(ctx,"movies"), b=await listFixture(ctx,"books");
  const x=await add(ctx,a.id,await movie(ctx,"First"),"A");
  const y=await add(ctx,a.id,await movie(ctx,"Second"),"B",2);
  const target=async(path:string)=> (await connections(ctx,path)).targetId;
  const [left,right,first,second]=await Promise.all(["/collections/"+a.id,"/collections/"+b.id,
    "/recommendations/"+x.id,"/recommendations/"+y.id].map(target));
  const path=(id:string)=>"/targets/"+id+"/connections";
  const tip=(targetId:string)=>({targetId,collectionId:a.id});
  await post(ctx,path(left),{links:[{targetId:right},tip(first)]});
  await post(ctx,path(first),{links:[{targetId:right},tip(second)]});
  await post(ctx,path(second),{links:[tip(first)]});
  expect((await command(ctx.request,"post",path(first),{links:[tip(first)]})).ok()).toBe(false);
  for(const role of [other,guest]) expect([401,403,404]).toContain((await role.request.get(base+path(first))).status());
  const detail=await connections(ctx,"/targets/"+first);
  expect(detail.edges).toHaveLength(2);
  expect(detail.reverse).toHaveLength(2);
  expect(detail.edges[0]).not.toHaveProperty("edges");
  expect((await connections(ctx,"/targets/"+right)).reverse).toHaveLength(2);
  const page=await ctx.newPage();
  await page.goto(a.path);
  await page.getByText("Manage",{exact:true}).click();
  const panel=page.getByRole("group",{name:"Connected recommendations (optional)"});
  await expect(panel.getByRole("button",{name:"Explore",exact:true})).toHaveCount(2);
  await panel.locator("li").filter({hasText:"First"}).getByRole("button",{name:"Explore",exact:true}).click();
  await expect(panel.getByRole("button",{name:/^Second/})).toBeVisible();
  await panel.getByRole("button",{name:/^Second/}).click();
  await expect(panel.getByRole("button",{name:/^First/})).toBeVisible();
  await panel.getByRole("button",{name:"Close preview"}).click();
  await expect(panel.getByRole("button",{name:"Close preview"})).toHaveCount(0);
});
