import { expect } from "vitest";
import type { Page } from "../../../../explorers-earth/node_modules/playwright";
import { adminApi } from "../../admin/auth/attempts";
export function profileControls(page:Page,linked:string,handle:string){

  const button = (name:string) => page.getByRole("button",{name,exact:true});
  const review = async (action:string) => {
    await button("Review profile").click();
    await button(action).click();
    const dialog = page.getByRole("dialog",{name:action,exact:true});
    await dialog.waitFor();
    return dialog;
  };
  const preview = async (reason:string) => {
    await page.getByRole("combobox",{name:"Reason",exact:true}).selectOption(reason);
    const response = page.waitForResponse(r => new URL(r.url()).pathname === adminApi+"/actions/preview");
    await button("Preview change").click();
    const result = await response;
    expect(result.status()).toBe(200);
    expect(result.headers()["cache-control"]).toContain("no-store");
    const details = await result.json();
    await page.getByLabel("Confirmation",{exact:true}).waitFor();
    expect(details.confirmation).toBe(handle);
    return details.confirmation as string;
  };
  const apply = async (reason:string) => {
    const handle = await preview(reason);
    const field = page.getByLabel("Confirmation",{exact:true});
    await field.fill("wrong-profile");
    expect(await button("Apply change").isDisabled()).toBe(true);
    await field.fill(handle);
    const receipt = page.waitForResponse(r => new URL(r.url()).pathname === adminApi+"/actions/commit");
    const refresh = page.waitForResponse(r => new URL(r.url()).pathname === adminApi+"/accounts/"+linked);
    await button("Apply change").click();
    const response = await receipt;
    expect(response.status()).toBe(200);
    expect((await response.json()).state).toBe("applied");
    expect((await refresh).status()).toBe(200);
    await page.getByRole("dialog").waitFor({state:"hidden"});
    await button("Review profile").waitFor();
  };

  return {button,review,preview,apply};
}
