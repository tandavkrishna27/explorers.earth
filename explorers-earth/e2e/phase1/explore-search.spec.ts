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

test("[X12] restore the Books list and author filter after viewing a book",async({session,accounts})=>{
  const guest=await session("guest");
  const page=await guest.newPage();
  await page.goto("/explore");
  const books=page.getByRole("button",{name:"books",exact:true});
  const lists=page.getByRole("button",{name:"Lists",exact:true});
  const items=page.getByRole("button",{name:"Items",exact:true});
  const search=page.getByRole("searchbox",{name:"Search recommendations"});
  await books.click();
  await page.getByRole("searchbox",{name:"Recommended by"}).fill("Maya Explorer");
  await page.getByRole("button",{name:/Maya Explorer · @/}).click();
  await search.fill("the");
  await page.getByRole("button",{name:"Search",exact:true}).click();
  await lists.click();

  const result=page.getByRole("button",{name:"Weekend reads",exact:true});
  const author=page.getByRole("button",{name:"Clear Maya Explorer",exact:true});
  const entries=page.getByRole("list",{name:"Published list entries"}).getByRole("listitem");
  const expected=["The Hobbit","Dune","The Fellowship of the Ring"];
  const expectList=async()=>{
    await expect(entries.getByRole("button")).toHaveText(expected);
    await expect(entries.filter({hasText:"Matches search"}).getByRole("button")).toHaveText([expected[0],expected[2]]);
    await expect(page.getByText("3 visible entries · 2 matching",{exact:true})).toBeVisible();
    await expect(page.getByText("The Secret Book",{exact:true})).toHaveCount(0);
    await expect(author).toBeVisible();
  };
  await expect(result).toHaveCount(1);
  await result.click();
  await expectList();
  await entries.getByRole("button",{name:"The Hobbit",exact:true}).click();
  await expect(page.getByRole("heading",{name:"The Hobbit",exact:true})).toBeVisible();
  await expect(author).toBeVisible();
  await page.getByRole("button",{name:"Back to list",exact:true}).click();
  await expectList();
  await page.getByRole("button",{name:"Back to results",exact:true}).click();
  await expect(result).toHaveCount(1);
  await expect(lists).toHaveAttribute("aria-pressed","true");
  await expect(books).toHaveAttribute("aria-pressed","true");
  await expect(search).toHaveValue("the");
  await expect(author).toBeVisible();

  await items.click();
  await page.getByRole("button",{name:"The Hobbit",exact:true}).click();
  await page.getByRole("button",{name:"Source list: Weekend reads",exact:true}).click();
  await expectList();
  await page.getByRole("button",{name:"Back to recommendation",exact:true}).click();
  await page.getByRole("link",{name:"Weekend reads",exact:true}).click();
  await expect(page).toHaveURL("/"+accounts.owner.handle+"/books/weekend-reads");
  await expect(page.getByRole("heading",{name:"Weekend reads",exact:true})).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("heading",{name:"The Hobbit",exact:true})).toBeVisible();
  await expect(author).toBeVisible();
  await expect(search).toHaveValue("the");

  await page.getByRole("button",{name:"Back to results",exact:true}).click();
  await search.fill("Explore reading fixture");
  await page.getByRole("button",{name:"Search",exact:true}).click();
  await page.getByRole("button",{name:"Explore reading fixture",exact:true}).click();
  await page.getByRole("button",{name:"Also recommended by 1 other",exact:true}).click();
  const alex=page.getByRole("listitem").filter({hasText:"Alex’s reading note"});
  await alex.getByRole("button",{name:"Source list: Explore reading list",exact:true}).click();
  await expect(page.getByRole("link",{name:"Open public list",exact:true}))
    .toHaveAttribute("href","/"+accounts.other.handle+"/books/explore-reading-list");
  await expect(author).toBeVisible();
  await entries.getByRole("button",{name:"Explore reading fixture",exact:true}).click();
  await expect(page.getByText("Alex’s reading note",{exact:true})).toBeVisible();
  await expect(author).toBeVisible();
});


test("[X14] return to a later result and discard an abandoned continuation",async({session})=>{
  const visitor=await session("guest");
  const page=await visitor.newPage();
  await page.goto("/explore");
  const search=page.getByRole("searchbox",{name:"Search recommendations"});
  const results=page.getByRole("region",{name:"Explore results"});
  const cards=results.getByRole("heading").filter({has:page.getByRole("button",{name:/^Trail reading /})});
  const more=results.getByRole("button",{name:"Load more results",exact:true});
  const find=async(term:string)=>{
    await search.fill(term);
    await search.press("Enter");
  };
  await page.getByRole("button",{name:"books",exact:true}).click();
  await find("Trail reading");
  await expect(cards).toHaveCount(24);
  await more.click();
  await expect(cards).toHaveCount(30);
  const titles=await cards.allTextContents();
  expect(new Set(titles).size).toBe(30);

  const late=results.getByRole("button",{name:titles[27],exact:true});
  await late.click();
  await expect(results.getByRole("heading",{name:titles[27],exact:true})).toBeFocused();
  await results.getByRole("button",{name:"Back to results"}).click();
  await expect(late).toBeFocused();
  expect(await cards.allTextContents()).toEqual(titles);

  const isContinuation=(url:URL)=>url.pathname===base+"/public/explore"&&url.searchParams.has("cursor");
  await find("Coastal field notes");
  await expect(results.getByRole("button",{name:"Coastal field notes",exact:true})).toBeVisible();
  await find("Trail reading");
  await expect(cards).toHaveCount(24);
  let unblock=()=>{};
  let fetched=()=>{};
  const blocked=new Promise<void>(resolve=>{unblock=resolve;});
  const requested=new Promise<void>(resolve=>{fetched=resolve;});
  await page.route(isContinuation,async route=>{
    const response=await route.fetch();
    fetched();
    await blocked;
    await route.fulfill({response});
  },{times:1});
  try{
    await more.click();
    await requested;
    await find("Coastal field notes");
    await expect(results.getByRole("button",{name:"Coastal field notes",exact:true})).toBeVisible();
    await find("Trail reading");
    await expect(cards).toHaveCount(24);
    await expect(more).toBeEnabled();
    const consumed=page.waitForResponse(response=>isContinuation(new URL(response.url())));
    unblock();
    await (await consumed).finished();
    await more.click();
    await expect(cards).toHaveCount(30);
    expect(await cards.allTextContents()).toEqual(titles);
  }finally{unblock();}
});


test("[X08] retain area and author while switching mapped categories",async({session,accounts})=>{
  const visitor=await session("guest");
  const page=await visitor.newPage();
  await page.goto("/explore");
  const results=page.getByRole("region",{name:"Explore results"});
  const map=page.getByRole("region",{name:"Recommendation map"});
  const category=(name:string)=>page.getByRole("button",{name,exact:true});
  const area=[114,-1,116,1];
  const selectArea=async()=>{
    await map.getByTestId("provider-map").evaluate((node,[west,south,east,north])=>
      node.dispatchEvent(new CustomEvent("fixture-camera",{detail:{
        bounds:{west,south,east,north},center:{lat:0,lng:115},zoom:12,
      }})),area);
    await map.getByRole("button",{name:"Search this area",exact:true}).click();
  };
  const change=async(action:()=>Promise<void>,categories:string,scoped:boolean)=>{
    const response=page.waitForResponse(result=>{
      const url=new URL(result.url());
      return url.pathname===base+"/public/explore"&&!url.searchParams.has("viewport")&&
        url.searchParams.get("categories")===categories&&url.searchParams.has("listViewport")===scoped;
    });
    await action();
    const result=await response;
    expect(result.ok()).toBe(true);
    const {list}=await result.json();
    expect(list.scope).toBe(scoped?"map-area":"worldwide");
    return list.items as {targetId:string;title:string}[];
  };
  await category("places").click();
  await category("experiences").click();
  await category("Map view").click();
  await page.getByRole("searchbox",{name:"Recommended by"}).fill("Maya Explorer");
  await page.getByRole("button",{name:"Maya Explorer · @"+accounts.owner.handle,exact:true}).click();
  await expect(category("Clear Maya Explorer")).toBeVisible();
  const both=await change(selectArea,"places,experiences",true);
  expect(both.map(item=>item.title).sort()).toEqual(["Explorer Café","Sunrise surf lesson"]);
  const experiences=await change(()=>category("places").click(),"experiences",true);
  expect(experiences).toEqual(both.filter(item=>item.title==="Sunrise surf lesson"));
  await expect(results.getByRole("button",{name:"Search worldwide",exact:true})).toBeVisible();
  await category("books").click();
  const books=await change(()=>category("experiences").click(),"books",false);
  expect(books.map(item=>item.title)).toEqual(["Explore reading fixture"]);
  await expect(category("Clear Maya Explorer")).toBeVisible();
  await expect(results.getByRole("button",{name:"Search worldwide",exact:true})).toHaveCount(0);
});
