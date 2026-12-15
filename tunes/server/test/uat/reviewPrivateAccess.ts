import { expect } from "vitest";
import type { Page } from "../../../../explorers-earth/node_modules/playwright";
import { adminApi } from "../../admin/auth/attempts";
export async function reviewPrivateAccess(page:Page,guide:Page,origin:string,winter:{id:string},accountId:string) {

  const visit=async(choice:string)=>{
    await page.goto(origin+"/super-admin/accounts");
    await page.getByRole("button",{name:"Continue with Google"}).click();
    await page.getByRole("button",{name:choice,exact:true}).click();
  };
  await visit("Different account");
  await page.getByRole("heading",{name:"Access unavailable"}).waitFor();
  await visit("Test founder");
  // A user row can also mention the account name. Require the account route
  // and capture its HTTP status separately from the rendered heading.
  const account=page.locator('a[href="/super-admin/accounts/'+accountId+'"]');
  const [loaded]=await Promise.all([
    page.waitForResponse(r=>new URL(r.url()).pathname===adminApi+"/accounts/"+accountId),
    account.filter({hasText:"River Club"}).first().click()
  ]);
  expect(loaded.status()).toBe(200);
  await page.getByRole("heading",{name:"River Club"}).waitFor();
  const library=page.getByRole("navigation",{name:"Account sections"}).getByRole("link",{name:"Content"});
  await library.click();
  const visible=page.getByText("Reading by the river",{exact:true}).first();
  const draft=page.getByText("Winter reading shortlist",{exact:true}).first();
  await visible.waitFor();
  expect(await draft.count()).toBe(0);
  const inspect=async()=>{
    await page.getByRole("button",{name:"Inspect as founder"}).click();
    await page.getByLabel("Purpose").selectOption("support");
    await page.getByRole("button",{name:"Open inspection"}).click();
  };
  await inspect();
  const verify=page.getByRole("button",{name:"Verify with Google"});
  const end=page.getByRole("button",{name:"End inspection"});
  await verify.or(end).waitFor();
  if(await verify.isVisible()){
    await verify.click();
    await page.getByRole("button",{name:"Test founder",exact:true}).click();
    await library.click();
    await inspect();
  }
  await draft.waitFor();
  await end.click();
  await draft.waitFor({state:"detached"});
  await visible.waitFor();
  await page.getByRole("link",{name:"Links & QR"}).click();
  await page.getByRole("button",{name:"Show QR code"}).click();
  await page.getByRole("button",{name:"Download QR code"}).click();
  await guide.getByText(/Saved .*review-qr-.*\.png/).waitFor({timeout:6000});
  await page.getByRole("link",{name:"Today",exact:true}).first().click();
  const due=page.getByRole("link",{name:/Due restrictions/});
  await due.waitFor();
  expect(await due.innerText()).toContain("1");
  const response=page.waitForResponse(r=>new URL(r.url()).pathname===adminApi+"/holds/query" &&
    r.request().postDataJSON()?.status==="due");
  await due.click();
  const queue=await response;
  expect(queue.status()).toBe(200);
  expect(queue.headers()["cache-control"]).toContain("no-store");
  expect(await queue.json()).toMatchObject({total:1,items:[{type:"list",targetId:winter.id,due:true}]});
  expect(await queue.text()).not.toContain("Winter reading shortlist");
  await page.getByRole("link",{name:/List.*River Club/}).click();
  await page.getByRole("heading",{name:"Restriction details"}).waitFor();
  await page.getByRole("button",{name:"Inspect as founder"}).waitFor();
  expect(await draft.count()).toBe(0);
  await inspect();
  await draft.waitFor();
  await end.click();
  await draft.waitFor({state:"detached"});
  await page.getByRole("link",{name:"Back to reviews"}).click();
  await page.getByRole("link",{name:/List.*River Club/}).waitFor();
}
