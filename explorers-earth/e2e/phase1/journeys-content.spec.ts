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
