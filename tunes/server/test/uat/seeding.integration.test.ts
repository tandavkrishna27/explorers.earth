import {randomUUID,createHash} from "node:crypto";
import {existsSync} from "node:fs";
import {describe,it,expect} from "vitest";
import {workspaceDatabase} from "../admin/workspaceDatabase";
import {editionFixture} from "../admin/seedContentFixture";
import {fixtureAccess,createSeedExecutor} from "../../mcp/seedTools";
import {startSeedPilot} from "./seedPilot";
import {readSeedGuest} from "../../application/seedPublication";
import {launchPilot} from "./pilotHost";

describe.skipIf(!existsSync("../explorers-earth/dist/super-admin/index.html"))("Seeding through MCP and founder browser",()=>{
 const state=workspaceDatabase();
 it("stages, reviews, publishes in test and pauses the agent",async()=>{
   const fixture=state(),{db}=fixture;
   const token=randomUUID(),id=randomUUID(),runId=randomUUID();
   await db.query("UPDATE ops.seed_settings SET paused=false");
   await db.query("INSERT INTO ops.seed_clients(id,environment,write_enabled,scopes,expires_at,credential_digest) VALUES($1,'test',true,ARRAY['seed:read','seed:write','seed:submit'],now()+interval '1 hour',$2)",[id,createHash('sha256').update(token).digest('hex')]);
   const bridge=await startSeedPilot(fixtureAccess(db),createSeedExecutor(db));
   try{
   const client=await bridge.connect(token);
   expect((await client.listTools()).tools).toHaveLength(17);
   const call=async(name:string,args:Record<string,unknown>)=>{
     const result=await client.callTool({name,arguments:args});
     const response=(result.content as {text:string}[])[0].text;
     expect(result.isError,name+" "+response.slice(0,80)).toBeFalsy();
     return JSON.parse(response);
   };
   const pilot=await launchPilot(fixture,false,true,undefined,false,true);
   try{
     const meta=(expectedRevision:number)=>({externalKey:"instagram:travel.ana",requestKey:randomUUID(),runId,expectedRevision});
     const identity={platform:"instagram",handle:"travel.ana",url:"https://instagram.com/travel.ana"};
     const payload={name:"Travel Ana",accountType:"creator",username:"ana-travel",sources:[{field:"name",url:identity.url}]};
     const first={...meta(0),identity,payload};
     const {draftId,username}=await call("create_seed_profile",first);
     const {lists:[list],guides:[guide]}=editionFixture();
     await call("create_list",{...meta(1),list:{...list,items:[]}});
     const batch={...meta(2),listKey:list.key,items:list.items};
     const added=await call("add_recommendations",batch);
     await call("update_recommendation",{...meta(3),listKey:list.key,item:{...list.items[0],note:"Go early"}});
     await call("create_guide",{...meta(4),guide});
     expect(await call("add_recommendations",batch)).toEqual(added);
     expect((await call("validate_seed",{draftId,revision:5})).valid).toBe(true);
     expect(await call("get_seed_run",{runId})).toHaveLength(5);
     const {reviewUrl}=await call("submit_for_review",{...meta(5),runId:randomUUID()});
     const page=await pilot.context.newPage();
     page.setDefaultTimeout(8000);
     const errors:string[]=[];
     page.on("pageerror",e=>errors.push(e.name));
     const button=(name:string)=>page.getByRole("button",{name,exact:true});
     await page.goto(pilot.origin+reviewUrl);
     await button("Continue with Google").click();
     await button("Test founder").click();
     await button("Approve").click();
     expect((await call("get_seed_status",{draftId})).status).toBe("submitted");
     await page.getByRole("dialog").getByRole("checkbox").check();
     await page.getByLabel("Confirmation").fill(username);
     await button("Confirm approval").click();
     await button("Publish in test").click();
     expect(await readSeedGuest(db,username)).toBeNull();
     await page.getByLabel("Confirmation").fill(username);
     await button("Confirm publication").click();
     await page.getByRole("link",{name:"View test publication"}).click();
     await page.getByText(/^Weekend ·/).first().waitFor();
     expect((await readSeedGuest(db,username))?.content.lists[0].items).toHaveLength(1);
     await page.getByRole("link",{name:"Review queue",exact:true}).click();
     const query=page.getByRole("searchbox",{name:"Search profiles"});
     await query.fill("@"+username);
     await page.getByRole("link",{name:/Travel Ana/}).click();
     await button("Withdraw from test").waitFor();
     await page.getByRole("link",{name:"Back to queue"}).click();
     expect(await query.inputValue()).toBe("@"+username);
     expect(page.url()).not.toContain(username);
     await page.goto(pilot.origin+"/super-admin/settings/seeding");
     await button("Pause seeding").click();
     await button("Resume seeding").waitFor();
     expect((await client.callTool({name:"get_seed_status",arguments:{draftId}})).isError).toBe(true);
     expect(pilot.externalRequests()).toBe(0);
     expect(errors).toEqual([]);
   }finally{await pilot.close();}
   }finally{await bridge.close();}
 },90000);
});
