import { describe,it,expect,vi } from "vitest";
import express from "express";
import request from "supertest";
import { randomBytes,randomUUID } from "node:crypto";
import { adminApi } from "../../admin/auth/attempts";
import { createSessions, sessionCookie } from "../../admin/auth/sessions";
import { AdminError } from "../../admin/endpoints";
import { workspaceRouter } from "../../admin/auth/requireFounder";

const origin="https://test.invalid";
const token=randomBytes(32).toString("base64url");
const sid=randomUUID();
const cookie=sessionCookie+"="+token;

function app(beforeSend?:()=>void) {
  const row={session_id:sid,generation:"4",grant_id:randomUUID(),grant_version:"1",
    verified_at:new Date(),idle_expires_at:new Date(Date.now()+900000),expires_at:new Date(Date.now()+28800000)};
  const query=vi.fn(async (..._args:unknown[])=>({rows:[row],rowCount:1}));
  const pool={query} as any;
  const sessions=createSessions({command:pool,reader:pool,keys:{environment:"test",pinVersion:1,
    encryptionVersion:1,pins:{1:"ab".repeat(32)},encryption:{1:"cd".repeat(32)}},capabilities:["audit"]});
  const handler=vi.fn(async()=>({done:true}));
  const api=express().use(adminApi,workspaceRouter({sessions,origin,endpoints:[{method:"POST",path:"/demo",handler,beforeSend}]}));
  return {api,query,handler};
}
describe("isolated founder sessions",()=>{
  it.each(["","creator="+token,cookie+"; "+cookie,sessionCookie+"=invalid"])("does not resolve an invalid or ambiguous authentication cookie",async header=>{
    const {api,query}=app();
    const res=await request(api).get(adminApi+"/session").set("Cookie",header);
    expect(res.status).toBe(401);
    expect(query).not.toHaveBeenCalled();
    expect(res.headers["cache-control"]).toContain("no-store");
  });
  it("requires origin, CSRF, session and generation together and ignores ambient creator identity",async()=>{
    const {api,handler}=app();
    const r=await request(api).get(adminApi+"/session").set("Cookie",cookie);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({sessionId:sid,generation:"4",environment:"test"});
    expect(r.text).not.toContain(token);
    const headers={Cookie:cookie,Origin:origin,"X-Admin-Generation":"4","X-Admin-Session":sid,"X-Admin-CSRF":r.body.csrf};
    for (const key of Object.keys(headers)) {
      const response=await request(api).post(adminApi+"/demo").set({...headers,[key]:"wrong"}).send({});
      expect([401,403]).toContain(response.status);
    }
    expect(handler).not.toHaveBeenCalled();
    expect((await request(api).post(adminApi+"/demo").set(headers).send({})).body).toEqual({done:true});
    expect(handler).toHaveBeenCalledOnce();
    expect((await request(api).get(adminApi+"/demo").set(headers)).status).toBe(405);
    expect((await request(api).post(adminApi+"/demo?x=y").set(headers).send({})).status).toBe(400);
  });
  it("discards an inspected result if the scope closes during the last session check",async()=>{
    let open=true;
    const {api,query,handler}=app(()=>{if(!open)throw new AdminError(403,"inspection_required");});
    const r=await request(api).get(adminApi+"/session").set("Cookie",cookie);
    const original=query.getMockImplementation()!;
    handler.mockImplementationOnce(async()=>{
      query.mockImplementationOnce(async()=>{open=false;return original();});
      return {done:true};
    });
    const headers={Cookie:cookie,Origin:origin,"X-Admin-Generation":"4","X-Admin-Session":sid,"X-Admin-CSRF":r.body.csrf};
    const res=await request(api).post(adminApi+"/demo").set(headers).send({});
    expect(res.status).toBe(403);
    expect(res.body).not.toHaveProperty("done");
  });
  it("keeps unavailable session storage distinct from a signed-out response",async()=>{
    const {api,query}=app();
    query.mockRejectedValueOnce(Error("sensitive failure"));
    const r=await request(api).get(adminApi+"/session").set("Cookie",cookie);
    expect(r.status).toBe(503);
    expect(r.text).not.toContain("sensitive");
  });
  it("accepts a same-origin logout retry after cookie loss",async()=>{
    const {api}=app();
    expect((await request(api).post(adminApi+"/logout").set("Origin",origin).send({})).status).toBe(204);
    expect((await request(api).post(adminApi+"/logout").set("Origin","https://other.invalid").send({})).status).toBe(403);
  });
});
