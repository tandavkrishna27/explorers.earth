import { createRequire } from "node:module";
import type { Page } from "../../../../explorers-earth/node_modules/playwright";
import { expect } from "vitest";
import { adminApi } from "../../admin/auth/attempts";

const jsQR = createRequire(new URL("../../../../explorers-earth/package.json",import.meta.url))("jsqr") as
  (data:Uint8ClampedArray,width:number,height:number)=>{data:string}|null;

export async function reviewDirectory(page: Page) {
  const heading = (name:string) => page.getByRole("heading",{name,exact:true});
  const crumbs = page.getByRole("navigation",{name:"Breadcrumbs"});
  const email = "river-club@example.invalid";
  for (const term of ["Alex Rivera",email,"River Club","@river-club"]) {
    await page.keyboard.press("Control+k");
    const search = page.getByRole("searchbox",{name:"Search workspace"});
    await search.fill(term);
    const result = page.getByRole("option",{name:term === "Alex Rivera" ? /Alex Rivera/ : /River Club/}).first();
    await result.waitFor();
    expect(await result.textContent()).toContain(email);
    expect(decodeURIComponent(page.url())).not.toContain(email);
    if (term !== "@river-club") {
      await search.press("Escape");
      await search.waitFor({state:"hidden"});
    } else {
      await search.press("ArrowDown");
      await search.press("Enter");
    }
  }
  await heading("River Club").waitFor();
  await page.getByText(/We host weekend walks along the river/).waitFor();
  await page.getByRole("link",{name:/Alex Rivera/}).click();
  await heading("Alex Rivera").waitFor();
  await page.getByText(email,{exact:true}).waitFor();
  await heading("Access & Security").waitFor();
  await heading("Sign-in history").waitFor();
  await heading("Managed accounts (1)").waitFor();
  await page.getByRole("button",{name:"Copy user ID"}).waitFor();
  expect(await page.locator(".record-title .avatar").textContent()).toBe("AR");
  await page.getByRole("navigation",{name:"User sections"}).getByRole("link",{name:"Activity"}).click();
  await page.getByText("Sign in",{exact:true}).first().waitFor();
  await crumbs.getByRole("link",{name:"Users",exact:true}).click();
  await page.getByRole("link",{name:/Rae Lee/}).first().click();
  await heading("Managed accounts (2)").waitFor();
  await page.getByText(/Ownership needs review/).waitFor();
  for (const name of [/North Loft/, /North Studio/]) {
    await page.getByRole("link",{name}).first().waitFor();
  }
  await crumbs.getByRole("link",{name:"Users",exact:true}).click();
  await page.getByRole("link",{name:/Alex Rivera/}).first().click();
  await heading("Alex Rivera").waitFor();
  await page.getByRole("link",{name:/River Club/}).first().click();
  await heading("River Club").waitFor();
  const tabs = page.getByRole("navigation",{name:"Account sections"});
  await tabs.getByRole("link",{name:"Activity",exact:true}).click();
  await page.getByText("Profile updated",{exact:true}).first().waitFor();
  await tabs.getByRole("link",{name:"Content",exact:true}).click();
  for (const title of ["Reading by the river","A riverside weekend","The Little Ferries"]) {
    const item = page.getByRole("link").filter({has:page.getByText(title,{exact:true})});
    await item.getByText(/\d{2}:\d{2} UTC/).waitFor();
  }
  expect(await page.getByRole("navigation",{name:"Content categories"}).getByRole("link").count()).toBe(8);
  await page.getByRole("link",{name:/Browse category Books/}).click();
  await page.getByRole("link",{name:/Reading by the river/}).click();
  await page.getByRole("heading",{name:"Reading by the river",exact:true,level:2}).waitFor();
  await page.getByRole("link",{name:"The Little Ferries",exact:true}).click();
  await page.getByRole("heading",{name:"The Little Ferries",exact:true,level:2}).waitFor();
  await page.getByRole("link",{name:"Back to content",exact:true}).click();
  await page.getByRole("heading",{name:"Reading by the river",exact:true,level:2}).waitFor();
  await page.getByRole("link",{name:"Back to content",exact:true}).click();
  await heading("Books").waitFor();
  await tabs.getByRole("link",{name:"Links & QR"}).click();
  await page.getByRole("combobox",{name:"Destination"}).selectOption("list");
  const listPreview = page.waitForResponse(response =>
    new URL(response.url()).pathname === adminApi+"/public-view" && response.request().postDataJSON()?.type === "list");
  await page.getByRole("combobox",{name:"List",exact:true}).selectOption({label:"Reading by the river"});
  const {url,qrUrl} = await (await listPreview).json();
  expect(url).toBe(new URL(page.url()).origin+"/river-club/books/reading-by-the-river");
  const qr = new URL(qrUrl);
  expect(qr.origin+qr.pathname).toBe(url);
  expect(qr.searchParams.get("utm_source")).toBe("qr_code_scan");
  expect(qr.searchParams.get("utm_medium")).toBe("qr_code");
  await page.getByText(url,{exact:true}).first().waitFor();
  await page.getByRole("button",{name:"Show QR code"}).click();
  const code = await page.locator("canvas").first().evaluate((canvas:HTMLCanvasElement)=>{
    const {width,height}=canvas;
    const pixels=canvas.getContext("2d")!.getImageData(0,0,width,height);
    return {width,height,data:Array.from(pixels.data)};
  });
  expect(jsQR(Uint8ClampedArray.from(code.data),code.width,code.height)?.data).toBe(qrUrl);

  // Leaving the record must release the inspection before another account is opened.
  await tabs.getByRole("link",{name:"Content",exact:true}).click();
  await page.getByRole("button",{name:"Inspect as founder"}).click();
  await page.getByLabel("Purpose").selectOption("support");
  await page.getByRole("button",{name:"Open inspection"}).click();
  const draft=page.getByText("Winter reading shortlist",{exact:true}).first();
  await draft.waitFor();
  const closed=page.waitForResponse(r=>new URL(r.url()).pathname===adminApi+"/inspections/close");

  await crumbs.getByRole("link",{name:"Accounts",exact:true}).click();
  expect((await closed).ok()).toBe(true);
  await draft.waitFor({state:"detached"});
  for (const [name,detail] of [["Mira Reads","Creator"],["Studio Fern","Creator"],["Jun Park","Personal"],
    ["River Club","Business"],["Reserved Profile","Disconnected"],["Unclaimed Profile","Unknown"]]) {
    const row = page.getByRole("link").filter({hasText:name}).first();
    await row.waitFor();
    expect(await row.textContent()).toContain(detail);
  }
  await page.getByRole("link",{name:/North Loft/}).first().click();
  await heading("North Loft").waitFor();
  await page.getByText(/@north-loft · Suspended/).waitFor();
  await page.getByText("Restricted",{exact:true}).first().waitFor();

  await page.getByRole("navigation",{name:"Workspace"}).getByRole("link",{name:"Content",exact:true}).click();
  const search = page.getByRole("searchbox",{name:"Search content"});
  await search.fill("Reading by the river");
  const table = page.getByRole("table",{name:"Content results"});
  const titleSort = table.getByRole("button",{name:"Title",exact:true});
  await table.getByRole("link",{name:"Reading by the river",exact:true}).waitFor();
  await titleSort.click();
  await table.getByRole("columnheader",{name:"Title",exact:true}).waitFor();
  expect(await table.getByRole("columnheader",{name:"Title",exact:true}).getAttribute("aria-sort")).toBe("ascending");
  await table.getByRole("link",{name:"Reading by the river",exact:true}).click();
  await page.getByRole("heading",{name:"Reading by the river",exact:true,level:2}).waitFor();
  await page.getByRole("link",{name:"Back to content",exact:true}).click();
  expect(await search.inputValue()).toBe("Reading by the river");
}
