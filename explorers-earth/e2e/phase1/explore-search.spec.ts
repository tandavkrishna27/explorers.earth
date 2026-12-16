import {base,test,expect} from "./fixtures";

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
