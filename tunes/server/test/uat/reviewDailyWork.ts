import type { Page } from "../../../../explorers-earth/node_modules/playwright";
import { expect } from "vitest";

// This path is exercised only in headless mode and never records founder acceptance.
export async function reviewDailyWork(page: Page, supportEnabled=false) {
  const workspace=page.getByRole("navigation",{name:"Workspace"});
  const navigate=async(name:string)=>{
    if (!await workspace.isVisible()) await page.getByRole("button",{name:"Toggle navigation"}).click();
    await workspace.getByRole("link",{name,exact:true}).click();
  };
  const heading=(name:string)=>page.getByRole("heading",{name,exact:true});
  const fits=async(name:string)=>{
    expect(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth+1),name).toBe(true);
  };
  const metric=async(name:string,value:string)=>{
    const stat=page.locator(".m-stat").filter({has:page.getByText(name,{exact:true})});
    await stat.getByText(value,{exact:true}).first().waitFor();
  };
  const errors:string[]=[];
  page.on("pageerror",error=>errors.push(error.name));
  await navigate("Today");
  if (supportEnabled) await heading("Investigations needing review · 2").waitFor();
  else await page.getByText(/Support queue unavailable/).waitFor();
  await page.getByRole("link",{name:"Open diagnostics"}).click();
  await heading("Service checks").waitFor();
  await heading("Maintenance").waitFor();
  await fits("Operations");
  await navigate("Analytics");
  await heading("Visitor activity").waitFor();
  for(const name of ["New users","New accounts","Onboarded now"]){
    await page.getByText(name,{exact:true}).first().waitFor();
  }
  const range=page.getByLabel("Date range");
  await range.selectOption("7");
  await metric("Views","843");
  await metric("QR views","178");
  await range.selectOption("30");
  await metric("Views","2,223");
  await metric("QR views","470");
  await page.getByRole("link",{name:"Traffic details"}).click();
  await page.getByRole("link",{name:"Map views"}).waitFor();
  expect(await range.inputValue()).toBe("30");
  const source=page.getByRole("combobox",{name:"Source",exact:true});
  await source.selectOption({index:1});
  await page.getByText("Open QR map to clear source",{exact:true}).waitFor();
  await source.selectOption("");
  await metric("QR views","470");
  await page.getByLabel("Chart metric").selectOption("qr");
  await heading("QR views by UTC day").waitFor();
  await range.selectOption("7");
  await metric("QR views","178");
  expect(new URL(page.url()).pathname).toBe("/super-admin/analytics/traffic");
  await page.getByRole("link",{name:"Map views"}).click();
  await heading("Views by country").waitFor();
  await page.getByRole("button",{name:"Country",exact:true}).click();
  await page.getByRole("button",{name:"Count",exact:true}).click();
  await page.getByRole("button",{name:"India",exact:true}).click();
  await heading("India · 273 views").waitFor();
  await page.getByRole("row").filter({hasText:"Unknown"}).getByText("92",{exact:true}).waitFor();
  await page.setViewportSize({width:390,height:844});
  const atlas=page.getByLabel("Country distribution",{exact:true});
  const mapControls=page.getByRole("group",{name:"Map controls"});
  const zoomIn=mapControls.getByRole("button",{name:"Zoom in"});
  const zoomOut=mapControls.getByRole("button",{name:"Zoom out"});
  await atlas.waitFor({state:"visible"});
  expect(await zoomOut.isEnabled()).toBe(false);
  await zoomIn.click();
  expect(await zoomOut.isEnabled()).toBe(true);
  await mapControls.getByRole("button",{name:"Reset"}).click();
  expect(await zoomOut.isEnabled()).toBe(false);
  await atlas.getByRole("button",{name:"India · 273",exact:true}).press("Enter");
  await heading("India · 273 views").waitFor();
  await fits("Mobile map and country table");
  await page.getByRole("combobox",{name:/^Layer/}).selectOption("qr");
  await heading("QR views by country").waitFor();
  await atlas.waitFor({state:"visible"});
  await fits("Mobile QR map");
  await page.setViewportSize({width:1400,height:890});
  await fits("Desktop QR map");
  await page.setViewportSize({width:390,height:844});
  await navigate("Audit");
  await page.getByText("Filter events").click();
  await page.getByLabel("From (UTC)",{exact:true}).fill("2026-12-11T09:00");
  await page.getByLabel("Until (UTC)",{exact:true}).fill("2026-12-10T09:00");
  await page.getByRole("button",{name:"Apply filters"}).click();
  await page.getByText(/later than the start time/).waitFor();
  await page.getByRole("button",{name:"Clear",exact:true}).click();
  await page.getByRole("button",{name:"Access history",exact:true}).click();
  await page.locator("main details summary strong").first().waitFor();
  await fits("Mobile audit");
  await navigate("Settings");
  await heading("Approved Google account").waitFor();
  await heading("Access history").waitFor();
  await page.getByRole("link",{name:"Sessions",exact:true}).click();
  await page.getByText("This session").first().waitFor();
  await fits("Mobile sessions");
  await page.setViewportSize({width:1400,height:890});
  expect(errors).toEqual([]);
}
