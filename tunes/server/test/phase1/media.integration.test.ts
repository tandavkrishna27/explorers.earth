import {randomBytes, randomUUID} from "node:crypto";
import request from "supertest";
import {afterAll,beforeAll,describe,expect,it,vi} from "vitest";
import {phaseDatabase} from "./database";
import {createOwnerFixture} from "../explorers/ownerFixture";
import {createCanonicalApp} from "../../auth/canonicalApp";
import {resolveExplorersAuthConfig} from "../../auth/betterAuth";
import {MediaService} from "../../application/media";
import {MediaRepository} from "../../repositories/mediaRepository";

const config=resolveExplorersAuthConfig({EXPLORERS_PUBLIC_ORIGIN:"http://127.0.0.1:51474",
  EXPLORERS_AUTH_SECRET:"m23-local-fixture".repeat(5),GOOGLE_CLIENT_ID:"fixture",GOOGLE_CLIENT_SECRET:"fixture"});
const bytes=Buffer.from([137,80,78,71,13,10,26,10]);
describe.sequential("M2.3 attachment permissions",()=>{
  let db:Awaited<ReturnType<typeof phaseDatabase>>;
  let server:ReturnType<typeof createCanonicalApp>, second:typeof server;
  let owner:Awaited<ReturnType<typeof createOwnerFixture>>, editor:typeof owner;
  const objects=new Map<string,Buffer>();
  let onGet: (()=>Promise<unknown>)|undefined;
  let onPut: (()=>Promise<unknown>)|undefined;
  const storage={environment:"local" as const,async put(key:string,data:Buffer){
    objects.set(key,data); const hook=onPut; onPut=undefined; await hook?.();
  },async get(key:string){const hook=onGet; onGet=undefined; await hook?.(); return objects.get(key)!;},async delete(key:string){objects.delete(key);}};
  beforeAll(async()=>{
    db=await phaseDatabase();
    await db.owner.query("UPDATE phase1_policy_state SET mode='enforce'");
    const options={accessRehearsal:true,mediaStorage:storage};
    server=createCanonicalApp(db.runtime,config,options);
    second=createCanonicalApp(db.runtime,config,options);
    owner=await createOwnerFixture(db.owner,server,config.secret,"publisher");
    editor=await createOwnerFixture(db.owner,server,config.secret,"editor");
    await db.owner.query("UPDATE creator_accounts SET handle='maya',display_name='Maya',onboarding_status='complete',public_profile=true WHERE id=$1",[owner.accountId]);
    await db.owner.query("UPDATE account_category_settings SET is_public=true WHERE account_id=$1 AND category='books'",[owner.accountId]);
  },60000);
  afterAll(async()=>{await db?.close();});
  let order=0;
  async function list(priv=true){
    const id=randomUUID();
    await db.owner.query(`INSERT INTO collections(id,account_id,category,title,slug,display_order,visibility,publication_state)
      VALUES($1,$2,'books','Reads',$3,$4,$5,'published')`,[id,owner.accountId,"reads-"+(++order),order,priv?"private":"public"]);
    return id;
  }
  async function access(){
    const id=await list(), invitation=randomUUID();
    const {rows:[{target_id:target,revision}]}=await db.owner.query(`UPDATE resource_access SET audience='invited',managed=true
      WHERE target_id=(SELECT id FROM content_targets WHERE collection_id=$1) RETURNING target_id,revision`,[id]);
    await db.owner.query(`INSERT INTO invitations(id,target_id,role,address_digest,key_version,expires_at,state,accepted_by)
      VALUES ($1,$2,'editor',$3,1,now()+interval '1 hour','accepted',$4)`,[invitation,target,randomBytes(32),editor.userId]);
    await db.owner.query("INSERT INTO access_grants(invitation_id,target_id,user_id,role) VALUES($1,$2,$3,'editor')",[invitation,target,editor.userId]);
    return {id,target,revision,revoke:()=>db.owner.query("UPDATE access_grants SET revoked_at=now() WHERE invitation_id=$1",[invitation])};
  }
  function upload(scope?:Awaited<ReturnType<typeof access>>){
    const req=request(server.app).post("/api/explorers/v1/media").set("Origin",config.baseURL)
      .set("Cookie",scope?editor.cookie:owner.cookie).set("x-media-purpose","collection").set("x-file-name","cover.png").type("image/png");
    if(scope) req.set("x-media-target",scope.target).set("x-expected-revision",String(scope.revision));
    return req.send(bytes);
  }
  it("revoked_between_put_and_attach",async()=>{
    const scope=await access(), count=objects.size;
    onPut=scope.revoke;
    await upload(scope).expect(404);
    expect(objects.size).toBe(count);
    await upload(scope).expect(404);
  });
  it("uncertain_ready_commit rechecks grants without deleting committed bytes",async()=>{
    const scope=await access();
    const ready=MediaRepository.prototype.markReady;
    const spy=vi.spyOn(MediaRepository.prototype,"markReady").mockImplementationOnce(async function(this:MediaRepository,...args){
      await ready.apply(this,args); await scope.revoke(); throw Error("lost acknowledgement");
    });
    try {await upload(scope).expect(404);} finally {spy.mockRestore();}
    expect((await db.owner.query("SELECT account_id FROM collection_media WHERE collection_id=$1",[scope.id])).rows).toEqual([{account_id:owner.accountId}]);
  });
  it("exact attachment only, including after revocation",async()=>{
    const scope=await access(), other=await access();
    const {body:{media}}=await upload(scope).expect(201);
    const get=(target:string)=>request(second.app).get(media.url.split("?")[0]+"?targetId="+target).set("Cookie",editor.cookie);
    await get(scope.target).expect(200).expect("Cache-Control","private, no-store");
    await get(other.target).expect(404);
    await upload(scope).expect(404);
    await scope.revoke();
    await get(scope.target).expect(404);
  });
  it("expires during a conditional read and returns no validator",async()=>{
    const scope=await access();
    const {body:{media}}=await upload(scope).expect(201);
    const read=()=>request(server.app).get(media.url).set("Cookie",editor.cookie);
    const {headers}=await read().expect(200);
    onGet=()=>db.owner.query("UPDATE auth_session SET expires_at=now()-interval '1 minute' WHERE id=$1",[editor.sessionId]);
    try {
      const denied=await read().set("If-None-Match",headers.etag).expect(404);
      expect(denied.headers.etag).toBeUndefined();
    } finally {
      await db.owner.query("UPDATE auth_session SET expires_at=now()+interval '1 hour' WHERE id=$1",[editor.sessionId]);
    }
  });
  it("rejects a changed object even when its length matches",async()=>{
    const {body:{media}}=await upload().expect(201);
    const key="local/"+owner.accountId+"/"+media.id;
    expect(objects.has(key)).toBe(true);
    objects.set(key,Buffer.alloc(bytes.length));
    await request(server.app).get(media.url).set("Cookie",owner.cookie).expect(404);
  });
  it("allows one competing cover change per revision and keeps the publisher as owner",async()=>{
    const scope=await access();
    const replies=await Promise.all([upload(scope),upload(scope)]);
    expect(replies.map(r=>r.status).sort()).toEqual([201,404]);
    const {media}=replies.find(r=>r.status===201)!.body;
    expect(objects.has("local/"+owner.accountId+"/"+media.id)).toBe(true);
    const url=media.url.split("?")[0];
    await request(server.app).get(url).set("Cookie",editor.cookie).expect(404);
    await request(server.app).get(url).set("Cookie",owner.cookie).expect(200);
  });
  it("rejects the wrong purpose and never falls back to an unscoped upload",async()=>{
    const scope=await access(), count=objects.size;
    await upload(scope).set("x-media-purpose","profile").expect(422);
    await upload(scope).set("x-media-target","invalid").expect(404);
    expect(objects.size).toBe(count);
  });
  it("cleanup skips live storage work even through direct retry",async()=>{
    let swept:boolean|undefined;
    onPut=async()=>{swept=await new MediaService(db.runtime,storage).retryPendingDeletes(owner.accountId);};
    await upload().expect(201);
    expect(swept).toBe(false);
    expect(await new MediaService(db.runtime,storage).retryPendingDeletes(owner.accountId)).toBe(true);
  });
  it("hidden_after_etag and still_public_elsewhere across servers",async()=>{
    const {body:{media}}=await upload().expect(201);
    const a=await list(false),b=await list(false);
    for(const id of [a,b]) await db.owner.query("INSERT INTO collection_media(collection_id,account_id,slot,media_id) VALUES($1,$2,'cover',$3)",[id,owner.accountId,media.id]);
    const hide=(id:string)=>db.owner.query("UPDATE collections SET visibility='private' WHERE id=$1",[id]);
    const etag=(await request(server.app).get(media.url).expect(200)).headers.etag;
    await hide(a);
    const conditional=()=>request(second.app).get(media.url).set("If-None-Match",etag);
    await conditional().expect(304);
    await hide(b);
    const responses=await Promise.all([request(server.app).get(media.url),request(second.app).head(media.url),conditional()]);
    expect(responses.map(r=>r.status)).toEqual([404,404,404]);
    for(const r of responses) expect(r.headers.etag).toBeUndefined();
  });
});
