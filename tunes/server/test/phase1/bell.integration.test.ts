import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { commandActor, runCommand } from "../../application/phase1/command";
import { enqueue } from "../../application/phase1/delivery";
import { resolveExplorersAuthConfig } from "../../auth/betterAuth";
import { createCanonicalApp } from "../../auth/canonicalApp";
import { createOwnerFixture } from "../explorers/ownerFixture";
import { phaseDatabase } from "./database";

const config = resolveExplorersAuthConfig({
  EXPLORERS_PUBLIC_ORIGIN:"http://127.0.0.1:51474", EXPLORERS_AUTH_SECRET:"bell-test-secret-".repeat(4),
  GOOGLE_CLIENT_ID:"fixture", GOOGLE_CLIENT_SECRET:"fixture",
});
const path = "/api/explorers/v1/viewer/notifications";
describe.sequential("M2.4 viewer notifications", () => {
  let db: Awaited<ReturnType<typeof phaseDatabase>>;
  let server: ReturnType<typeof createCanonicalApp>;
  let owner: Awaited<ReturnType<typeof createOwnerFixture>>, other: typeof owner;
  const list = randomUUID();
  let targetId: string;
  beforeAll(async () => {
    db = await phaseDatabase();
    server = createCanonicalApp(db.runtime,config,{accessRehearsal:true});
    await db.owner.query("UPDATE phase1_policy_state SET mode='enforce'");
    owner = await createOwnerFixture(db.owner,server,config.secret,"recipient");
    other = await createOwnerFixture(db.owner,server,config.secret,"other");
    await db.owner.query("INSERT INTO collections(id,account_id,category,title,slug,display_order) VALUES($1,$2,'books','Private title','private-books',1)",[list,owner.accountId]);
    targetId = (await db.owner.query("SELECT id FROM content_targets WHERE collection_id=$1",[list])).rows[0].id;
  },60_000);
  afterAll(async () => {await db?.close();});
  const page = (cookie=owner.cookie) => request(server.app).get(path).set("Cookie",cookie);
  const mark = (id:string,cookie=owner.cookie) => request(server.app).post(path+"/"+id+"/read")
    .set("Cookie",cookie).set("Origin",config.baseURL).set("Idempotency-Key",randomUUID()).send({});

  it("defaults off and rejects anonymous, unbounded or identity-bearing reads",async()=>{
    const normal = createCanonicalApp(db.runtime,config);
    await request(normal.app).get(path).set("Cookie",owner.cookie).expect(404);
    await request(normal.app).post(path+"/"+randomUUID()+"/read").expect(404);
    await request(server.app).get(path).expect(401);
    for (const query of ["limit=51","limit=0","cursor=no","loginId=other","limit=1&limit=2"])
      await page().query(query).expect(422);
  });

  it("records one access event on command replay without notifying the acting owner",async()=>{
    const key = randomUUID();
    const change = () => request(server.app).patch("/api/explorers/v1/targets/"+targetId+"/access")
      .set("Cookie",owner.cookie).set("Origin",config.baseURL).set("Idempotency-Key",key)
      .send({audience:"invited",published:false,expectedRevision:1});
    await change().expect(200);
    await change().expect(200);
    expect((await db.owner.query(`SELECT FROM change_events e JOIN command_receipts r USING(action_id)
      WHERE event_type='access' AND request_id=$1`,[key])).rowCount).toBe(1);
    expect((await page().expect(200)).body.items).toEqual([]);
  });

  it("pages only the caller's authorized rows and marks them idempotently",async()=>{
    const actor = await commandActor(db.runtime,owner.userId,owner.sessionId);
    const events = [randomUUID(),randomUUID()];
    for (const [index,eventId] of events.entries()) {
      const revision = index+3;
      await runCommand({
        pool:db.runtime,actor,operation:"bell.fixture",scopeId:targetId,requestId:randomUUID(),
        payload:{},expectedVersions:{},authorize:async()=>{},readResult:async()=>{},
      },{logins:[actor.userId]},async tx=>{
        await enqueue(tx,{eventId,targetId,revision,type:"access",recipients:[{loginId:actor.userId,channel:"bell"}]});
        return {resultRef:targetId,revision};
      });
    }
    const first = await page().query({limit:1}).expect(200);
    expect(first.headers["cache-control"]).toContain("no-store");
    expect(first.body.items).toEqual([{id:expect.any(String),eventId:events[1],targetId,type:"access",
      createdAt:expect.any(String),readAt:null}]);
    const id = first.body.items[0].id;
    const second = await page().query({cursor:first.body.nextCursor,limit:1}).expect(200);
    expect(second.body).toEqual({items:[expect.objectContaining({eventId:events[0]})],nextCursor:null});
    expect((await page(other.cookie).expect(200)).body.items).toEqual([]);
    await mark(id,other.cookie).expect(404);
    await mark(id).set("Origin","https://other.invalid").expect(403);
    expect((await page().expect(200)).body.items[0].readAt).toBeNull();
    const marked = await mark(id).expect(200);
    expect(marked.body.item).toMatchObject({id,readAt:expect.any(String)});
    expect((await mark(id).expect(200)).body).toEqual(marked.body);
    expect((await page().expect(200)).body.items[1].readAt).toBeNull();
    await db.owner.query("UPDATE collections SET archived_at=now() WHERE id=$1",[list]);
    expect((await page().expect(200)).body.items).toEqual([]);
    await mark(id).expect(404);
  });
});
