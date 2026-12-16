import {consumeRecoveryProof} from "../../auth/recoveryProof";
import {createHash,randomBytes,randomUUID} from "node:crypto";
import {runMediaCleanupMaintenance} from "../../application/mediaCleanupMaintenance";
import {resolveViewer} from "../../middleware/viewer";
import {afterAll,beforeAll,describe,expect,it} from "vitest";
import {phaseDatabase} from "./database";
import {ensureInitialAccount} from "../../auth/initialAccount";
import {runAccountLifecycleMaintenance} from "../../application/accountLifecycleMaintenance";

describe.sequential("M2.7 scoped cleanup",()=>{
  let db:Awaited<ReturnType<typeof phaseDatabase>>;
  beforeAll(async()=>{
    db=await phaseDatabase();
    await db.owner.query("UPDATE phase1_policy_state SET mode='enforce'");
    await db.owner.query("UPDATE phase1_subject_state SET mode='mirror'");
    await db.owner.query("UPDATE phase1_subject_state SET mode='enforce'");
  },60000);
  afterAll(async()=>{await db?.close()});
  async function fixture(){
    const user=randomUUID(), id=randomUUID(), media=randomUUID(), email=user+"@example.invalid";
    await db.owner.query("INSERT INTO auth_user(id,name,email) VALUES($1,'Viewer',$2)",[user,email]);
    await db.owner.query("INSERT INTO auth_account(id,account_id,user_id,provider_id,updated_at) VALUES($1,$2,$2,'google',now())",[randomUUID(),user]);
    const {accountId:a}=await ensureInitialAccount(db.owner,user);
    await db.owner.query("INSERT INTO collections(id,account_id,category,title,slug,display_order) VALUES($1,$2,'books','Reads','reads',1)",[id,a]);
    await db.owner.query("INSERT INTO collections(account_id,category,title,slug,display_order) VALUES($1,'experiences','Walks','walks',0)",[a]);
    const book=(await db.owner.query("INSERT INTO entities(kind,title,origin) VALUES('book','Title','manual') RETURNING id")).rows[0].id;
    const rec=(await db.owner.query("INSERT INTO recommendations(account_id,category,entity_id) VALUES($1,'books',$2) RETURNING id",[a,book])).rows[0].id;
    await db.owner.query("INSERT INTO collection_items(collection_id,recommendation_id,account_id,category,display_order) VALUES($1,$2,$3,'books',0)",[id,rec,a]);
    expect((await db.owner.query("SELECT 1 FROM live_endorsements WHERE collection_id=$1",[id])).rowCount).toBe(1);
    await db.owner.query("INSERT INTO profile_editions(account_id,publication_id,revision,status,source_ref) VALUES($1,$2,1,'published',$3)",[a,id,randomUUID()]);
    await db.owner.query("INSERT INTO claim_authorities(account_id,publication_id,issuer,subject_digest) VALUES($1,$2,'test',$3)",[a,id,Buffer.alloc(32,1)]);
    await db.owner.query("INSERT INTO profile_claims(id,user_id,account_id,publication_id,expected_revision) VALUES($1,$2,$3,$1,1)",[id,user,a]);
    await db.owner.query("INSERT INTO claim_proofs(claim_id,digest,purpose,expires_at) VALUES($1,$2,'profile-claim',now()+interval '5 minutes')",[id,Buffer.alloc(32,2)]);
    await db.owner.query("INSERT INTO media_assets(id,account_id,purpose,status,mime_type,byte_size,content_sha256,ready_at) VALUES($1,$2,'profile','ready','image/png',1,$3,now())",[media,a,Buffer.alloc(32)]);
    const key="local/"+a+"/"+media;
    await db.owner.query("INSERT INTO media_objects(media_id,variant,storage_environment,object_key,mime_type,byte_size,content_sha256) VALUES($1,'original','local',$2,'image/png',1,$3)",[media,key,Buffer.alloc(32)]);
    const op=randomUUID();
    return {a,id,user,email,key,op,media};
  }
  it("publisher_only_preserves_login and lease_resume_after_crash",async()=>{
    const {a,id,user,email,key,op,media}=await fixture();
    const activity=(await db.owner.query("INSERT INTO entities(kind,title,origin) VALUES('experience','Class','manual') RETURNING id")).rows[0].id;
    const parent=(await db.owner.query("INSERT INTO experience_entity_details(entity_id,form,family) VALUES($1,'original','classes') RETURNING target_id",[activity])).rows[0].target_id;
    await db.owner.query("INSERT INTO experience_assignments(entity_id,provider_id,status,source_ref) VALUES($1,$2,'assigned','fixture')",[activity,a]);
    await db.owner.query("UPDATE media_assets SET purpose='experience' WHERE id=$1",[media]);
    await db.owner.query("INSERT INTO experience_media(parent_id,account_id,media_id,slot,position,rights_ref) VALUES($1,$2,$3,'cover',0,'fixture')",[parent,a,media]);
    const privateId=(await db.owner.query("INSERT INTO entities(kind,title,origin) VALUES('experience','Private','manual') RETURNING id")).rows[0].id;
    await db.owner.query("SELECT phase1_create_experience($1,$2,'outdoor',$3)",[a,privateId,{summary:'private',steps:['home']}]);
    const request="SELECT phase1_retire_publisher($1,$2,$3)";
    await expect(db.runtime.query(request,[a,user,op])).rejects.toMatchObject({code:"42501"});
    await db.owner.query(request,[a,user,op]);
    await db.owner.query(request,[a,user,op]);
    const removed:string[]=[];
    const store={environment:"local" as const,put:async()=>{},get:async()=>Buffer.alloc(0),
      delete:async(k:string)=>{removed.push(k);if(removed.length===1)throw Error("lost response")}};
    const run=()=>runAccountLifecycleMaintenance(db.runtime,store);
    expect(await run()).toBe(0);
    await db.owner.query("UPDATE creator_accounts SET deletion_requested_at=now()-interval '31 days' WHERE id=$1",[a]);
    // Aging only the runtime-writable account must not bypass the operator deadline.
    await run();
    expect(removed).toEqual([]);
    await db.owner.query("UPDATE binding_history SET occurred_at=now()-interval '31 days' WHERE action_id=$1 AND state='retirement_requested'",[op]);
    await db.owner.query("UPDATE account_lifecycle_operations SET updated_at=now()-interval '11 minutes' WHERE id=$1",[op]);
    await db.owner.query("CREATE TABLE fixture_dependency(parent uuid REFERENCES collections(id))");
    await db.owner.query("INSERT INTO fixture_dependency VALUES($1)",[id]);
    const retry=()=>db.owner.query("UPDATE account_lifecycle_operations SET updated_at=now()-interval '11 minutes' WHERE id=$1",[op]);
    const state=async()=> (await db.owner.query("SELECT state,purge_prepared_at IS NOT NULL prepared FROM account_lifecycle_operations WHERE id=$1",[op])).rows[0];
    await run();
    expect(removed).toEqual([]);
    expect(await state()).toEqual({state:"running",prepared:false});
    await db.owner.query("DROP TABLE fixture_dependency");
    await db.owner.query("CREATE TABLE fixture_media_dependency(parent uuid REFERENCES media_assets(id) DEFERRABLE INITIALLY DEFERRED)");
    await db.owner.query("INSERT INTO fixture_media_dependency VALUES($1)",[media]);
    await retry(); await run();
    expect(removed).toEqual([]);
    expect(await state()).toEqual({state:"running",prepared:false});
    await db.owner.query("DROP TABLE fixture_media_dependency");
    await retry(); await run();
    expect(await state()).toEqual({state:"running",prepared:true});
    expect((await db.owner.query("SELECT reviewed_title,summary,EXISTS(SELECT FROM experience_steps WHERE parent_id=d.target_id) AS steps FROM experience_entity_details d WHERE entity_id=$1",[privateId])).rows)
      .toEqual([{reviewed_title:"Removed experience",summary:null,steps:false}]);
    expect(removed).toEqual([key]);
    expect((await db.owner.query("SELECT id FROM collections WHERE account_id=$1 AND category='experiences'",[a])).rowCount).toBe(0);
    const token=randomBytes(32).toString("base64url");
    await db.owner.query("INSERT INTO account_recovery_proofs(user_id,account_id,token_hash,authenticated_at,expires_at) VALUES($1,$2,$3,now(),now()+interval '5 minutes')",
      [user,a,createHash("sha256").update(token).digest()]);
    await expect(consumeRecoveryProof(db.runtime,token)).rejects.toThrow("Deletion is finalizing");
    expect(await runMediaCleanupMaintenance(db.runtime,store)).toBe(0);
    expect(removed).toEqual([key]);
    await expect(db.owner.query("INSERT INTO profile_media(account_id,slot,media_id) VALUES($1,'profile',$2)",[a,media])).rejects.toMatchObject({code:"23514"});
    for(const table of ["claim_authorities","profile_claims","profile_editions","collections","experience_media"])
      expect((await db.owner.query("SELECT 1 FROM "+table+" WHERE account_id=$1",[a])).rowCount).toBe(0);
    expect((await db.owner.query("SELECT 1 FROM claim_proofs WHERE claim_id=$1",[id])).rowCount).toBe(0);
    await retry(); await run(); await run();
    expect(removed).toEqual([key,key]);
    expect(await state()).toEqual({state:"succeeded",prepared:true});
    expect((await db.owner.query("SELECT u.name,u.email,s.blocked_at FROM auth_user u JOIN user_security_state s ON s.user_id=u.id JOIN auth_account g ON g.user_id=u.id WHERE u.id=$1",[user])).rows).toEqual([{name:"Viewer",email,blocked_at:null}]);
    expect((await db.owner.query("SELECT 1 FROM initial_account_bindings WHERE user_id=$1",[user])).rowCount).toBe(0);
    const session=randomUUID();
    await db.owner.query("INSERT INTO auth_session(id,user_id,token,expires_at,updated_at,session_version) SELECT $1,user_id,$2,now()+interval '1 hour',now(),session_version FROM user_security_state WHERE user_id=$3",[session,randomUUID(),user]);
    expect((await resolveViewer(db.runtime,user,session)).viewer).toEqual({loginId:user,publisherId:null,state:"viewer"});
    expect((await db.owner.query("SELECT status FROM creator_accounts WHERE id=$1",[a])).rows[0].status).toBe("deleted");
  });
});
