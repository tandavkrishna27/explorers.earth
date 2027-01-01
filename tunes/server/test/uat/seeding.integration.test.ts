import {createRequire} from "node:module";
import {randomUUID,createHash} from "node:crypto";
import {existsSync} from "node:fs";
import {describe,it,expect} from "vitest";
import {workspaceDatabase} from "../admin/workspaceDatabase";
import {editionFixture} from "../admin/seedContentFixture";
import {fixtureAccess,createSeedExecutor} from "../../mcp/seedTools";
import {startSeedPilot} from "./seedPilot";
import {readSeedGuest} from "../../application/seedPublication";
import {launchPilot} from "./pilotHost";
import {adminApi} from "../../admin/auth/attempts";

describe.skipIf(!existsSync("../explorers-earth/dist/super-admin/index.html"))("Seeding through MCP and founder browser",()=>{
 const state=workspaceDatabase();
 it("publishes, withdraws and republishes the same private canonical account and revokes the live test client",async()=>{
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
   const pilot=await launchPilot(fixture,false,true,undefined,false,true,false,{canonicalSeeds:true});
   try{
     const meta=(expectedRevision:number)=>({externalKey:"instagram:travel.ana",requestKey:randomUUID(),runId,expectedRevision});
     const identity={platform:"instagram",handle:"travel.ana",url:"https://instagram.com/travel.ana"};
     const payload={name:"Travel Ana",accountType:"creator",username:"discover",sources:[{field:"name",url:identity.url}]};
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
     await button("Publish in test").waitFor();
     const privateAccount=await db.query(
       "SELECT a.id,a.handle,a.public_profile FROM ops.fixture_seed_accounts f JOIN creator_accounts a ON a.id=f.account_id WHERE f.draft_id=$1",
       [draftId]);
     expect(privateAccount.rows).toEqual([{id:expect.any(String),handle:null,public_profile:false}]);
     const accountId=privateAccount.rows[0].id;
     const shellPath="/api/explorers/v1/profiles/"+username;
     const listPath=shellPath+"/recommendations/places/my-places";
     const guidePath=shellPath+"/recommendations/guides/weekend";
     expect(await page.evaluate(async path=>(await fetch(path)).status,shellPath)).toBe(404);
     for(const path of [listPath,guidePath])expect(await page.evaluate(async path=>(await fetch(path)).status,path)).toBe(404);
     await button("Publish in test").click();
     expect(await readSeedGuest(db,username)).toBeNull();
     await page.getByLabel("Confirmation").fill(username);
     expect((await page.goto(pilot.origin+"/"+username))?.status()).toBe(404);
     await page.goto(pilot.origin+reviewUrl);
     await button("Publish in test").click();
     await page.getByLabel("Confirmation").fill(username);
     await button("Confirm publication").click();
     await page.getByRole("link",{name:"View test publication"}).click();
     await page.getByText(/^Weekend ·/).first().waitFor();
     const original=(await readSeedGuest(db,username))!;
     expect(original.accountId).toBe(accountId);
     expect(original.content.lists[0].items).toHaveLength(1);
     // A visitor has only the disposable browser gate, never the founder session.
     const visitor=await pilot.browser.newContext({serviceWorkers:"block",viewport:{width:390,height:844}});
     await visitor.addCookies((await pilot.context.cookies()).filter(c=>c.name==="__Host-ee_pilot"));
     let outbound=0;
     await visitor.route("**/*",request=>{
       if(new URL(request.request().url()).origin===pilot.origin)return request.continue();
       outbound++;
       return request.abort();
     });
     const guest=await visitor.newPage();
     expect((await guest.goto(pilot.origin+"/river-club"))?.status()).toBe(404);
     guest.setDefaultTimeout(7000);
     const route=(path:string)=>pilot.origin+path;
     const openProfile=()=>guest.goto(route("/"+username));
     await openProfile();
     const guestRead=(path:string)=>guest.evaluate(async path=>{
       const response=await fetch(path);
       return {status:response.status,text:await response.text()};
     },path);
     const publicShell=()=>guestRead(shellPath);
     const expectPublicShell=async(name:string)=>{
       const response=await publicShell();
       expect(response.status).toBe(200);
       expect(JSON.parse(response.text)).toMatchObject({
         username,Account_Name:name,public_profile:"Yes",
         social_media:{instagram:{link:original.source,visibility:true}},
       });
       expect(response.text).not.toContain(accountId);
       expect(response.text).not.toContain(draftId);
     };
     const expectCanonicalContent=async(note:string)=>{
       const places=await guestRead(listPath);
       expect(places.status,places.text).toBe(200);
       expect(JSON.parse(places.text)).toMatchObject({recommendationLists:[{List_Name:list.title,slug:list.slug,
         recommended_places:[{Place_Details:{Place_Name:"Demo"},user_recommendation_note:`<p>${note}</p>`}]}]});
       const guides=await guestRead(guidePath);
       expect(guides.status,guides.text).toBe(200);
       expect(JSON.parse(guides.text)).toMatchObject({guides:[{Title:guide.title,slug:guide.slug,Number_Of_Days:1,
         guide_sections:[{Title:"Day 1",Sequence:1,Timeline:{morning:[{name:"Station",verified:false}]}}]}]});
       for(const response of [places,guides]){
         expect(response.text).not.toContain(accountId);
         expect(response.text).not.toContain(draftId);
       }
     };
     await expectPublicShell(payload.name);
     await expectCanonicalContent("Go early");
     expect((await openProfile())?.status()).toBe(200);
     await guest.getByText("Unclaimed · Added by Explorers").waitFor();
     expect(await guest.content()).not.toContain(draftId);
     expect((await guest.goto(route("/"+username+"/places/my-places")))?.status()).toBe(200);
     await guest.getByText("Go early").waitFor();
     await openProfile();
     expect(await guest.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
     const canonical=await guest.locator("link[rel=canonical]").getAttribute("href");
     expect(canonical).toBe(route("/"+username));
     await guest.getByRole("link",{name:/Weekend/}).click();
     await guest.getByText("Take the morning train.").waitFor();
     await guest.getByText("Go early").waitFor();
     expect(username).toBe("discover");
     await guest.goto(route("/hub/discover?q=ana"));
     await guest.getByRole("link",{name:/Travel Ana/}).click();
     const sitemap=()=>guest.evaluate(async()=> (await fetch("/sitemap.xml")).text());
     expect(await sitemap()).toContain("<loc>"+canonical+"</loc>");
     const readQr=()=>guest.evaluate(async path=>{
       const image=new Image();
       image.src=path;
       await image.decode();
       const canvas=document.createElement("canvas");
       canvas.width=image.width;
       canvas.height=image.height;
       const ctx=canvas.getContext("2d")!;
       ctx.drawImage(image,0,0);
       return {size:image.width,pixels:Array.from(ctx.getImageData(0,0,image.width,image.height).data)};
     },"/"+username+"/qr.png");
     const decode=createRequire(new URL("../../../../explorers-earth/package.json",import.meta.url))("jsqr");
     const qrTarget=async()=>{const qr=await readQr();return decode(new Uint8ClampedArray(qr.pixels),qr.size,qr.size)?.data;};
     expect(await qrTarget()).toBe(canonical);
     const send=async(label:string,body:string)=>{
       await openProfile();
       await guest.getByRole("link",{name:label}).click();
       await guest.getByLabel("Email").fill("visitor@example.invalid");
       await guest.getByLabel("Message").fill(body);
       await guest.getByRole("button",{name:"Send request"}).click();
       await guest.getByRole("heading",{name:"Request received"}).waitFor();
     };
     await send("Claim this profile","I need help with this profile.");
     await send("Request correction or removal","Please check the attribution.");
     expect((await readSeedGuest(db,username))?.unclaimed).toBe(true);
     await page.goto(route("/super-admin/inbox"));
     await page.getByRole("link").filter({hasText:"Claim help for @"+username}).waitFor();
     await page.getByRole("link").filter({hasText:"Correction or removal for @"+username}).click();
     await page.getByText(/Please check the attribution/).waitFor();
     expect(await page.locator("body").innerText()).toContain(draftId);
     expect(await page.locator("body").innerText()).toContain((await readSeedGuest(db,username))!.publicationId);
     await page.goto(route(reviewUrl));
     await page.getByRole("link",{name:"Review queue",exact:true}).click();
     const query=page.getByRole("searchbox",{name:"Search profiles"});
     await query.fill("@"+username);
     await page.getByRole("link",{name:/Travel Ana/}).click();
     await button("Withdraw from test").waitFor();
     await page.getByRole("link",{name:"Back to queue"}).click();
     expect(await query.inputValue()).toBe("@"+username);
     expect(page.url()).not.toContain(username);

     // Prepare a newer working edition without changing the live publication.
     // The later withdrawal reviews revision 6 but withdraws revision 5.
     const revisedName="Travel Ana revised";
     const revised=await call("update_seed_profile",{...meta(5),identity,
       payload:{...payload,name:revisedName},
       content:{lists:[{...list,items:[{...list.items[0],note:"Revised-only note"}]}],guides:[guide]}});
     expect(revised.revision).toBe(6);
     const {reviewUrl:revisedReviewUrl}=await call("submit_for_review",{...meta(6),runId:randomUUID()});
     await page.goto(route(revisedReviewUrl));
     await page.getByRole("heading",{name:revisedName,exact:true}).waitFor();
     await page.getByText(/Review revision 6$/).waitFor();
     await page.getByText("Published revision 5",{exact:true}).waitFor();

     await page.goto(pilot.origin+"/super-admin/settings/seeding");
     await button("Pause seeding").click();
     await button("Resume seeding").waitFor();
     expect((await client.callTool({name:"get_seed_status",arguments:{draftId}})).isError).toBe(true);
     await openProfile();
     await guest.getByRole("link",{name:"Claim this profile"}).click();
     await page.goto(route(revisedReviewUrl));
     await button("Withdraw from test").click();
     await page.getByLabel("Confirmation").fill(username);
     await button("Confirm withdrawal").click();
     await page.getByText("Withdrawn revision 5",{exact:true}).waitFor();
     expect((await publicShell()).status).toBe(404);
     for(const path of [listPath,guidePath])expect((await guestRead(path)).status).toBe(404);
     expect((await db.query("SELECT id,handle,public_profile FROM creator_accounts WHERE id=$1",[accountId])).rows)
       .toEqual([{id:accountId,handle:username,public_profile:false}]);

     // Open the original published edition using the founder Audit shortcut.
     await page.goto(route("/super-admin/audit"));
     const auditTitle=page.getByRole("heading",{name:"Audit",exact:true});
     const historyTitle=page.getByRole("heading",{name:"Edition review history",exact:true});
     await auditTitle.waitFor();
     await button("Support").click();
     await page.getByText("Filter events",{exact:true}).click();
     const auditFilter=page.getByLabel("Ticket ID",{exact:true});
     await auditFilter.waitFor();
     const historyLink=page.getByRole("link",{name:"View Seeding review history",exact:true});
     await historyLink.click();
     await historyTitle.waitFor();
     const originalName="Travel Ana · Revision 5";
     const publishedRow=page.getByText(/^Published ·/).locator("..");
     const approvedRow=page.getByText(/^Approved ·/).locator("..");
     await approvedRow.getByRole("link",{name:originalName,exact:true}).waitFor();
     expect(await page.getByText(/^Withdrawn ·/).count()).toBe(0);
     expect(await page.getByRole("link",{name:/Travel Ana revised/}).count()).toBe(0);
     await publishedRow.getByRole("link",{name:originalName,exact:true}).click();
     await page.waitForURL(/\/super-admin\/seeding\/review-history\/[0-9a-f-]{36}$/i);
     await page.getByRole("heading",{name:"Travel Ana",exact:true}).waitFor();
     await page.getByText(/^Published · Revision 5 ·/).waitFor();
     await page.getByText(/^My places · Places ·/).click();
     await page.getByText("Go early",{exact:true}).waitFor();
     expect(await page.getByText("Revised-only note",{exact:true}).count()).toBe(0);
     expect(await page.getByRole("heading",{name:revisedName,exact:true}).count()).toBe(0);
     expect(await page.getByRole("button",{name:/^(Approve|Request changes|Publish in test|Withdraw from test)$/}).count()).toBe(0);
     expect(await page.getByRole("link",{name:/^(View test publication|Open visitor view)$/}).count()).toBe(0);
     expect(await page.getByRole("link",{name:"Back to edition review history",exact:true}).getAttribute("href"))
       .toBe("/super-admin/seeding/review-history");
     await page.goBack();
     await historyTitle.waitFor();
     await publishedRow.getByRole("link",{name:originalName,exact:true}).waitFor();
     await page.goBack();
     await auditTitle.waitFor();
     await auditFilter.waitFor();
     expect(await button("Support").getAttribute("aria-current")).toBe("page");
     await historyLink.waitFor();
     await page.getByRole("link",{name:"Seeding",exact:true}).click();
     await page.getByRole("link",{name:"Run history",exact:true}).click();
     const exactRun="/seeding/runs/"+id+"/"+runId;
     const runRead=page.waitForResponse(response=>new URL(response.url()).pathname===adminApi+exactRun);
     await page.getByRole("link",{name:"Open run "+runId+" for client "+id,exact:true}).click();
     const runResponse=await runRead;
     expect(runResponse.status(),await runResponse.text()).toBe(200);
     expect(await runResponse.json()).toMatchObject({id:runId,clientId:id,savedReceipts:expect.arrayContaining([
       expect.objectContaining({draftId,revision:5,currentRevision:6}),
     ])});
     await page.getByRole("heading",{name:"Seeding run",exact:true}).waitFor();
     expect(new URL(page.url()).pathname).toBe("/super-admin"+exactRun);
     await page.getByText("Saved revisions",{exact:true}).click();
     await page.getByText(/Saved revision 5 was superseded/).waitFor();
     await page.getByRole("link",{name:"Back to run history",exact:true}).click();
     await page.getByRole("heading",{name:"Run history",exact:true}).waitFor();
     await guest.getByLabel("Email").fill("visitor@example.invalid");
     await guest.getByLabel("Message").fill("Outdated request");
     await guest.getByRole("button",{name:"Send request"}).click();
     await guest.getByText(/This profile changed/).waitFor();
     expect((await openProfile())?.status()).toBe(404);
     expect(await guest.evaluate(async path=>(await fetch(path)).status,"/"+username+"/qr.png")).toBe(404);
     expect(await sitemap()).not.toContain(canonical);
     expect((await db.query("SELECT FROM ops.tickets")).rowCount).toBe(2);
     await guest.goto(route("/hub/discover?q=ana"));
     await guest.getByText("No profiles found.").waitFor();

     await page.goto(route("/super-admin/settings/seeding"));
     await button("Resume seeding").click();
     await button("Pause seeding").waitFor();
     await page.goto(route(revisedReviewUrl));
     await button("Approve").click();
     await page.getByRole("dialog").getByRole("checkbox").check();
     await page.getByLabel("Confirmation").fill(username);
     await button("Confirm approval").click();
     await button("Publish in test").click();
     await page.getByLabel("Confirmation").fill(username);
     await button("Confirm publication").click();
     await page.getByText("Published revision 6",{exact:true}).waitFor();
     const restored=(await readSeedGuest(db,username))!;
     expect(restored).toMatchObject({accountId:original.accountId,path:original.path,source:original.source});
     expect(restored.publicationId).not.toBe(original.publicationId);
     await expectPublicShell(revisedName);
     await expectCanonicalContent("Revised-only note");
     expect((await db.query("SELECT FROM account_memberships WHERE account_id=$1",[accountId])).rowCount).toBe(0);
     const frozenReviewUrl=page.url();
     await page.getByRole("link",{name:"Manage account",exact:true}).click();
     await page.getByRole("heading",{name:revisedName,exact:true}).waitFor();
     expect(new URL(page.url()).pathname).toBe("/super-admin/accounts/"+original.accountId);
     await page.getByRole("link",{name:"Back to results",exact:true}).click();
     await page.waitForURL(frozenReviewUrl);
     await page.getByText("Published revision 6",{exact:true}).waitFor();
     expect((await openProfile())?.status()).toBe(200);
     await guest.getByText("Unclaimed · Added by Explorers").waitFor();
     expect(await guest.locator("link[rel=canonical]").getAttribute("href")).toBe(canonical);
     expect(await guest.getByRole("link",{name:"Original profile",exact:true}).getAttribute("href")).toBe(original.source);
     expect(await sitemap()).toContain("<loc>"+canonical+"</loc>");
     expect(await qrTarget()).toBe(canonical);
     await guest.goto(route("/hub/discover?q=ana"));
     await guest.getByRole("link",{name:/Travel Ana revised/}).click();
     await guest.goto(route("/"+username+"/places/my-places"));
     await guest.getByText("Revised-only note").waitFor();
     await page.goto(route("/super-admin/settings/seeding"));
     await button("Revoke access").click();
     await button("Confirm revocation").click();
     await page.getByText("Revoked",{exact:true}).waitFor();
     expect((await client.callTool({name:"get_seed_status",arguments:{draftId}})).isError).toBe(true);
     expect((await client.listTools()).tools).toEqual([]);
     await expect(bridge.connect(token)).rejects.toThrow("Seed test bridge unavailable");
     const readToken=randomUUID(),readClientId=randomUUID();
     await db.query(
       "INSERT INTO ops.seed_clients(id,environment,write_enabled,scopes,expires_at,credential_digest) " +
       "VALUES($1,'test',true,ARRAY['seed:read'],now()+interval '1 hour',$2)",
       [readClientId,createHash("sha256").update(readToken).digest("hex")]);
     const reader=await bridge.connect(readToken);
     const allowed=(await reader.listTools()).tools.map(tool=>tool.name);
     expect(allowed).toContain("get_seed_status");
     expect(allowed).not.toContain("submit_for_review");
     expect((await reader.callTool({name:"submit_for_review",arguments:meta(6)})).isError).toBe(true);
     expect((await db.query(
       "SELECT reason FROM ops.seed_audit WHERE principal=$1 AND operation='submit_for_review' AND outcome='denied'",
       [readClientId])).rows).toEqual([{reason:"scope"}]);
     await expectPublicShell(revisedName);
     expect(outbound).toBe(0);
     await visitor.close();
     expect(pilot.externalRequests()).toBe(0);
     expect(errors).toEqual([]);
   }finally{await pilot.close();}
   }finally{await bridge.close();}
 },90000);
});
