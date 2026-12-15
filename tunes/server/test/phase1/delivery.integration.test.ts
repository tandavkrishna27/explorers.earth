import {randomUUID,randomBytes,createHash,createHmac} from "node:crypto";
import {afterAll,beforeAll,beforeEach,describe,expect,it} from "vitest";
import {phaseDatabase} from "./database";
import {createCanonicalApp} from "../../auth/canonicalApp";
import {resolveExplorersAuthConfig} from "../../auth/betterAuth";
import {createOwnerFixture} from "../explorers/ownerFixture";
import {runCommand,commandActor} from "../../application/phase1/command";
import {enqueue} from "../../application/phase1/delivery";
import {createDeliveryWorker,type Sender,type Message} from "../../workers/phase1Delivery";
import {verifyDeliveryPool} from "../../db/phase1-delivery-role";
import type {Pool} from "pg";

describe.sequential("M2.4 committed delivery",()=>{
  let db:Awaited<ReturnType<typeof phaseDatabase>>, pool:Pool;
  let user:Awaited<ReturnType<typeof createOwnerFixture>>;
  const sent:Message[]=[];
  const sender:Sender={deduplicates:true,async send(message){sent.push(message);return "sent";}};
  const worker=(sink=sender,paused=false)=>createDeliveryWorker(pool,sink,
    {EXPLORERS_MAINTENANCE_PAUSED:paused?"RESTORE_IN_PROGRESS":"RUNNING"});
  const call=async(op:string,arg:object={})=>(await pool.query("SELECT public.phase1_dispatch($1,$2) AS result",[op,arg])).rows[0].result;
  const states=async()=>(await db.owner.query("SELECT state,outcome FROM deliveries WHERE channel='email'")).rows;
  const resume=()=>db.owner.query("UPDATE phase1_delivery_state SET paused=false,epoch=gen_random_uuid()");
  const expire=()=>db.owner.query("UPDATE deliveries SET lease_until=now()-interval '1 second' WHERE state='leased'");
  const due=()=>db.owner.query("UPDATE deliveries SET next_at=now() WHERE state='pending'");
  beforeAll(async()=>{
    db=await phaseDatabase();
    pool=await db.deliveryLogin();
    await db.owner.query("UPDATE phase1_policy_state SET mode='enforce'");
    const config=resolveExplorersAuthConfig({EXPLORERS_PUBLIC_ORIGIN:"http://127.0.0.1:51474",
      EXPLORERS_AUTH_SECRET:"local-delivery".repeat(5),GOOGLE_CLIENT_ID:"fixture",GOOGLE_CLIENT_SECRET:"fixture"});
    user=await createOwnerFixture(db.owner,createCanonicalApp(db.runtime,config),config.secret,"delivery");
    await db.owner.query("UPDATE auth_user SET email_verified=true WHERE id=$1",[user.userId]);
    expect((await db.owner.query("SELECT paused FROM phase1_delivery_state")).rows).toEqual([{paused:true}]);
  },60000);
  afterAll(async()=>{await db?.close();});
  beforeEach(async()=>{
    sent.length=0;
    await db.owner.query("TRUNCATE change_events CASCADE; TRUNCATE email_suppressions");
    await resume();
  });
  let order=0;
  async function target(){
    const id=randomUUID();
    await db.owner.query("INSERT INTO collections(id,account_id,category,title,slug,display_order) VALUES($1,$2,'books','secret meeting',$3,$4)",
      [id,user.accountId,"date-"+(++order),order]);
    return (await db.owner.query("SELECT id FROM content_targets WHERE collection_id=$1",[id])).rows[0].id as string;
  }
  async function queue(ids:string[],rollback=false,invitationId?:string){
    const actor=await commandActor(db.runtime,user.userId,user.sessionId);
    return runCommand({pool:db.runtime,actor,operation:"delivery.fixture",scopeId:ids[0],requestId:randomUUID(),
      payload:{},expectedVersions:{},authorize:async()=>{},readResult:async()=>{}},
      {logins:[actor.userId]},async tx=>{
        for(const targetId of ids){
          const eventId=randomUUID();
          for(let repeat=0;repeat<2;repeat++) await enqueue(tx,{eventId,targetId,revision:1,
            type:invitationId?"invitation":"schedule",recipients:invitationId?[{invitationId,generation:1,channel:"email"}]:
              [{loginId:user.userId,channel:"email"},{loginId:user.userId,channel:"bell"}]});
        }
        if(rollback) throw Error("rollback");
        return {resultRef:ids[0],revision:1};
      });
  }
  it("separates worker and runtime permissions",async()=>{
    await verifyDeliveryPool(pool);
    await expect(verifyDeliveryPool(db.runtime)).rejects.toThrow();
    await expect(db.runtime.query("SELECT phase1_dispatch('claim','{}')")).rejects.toMatchObject({code:"42501"});
    for(const table of ["deliveries","auth_user","invitations","email_suppressions","phase1_delivery_state"])
      await expect(pool.query("SELECT * FROM "+table)).rejects.toMatchObject({code:"42501"});
  });
  it("rejects extra capability grants and recovers after runtime reprovision",async()=>{
    await db.owner.query("GRANT SELECT ON auth_user TO phase1_delivery");
    try {await expect(verifyDeliveryPool(pool)).rejects.toThrow("Unsafe delivery pool");}
    finally {await db.owner.query("REVOKE SELECT ON auth_user FROM phase1_delivery");}
    await db.runtimeLogin();
    await verifyDeliveryPool(pool);
  });
  it("rejects events without a pending command in this transaction",async()=>{
    await expect(db.runtime.query("SELECT phase1_enqueue($1,$2,$3,1,'approval','[]')",
      [randomUUID(),randomUUID(),await target()])).rejects.toMatchObject({code:"23514"});
    expect((await db.owner.query("SELECT FROM change_events")).rowCount).toBe(0);
  });
  it("quarantines unknown provider responses without logging private errors",async()=>{
    await queue([await target()]);
    const w=worker({deduplicates:false,async send(){throw Error("mock transport lost its acknowledgement");}});
    await w.tick(); await due(); await w.tick();
    expect(await states()).toEqual([{state:"failed",outcome:"uncertain"}]);
    expect(await w.metrics()).toMatchObject({uncertain:1,retries:0});
  });
  it("stops when the last profile edition is withdrawn",async()=>{
    await queue([await target()]);
    const [job]=await call("claim",{limit:1});
    await db.owner.query("INSERT INTO profile_editions(account_id,revision,status,source_ref) VALUES($1,1,'withdrawn',gen_random_uuid())",[user.accountId]);
    try {expect(await call("authorize",job)).toBeNull();}
    finally {await db.owner.query("DELETE FROM profile_editions WHERE account_id=$1",[user.accountId]);}
  });
  it("rollback_never_sends and two_dates_one_change",async()=>{
    const ids=[await target(),await target()];
    await expect(queue(ids,true)).rejects.toThrow("rollback");
    await worker().tick();
    expect([sent.length,(await states()).length]).toEqual([0,0]);
    await queue(ids);
    expect((await db.owner.query("SELECT FROM change_events")).rowCount).toBe(2);
    expect((await db.owner.query("SELECT FROM deliveries")).rowCount).toBe(4);
    await Promise.all([worker().tick(),worker().tick()]);
    expect(new Set(sent.map(m=>m.key)).size).toBe(2);
    expect(sent).toHaveLength(2);
    expect(JSON.stringify(sent)).not.toContain("secret meeting");
  });
  it("two_workers_one_lease and crash after send with provider deduplication",async()=>{
    await queue([await target()]);
    const claims=(await Promise.all([call("claim",{limit:1}),call("claim",{limit:1})])).flat();
    expect(claims).toHaveLength(1);
    const [old]=claims;
    expect(await call("authorize",{...old,dedup:true})).toBeTruthy();
    await expire();
    await worker().tick();
    const [fresh]=await call("claim",{limit:1});
    expect(fresh.id).toBe(old.id);
    expect(fresh.lease).not.toBe(old.lease);
    expect(await call("finish",{...old,result:"sent"})).toBeNull();
    expect(await call("authorize",{...fresh,dedup:true})).toBeTruthy();
    expect(await call("finish",{...fresh,result:"sent"})).toBe(true);
  });
  it("quarantines a lost send without provider deduplication",async()=>{
    await queue([await target()]);
    const [old]=await call("claim",{limit:1});
    await call("authorize",{...old,dedup:false});
    await expire();
    await worker().tick(); await worker().tick();
    expect(await states()).toEqual([{state:"failed",outcome:"uncertain"}]);
    expect(await call("metrics")).toMatchObject({uncertain:1});
    expect(sent).toHaveLength(0);
  });
  it("bounce_before_retry suppresses the current address",async()=>{
    await queue([await target()]);
    await worker({...sender,async send(){return "retry";}}).tick();
    await db.owner.query("INSERT INTO email_suppressions(email,reason) SELECT lower(email),'bounce' FROM auth_user WHERE id=$1",[user.userId]);
    await due(); await worker().tick();
    expect(sent).toHaveLength(0);
    expect(await states()).toEqual([{state:"skipped",outcome:"suppressed"}]);
  });
  it("does not send after identity is disconnected between attempts",async()=>{
    await queue([await target()]);
    await worker({...sender,async send(){return "retry";}}).tick();
    await db.owner.query("UPDATE auth_account SET provider_id='offline' WHERE user_id=$1",[user.userId]);
    try {
      await due(); await worker().tick();
      expect(sent).toHaveLength(0);
      expect(await states()).toEqual([{state:"skipped",outcome:"obsolete"}]);
    } finally {
      await db.owner.query("UPDATE auth_account SET provider_id='google' WHERE user_id=$1",[user.userId]);
    }
  });
  it("keeps one key and bounds transient failures",async()=>{
    await queue([await target()]);
    for(let i=0;i<6;i++){
      await due(); await worker({...sender,async send(m){sent.push(m);return "retry";}}).tick();
    }
    expect(sent).toHaveLength(5);
    expect(new Set(sent.map(m=>m.key)).size).toBe(1);
    expect(await states()).toEqual([{state:"failed",outcome:"exhausted"}]);
  });
  it("restore_never_redelivers after restoring an older pending queue",async()=>{
    await queue([await target()]);
    await worker().tick();
    expect(sent).toHaveLength(1);
    const confirmed=sent[0].key;
    await worker(sender,true).tick();
    await db.owner.query("UPDATE deliveries SET state='pending',attempts=0,next_at=now() WHERE id=$1",[confirmed]);
    const {reconcileRestoredMail}=await import("../../application/phase1/restore");
    await expect(reconcileRestoredMail(db.owner,[])).rejects.toThrow("UNRECONCILED_MAIL");
    await worker().tick();
    expect(sent).toHaveLength(1);
    await expect(reconcileRestoredMail(db.owner,[{id:confirmed,outcome:"unsent"},{id:confirmed,outcome:"delivered"}])).rejects.toThrow("UNRECONCILED_MAIL");
    await reconcileRestoredMail(db.owner,[{id:confirmed,outcome:"delivered"}]);
    expect(await states()).toEqual([{state:"delivered",outcome:null}]);
    await resume(); await worker().tick();
    expect(sent).toHaveLength(1);
    await expect(reconcileRestoredMail(db.owner,[])).rejects.toThrow("RESTORE_NOT_PAUSED");
  });
  it("restore does not give a fifth attempt another lease",async()=>{
    await queue([await target()]);
    const {rows:[{id}]}=await db.owner.query("UPDATE deliveries SET attempts=5 WHERE channel='email' RETURNING id");
    await worker(sender,true).tick();
    const {reconcileRestoredMail}=await import("../../application/phase1/restore");
    await reconcileRestoredMail(db.owner,[{id,outcome:"unsent"}]);
    await resume(); await worker().tick();
    expect(sent).toEqual([]);
    expect(await states()).toEqual([{state:"failed",outcome:"exhausted"}]);
  });
  it("restore_paused persists until explicit reconciliation and invalidates old leases",async()=>{
    await queue([await target()]);
    const [old]=await call("claim",{limit:1});
    await worker(sender,true).tick(); await expire(); await worker().tick();
    expect(await call("claim",{limit:1})).toBeNull();
    await resume();
    expect(await call("authorize",old)).toBeNull();
    await worker().tick(); await worker().tick();
    expect(sent).toHaveLength(1);
  });
  it("rechecks live rights after claiming and drains active sends",async()=>{
    const id=await target();
    await queue([id]);
    const [lease]=await call("claim",{limit:1});
    await db.owner.query("UPDATE collections SET archived_at=now() WHERE id=(SELECT collection_id FROM content_targets WHERE id=$1)",[id]);
    expect(await call("authorize",lease)).toBeNull();
    await queue([await target()]);
    let release!:()=>void, started!:()=>void;
    const entered=new Promise<void>(r=>started=r), wait=new Promise<void>(r=>release=r);
    const w=worker({...sender,async send(){started();await wait;return "sent";}});
    const active=w.tick();
    await entered;
    const drain=w.drain();
    expect((await states()).some(r=>r.state==="leased")).toBe(true);
    release();
    await Promise.all([active,drain]);
    await queue([await target()]);
    await w.tick();
    expect((await states()).map(r=>r.state).sort()).toEqual(["delivered","pending","skipped"]);
  });
  it("obsolete_generation cannot send, only a current invitation has a link",async()=>{
    const id=await target(), invite=randomUUID(), token=randomBytes(32).toString("base64url"), secret=randomBytes(32);
    const address="invite@example.invalid";
    await db.owner.query("UPDATE resource_access SET audience='invited' WHERE target_id=$1",[id]);
    await db.owner.query(`INSERT INTO invitations(id,target_id,role,address_digest,address_ciphertext,key_version,token_digest,expires_at)
      VALUES($1,$2,'viewer',$3,$4,1,$5,now()+interval '1 day')`,[invite,id,createHmac("sha256",secret).update(address).digest(),randomBytes(32),createHash("sha256").update(token).digest()]);
    await queue([id],false,invite);
    await db.owner.query("UPDATE invitations SET generation=2 WHERE id=$1",[invite]);
    await worker().tick();
    expect(sent).toHaveLength(0);
    expect(await states()).toEqual([{state:"skipped",outcome:"obsolete"}]);
    const other=randomUUID(), fresh=randomBytes(32).toString('base64url');
    await db.owner.query("UPDATE invitations SET state='revoked' WHERE id=$1",[invite]);
    await db.owner.query("INSERT INTO invitations(id,target_id,role,address_digest,address_ciphertext,key_version,token_digest,expires_at) SELECT $2,target_id,role,address_digest,address_ciphertext,key_version,$3,expires_at FROM invitations WHERE id=$1",[invite,other,createHash('sha256').update(fresh).digest()]);
    await queue([id],false,other);
    await worker({...sender,invitation:{origin:"https://example.invalid",open:()=>({address,token:fresh,digestKey:secret})}}).tick();
    expect(sent[0]).toMatchObject({to:address,invitationUrl:"https://example.invalid/recommendations/invite#"+fresh});
  });
});
