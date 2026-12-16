import {base,test,expect,origin} from "./fixtures";

test("[X09] combine Books, a title and a public profile in either order",async({session})=>{
  const owner=await session("owner");
  const page=await owner.newPage();
  const book="Explore reading fixture";
  await page.goto("/explore");
  await page.getByRole("button",{name:"books",exact:true}).click();
  await page.getByRole("searchbox",{name:"Search recommendations"}).fill(book);
  await page.getByRole("button",{name:"Search",exact:true}).click();
  const card=page.getByRole("button",{name:book,exact:true});
  await card.click();
  await expect(page.getByText("Maya’s reading note")).toBeVisible();
  await expect(page.getByText("Alex’s reading note")).toBeVisible();
  await page.getByRole("button",{name:"Back to results"}).click();
  const expectAuthor=async()=>{
    const response=page.waitForResponse(value=>{
      const url=new URL(value.url());
      return url.pathname===base+"/public/explore"&&url.searchParams.has("author")&&url.searchParams.get("query")===book;
    });
    await page.getByRole("searchbox",{name:"Recommended by"}).fill("Maya Explorer");
    await page.getByRole("button",{name:/Maya Explorer · @/}).click();
    return (await (await response).json()).list.items.map((item:{targetId:string})=>item.targetId);
  };
  const first=await expectAuthor();
  expect(first).toHaveLength(1);
  await page.getByRole("button",{name:"Clear Maya Explorer"}).click();
  await expect(page.getByRole("searchbox",{name:"Search recommendations"})).toHaveValue(book);
  await expect(page.getByRole("button",{name:"books",exact:true})).toHaveAttribute("aria-pressed","true");
  await page.reload();
  await page.getByRole("searchbox",{name:"Recommended by"}).fill("Maya Explorer");
  await page.getByRole("button",{name:/Maya Explorer · @/}).click();
  await page.getByRole("button",{name:"books",exact:true}).click();
  await page.getByRole("searchbox",{name:"Search recommendations"}).fill(book);
  const reverse=page.waitForResponse(value=>{
    const url=new URL(value.url());
    return url.pathname===base+"/public/explore"&&url.searchParams.has("author")&&url.searchParams.get("query")===book;
  });
  await page.getByRole("button",{name:"Search",exact:true}).click();
  expect((await (await reverse).json()).list.items.map((item:{targetId:string})=>item.targetId)).toEqual(first);
});

test("[X11] keep the latest public profile suggestions after a delayed response",async({session,accounts})=>{
  const owner=await session("owner");
  const other=await session("other");
  const page=await owner.newPage();
  await page.goto("/explore");
  const search=page.getByRole("searchbox",{name:"Recommended by"});
  let release=()=>{};
  const hold=new Promise<void>(resolve=>{release=resolve;});
  const isBroad=(url:URL)=>url.pathname===base+"/public/explore/profiles"&&url.searchParams.get("query")==="Explorer";
  let sawBroad=()=>{};
  const pending=new Promise<void>(resolve=>{sawBroad=resolve;});
  await page.route(isBroad,async route=>{
    const response=await route.fetch();
    sawBroad();
    await hold;
    await route.fulfill({response});
  },{times:1});
  try{
    await search.fill("Explorer");
    await pending;
    await search.fill("Maya Explorer");
    await expect(page.getByRole("button",{name:/Maya Explorer · @/})).toBeVisible();
    const stale=page.waitForResponse(response=>isBroad(new URL(response.url())));
    release();
    await stale;
    await expect(page.getByRole("button",{name:/Alex Explorer · @/})).toHaveCount(0);
    await search.fill("Explorer");
    await expect(page.getByRole("button",{name:/Explorer · @/})).toHaveCount(4);
    await page.getByRole("button",{name:"More profiles",exact:true}).click();
    await expect(page.getByRole("button",{name:/Explorer · @/})).toHaveCount(6);
    const otherHandle=accounts.other.handle;
    const linked=await other.request.get(base+"/me");
    const {account}=await linked.json();
    const changed=await other.request.patch(base+"/account",{headers:{Origin:origin,"X-Expected-Profile":account.id},
      data:{expectedRevision:account.revision,publicProfile:false}});
    expect(changed.ok()).toBe(true);
    await page.getByRole("button",{name:"Preview Alex Explorer",exact:true}).click();
    await expect(page.getByRole("button",{name:/Alex Explorer · @/})).toHaveCount(0);
    await expect(page.getByRole("region",{name:"Public profile preview"})).toHaveCount(0);
    await search.fill("Alex Explorer");
    await expect(page.getByText("No public profiles match.")).toBeVisible();
    await expect(page.getByRole("button",{name:"Alex Explorer · @"+otherHandle})).toHaveCount(0);
  }finally{release();}
});
