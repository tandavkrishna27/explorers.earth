import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync,readFileSync } from "node:fs";
import { createServer } from "node:https";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import type { AddressInfo } from "node:net";
import express from "express";
import { describe,it,expect } from "vitest";
import { workspaceDatabase } from "../admin/workspaceDatabase";
import { createAdminApp } from "../../admin/main";
import { parseConfig } from "../../admin/config";
import { workspaceEndpoints } from "../../admin/workspace";
import { pin,seal } from "../../admin/auth/keys";
import { adminApi } from "../../admin/auth/attempts";

const bundle=resolve("../explorers-earth/dist/super-admin");
const site=resolve(bundle,"index.html");
const project=createRequire(resolve("../explorers-earth/package.json"));

// Run after build:admin, via the same attested, isolated PG15 runner as the
// other foundation tests. Never connect a browser to a configured live site.
describe.skipIf(!existsSync(site))("Q1 synthetic integrated browser rehearsal",()=>{
  const state=workspaceDatabase();
  it("denies the wrong Google subject, opens a Business and its verified address, then locks across tabs",async()=>{
    const {db,command,reader,aggregate,fixture}=state();
    const {chromium}=project("playwright") as typeof import("../../../../explorers-earth/node_modules/playwright");
    const keys={environment:"test" as const,pinVersion:1,encryptionVersion:1,
      encryption:{1:randomBytes(32).toString("hex")},pins:{1:randomBytes(32).toString("hex")}};
    const subject="test-subject",email="founder@gmail.com";
    const grant=fixture.founder.grantId;
    await db.query(`UPDATE ops.admin_grants SET google_subject_digest=$2,verified_email_digest=$3,
      verified_email_ciphertext=$4 WHERE id=$1`,[grant,pin(keys,"google_subject",subject),pin(keys,"verified_email",email),
      seal(keys,"admin_grants.verified_email_ciphertext",grant,email)]);
    await db.query("INSERT INTO public.account_presentation(account_id) VALUES ($1)",[fixture.linked]);
    await db.query("INSERT INTO public.auth_session(id,token,user_id,expires_at,updated_at) VALUES ('ordinary','unrelated',$1,now()+interval '1 hour',now())",[fixture.creator]);
    const openssl=process.platform==="win32"?"C:/Program Files/Git/usr/bin/openssl.exe":"openssl";
    const pem=execFileSync(openssl,["req","-x509","-newkey","rsa:2048","-nodes","-days","1","-subj","/CN=127.0.0.1","-keyout","-","-out","-"],
      {windowsHide:true,encoding:"utf8",stdio:["ignore","pipe","ignore"]});
    const app=express();
    const server=createServer({key:pem,cert:pem},app);
    await new Promise<void>(ok=>server.listen(0,"127.0.0.1",ok));
    const origin="https://127.0.0.1:"+(server.address() as AddressInfo).port;
    let verified=false;
    const config=parseConfig({origin,keys,creatorClientId:"ordinary",clientId:"admin",clientSecret:"test-only",
      reader:"postgresql://ops_reader_login:demo@postgres:5432/fixture",
      command:"postgresql://ops_command_login:distinct@postgres:5432/fixture",
      capabilities:["records","analytics","operations","audit","privateInspection"]});
    const routes=workspaceEndpoints(config,command);
    app.use("/super-admin",express.static(bundle,{redirect:false}),(_req,res)=>res.type("html").send(readFileSync(site)));
    app.get("/provider", (req,res)=>res.redirect(303,adminApi+"/auth/callback/google?code=local&state="+req.query.state));
    app.use(createAdminApp({config,command,reader,aggregate,ready:async()=>true,endpoints:routes,
      testProvider:{authorization:async({state})=>new URL(origin+"/provider?state="+state),
        verify:async()=>({issuer:"https://accounts.google.com",subject:verified?subject:"different",email})}}));
    const browser=await chromium.launch({headless:true}).catch(error=>{server.close();throw error;});
    try{
      const context=await browser.newContext({ignoreHTTPSErrors:true,serviceWorkers:"block"});
      await context.route("**/*",route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
      const page=await context.newPage();
      page.setDefaultTimeout(6000);
      const errors:string[]=[];
      page.on("response",res=>{const path=new URL(res.url()).pathname;
        if(res.status()>=400 && !(res.status()===401&&path.endsWith("/session")) && !(res.status()===403&&path.endsWith("/inspections")))errors.push(path+" "+res.status());});
      page.on("pageerror",e=>errors.push(e.name));
      const signIn=page.getByRole("button",{name:"Continue with Google"});
      const start=origin+"/super-admin/accounts";
      try{
        await page.goto(start);await signIn.click();
        await page.getByRole("heading",{name:"Access unavailable"}).waitFor();
        expect((await db.query("SELECT FROM ops.admin_sessions WHERE id<>$1",[fixture.founder.sessionId])).rowCount).toBe(0);
        verified=true;
        await page.goto(start);await signIn.click();
        await page.getByRole("link",{name:/River Club/}).first().click();
        await page.getByRole("heading",{name:"River Club"}).waitFor();
        await page.getByText("river-club@example.invalid",{exact:false}).first().waitFor();
        await page.keyboard.press("Control+k");
        await page.getByRole("searchbox",{name:"Search workspace"}).fill("river-club@example.invalid");
        await page.getByRole("option",{name:/River Club/i}).first().waitFor();
        expect(decodeURIComponent(page.url())).not.toContain("river-club@example.invalid");
        await page.keyboard.press("Escape");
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
          await page.getByRole("heading",{name:"River Club"}).waitFor();
          await inspect();
        }
        await end.click();
        const workspace=page.getByRole("navigation",{name:"Workspace",exact:true});
        const [analytics]=await Promise.all([
          page.waitForResponse(r=>new URL(r.url()).pathname===adminApi+"/analytics"),
          workspace.getByRole("link",{name:"Analytics",exact:true}).click(),
        ]);
        expect(analytics.status()).toBe(200);
        await page.getByRole("heading",{name:"Analytics",exact:true}).waitFor();
        const today=page.waitForResponse(r=>new URL(r.url()).pathname===adminApi+"/today");
        await page.getByRole("link",{name:"Today",exact:true}).first().click();
        expect((await today).status()).toBe(200);
        await page.getByRole("link",{name:"Settings",exact:true}).click();
        await page.getByText(email,{exact:false}).first().waitFor();
        // Prove commands are absent even with the founder's current cookies and
        // anti-forgery proof. A disabled button alone cannot demonstrate this.
        const check=await context.request.get(origin+adminApi+"/session");
        expect(check.status()).toBe(200);
        const active=await check.json();
        const headers={Origin:origin,"X-Admin-Session":active.sessionId,
          "X-Admin-Generation":active.generation,"X-Admin-CSRF":active.csrf};
        const denied=["/actions/preview","/actions/commit","/inbox","/claims","/ownership",
          "/accounts/"+fixture.linked+"/delete","/moderation","/moderation/verify","/holds/"+fixture.linked+"/review"];
        for(const path of denied){
          const response=await context.request.post(origin+adminApi+path,{headers,data:{}});
          expect(response.status(),path).toBe(404);
          expect(response.headers()["cache-control"]).toContain("no-store");
        }
        const second=await context.newPage();
        await second.goto(start);
        await second.getByRole("link",{name:/River Club/}).first().waitFor({timeout:6000});
        await page.bringToFront();
        await page.getByRole("button",{name:"Lock",exact:true}).click();
        await signIn.waitFor();
        await second.bringToFront();
        await second.getByRole("button",{name:"Continue with Google"}).waitFor({timeout:6000});
        const afterLock=await context.request.get(origin+adminApi+"/accounts/"+fixture.linked,{headers});
        expect(afterLock.status()).toBe(401);
        const lockedQueue=await context.request.post(origin+adminApi+"/holds/query",{headers,data:{status:"due"}});
        expect(lockedQueue.status()).toBe(401);
        await second.reload();
        expect(await second.getByText("River Club").count()).toBe(0);
        expect((await db.query("SELECT FROM public.auth_session WHERE id='ordinary'")).rowCount).toBe(1);
        expect((await db.query("SELECT FROM ops.admin_sessions WHERE id<>$1 AND revoked_at IS NULL",[fixture.founder.sessionId])).rowCount).toBe(0);
        expect((await db.query("SELECT FROM ops.actions")).rowCount).toBe(0);
        expect((await db.query("SELECT FROM ops.tickets")).rowCount).toBe(0);
        expect(errors).toEqual([]);
      }catch(error){
        console.error("Rehearsal failure",new URL(page.url()).pathname,errors);
        throw error;
      }
    }finally{
      await browser.close();
      server.closeAllConnections();
      await new Promise<void>(ok=>server.close(()=>ok()));
    }
  },60000);
});
