import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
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
  for(const changed of [{method:"PUT"},{source:"elsewhere"},{path:route.path+"/unknown"}]){
    expect(decisionForRoute({...route,...changed})).toBe("tombstone");
  }
});
