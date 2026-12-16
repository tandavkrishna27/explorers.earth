import {expect,it,vi} from "vitest";
import type {PoolClient} from "pg";
import {applyParentConnections} from "../application/phase1/connectionParent";
import {applyConnections} from "../application/phase1/connections";
import {recommendExperienceBody} from "../../shared/phase1/recommendExperience";

vi.mock("../application/phase1/connections",()=>({applyConnections:vi.fn(),readConnections:vi.fn(),unlinkConnection:vi.fn()}));
const actor={accountId:"acct",userId:"login",sessionId:"session",sessionVersion:2};
const edits={dishes:[{label:"Soup"}]};

it("applies edits on the parent transaction using the target, propagating failure",async()=>{
  const query=vi.fn().mockResolvedValue({rows:[{id:"target"}]});
  const tx={query} as unknown as PoolClient;
  vi.mocked(applyConnections).mockRejectedValueOnce(new Error("rollback"));
  await expect(applyParentConnections(tx,actor,"recommendation","rec",edits)).rejects.toThrow("rollback");
  expect(query.mock.calls[0][1]).toEqual(["recommendation","rec","login","session"]);
  expect(applyConnections).toHaveBeenCalledWith(tx,actor,"target",edits);
});
it("rejects unbound edits and skips work when omitted",async()=>{
  const tx={query:vi.fn()} as unknown as PoolClient;
  await applyParentConnections(tx,undefined,"collection","list",undefined);
  await expect(applyParentConnections(tx,undefined,"collection","list",edits)).rejects.toThrow();
  expect(tx.query).not.toHaveBeenCalled();
});
it("validates experience connections inside the parent command",()=>{
  const draft={subject:{title:"Tour",family:"tours"},list:{title:"List"}};
  expect(recommendExperienceBody.safeParse({...draft,connections:{links:[{create:{kind:"place",title:"Pier"}}]}}).success).toBe(true);
  expect(recommendExperienceBody.safeParse({...draft,connections:{ownerId:"forged"}}).success).toBe(false);
});

import express from "express";
import request from "supertest";
import type {Pool} from "pg";
import {requireActor} from "../middleware/explorersPrincipal";
import {readConnections} from "../application/phase1/connections";
import {setupPhase1Connections} from "../routes/phase1Connections";

vi.mock("../middleware/explorersPrincipal",()=>({
  requireActor:vi.fn(),
  sendActorError:(_req:unknown,res:express.Response)=>res.sendStatus(401),
}));
const url="/api/explorers/v1/targets/00000000-0000-4000-8000-000000000001/connections";
function fixture(owner:boolean,enabled=true) {
  const app=express();
  const query=vi.fn().mockResolvedValue({rows:[{policy:{owner,ownerId:"acct",sessionVersion:2,targetId:"target"}}]});
  const connect=vi.fn().mockResolvedValue({query,release:vi.fn()});
  setupPhase1Connections(app,{connect} as unknown as Pool,{} as never,{} as never,enabled);
  vi.mocked(requireActor).mockResolvedValue({role:"owner",userId:"login",accountId:"acct",
    credential:{kind:"web-session",sessionId:"session",sessionVersion:2}});
  return {app,connect,query};
}
it("denies disabled and unsigned requests before opening a snapshot",async()=>{
  const disabled=fixture(true,false);
  await request(disabled.app).get(url).expect(404);
  expect(disabled.connect).not.toHaveBeenCalled();
  const {app,connect}=fixture(true);
  vi.mocked(requireActor).mockRejectedValueOnce(new Error("unauthenticated"));
  await request(app).get(url).expect(401);
  expect(connect).not.toHaveBeenCalled();
});
it("denies non-owners even with a readable source",async()=>{
  const {app,query}=fixture(false);
  await request(app).get(url).expect(404);
  expect(query).toHaveBeenCalledWith("ROLLBACK");
  expect(readConnections).not.toHaveBeenCalled();
});
it("reads owner connections inside the policy snapshot",async()=>{
  const {app,query}=fixture(true);
  vi.mocked(readConnections).mockResolvedValueOnce({edges:[],reverse:[],dishes:[]});
  await request(app).get(url).expect(200,{targetId:"target",edges:[],reverse:[],dishes:[]});
  expect(query).toHaveBeenCalledWith("COMMIT");
});
