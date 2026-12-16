import {expect,it} from "vitest";
import {attendanceSuite} from "./attendanceFixture";

const fixture=attendanceSuite();

it("projects a public start without exposing logistics or participants",async()=>{
  const {targetId,get,a,decide}=await fixture();
  await decide(a,"join").expect(200);
  const response=await get("public/hosted/"+targetId).expect(200);
  expect(response.body).toMatchObject({targetId,title:"Walk",host:{handle:"maya"},start:{zone:"Asia/Makassar"},publicAction:null});
  expect(JSON.stringify(response.body)).not.toContain("Secret meeting");
  expect(JSON.stringify(response.body)).not.toContain(a.userId);
});

it("shows only personal actions for visitors and only the roster to its owner",async()=>{
  const {host,a,get,decide,targetId}=await fixture("request");
  const path="participation/"+targetId;
  expect((await get(path+"/status",a).expect(200)).body.nextActions).toEqual(["request"]);
  await decide(a,"request").expect(200);
  await get(path+"/roster",a).expect(404);
  const {body}=await get(path+"/roster",host).expect(200);
  expect(body.items).toEqual([expect.objectContaining({status:"requested",nextActions:["approve","decline"]})]);
  expect(JSON.stringify(body)).not.toContain(a.userId);
  expect((await get(path+"/status",a).expect(200)).body.nextActions).toEqual(["withdraw"]);
});
