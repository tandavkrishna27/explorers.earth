import {consumeRecoveryProof} from "../../auth/recoveryProof";
import {requireRecoveryPrincipal,recoverAccount} from "../../auth/accountRecovery";
import {createHash} from "node:crypto";
import {createHmac,randomUUID,randomBytes} from "node:crypto";
import request from "supertest";
import {beforeAll,afterAll,describe,expect,it} from "vitest";
import {phaseDatabase} from "./database";
import {createCanonicalApp} from "../../auth/canonicalApp";
import {resolveExplorersAuthConfig} from "../../auth/betterAuth";
import {ensureInitialAccount} from "../../auth/initialAccount";
import {type TrustedClaim} from "../../application/phase1/claimProof";

const base="/api/explorers/v1/";
const config=resolveExplorersAuthConfig({EXPLORERS_PUBLIC_ORIGIN:"http://127.0.0.1:51474",
 EXPLORERS_AUTH_SECRET:"claim-test-fixture-".repeat(4),GOOGLE_CLIENT_ID:"fixture",GOOGLE_CLIENT_SECRET:"fixture"});
const proofs=new Map<string,TrustedClaim>();
let db:Awaited<ReturnType<typeof phaseDatabase>>,server:ReturnType<typeof createCanonicalApp>;
async function login(id?:string){
 if(!id){
   id=randomUUID();
   await db.owner.query("INSERT INTO auth_user(id,name,email) VALUES($1,'Visitor',$2)",[id,id+"@example.invalid"]);
   await db.owner.query("INSERT INTO auth_account(id,account_id,user_id,provider_id,updated_at) VALUES($1,$2,$2,'google',now())",[randomUUID(),id]);
 }
 const auth=await server.auth.$context;
 const session=await auth.internalAdapter.createSession(id,false);
 const sig=createHmac("sha256",config.secret).update(session.token).digest("base64");
 const cookie=auth.authCookies.sessionToken.name+"="+session.token+"."+sig;
 const get=(path:string)=>request(server.app).get(base+path).set("Cookie",cookie);
 const post=(path:string,body:object={},key=randomUUID())=>request(server.app).post(base+path)
   .set("Origin",config.baseURL).set("Idempotency-Key",key).set("Cookie",cookie).send(body);
 return {id,post,get};
}
async function profile(){
 const accountId=randomUUID(),publicationId=randomUUID(),handle="p"+randomBytes(6).toString("hex"),subjectDigest=randomBytes(32).toString("hex");
 await db.owner.query("INSERT INTO creator_accounts(id,handle,display_name,account_type,onboarding_status,public_profile) VALUES($1,$2,'School','Personal','complete',true)",[accountId,handle]);
 await db.owner.query("INSERT INTO account_presentation(account_id) VALUES($1)",[accountId]);
 await db.owner.query("INSERT INTO profile_editions(account_id,publication_id,revision,status,source_ref) VALUES($1,$2,1,'published',$3)",[accountId,publicationId,randomUUID()]);
 await db.owner.query("INSERT INTO claim_authorities(account_id,publication_id,issuer,subject_digest) VALUES($1,$2,'fixture',$3)",[accountId,publicationId,Buffer.from(subjectDigest,"hex")]);
 const data={accountId,publicationId,revision:1};
 function proof(userId:string,claimId:string,extra:Partial<TrustedClaim>={}){
   const proofRef=randomBytes(32).toString("base64url");
   proofs.set(proofRef,{...data,claimId,userId,subjectDigest,issuer:"fixture",purpose:"profile-claim",
     proofId:randomUUID(),issuedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+240000).toISOString(),...extra});
   return {proofRef};
 }
 return {input:{handle,publicationId,revision:1},data,proof,handle,offer:base+"public/profiles/"+handle+"/claim-offer"};
}
describe.sequential("M2.6 reviewed claims",()=>{
 beforeAll(async()=>{
   db=await phaseDatabase();
   await db.owner.query("UPDATE phase1_policy_state SET mode='enforce'");
   server=createCanonicalApp(db.runtime,config,{accessRehearsal:true,claims:{issuer:"fixture",resolve:async ref=>proofs.get(ref)??null}});
 },60000);
 afterAll(async()=>{await db?.close()});
 it("competing_claims, pending_claim_in_second_tab, wrong_issuer and post_claim_retry",async()=>{
   const school=await profile(),a=await login(),b=await login();
   const before=(await db.owner.query("SELECT * FROM creator_accounts")).rowCount;
   const offer=await request(server.app).get(school.offer).expect(200);
   expect(offer.body).toEqual(school.input);
   const entrants=[a,b];
   const results=await Promise.all(entrants.map(person=>person.post("claims",school.input)));
   expect(results.map(r=>r.status).sort()).toEqual([200,409]);
   const win=results.findIndex(r=>r.status===200),user=entrants[win],id=results[win].body.id;
   const path="claims/"+id;
   await entrants[1-win].get(path).expect(404);
   expect((await user.get("claims/current").expect(200)).body.id).toBe(id);
   expect((await user.get("viewer")).body.state).toBe("claim-pending");
   await user.post(path+"/complete",{handle:school.handle}).expect(422);
   for(const extra of [{issuer:"unknown"},{userId:b.id===user.id?a.id:b.id},{accountId:randomUUID()},
     {issuedAt:new Date(Date.now()-60000).toISOString(),expiresAt:new Date(Date.now()-1000).toISOString()}]){
     await user.post(path+"/complete",school.proof(user.id,id,extra)).expect(404);
   }
   const unknown=school.proof(user.id,id,{subjectDigest:"f".repeat(64)});
   const uncertainKey=randomUUID();
   const pending=await user.post(path+"/complete",unknown,uncertainKey).expect(200);
   await user.post(path+"/complete",unknown).expect(409);
   expect(pending.body.state).toBe("pending");
   proofs.clear();
   await user.post(path+"/complete",unknown,uncertainKey).expect(200);
   const body=school.proof(user.id,id),key=randomUUID(),otherTab=await login(user.id);
   const done=await user.post(path+"/complete",body,key).expect(200);
   expect(done.body.state).toBe("approved");
   expect((await db.owner.query("SELECT count(*)::int AS n,bool_or(is_public) AS visible FROM account_category_settings WHERE account_id=$1",[school.data.accountId])).rows[0]).toEqual({n:9,visible:false});
   await otherTab.get("viewer").expect(401);
   await user.get("viewer").expect(401);
   proofs.clear();
   const fresh=await login(user.id);
   expect((await fresh.post(path+"/complete",body,key).expect(200)).body).toEqual(done.body);
   await fresh.post(path+"/complete",unknown,uncertainKey).expect(409);
   expect((await fresh.get("viewer")).body.publisherId).toBe(school.data.accountId);
   await request(server.app).get(school.offer).expect(404);
   const counts=await db.owner.query(`SELECT (SELECT count(*)::int FROM account_memberships) memberships,
     (SELECT count(*)::int FROM initial_account_bindings) bindings,(SELECT count(*)::int FROM creator_accounts) profiles,
     (SELECT count(*)::int FROM binding_history) history`);
   expect(counts.rows[0]).toEqual({memberships:1,bindings:1,profiles:before,history:1});
 });
 it("legacy_shell_conflict and retained_proof preserve the prior account",async()=>{
   const school=await profile(),user=await login();
   const {accountId}=await ensureInitialAccount(db.owner,user.id);
   await db.owner.query(`INSERT INTO account_recovery_proofs(user_id,account_id,token_hash,authenticated_at,expires_at)
     VALUES($1,$2,$3,now(),now()+interval '5 minutes')`,[user.id,accountId,randomBytes(32)]);
   await user.post("claims",school.input).expect(409);
   expect((await user.get("viewer")).body.publisherId).toBe(accountId);
   expect((await db.owner.query("SELECT id FROM account_recovery_proofs WHERE account_id=$1",[accountId])).rowCount).toBe(1);
 });
 it("cancel releases reservation and stale edition cannot transfer",async()=>{
   const school=await profile(),user=await login();
   const {body:{id}}=await user.post("claims",school.input).expect(200);
   await user.post("claims/"+id+"/cancel").expect(200);
   await user.get("claims/current").expect(404);
   const other=await login();
   const active=(await other.post("claims",school.input).expect(200)).body.id;
   await db.owner.query("DELETE FROM claim_authorities WHERE account_id=$1",[school.data.accountId]);
   await db.owner.query("UPDATE profile_editions SET status='withdrawn' WHERE account_id=$1",[school.data.accountId]);
   const response=await other.post("claims/"+active+"/complete",school.proof(other.id,active));
   expect([404,409]).toContain(response.status);
   expect((await db.owner.query("SELECT * FROM account_memberships WHERE account_id=$1",[school.data.accountId])).rowCount).toBe(0);
 });
 it("only the configured issuer can offer a reviewed profile",async()=>{
   const school=await profile(),user=await login();
   await db.owner.query("UPDATE claim_authorities SET issuer='other' WHERE account_id=$1",[school.data.accountId]);
   await request(server.app).get(school.offer).expect(404);
   await user.post("claims",school.input).expect(404);
   await user.get("claims/current").expect(404);
 });
 it("expired reservation frees the profile and login without silently renewing",async()=>{
   const school=await profile(),user=await login(),other=await login();
   const {body:{id}}=await user.post("claims",school.input).expect(200);
   await db.owner.query("UPDATE profile_claims SET created_at=now()-interval '24 hours' WHERE id=$1",[id]);
   expect((await user.get("claims/"+id)).body.state).toBe("expired");
   expect((await user.get("viewer")).body.state).toBe("viewer");
   await user.post("claims/"+id+"/complete",school.proof(user.id,id)).expect(409);
   await other.post("claims",school.input).expect(200);
 });
 it("a recovery token cannot restore a retired binding even if membership remains",async()=>{
   const user=await login(),{accountId}=await ensureInitialAccount(db.owner,user.id);
   const token=randomBytes(32).toString("base64url");
   await db.owner.query("UPDATE creator_accounts SET status='suspended',suspended_at=now() WHERE id=$1",[accountId]);
   await db.owner.query("INSERT INTO account_recovery_proofs(user_id,account_id,token_hash,authenticated_at,expires_at) VALUES($1,$2,$3,now(),now()+interval '5 minutes')",
     [user.id,accountId,createHash("sha256").update(token).digest()]);
   const req={cookies:{explorers_recovery_proof:token}} as import("express").Request;
   const principal=await requireRecoveryPrincipal(req,db.runtime);
   await db.owner.query("DELETE FROM initial_account_bindings WHERE user_id=$1",[user.id]);
   await expect(recoverAccount(db.runtime,principal,{expectedRevision:1},{requestId:randomUUID()})).rejects.toMatchObject({status:403});
   await expect(consumeRecoveryProof(db.runtime,token)).rejects.toThrow("invalid or expired");
   await expect(requireRecoveryPrincipal(req,db.runtime)).rejects.toMatchObject({status:403});
 });
});
