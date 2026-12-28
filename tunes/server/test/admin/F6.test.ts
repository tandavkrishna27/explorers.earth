import { describe,it,expect,vi } from "vitest";
import { readFileSync } from "node:fs";
import request from "supertest";
import { createAdminApp } from "../../admin/main";
import { parseConfig } from "../../admin/config";
import { workspaceEndpoints } from "../../admin/workspace";
import { adminApi } from "../../admin/auth/attempts";

const origin="https://workspace.test.invalid";
const config={origin,clientId:"test-client",creatorClientId:"different",clientSecret:"test-secret",
 reader:"postgresql://ops_reader_login:example@postgres:5432/demo",command:"postgresql://ops_command_login:different@postgres:5432/demo",
 keys:{environment:"test",pinVersion:1,encryptionVersion:1,pins:{1:"ab".repeat(32)},encryption:{1:"cd".repeat(32)}},
 capabilities:["audit"]};
function fixture(capabilities=config.capabilities,base=origin){
 const query=vi.fn(async()=>({rows:[]}));
 const pool={query} as any;
 const runtime=parseConfig({...config,capabilities,origin:base});
 return {app:createAdminApp({config:runtime,command:pool,reader:pool,aggregate:pool,ready:async()=>true,
   endpoints:workspaceEndpoints(runtime,pool)}),query};
}
describe("F6 optional private runtime",()=>{
 it("packages the runtime in both API builds without an admin secret in public compose",()=>{
   const pkg=JSON.parse(readFileSync("package.json","utf8"));
   for(const script of ["build","build:api"])expect(pkg.scripts[script]).toContain("server/admin/main.ts");
   expect(readFileSync("../deploy/production.compose.yml","utf8")).not.toContain("ADMIN_CONFIG");
   expect(readFileSync("../deploy/admin.compose.yml","utf8")).toContain("127.0.0.1:5001:5001");
 });
 it("keeps private assets and callbacks separate from creator fallback",()=>{
   const nginx=readFileSync("../deploy/nginx/explorers.conf","utf8");
   for(const route of ["= /super-admin","^~ /super-admin/","^~ /super-admin/assets/","= "+adminApi,"^~ "+adminApi+"/"])
     expect(nginx).toContain("location "+route+" {");
   expect(nginx).not.toContain("location ^~ /super-admin {");
   expect(nginx).toContain("access_log off;");
 });
 it.each([{origin:"http://localhost"},{origin:"https://explorers.earth"},{command:config.reader},
    {reader:"postgresql://postgres:example@postgres/demo"},{clientId:"different"},
    {capabilities:["delete"]},{command:"postgresql://ops_command_login:other@postgres:5432/wrong"}])
   ("rejects unavailable or mixed deployment configuration",patch=>expect(()=>parseConfig({...config,...patch})).toThrow());
 it("does not expose creator endpoints, private health or bootstrap to public requests",async()=>{
   const {app,query}=fixture();
   await request(app).get("/internal/ready").expect(200);
   for(const p of ["/me","/auth/google","/api/explorers/v1/me","/super-admin",adminApi+"/internal/ready",adminApi+"/missing"])
      await request(app).get(p).expect(404).expect("Content-Type",/json/);
   await request(app).get(adminApi+"/session").set("Cookie","user=normal").expect(401);
   expect(query).not.toHaveBeenCalled();
 });
 it("isolates decision routes from normal sessions and requires records plus audit",async()=>{
   const path=adminApi+"/actions/preview";
   for(const capabilities of [["decisions"],["records","decisions"],["audit","decisions"]])
     expect(()=>parseConfig({...config,capabilities})).toThrow();
   await request(fixture(["records","audit"]).app).post(path).set("Origin",origin).send({}).expect(404);
   expect(()=>fixture(["records","audit","decisions"])).toThrow();
   const local="https://127.0.0.1:5499";
   const {app,query}=fixture(["records","audit","decisions"],local);
   await request(app).post(path).set("Origin",local).set("Cookie","user=normal").send({}).expect(401);
   expect(query).not.toHaveBeenCalled();
 });

 it("mounts only profile corrections when enabled for a production founder",async()=>{
   const live="https://explorers.earth";
   const prod={...config,origin:live,keys:{...config.keys,environment:"production"}};
   for(const capabilities of [["profileCorrections"],["records","profileCorrections"],["audit","profileCorrections"]])
     expect(()=>parseConfig({...prod,capabilities})).toThrow();
   expect(()=>parseConfig({...config,capabilities:["records","audit","profileCorrections"]})).toThrow();
   const query=vi.fn();
   const pool={query} as any;
   function app(capabilities:string[]){
     const runtime=parseConfig({...prod,capabilities});
     return createAdminApp({config:runtime,command:pool,reader:pool,aggregate:pool,ready:async()=>true,
       endpoints:workspaceEndpoints(runtime,pool)});
   }
   const base=["records","audit"];
   const off=app(base);
   const on=app([...base,"profileCorrections"]);
   for(const path of ["/profile-corrections/preview","/profile-corrections/commit"]){
     await request(off).post(adminApi+path).set("Origin",live).send({}).expect(404);
     await request(on).post(adminApi+path).set("Origin",live).set("Cookie","user=normal").send({}).expect(401);
   }
   await request(on).get(adminApi+"/profile-corrections/00000000-0000-4000-8000-000000000003").expect(401);
   await request(on).post(adminApi+"/actions/preview").set("Origin",live).send({}).expect(404);
   expect(query).not.toHaveBeenCalled();
 });
 it("mounts moderation only for the test decision workspace with records and audit",async()=>{
   const local="https://127.0.0.1:5499";
   const base=["records","audit","decisions"];
   const capabilities=[...base,"moderation"];
   for(const absent of base)expect(()=>fixture(capabilities.filter(c=>c!==absent),local)).toThrow();
   expect(()=>fixture(capabilities)).toThrow();
   expect(()=>parseConfig({...config,origin:"https://explorers.earth",
     keys:{...config.keys,environment:"production"},capabilities})).toThrow();
   const off=fixture(base,local);
   const on=fixture(capabilities,local);
   for(const route of ["/moderation/verify","/holds/00000000-0000-4000-8000-000000000003/review"]){
     await request(off.app).post(adminApi+route).set("Origin",local).send({}).expect(404);
     await request(on.app).get(adminApi+route).expect(405);
     await request(on.app).post(adminApi+route).set("Origin",local).set("Cookie","user=normal").send({}).expect(401);
   }
   expect(on.query).not.toHaveBeenCalled();
 });
 it("mounts test chat in the support workspace and rejects creator cookies",async()=>{
   const supportKeys={environment:"test",encryptionVersion:2,encryption:{2:"ef".repeat(32)}};
   const pool={query:vi.fn(async()=>({rows:[]}))} as any;
   const runtime=parseConfig({...config,supportKeys,capabilities:["support"]});
   const app=createAdminApp({config:runtime,command:pool,reader:pool,aggregate:pool,ready:async()=>true,
     endpoints:workspaceEndpoints(runtime,pool)});
   const id="00000000-0000-4000-8000-000000000003";
   for(const path of ["/inbox/conversations/"+id,"/inbox/"+id+"/chat"])
     await request(app).get(adminApi+path).set("Cookie","user=normal").expect(401);
   for(const path of ["/inbox/conversations/list","/inbox/conversations/"+id+"/commands","/inbox/"+id+"/chat/commands"])
     await request(app).post(adminApi+path).set("Origin",origin).set("Cookie","user=normal").send({}).expect(401);
   expect(pool.query).not.toHaveBeenCalled();
   const production=parseConfig({...config,origin:"https://explorers.earth",keys:{...config.keys,environment:"production"},
     supportKeys:{...supportKeys,environment:"production"},capabilities:["support"]});
   expect(workspaceEndpoints(production,pool).map(route=>route.path)).toEqual(["/inbox","/inbox/:id","/inbox/:id/update"]);
 });
 it("mounts hold reviews only for records, rejects creator cookies and never exposes GET",async()=>{
   const path=adminApi+"/holds/query";
   await request(fixture(["analytics"]).app).post(path).set("Origin",origin).send({}).expect(404);
   const {app,query}=fixture(["records"]);
   await request(app).get(path).expect(405);
   await request(app).post(path).set("Origin",origin).set("Cookie","user=normal").send({status:"due"})
     .expect(401).expect("Cache-Control",/no-store/);
   expect(query).not.toHaveBeenCalled();
 });
 it("blocks test configuration for production startup and emergency revocation",()=>{
   vi.stubEnv("NODE_ENV","production");
   try{expect(()=>parseConfig(config)).toThrow();}finally{vi.unstubAllEnvs();}
 });
 it("accepts separate read-only media settings only for a production records deployment",()=>{
   const mediaS3={bucket:"approved-media",region:"ap-south-1",accessKeyId:"A".repeat(20),secretAccessKey:"a".repeat(40)};
   const prod={...config,origin:"https://explorers.earth",keys:{...config.keys,environment:"production"},
     capabilities:["records"],mediaS3};
   expect(()=>parseConfig({...prod,capabilities:["records","audit","decisions"]})).toThrow();
   expect(parseConfig(prod).mediaS3).toEqual(mediaS3);
   const r2={provider:"r2",bucket:"approved-media",region:"auto",
     endpoint:"https://"+"1".repeat(32)+".r2.cloudflarestorage.com",
     accessKeyId:"2".repeat(32),secretAccessKey:"3".repeat(64)};
   expect(parseConfig({...prod,mediaS3:r2}).mediaS3).toEqual(r2);
   expect(()=>parseConfig({...prod,mediaS3:{...r2,endpoint:r2.endpoint+"/other"}})).toThrow();
   for(const patch of [{...config,mediaS3}, {capabilities:[]},{mediaRoot:"/tmp"},{mediaS3:{...mediaS3,bucket:"a/path"}},
     {mediaS3:{...mediaS3,region:"somewhere.invalid"}},{mediaS3:{...mediaS3,endpoint:"https://invalid.test"}},
     {mediaS3:{...mediaS3,secretAccessKey:""}}]){
     expect(()=>parseConfig({...prod,...patch})).toThrow();
   }
 });
 it("fails closed when sign-in has no active founder and sends no provider error to the browser",async()=>{
   const {app}=fixture();
   await request(app).post(adminApi+"/auth/start").set("Origin",origin).type("form").send({returnPath:"/super-admin"})
     .expect(303).expect("Location","/super-admin?entry=denied");
   await request(app).get(adminApi+"/auth/callback/google?error=cancelled").expect(303).expect("Location","/super-admin?entry=denied");
 });
});
