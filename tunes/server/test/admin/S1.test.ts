import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import { openSupport, sealSupport } from "../../application/supportCrypto";
import { validateTicket, createSupport, type SupportOptions } from "../../application/support";
import { setupSupportRoutes } from "../../routes/support";
import { decisionForRoute } from "../../policies/musicSurfacePolicy";

const origin = "https://support-test.invalid";
const keys = {environment:"test" as const,encryptionVersion:8,encryption:{"8":"a1".repeat(32)}};
const basic = {requestKey:randomUUID(),subject:" Broken list ",body:" Help ",topic:"broken_link_or_qr",
  email:"guest@example.invalid",link:origin+"/river-club/books/read?utm_source=qr#page"};
const guest = {guest:"fixed-guest"};
const settings:SupportOptions = {
  keys, origin, bindingKey:"e3".repeat(32), inbox:true, intake:true,
  pool:{async query(){throw Error("No database available");}},
};

it("authenticates each support column and row separately, including during key rotation",()=>{
  const id = randomUUID();
  const encrypted = sealSupport(keys,"tickets.subject_ciphertext",id,"Private phrase");
  expect(encrypted.toString()).not.toContain("Private phrase");
  expect(openSupport({...keys,encryptionVersion:9},"tickets.subject_ciphertext",id,encrypted)).toBe("Private phrase");
  expect(()=>openSupport(keys,"tickets.subject_ciphertext",randomUUID(),encrypted)).toThrow();
  expect(()=>openSupport(keys,"ticket_messages.body_ciphertext",id,encrypted)).toThrow();
  expect(()=>openSupport({...keys,environment:"production"},"tickets.subject_ciphertext",id,encrypted)).toThrow();
});

it("normalizes plain text, validates character limits and discards tracking before storage",()=>{
  expect(validateTicket(basic,origin,false)).toMatchObject({body:"Help",subject:"Broken list",link:origin+"/river-club/books/read"});
  expect(validateTicket({...basic,subject:" x".trim().repeat(100),body:"😄".repeat(2000)},origin,false).body).toHaveLength(4000);
  for(const changed of [{subject:" "},{subject:"x".repeat(101)},{body:"x".repeat(2001)},
    {link:"https://another.invalid"},{link:"//another.invalid"},{link:origin+"/login"},
    {email:undefined},{email:"bad"},{targetId:randomUUID()},{priority:"urgent"},{userId:"forged"}]){
    expect(()=>validateTicket({...basic,...changed},origin,false)).toThrow();
  }
  expect(()=>validateTicket(basic,origin,true)).toThrow();
});

it("binds intents to a single visitor or verified login across restarts",async()=>{
  const ctx=await createSupport(settings).context(guest,"contact");
  expect(ctx.signedIn).toBe(false);
  const restarted=createSupport(settings);
  await expect(restarted.submitTicket({guest:"other"},ctx.intent,basic)).rejects.toMatchObject({status:401});
  await expect(restarted.submitTicket({userId:"other",sessionToken:"token"},ctx.intent,basic)).rejects.toMatchObject({status:401});
  await expect(restarted.submitTicket(guest,ctx.intent+"x",basic)).rejects.toMatchObject({status:401});
  await expect(restarted.submitTicket(guest,ctx.intent,basic)).rejects.toThrow(/No database available/);
});

it("does not register disabled intake or interpret a former founder cookie as a login",async()=>{
  const disabled=express();
  setupSupportRoutes(disabled,{...settings,inbox:false,intake:false},async()=>null);
  await request(disabled).post("/api/explorers/v1/support/context").expect(404);
  const app=express();
  app.use(express.json());
  setupSupportRoutes(app,settings,async()=>null);
  const path="/api/explorers/v1/support/context";
  const data={source:"contact"};
  await request(app).post(path).set("Origin","https://other.invalid").send(data).expect(403);
  await request(app).post(path).set("Origin",origin).send({...data,userId:"forged"}).expect(422);
  const result=await request(app).post(path).set("Cookie","__Host-founder=private").set("Origin",origin).send(data).expect(200);
  expect(result.body.signedIn).toBe(false);
  expect(result.headers["cache-control"]).toContain("no-store");
  expect(result.headers["set-cookie"][0]).toContain("HttpOnly");
  await request(app).post(path).set("Origin",origin).send({source:"dashboard"}).expect(401);
  await request(app).get(path).expect(405);
  await request(app).post("/api/explorers/v1/support/tickets").set("Origin",origin).send(basic).expect(401);
});

it("limits burst submissions and returns a wait time",async()=>{
  const app=express();
  app.use(express.json());
  setupSupportRoutes(app,settings,async()=>null);
  let limited = false;
  for(let i=0;i<45;i++){
    const result=await request(app).post("/api/explorers/v1/support/context").set("Origin",origin).send({source:"contact"});
    if(result.status===429){expect(Number(result.headers["retry-after"])).toBeGreaterThan(0);limited=true;break;}
  }
  expect(limited).toBe(true);
});

it("allows requester operations by exact method and source only",()=>{
  const route={method:"POST",path:"/api/explorers/v1/support/tickets",classification:"handler-authorization-unknown",
    source:"tunes/server/routes/support.ts"};
  expect(decisionForRoute(route)).toBe("explorers-support");
  const notices={...route,path:"/api/explorers/v1/support/notices"};
  expect(decisionForRoute({...notices,method:"GET"})).toBe("explorers-support");
  expect(decisionForRoute(notices)).toBe("tombstone");
  for(const changed of [{method:"PUT"},{source:"elsewhere"},{path:route.path+"/unknown"}]){
    expect(decisionForRoute({...route,...changed})).toBe("tombstone");
  }
});

it("reads neutral notices through the signed-in requester session, with no caller-selected account",async()=>{
  const app=express();
  app.use(express.json());
  const item={id:randomUUID(),type:"profile",notice:"under_review",imposedAt:"2026-12-15T09:31:00Z"};
  const caller={userId:"viewer",sessionToken:"private-test-token"};
  const path="/api/explorers/v1/support";
  const reads:unknown[][]=[];
  let result:unknown={items:[item],more:false};
  const options={...settings,pool:{async query(_sql:string,args:unknown[]){
    if(args[3]==="context")return {rows:[{result:{ok:true}}]};
    reads.push(args);
    return {rows:[{result}]};
  }}};
  setupSupportRoutes(app,options,async req=>req.get("Cookie")==="signed"?caller:null);
  const context=await request(app).post(path+"/context").set("Cookie","signed").set("Origin",origin).send({source:"dashboard"}).expect(200);
  expect(context.body.notices).toBe(true);
  const get=()=>request(app).get(path+"/notices").set("X-Support-Intent",context.body.intent);
  await get().expect(404);
  await get().set("Cookie","signed").query({accountId:randomUUID()}).expect(422);
  await get().set("Cookie","signed").query({cursor:"1"}).expect(422);
  await request(app).get(path+"/notices").set("Cookie","signed").expect(401);
  await request(app).post(path+"/notices").expect(405);
  await get().set("Cookie","signed").set("X-Account-ID","forged").expect(401);
  expect(reads).toHaveLength(0);
  const allowed=await get().set("Cookie","signed").expect(200).expect("Cache-Control",/no-store/);
  expect(allowed.body).toEqual({items:[item],more:false});
  expect(reads).toEqual([["test","viewer",expect.stringMatching(/^[a-f0-9]{64}$/),"notices",expect.any(String),"{}"]]);
  result={items:[{...item,reporter:"Private reporter"}],more:false};
  const rejected=await get().set("Cookie","signed").expect(503);
  expect(rejected.text).not.toContain("Private reporter");
  const service=createSupport(options);
  await expect(service.listNotices(guest,context.body.intent)).rejects.toMatchObject({status:404});
  await expect(service.listNotices({...caller,sessionToken:"new"},context.body.intent)).rejects.toMatchObject({status:401});
});

it("keeps owner notices absent in production, disabled support and guest contexts",async()=>{
  const path="/api/explorers/v1/support";
  for(const options of [{...settings,keys:{...keys,environment:"production" as const}},{...settings,inbox:false}]){
    const app=express();
    setupSupportRoutes(app,options,async()=>null);
    await request(app).post(path+"/notices").expect(404);
    await expect(createSupport(options).listNotices({userId:"test",sessionToken:"test"},"")).rejects.toMatchObject({status:404});
  }
  expect(await createSupport(settings).context(guest,"contact")).not.toHaveProperty("notices");
  vi.stubEnv("NODE_ENV","production");
  try{
    const app=express();
    const caller={userId:"viewer",sessionToken:"private-test-token"};
    const options={...settings,pool:{async query(){return {rows:[{result:{ok:true}}]};}}};
    setupSupportRoutes(app,options,async()=>caller);
    await request(app).get(path+"/notices").expect(404);
    expect(await createSupport(options).context(caller,"dashboard")).not.toHaveProperty("notices");
  }finally{vi.unstubAllEnvs();}
});

it("reads only a verified requester conversation preview without accepting a cursor or owner selector",async()=>{
  const app=express();
  app.use(express.json());
  const path="/api/explorers/v1/support";
  const ticketId=randomUUID(),reference=randomUUID(),messageId=randomUUID();
  const at="2026-12-15T09:31:00Z";
  const ticket={id:ticketId,reference,status:"new",updatedAt:at,unread:false,version:1,
    subject:sealSupport(keys,"tickets.subject_ciphertext",ticketId,"My support ticket").toString("hex")};
  const message={id:messageId,ticketReference:reference,sequence:1,sender:"requester",at,
    body:sealSupport(keys,"ticket_messages.body_ciphertext",messageId,"My original message").toString("hex")};
  const result={items:[message],tickets:[ticket],next:null,unread:false,more:false,coverage:"complete"};
  const queries:unknown[][]=[];
  let data:unknown=result;
  const options={...settings,pool:{async query(_sql:string,args:unknown[]){
    if(args[3]==="context")return {rows:[{result:{ok:true}}]};
    queries.push(args);
    return {rows:[{result:data}]};
  }}};
  setupSupportRoutes(app,options,async req=>{
    const user=req.get("Cookie");
    return user==="alice"||user==="bob" ? {userId:user,sessionToken:"test-session:"+user}:null;
  });
  const context=await request(app).post(path+"/context").set("Cookie","alice").set("Origin",origin).send({source:"dashboard"}).expect(200);
  const get=()=>request(app).get(path+"/conversation").set("X-Support-Intent",context.body.intent);
  await get().expect(404);
  await get().set("Cookie","bob").expect(401);
  await get().set("Cookie","alice").query({cursor:"1"}).expect(422);
  await get().set("Cookie","alice").query({ticket:reference}).expect(422);
  await get().set("Cookie","alice").set("Origin","https://outsider.invalid").expect(403);
  await request(app).post(path+"/conversation").expect(405);
  expect(queries).toHaveLength(0);
  const read=await get().set("Cookie","alice").expect(200).expect("Cache-Control",/no-store/);
  expect(read.body).toEqual({...result,items:[{...message,body:"My original message"}],
    tickets:[{reference,subject:"My support ticket",status:"new",updatedAt:at,unread:false,version:1}]});
  expect(queries).toEqual([["test","alice",expect.stringMatching(/^[a-f0-9]{64}$/),"conversation",expect.any(String),"{}"]]);
  data={...result,items:[{...message,sender:"private_note"}]};
  const rejected=await get().set("Cookie","alice").expect(503);
  expect(rejected.text).not.toContain("private_note");

  const production=express();
  setupSupportRoutes(production,{...options,keys:{...keys,environment:"production"}},async()=>({userId:"alice",sessionToken:"test"}));
  await request(production).get(path+"/conversation").expect(404);
});

it("keeps pagination opaque, bounded to the verified session, and expiring",async()=>{
  const app=express();
  app.use(express.json());
  const path="/api/explorers/v1/support";
  const scope=randomUUID();
  const calls:unknown[][]=[];
  const options={...settings,pool:{async query(_sql:string,args:unknown[]){
    if(args[3]==="context")return {rows:[{result:{ok:true}}]};
    calls.push(args);
    const first=args[5]==="{}";
    return {rows:[{result:{items:[],tickets:[],next:first?{scope,before:"57"}:null,unread:false,more:first,coverage:"complete"}}]};
  }}};
  setupSupportRoutes(app,options,async req=>{
    const user=req.get("Cookie");
    return user==="alice"||user==="bob" ? {userId:user,sessionToken:"paging-fixture:"+user}:null;
  });
  const intent=async (name:string)=>(await request(app).post(path+"/context").set("Cookie",name)
    .set("Origin",origin).send({source:"dashboard"}).expect(200)).body.intent as string;
  const alice=await intent("alice"),bob=await intent("bob");
  const get=(name:string,proof:string)=>request(app).get(path+"/conversation").set("Cookie",name).set("X-Support-Intent",proof);
  const first=await get("alice",alice).expect(200);
  const token=first.body.next as string;
  expect(token).toMatch(/^v1\.[0-9A-Za-z_-]{80}$/);
  expect(first.text).not.toContain(scope);
  expect(first.text).not.toContain('"before"');
  const tampered=token.slice(0,-1)+(token.endsWith("A")?"B":"A");
  await get("bob",bob).query({cursor:token}).expect(422);
  await get("alice",alice).query({cursor:tampered}).expect(422);
  await get("alice",alice).query({cursor:token+"="}).expect(422);
  await get("alice",alice).query({cursor:[token,token]}).expect(422);
  await get("alice",alice).query({cursor:"x".repeat(1024)}).expect(422);
  expect(calls).toHaveLength(1);
  expect((await get("alice",alice).query({cursor:token}).expect(200)).body.next).toBeNull();
  expect(JSON.parse(calls[1][5] as string)).toEqual({scope,before:"57"});

  const clock=vi.spyOn(Date,"now").mockReturnValue(Date.now()+16*60_000);
  try{
    const fresh=await intent("alice");
    await get("alice",fresh).query({cursor:token}).expect(422);
    expect(calls).toHaveLength(2);
  }finally{clock.mockRestore();}
});

it("mounts Support catch-up only for a verified test requester",async()=>{
  const app=express();
  app.use(express.json());
  const base="/api/explorers/v1/support";
  const id=randomUUID();
  const retainedAfter=new Date(Date.now()-90*86_400_000).toISOString();
  const at=new Date().toISOString();
  const message={id,kind:"reply",at,version:2,edited:true,envelopeId:id,
    body:sealSupport(keys,"support_chat_revisions.body_ciphertext",id,"Persisted founder reply").toString("hex")};
  const calls:unknown[][]=[];
  const fixture={...settings,pool:{async query(_sql:string,args:unknown[]){
    if(args[3]==="context")return {rows:[{result:{ok:true}}]};
    calls.push(args);
    const first=args[5]==="{}";
    return {rows:[{result:{state:"open",position:"13",snapshot:first,pending:false,more:false,retainedAfter,
      messages:first?[message]:[]}}]};
  }}};
  const session=async (req:Parameters<Parameters<typeof setupSupportRoutes>[2]>[0])=>{
    const login=req.get("Cookie");
    return login==="first"||login==="second" ? {userId:"requester",sessionToken:"fixture:"+login}:null;
  };
  setupSupportRoutes(app,fixture,session);
  const get=(login:string,proof:string)=>request(app).get(base+"/chat/sync").set("Cookie",login).set("X-Support-Intent",proof);
  const intent=async (login:string)=>(await request(app).post(base+"/context").set("Cookie",login)
    .set("Origin",origin).send({source:"dashboard"}).expect(200)).body.intent as string;
  const firstIntent=await intent("first");
  const secondIntent=await intent("second");
  await get("guest",firstIntent).expect(404);
  await get("first",firstIntent).set("Origin","https://outsider.invalid").expect(403);
  await get("first",firstIntent).query({userId:"requester"}).expect(422);
  await request(app).post(base+"/chat/sync").expect(405);
  expect(calls).toHaveLength(0);
  const snapshot=await get("first",firstIntent).expect(200).expect("Cache-Control",/no-store/);
  const cursor=snapshot.body.cursor as string;
  expect(snapshot.body).toMatchObject({snapshot:true,retainedAfter,messages:[{body:"Persisted founder reply",version:2,edited:true}]});
  expect(snapshot.body).not.toHaveProperty("position");
  await get("second",secondIntent).query({cursor}).expect(422);
  const delta=await get("first",firstIntent).query({cursor}).expect(200);
  expect(delta.body).toMatchObject({snapshot:false,cursor,messages:[]});
  expect(calls.map(args=>[args[3],JSON.parse(args[5] as string)])).toEqual([["sync",{}],["sync",{after:"13"}]]);
  const production=express();
  setupSupportRoutes(production,{...fixture,keys:{...keys,environment:"production"}},session);
  await request(production).get(base+"/chat/sync").set("Cookie","first").expect(404);
});
