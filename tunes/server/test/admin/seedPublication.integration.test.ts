import {randomBytes,randomUUID} from "node:crypto";
import {describe,it,expect,beforeEach} from "vitest";
import {workspaceDatabase} from "./workspaceDatabase";
import {editionFixture} from "./seedContentFixture";
import {createSeedExecutor} from "../../mcp/seedTools";
import {createAdminContext} from "../../admin/context";
import {seedAdmin} from "../../admin/seeding";
import {seedRunReceiptLimit} from "../../../shared/admin/seedWorkspace";
import {readSeedGuest,claimFixture} from "../../application/seedPublication";
import {ExplorersAccountRepository} from "../../repositories/explorersAccountRepository";
import {canonicalSeedMaterializer} from "../../application/canonicalSeedMaterializer";
import {canonicalSeedPilot} from "../uat/canonicalSeedPilot";
import {PostgresPublicProfileGateway} from "../../publicProfile/postgresPublicProfileGateway";
import {PublicProfileService} from "../../publicProfile/publicProfileService";
import {createProfileClaimAuthority} from "../../application/profileClaimAuthority";
import {createProfileClaimIntents} from "../../application/profileClaimIntents";
import {ensureInitialAccount} from "../../auth/initialAccount";
export const source={platform:"instagram",handle:"travel.ana",url:"https://instagram.com/travel.ana"};
const meta=(expectedRevision=0)=>({externalKey:"instagram:travel.ana",requestKey:randomUUID(),runId:randomUUID(),expectedRevision});
export const input=()=>({...meta(),identity:source,payload:{name:"Travel Ana",accountType:"creator",username:"ana-travel",sources:[{field:"name",url:source.url}]},content:editionFixture()});
describe("SEED4–7 private rehearsal",()=>{
 const state=workspaceDatabase();
 const id=randomUUID();
 const selected=async()=>{
   const {db,ctx}=state(),admin=seedAdmin(db);
   const first=await admin.queue(ctx(),{query:"",status:"",ownership:"",page:1});
   return admin.detail(ctx(),first.rows[0].draftId);
 };
 beforeEach(async()=>{
   const {db}=state();
   await db.query("TRUNCATE ops.seed_clients CASCADE");
   await db.query("UPDATE ops.seed_settings SET paused=false");
   await db.query("INSERT INTO ops.seed_clients(id,environment,write_enabled,scopes,expires_at) VALUES($1,'test',true,ARRAY['seed:read','seed:write','seed:submit'],now()+interval '1 hour')",[id]);
 });
 it("hands a live canonical seed to exactly one authenticated first owner and freezes the seed",async()=>{
   const {db,guest,ctx}=state();
   const admin=seedAdmin(db,true,canonicalSeedMaterializer);
   const exec=createSeedExecutor(db);
   const edition=input();
   await exec(id,"create_seed_profile",{...edition,content:{
     lists:edition.content.lists.filter(list=>list.category==="places"),guides:edition.content.guides,
   }});
   await exec(id,"submit_for_review",meta(1));
   const {username,draftId}=await selected();
   for(const action of ["approve","publish"] as const){
     const {revision,digest}=await admin.detail(ctx(),draftId);
     await admin.review(ctx(),{action,draftId,revision,digest,confirmation:username,requestKey:randomUUID(),
       ...(action==="approve"?{rightsConfirmed:true}:{})});
   }
   const authority=createProfileClaimAuthority(guest,username);
   const intents=createProfileClaimIntents(guest);
   const target=await authority.findByHandle(username);
   expect(target).toMatchObject({handle:username,instagramHandle:"travel.ana"});
   const {accountId}=target!;
   const {rows:content}=await db.query("SELECT id,slug FROM collections WHERE account_id=$1 ORDER BY id",[accountId]);
   expect(content.length).toBeGreaterThan(0);
   async function prepareClaim(providerAccountId:string,instagramHandle="travel.ana"){
     const userId=randomUUID(),sessionId=randomUUID(),intentId=randomBytes(32).toString("base64url");
     const state=randomBytes(32).toString("base64url");
     await db.query("INSERT INTO auth_user(id,name,email) VALUES($1,'Test Claimant',$2)",[userId,`${userId}@example.invalid`]);
     await db.query("INSERT INTO auth_account(id,account_id,provider_id,user_id,updated_at) VALUES($1,$1,'google',$2,now())",[randomUUID(),userId]);
     await db.query("INSERT INTO auth_session(id,user_id,token,expires_at,updated_at) VALUES($1,$2,$1,now()+interval '10 minutes',now())",[sessionId,userId]);
     const session={userId,sessionId};
     await intents.begin(intentId,target!,session);
     await intents.startInstagram(intentId,session,state);
     await intents.consumeInstagram(intentId,session,state);
     await intents.verifyInstagram(intentId,session,state,{providerAccountId,username:instagramHandle});
     return {intentId,session};
   }
   const wrong=await prepareClaim("111","someone.else");
   await expect(authority.confirm(wrong.intentId,wrong.session)).rejects.toThrow("Claim is unavailable");
   expect(await authority.ownsProfile(wrong.session.userId)).toBe(false);
   const existing=await prepareClaim("222");
   await ensureInitialAccount(guest,existing.session.userId);
   await expect(authority.confirm(existing.intentId,existing.session)).rejects.toThrow("Claim is unavailable");
   const revoked=await prepareClaim("333");
   await db.query(`INSERT INTO user_security_state(user_id,blocked_at) VALUES($1,now())
     ON CONFLICT(user_id) DO UPDATE SET blocked_at=excluded.blocked_at`,[revoked.session.userId]);
   await expect(authority.confirm(revoked.intentId,revoked.session)).rejects.toThrow("Claim is unavailable");
   const candidates=await Promise.all([prepareClaim("444"),prepareClaim("444")]);
   const outcomes=await Promise.allSettled(candidates.map(({intentId,session})=>authority.confirm(intentId,session)));
   expect(outcomes.filter(result=>result.status==="fulfilled")).toHaveLength(1);
   const winner=candidates[outcomes.findIndex(result=>result.status==="fulfilled")];
   expect(await ensureInitialAccount(guest,winner.session.userId,intents.hasPendingClaim)).toEqual({accountId});
   await expect(authority.confirm(winner.intentId,winner.session)).rejects.toThrow("Claim is unavailable");
   expect(await authority.findByHandle(username)).toBeNull();
   expect((await db.query("SELECT id,slug FROM collections WHERE account_id=$1 ORDER BY id",[accountId])).rows).toEqual(content);
   expect((await db.query("SELECT status FROM ops.seed_drafts WHERE id=$1",[draftId])).rows).toEqual([{status:"frozen"}]);
   expect((await db.query("SELECT count(*)::int AS count FROM ops.seed_audit WHERE draft_id=$1 AND operation='claim'",[draftId])).rows).toEqual([{count:1}]);
 });
 it("publishes and replaces canonical content at the same guest paths, preserving the approved edition until the next publication",async()=>{
   const {db,guest,ctx}=state();
   const admin=seedAdmin(db,true,await canonicalSeedPilot(db));
   const exec=createSeedExecutor(db);
   const profiles=new PublicProfileService(new PostgresPublicProfileGateway(guest),{ttlMs:0});
   const first=input();
   const [places]=first.content.lists;
   const [guide]=first.content.guides;
   const [item]=places.items;
   const ratedItem={...item,note:"Early & quiet",rating:{value:8,scale:10,kind:"explicit_creator_rating",evidence:item.evidence}};
   const content={lists:[{...places,items:[ratedItem]}],guides:[guide]};
   await exec(id,"create_seed_profile",{...first,content});
   await exec(id,"submit_for_review",meta(1));
   const {username,draftId}=await selected();
   const review=async(action:"approve"|"publish"|"withdraw")=>{
     const {revision,digest}=await admin.detail(ctx(),draftId);
     return admin.review(ctx(),{action,draftId,revision,digest,confirmation:username,requestKey:randomUUID(),
       ...(action==="approve"?{rightsConfirmed:true}:{})});
   };
   const readPlaces=()=>profiles.detail(username,"places",places.slug,12);
   const readGuide=()=>profiles.detail(username,"guides",guide.slug,12);
   await review("approve");
   expect(await readPlaces()).toBeUndefined();
   expect(await readGuide()).toBeUndefined();
   await review("publish");
   const {accountId}=(await readSeedGuest(db,username))!;
   const projected=await readPlaces();
   expect(projected).toMatchObject({recommendationLists:[{List_Name:places.title,recommended_places:[{
     Place_Details:{Place_Name:"Demo",Rating:null},user_rating:8,user_recommendation_note:"<p>Early &amp; quiet</p>",
   }]}]});
   expect(await readGuide()).toMatchObject({guides:[{Title:guide.title,guide_sections:[{
     Title:"Day 1",Sequence:1,Timeline:{morning:[{name:"Station",geometry:{location:{lat:0,lng:0}},verified:false}]},
   }]}]});
   const readBlocks=async()=> (await db.query(`SELECT gs.blocks, c.id AS collection_id
     FROM guide_sections gs JOIN collections c ON c.id=gs.collection_id AND c.account_id=gs.account_id
     WHERE c.account_id=$1`,[accountId])).rows;
   const [{blocks}]=await readBlocks();
   const {rows:[target]}=await db.query(`SELECT collection_id AS "collectionId",recommendation_id AS "recommendationId"
     FROM collection_items WHERE account_id=$1`,[accountId]);
   expect(blocks.items).toEqual([
     expect.objectContaining({kind:"listItem",ref:{...target,category:"places"},snapshot:{title:"Demo",collectionTitle:places.title,geometry:null}}),
     expect.objectContaining({kind:"note",text:"Take the morning train."}),
     expect.objectContaining({kind:"place",place:expect.objectContaining({name:"Station"})}),
   ]);

   const revised={...content,lists:[{...content.lists[0],items:[{...item,note:"Revised note"}]}]};
   await exec(id,"update_seed_profile",{...first,...meta(1),content:revised});
   await exec(id,"submit_for_review",meta(2));
   expect(await readPlaces()).toEqual(projected);
   await review("withdraw");
   expect(await readPlaces()).toBeUndefined();
   expect(await readGuide()).toBeUndefined();
   expect(await readBlocks()).toHaveLength(1);

   await review("approve");
   await review("publish");
   expect((await readSeedGuest(db,username))?.accountId).toBe(accountId);
   expect(await readPlaces()).toMatchObject({recommendationLists:[{List_Name:places.title,recommended_places:[{
     user_rating:null,user_recommendation_note:"<p>Revised note</p>",
   }]}]});
   expect(await readGuide()).toMatchObject({guides:[{Title:guide.title}]});
   expect(await readBlocks()).toHaveLength(1);
   const counts=await db.query(`SELECT
     (SELECT count(*)::int FROM collections WHERE account_id=$1) AS lists,
     (SELECT count(*)::int FROM recommendations WHERE account_id=$1) AS recommendations`,[accountId]);
   expect(counts.rows).toEqual([{lists:2,recommendations:1}]);
 });
 it("materializes a durable canonical edition, preserves content IDs, and stops after ownership",async()=>{
   const {db,guest,ctx,fixture}=state();
   const admin=seedAdmin(db,true,canonicalSeedMaterializer);
   const exec=createSeedExecutor(db);
   const profiles=new PublicProfileService(new PostgresPublicProfileGateway(guest),{ttlMs:0});
   const initial=input();
   const list=initial.content.lists.find(list=>list.category==="places")!;
   const content={lists:[list],guides:initial.content.guides};
   await exec(id,"create_seed_profile",{...initial,content});
   await exec(id,"submit_for_review",meta(1));
   const {username,draftId}=await selected();
   const review=async(action:"approve"|"publish"|"withdraw")=>{
     const {revision,digest}=await admin.detail(ctx(),draftId);
     return admin.review(ctx(),{action,draftId,revision,digest,confirmation:username,requestKey:randomUUID(),
       ...(action==="approve"?{rightsConfirmed:true}:{})});
   };

   await expect(review("publish")).rejects.toMatchObject({status:409});
   await review("approve");
   expect(await profiles.shell(username)).toBeUndefined();
   await review("publish");
   const {accountId,publicationId}=(await readSeedGuest(db,username))!;
   const shell=await profiles.shell(username);
   expect(JSON.stringify(shell)).toContain("https://www.instagram.com/travel.ana/");
   expect(await profiles.detail(username,"places",list.slug,12)).toBeDefined();
   expect(await profiles.detail(username,"guides",content.guides[0].slug,12)).toBeDefined();
   const graph=async()=> (await db.query(`SELECT id FROM public.collections WHERE account_id=$1
     UNION ALL SELECT id FROM public.recommendations WHERE account_id=$1 ORDER BY id`,[accountId])).rows;
   const ids=await graph();
   expect(ids).toHaveLength(3);
   expect((await db.query(`SELECT canonical_materialized,claimed_at,account_id,
     published_account_version=(SELECT revision FROM public.creator_accounts WHERE id=$2) AS current_account
     FROM ops.seed_publications WHERE publication_id=$1`,[publicationId,accountId])).rows)
     .toEqual([{canonical_materialized:true,claimed_at:null,account_id:accountId,current_account:true}]);
   expect((await db.query(`SELECT
     (SELECT count(*)::int FROM public.account_memberships WHERE account_id=$1) AS members,
     (SELECT count(*)::int FROM ops.profile_provenance WHERE account_id=$1) AS provenance`,[accountId])).rows)
     .toEqual([{members:0,provenance:0}]);
   await expect(guest.query("SELECT FROM ops.seed_publications")).rejects.toMatchObject({code:"42501"});
   await expect(claimFixture(db,draftId,1,publicationId)).rejects.toThrow("stale_record");

   await exec(id,"update_seed_profile",{...initial,...meta(1),payload:{...initial.payload,bio:"Updated bio"},content});
   await exec(id,"submit_for_review",meta(2));
   await review("withdraw");
   expect(await profiles.shell(username)).toBeUndefined();
   await review("approve");
   await review("publish");
   const next=(await readSeedGuest(db,username))!;
   expect(next.accountId).toBe(accountId);
   expect(next.publicationId).not.toBe(publicationId);
   expect(JSON.stringify(await profiles.shell(username))).toContain("Updated bio");
   expect(await graph()).toEqual(ids);

   await exec(id,"update_seed_profile",{...initial,...meta(2),payload:{...initial.payload,bio:"A later edit"},
     content:{...content,lists:[{...list,title:"Changed title"}]}});
   await exec(id,"submit_for_review",meta(3));
   await review("approve");
   await expect(review("publish")).rejects.toMatchObject({status:409});
   expect((await readSeedGuest(db,username))?.publicationId).toBe(next.publicationId);
   expect(await graph()).toEqual(ids);

   await db.query("INSERT INTO public.account_memberships(account_id,user_id) VALUES($1,$2)",[accountId,fixture.creator]);
   await expect(review("withdraw")).rejects.toMatchObject({status:409});
   expect(await profiles.shell(username)).toBeDefined();
   expect(await graph()).toEqual(ids);
 });
 it("locks the prepared fixture account before waiting for a self-serve rename and respects the committed hold",async()=>{
   const {db,ctx}=state();
   const admin=seedAdmin(db,true,await canonicalSeedPilot(db));
   const exec=createSeedExecutor(db);
   await exec(id,"create_seed_profile",input());
   await exec(id,"submit_for_review",meta(1));
   const row=await selected();
   const {draftId}=row;
   const approve={action:"approve",draftId,revision:1,digest:row.digest,confirmation:row.username,
     rightsConfirmed:true,requestKey:randomUUID()};
   await admin.review(ctx(),approve);
   const {rows:[owner]}=await db.query("INSERT INTO public.creator_accounts(handle) VALUES($1) RETURNING id",[row.username]);

   // The rename locks the old username first, then waits for its new username.
   const holder=await db.connect();
   let rename:Promise<unknown>|undefined,publish:Promise<unknown>|undefined;
   const waitForHandleLock=async(blocker:number)=>{
     const deadline=Date.now()+3_000;
     do {
       await holder.query("SELECT pg_stat_clear_snapshot()");
       const {rows:[waiter]}=await holder.query(`
         SELECT pid FROM pg_stat_activity WHERE datname=current_database()
           AND wait_event_type='Lock' AND wait_event='advisory' AND $1=ANY(pg_blocking_pids(pid))`,[blocker]);
       if(waiter)return waiter.pid as number;
       await new Promise(resolve=>setTimeout(resolve,10));
     }while(Date.now()<deadline);
     throw Error("Expected a transaction to wait for the username lock");
   };
   try{
     await holder.query("BEGIN");
     const {rows:[{pid}]}=await holder.query("SELECT pg_backend_pid() AS pid");
     const next="z-travel";
     await holder.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[`explorers-handle:${next}`]);
     rename=new ExplorersAccountRepository(db).update(owner.id,{handle:next},1).catch((error:unknown)=>error);
     const renamer=await waitForHandleLock(pid);
     publish=admin.review(ctx(),{...approve,action:"publish",rightsConfirmed:undefined,requestKey:randomUUID()})
       .catch((error:unknown)=>error);
     await waitForHandleLock(renamer);
     expect((await holder.query(`
       SELECT a.id FROM ops.fixture_seed_accounts f JOIN public.creator_accounts a ON a.id=f.account_id
       WHERE f.draft_id=$1 FOR UPDATE OF a SKIP LOCKED`,[draftId])).rowCount).toBe(0);
   }finally{
     await holder.query("ROLLBACK");
     holder.release();
     await Promise.allSettled([rename,publish]);
   }
   expect(await rename).toMatchObject({handle:"z-travel"});
   expect(await publish).toMatchObject({status:409});
   expect((await db.query("SELECT account_id FROM public.account_handle_holds WHERE handle_key=$1",[row.username])).rows)
     .toEqual([{account_id:owner.id}]);
   expect((await db.query("SELECT FROM ops.seed_publications WHERE draft_id=$1",[draftId])).rowCount).toBe(0);
 },15_000);
 it("bounds run receipt details and resolves retained editions within the exact client and run",async()=>{
   const {db,reader,fixture,ctx}=state(),exec=createSeedExecutor(db),admin=seedAdmin(db,true);
   const first=input(),runId=first.runId;
   await exec(id,"create_seed_profile",first);
   const row=await selected();
   for(let revision=1;revision<=seedRunReceiptLimit;revision++){
     await exec(id,"update_seed_profile",{
       ...first,...meta(revision),runId,payload:{...first.payload,name:"Travel Ana "+revision},
     });
   }
   const last=meta(seedRunReceiptLimit+1);
   await exec(id,"update_seed_profile",{...first,...last,payload:{...first.payload,name:"Travel Ana latest"}});
   await db.query(`INSERT INTO ops.seed_audit(principal,run_id,operation,outcome)
     SELECT $1,$2,'update_seed_profile','error' FROM generate_series(1,$3::int)`,[id,runId,seedRunReceiptLimit+1]);

   const otherClient=randomUUID();
   await db.query("INSERT INTO ops.seed_clients(id,environment,write_enabled,scopes,expires_at) VALUES($1,'test',true,ARRAY['seed:write'],now()+interval '1 hour')",[otherClient]);
   const identity={platform:"instagram",handle:"trail.alpine",url:"https://instagram.com/trail.alpine"};
   await exec(otherClient,"create_seed_profile",{
     ...input(),runId,externalKey:"instagram:trail.alpine",identity,
     payload:{...first.payload,name:"Alpine Trails",username:"alpine-trails",sources:[{field:"name",url:identity.url}]},
   });

   const {runs}=await admin.workspace(ctx());
   const sameRun=runs.filter(run=>run.id===runId);
   expect(sameRun).toHaveLength(2);
   const original=sameRun.find(run=>run.clientId===id)!;
   expect(original).toMatchObject({saved:26,failed:26});
   expect(original.errors).toHaveLength(25);
   expect(original.savedReceipts).toEqual(Array.from({length:25},(_,index)=>({
     draftId:row.draftId,revision:26-index,currentRevision:27,
   })));
   const latest=runs.find(run=>run.id===last.runId);
   expect(latest?.savedReceipts).toEqual([{draftId:row.draftId,revision:27,currentRevision:27}]);
   const other=sameRun.find(run=>run.clientId===otherClient)!;
   expect(other).toMatchObject({saved:1,failed:0,errors:[],savedReceipts:[{revision:1,currentRevision:1}]});
   expect(other.savedReceipts[0].draftId).not.toBe(row.draftId);

   // Insert newer retained failures so selecting the newest 100 before matching
   // the tuple would lose both original summaries.
   await db.query(`INSERT INTO ops.seed_audit(principal,run_id,operation,outcome,occurred_at)
     SELECT $1,gen_random_uuid(),'update_seed_profile','error',clock_timestamp()+interval '1 minute'
     FROM generate_series(1,101)`,[id]);
   const recent=(await admin.workspace(ctx())).runs;
   expect(recent).toHaveLength(100);
   expect(recent.some(run=>run.id===runId)).toBe(false);

   const exact=await admin.runDetail(ctx(),id,runId);
   expect(exact).toEqual({...original,errors:Array.from({length:seedRunReceiptLimit},()=>({outcome:"update_seed_profile"}))});
   expect(await admin.runDetail(ctx(),otherClient,runId)).toEqual(other);
   const evidence=await db.query("SELECT principal,reason::jsonb AS target FROM ops.seed_audit " +
     "WHERE operation='run_detail' AND outcome='read' AND run_id=$1 ORDER BY occurred_at,id",[runId]);
   expect(evidence.rows).toEqual([id,otherClient].map(clientId=>({
     principal:fixture.founder.grantId,target:{clientId},
   })));
   const failureOnly=await admin.runDetail(ctx(),id,recent[0].id);
   expect(failureOnly).toMatchObject({saved:0,failed:1,savedReceipts:[],errors:[{outcome:"update_seed_profile"}]});
   await expect(admin.runDetail(ctx(),otherClient,last.runId)).rejects.toMatchObject({status:404});
   await expect(admin.runDetail(ctx(),randomUUID(),runId)).rejects.toMatchObject({status:404});
   await expect(admin.runDetail(ctx(),"bad-client",runId)).rejects.toMatchObject({status:422});
   await expect(admin.runDetail(ctx(),id,"bad-run")).rejects.toMatchObject({status:422});

   const disabled=seedAdmin(db);
   expect(disabled.endpoints.some(endpoint=>endpoint.path==="/seeding/runs/:clientId/:runId")).toBe(false);
   await expect(disabled.runDetail(ctx(),id,runId)).rejects.toMatchObject({status:403});
   const deniedContext=(environment:string,tokenDigest:Buffer)=>createAdminContext(reader,{
     ...fixture.founder,environment,tokenDigest,requestId:randomUUID(),now:new Date(),
     signal:new AbortController().signal});
   for(const denied of [deniedContext("test",Buffer.alloc(32,0x3a)),
     deniedContext("production",fixture.founder.tokenDigest)]){
     await expect(admin.runDetail(denied,id,runId)).rejects.toMatchObject({status:403});
   }
 });
 it("reviews two submissions, rejects stale approval and freezes writes on claim",async()=>{
   const {db,ctx}=state();
   const exec=createSeedExecutor(db);
   const admin=seedAdmin(db);
   const first=input();
   const saved=await exec(id,"create_seed_profile",first);
   expect(await exec(id,"create_seed_profile",first)).toEqual(saved);
   const submit=meta(1);
   const result=await exec(id,"submit_for_review",submit);
   expect(await exec(id,"submit_for_review",submit)).toEqual(result);
   const row=await selected();
   expect(row.status).toBe("submitted");
   const decision={draftId:row.draftId,revision:1,digest:row.digest,confirmation:row.username,requestKey:randomUUID(),action:"request_changes",reason:"Add a list"};
   await admin.review(ctx(),decision);
   const add={...meta(1),list:{key:"other",category:"books",title:"Other",slug:"other",items:[]}};
   const updated=await exec(id,"create_list",add);
   expect(await exec(id,"create_list",add)).toEqual(updated);
   await exec(id,"submit_for_review",meta(2));
   await expect(admin.review(ctx(),{...decision,requestKey:randomUUID(),action:"approve",rightsConfirmed:true})).rejects.toMatchObject({status:409});
   const next=await selected();
   expect(next.content.lists).toHaveLength(8);
   const approve={...decision,action:"approve",rightsConfirmed:true,digest:next.digest,revision:2,requestKey:randomUUID()};
   await expect(admin.review(ctx(),{...approve,confirmation:"wrong"})).rejects.toMatchObject({status:409});
   await expect(admin.review(ctx(),{...approve,rightsConfirmed:undefined})).rejects.toMatchObject({status:422});
   await expect(admin.review(ctx(),{...approve,rightsConfirmed:false})).rejects.toMatchObject({status:422});
   await db.query("UPDATE ops.seed_drafts SET status='approved' WHERE id=$1",[row.draftId]);
   await expect(admin.review(ctx(),{...approve,action:"publish",rightsConfirmed:undefined})).rejects.toMatchObject({status:409});
   await db.query("UPDATE ops.seed_drafts SET status='submitted' WHERE id=$1",[row.draftId]);
   const receipt=await admin.review(ctx(),approve);
   expect(receipt).toMatchObject({approval:{draftId:row.draftId,revision:2,digest:next.digest,rightsConfirmed:true}});
   expect(await admin.review(ctx(),approve)).toEqual(receipt);
   expect(await readSeedGuest(db,row.username)).toBeNull();
   await admin.review(ctx(),{...approve,action:"publish",rightsConfirmed:undefined,requestKey:randomUUID()});
   const page=await readSeedGuest(db,row.username);
   expect(page?.unclaimed).toBe(true);
   expect(page?.content.guides).toHaveLength(1);
   await claimFixture(db,row.draftId,2,page!.publicationId);
   expect((await readSeedGuest(db,row.username))?.unclaimed).toBe(false);
   await expect(exec(id,"create_list",{...add,...meta(2)})).rejects.toThrow();
   const account=await db.query(
     "SELECT id,public_profile FROM public.creator_accounts WHERE handle=$1",[row.username]);
   expect(account.rows).toEqual([{id:page!.accountId,public_profile:false}]);
   expect((await db.query("SELECT FROM public.account_memberships WHERE account_id=$1",[page!.accountId])).rowCount).toBe(0);
   expect((await db.query("SELECT FROM public.guest_creator_accounts WHERE id=$1",[page!.accountId])).rowCount).toBe(0);
 });
 it("rejects cross-client access, paused requests and stale founder contexts",async()=>{
   const {db,ctx}=state();
   const exec=createSeedExecutor(db);
   const admin=seedAdmin(db);
   const request=input();
   await exec(id,"create_seed_profile",request);
   const view=await admin.workspace(ctx());
   const draft=await selected();
   const other=randomUUID();
   await db.query("INSERT INTO ops.seed_clients(id,environment,write_enabled,scopes,expires_at) VALUES($1,'test',true,ARRAY['seed:read'],now()+interval '1 hour')",[other]);
   await expect(exec(other,"get_seed_status",{draftId:draft.draftId})).rejects.toThrow();
   await expect(exec(id,"publish",{})).rejects.toThrow();
   expect(view.lastPauseChange).toBeNull();
   await expect(admin.settings(ctx(),{version:view.version,pauseReason:"maintenance"})).rejects.toMatchObject({status:422});
   await admin.settings(ctx(),{version:view.version,paused:true,pauseReason:"maintenance"});
   expect((await admin.workspace(ctx())).lastPauseChange).toMatchObject({actor:"Founder",paused:true,reason:"maintenance"});
   await expect(exec(id,"create_seed_profile",request)).rejects.toThrow();
   await expect(admin.settings(ctx(),{version:view.version,paused:false})).rejects.toMatchObject({status:409});
   expect((await db.query("SELECT count(*)::int FROM ops.seed_audit WHERE operation IN ('pause','resume')")).rows[0].count).toBe(1);
   await admin.settings(ctx(),{version:view.version+1,paused:false});
   expect((await admin.workspace(ctx())).lastPauseChange).toMatchObject({actor:"Founder",paused:false,reason:"operator_requested"});
   await db.query("UPDATE ops.admin_sessions SET revoked_at=now()");
   await expect(admin.workspace(ctx())).rejects.toThrow();
 });
 it("keeps denial receipts, rejects resubmission without edits and blocks paused or revoked publication",async()=>{
   const {db,ctx}=state(),exec=createSeedExecutor(db),admin=seedAdmin(db);
   const first=input();
   await exec(id,"create_seed_profile",first);
   const duplicate={...first,...meta(),externalKey:"another"};
   for(let n=0;n<2;n++)await expect(exec(id,"create_seed_profile",duplicate)).rejects.toThrow();
   expect((await db.query("SELECT FROM ops.seed_match_conflicts WHERE request_key=$1",[duplicate.requestKey])).rowCount).toBe(1);
   await exec(id,"submit_for_review",meta(1));
   const {version}=await admin.workspace(ctx());
   const row=await selected();
   const request={draftId:row.draftId,revision:1,digest:row.digest,confirmation:row.username,requestKey:randomUUID(),action:"request_changes",reason:"Review sources"};
   await admin.review(ctx(),request);
   await expect(exec(id,"submit_for_review",meta(1))).rejects.toThrow("conflict");
   await exec(id,"update_seed_profile",{...first,...meta(1)});
   await exec(id,"submit_for_review",meta(2));
   const updated=await selected();
   const approval={...request,action:"approve",rightsConfirmed:true,revision:2,digest:updated.digest,requestKey:randomUUID()};
   await admin.review(ctx(),approval);
   const publish={...approval,action:"publish",rightsConfirmed:undefined,requestKey:randomUUID()};
   await admin.settings(ctx(),{version,paused:true});
   await expect(admin.review(ctx(),publish)).rejects.toMatchObject({status:409});
   await admin.settings(ctx(),{version:version+1,paused:false});
   await admin.settings(ctx(),{version:version+2,revokeClientId:id});
   await expect(admin.review(ctx(),publish)).rejects.toMatchObject({status:409});
   expect(await readSeedGuest(db,row.username)).toBeNull();
 });
 it("retains the approved edition until withdrawal and invalidates earlier claim links",async()=>{
   const {db,ctx}=state(),exec=createSeedExecutor(db),admin=seedAdmin(db,true);
   const first=input();
   await exec(id,"create_seed_profile",first);
   await exec(id,"submit_for_review",meta(1));
   const row=await selected();
   const request={draftId:row.draftId,revision:1,digest:row.digest,confirmation:row.username,requestKey:randomUUID(),action:"approve",rightsConfirmed:true};
   await admin.review(ctx(),request);
   const publish={...request,action:"publish",rightsConfirmed:undefined,requestKey:randomUUID()};
   const originalReceipt=await admin.review(ctx(),publish);
   const page=(await readSeedGuest(db,row.username))!;
   expect(originalReceipt).toEqual({ok:true,publication:{accountId:page.accountId,publicationId:page.publicationId,revision:1}});
   expect(await admin.review(ctx(),publish)).toEqual(originalReceipt);
   const update=meta(1);
   const sharedList=first.content.lists[2];
   await exec(id,"update_seed_profile",{...first,...update,payload:{...first.payload,name:"New edition"},
     content:{...first.content,lists:[...first.content.lists,{...sharedList,key:"shared",slug:"shared",
       items:sharedList.items.map(item=>({...item,key:"different-list-key",note:"A different note"}))}]}});
   await exec(id,"submit_for_review",meta(2));
   const filters={view:"inventory",query:"",status:"",ownership:"unclaimed",page:1};
   const inventory=await admin.queue(ctx(),filters);
   expect(inventory).toMatchObject({total:1,seeded:1,claimed:0,published:1});
   const summary=inventory.rows[0];
   expect([summary.publishedRevision,summary.reviewRevision]).toEqual([1,2]);
   expect(summary).toMatchObject({
     accountId:page!.accountId,publicationStatus:"published",ownership:"unclaimed",
     firstPublishedAt:expect.any(String),lastPublishedAt:expect.any(String),
     reviewEdition:{listCount:8,guideCount:1,recommendationCount:7,runId:update.runId,
       categories:{books:{lists:2,recommendations:1},guides:{guides:1}}},
     publishedEdition:{listCount:7,guideCount:1,recommendationCount:7,runId:first.runId},
   });
   expect(summary.firstPublishedAt).toBe(summary.lastPublishedAt);
   expect(summary).not.toHaveProperty("content");
   expect(summary).not.toHaveProperty("profile");
   expect(await admin.review(ctx(),request)).toMatchObject({approval:{revision:1}});
   await expect(admin.review(ctx(),{...publish,requestKey:randomUUID()})).rejects.toMatchObject({status:409});
   expect(await readSeedGuest(db,row.username)).toEqual(page);
   const next=await selected();
   expect((await admin.preview(ctx(),row.username)).edition?.profile.name).toBe(first.payload.name);
   expect(next.previous?.profile.name).toBe(first.payload.name);
   await admin.review(ctx(),{...request,action:"withdraw",rightsConfirmed:undefined,revision:2,digest:next.digest,requestKey:randomUUID()});
   expect(await readSeedGuest(db,row.username)).toBeNull();
   expect(await admin.preview(ctx(),row.username)).toEqual({edition:null});
   await expect(claimFixture(db,row.draftId,1,page!.publicationId)).rejects.toThrow("stale_record");
   expect((await admin.queue(ctx(),filters)).rows[0]).toMatchObject({publicationStatus:"withdrawn",
     publishedRevision:1,withdrawnAt:expect.any(String),guestPath:null});
   expect((await admin.queue(ctx(),{...filters,ownership:"claimed"})).total).toBe(0);

   const history=await admin.reviewHistory(ctx());
   expect(history.more).toBe(false);
   expect(history.items.map(event=>[event.event,event.revision])).toEqual([["published",1],["approved",1]]);
   const publishedEvent=history.items[0];
   expect(Object.keys(publishedEvent).sort()).toEqual(["at","event","id","name","revision"]);
   const historical=await admin.historicalEdition(ctx(),publishedEvent.id);
   expect(historical.event).toEqual(publishedEvent);
   expect(historical.edition.profile.name).toBe(first.payload.name);
   expect(historical.edition.content.lists).toHaveLength(7);

   const {rows:[withdrawn]}=await db.query("SELECT id FROM ops.seed_review_events WHERE event_type='withdrawn'");
   for(const eventId of [withdrawn.id,row.draftId,randomUUID()]){
     await expect(admin.historicalEdition(ctx(),eventId)).rejects.toMatchObject({status:404});
   }
   await expect(seedAdmin(db).reviewHistory(ctx())).rejects.toMatchObject({status:403});

   const pending=await selected();
   expect(pending).toMatchObject({accountId:page.accountId,status:"submitted",publicationStatus:"withdrawn"});
   const approveNext={...request,revision:2,digest:pending.digest,requestKey:randomUUID()};
   const republish={...approveNext,action:"publish",rightsConfirmed:undefined,requestKey:randomUUID()};
   await expect(admin.review(ctx(),republish)).rejects.toMatchObject({status:409});
   await admin.review(ctx(),approveNext);
   const newReceipt=await admin.review(ctx(),republish);
   const restored=(await readSeedGuest(db,row.username))!;
   expect(newReceipt).toEqual({ok:true,publication:{accountId:page.accountId,publicationId:restored.publicationId,revision:2}});
   expect(restored).toMatchObject({accountId:page.accountId,path:page.path,source:page.source,unclaimed:true,
     profile:{name:"New edition"}});
   expect(restored.publicationId).not.toBe(page.publicationId);
   expect(await admin.review(ctx(),publish)).toEqual(originalReceipt);
   expect(await readSeedGuest(db,row.username)).toEqual(restored);
   await expect(claimFixture(db,row.draftId,1,page.publicationId)).rejects.toThrow("stale_record");
   expect(await admin.queue(ctx(),filters)).toMatchObject({seeded:1,published:1,rows:[{
     accountId:page.accountId,publishedRevision:2,firstPublishedAt:summary.firstPublishedAt,
   }]});
   expect((await admin.historicalEdition(ctx(),publishedEvent.id)).edition).toEqual(historical.edition);
 });
 it("serializes competing claims and a replacement publication without exposing a private edit",async()=>{
   const {db,ctx}=state(),exec=createSeedExecutor(db),admin=seedAdmin(db);
   const first=input();
   await exec(id,"create_seed_profile",first);
   const approve=async(revision:number)=>{
     await exec(id,"submit_for_review",meta(revision));
     const row=await selected();
     const request={draftId:row.draftId,revision,digest:row.digest,confirmation:row.username,requestKey:randomUUID(),action:"approve",rightsConfirmed:true};
     await admin.review(ctx(),request);
     return {...request,action:"publish",rightsConfirmed:undefined,requestKey:randomUUID()};
   };
   const firstPublish=await approve(1);
   await admin.review(ctx(),firstPublish);
   const username=firstPublish.confirmation;
   const before=(await readSeedGuest(db,username))!;
   await exec(id,"update_seed_profile",{...first,...meta(1),payload:{...first.payload,name:"Revised name"}});
   const replacement=await approve(2);
   expect(await readSeedGuest(db,username)).toEqual(before);
   const claim=()=>claimFixture(db,firstPublish.draftId,1,before.publicationId);
   const results=await Promise.allSettled([claim(),claim(),admin.review(ctx(),replacement)]);
   expect(results.filter(r=>r.status==="fulfilled")).toHaveLength(1);
   const after=(await readSeedGuest(db,username))!;
   expect(after.path).toBe(before.path);
   expect(after.accountId).toBe(before.accountId);
   expect(after.content).toEqual(before.content);
   if(after.unclaimed){
     expect(after.profile.name).toBe("Revised name");
     await expect(claim()).rejects.toThrow("stale_record");
     await claimFixture(db,firstPublish.draftId,2,after.publicationId);
   }else{
     expect(after.profile.name).toBe(first.payload.name);
     await expect(admin.review(ctx(),replacement)).rejects.toMatchObject({status:409});
   }
   await expect(exec(id,"update_seed_profile",{...first,...meta(2)})).rejects.toThrow();
 });
 it("rejects an approved replacement following a founder edit to the fixture account",async()=>{
   const {db,ctx}=state(),exec=createSeedExecutor(db),admin=seedAdmin(db);
   const first=input();
   await exec(id,"create_seed_profile",first);
   const approve=async(revision:number)=>{
     await exec(id,"submit_for_review",meta(revision));
     const {draftId,digest,username}=await selected();
     const request={draftId,digest,revision,confirmation:username,action:"approve",rightsConfirmed:true,requestKey:randomUUID()};
     await admin.review(ctx(),request);
     return {...request,action:"publish",rightsConfirmed:undefined,requestKey:randomUUID()};
   };
   const initial=await approve(1);
   await admin.review(ctx(),initial);
   const before=await readSeedGuest(db,initial.confirmation);
   await exec(id,"update_seed_profile",{...first,...meta(1),payload:{...first.payload,name:"Pending revision"}});
   const replacement=await approve(2);
   await db.query("UPDATE public.creator_accounts SET revision=revision+1,display_name='Founder correction' WHERE id=$1",
     [before!.accountId]);
   await expect(admin.review(ctx(),replacement)).rejects.toMatchObject({status:409});
   expect(await readSeedGuest(db,initial.confirmation)).toEqual(before);
   expect((await db.query("SELECT FROM ops.seed_commands WHERE request_key=$1",[replacement.requestKey])).rowCount).toBe(0);
 });
 it("requires fresh approval after a canonical handle collision",async()=>{
   const {db,ctx}=state(),exec=createSeedExecutor(db),admin=seedAdmin(db);
   const first=input();
   await exec(id,"create_seed_profile",first);
   await exec(id,"submit_for_review",meta(1));
   const saved=await selected();
   const approve={draftId:saved.draftId,digest:saved.digest,revision:1,confirmation:saved.username,
     action:"approve",rightsConfirmed:true,requestKey:randomUUID()};
   await admin.review(ctx(),approve);
   await db.query("INSERT INTO public.creator_accounts(handle,public_profile) VALUES($1,false)",[saved.username]);
   await expect(admin.review(ctx(),{...approve,action:"publish",rightsConfirmed:undefined,requestKey:randomUUID()}))
     .rejects.toMatchObject({status:409});
   expect(await readSeedGuest(db,saved.username)).toBeNull();
   await admin.review(ctx(),{...approve,action:"request_changes",rightsConfirmed:undefined,requestKey:randomUUID(),reason:"Choose an available handle"});
   await exec(id,"update_seed_profile",{...first,...meta(1)});
   await exec(id,"submit_for_review",meta(2));
   const updated=await selected();
   expect(updated.username).toBe(saved.username+"-2");
   const next={...approve,digest:updated.digest,revision:2,confirmation:updated.username,requestKey:randomUUID()};
   const publish={...next,action:"publish",rightsConfirmed:undefined,requestKey:randomUUID()};
   await expect(admin.review(ctx(),publish)).rejects.toMatchObject({status:409});
   await admin.review(ctx(),next);
   expect(await admin.review(ctx(),publish)).toMatchObject({publication:{revision:2}});
 });
 it("pages lightweight summaries, searches all editions and reads one selected draft",async()=>{
   const {db,ctx}=state(),admin=seedAdmin(db),exec=createSeedExecutor(db);
   const first=input();
   for(let i=0;i<26;i++){
     const handle="travel"+i,url="https://instagram.com/"+handle;
     await exec(id,"create_seed_profile",{...meta(),externalKey:"instagram:"+handle,identity:{...source,handle,url},
       payload:{...first.payload,name:"Travel "+i,username:handle,sources:[{field:"name",url}]},content:first.content});
   }
   expect(await admin.workspace(ctx())).not.toHaveProperty("drafts");
   const filters={page:1,query:"",ownership:"",status:""};
   const page=await admin.queue(ctx(),filters);
   expect(page.total).toBe(26);
   expect(page.rows).toHaveLength(25);
   expect(JSON.stringify(page)).not.toContain("example.org/post");
   const last=await admin.queue(ctx(),{...filters,page:2});
   expect(last.rows.map(r=>r.username)).toEqual(["travel0"]);
   const found=await admin.queue(ctx(),{...filters,query:"@TRAVEL0",ownership:"unpublished",status:"draft"});
   expect(found.rows).toEqual(last.rows);
   expect((await admin.queue(ctx(),{...filters,ownership:"unclaimed"})).total).toBe(0);
   expect((await admin.queue(ctx(),{...filters,view:"inventory"})).total).toBe(0);
   expect((await admin.detail(ctx(),last.rows[0].draftId)).content.guides).toHaveLength(1);
   await expect(admin.queue(ctx(),{...filters,page:0})).rejects.toMatchObject({status:422});
   expect((await admin.queue(ctx(),{...filters,ownership:"claimed"})).total).toBe(0);
   await db.query("UPDATE ops.admin_sessions SET revoked_at=now()");
   await expect(admin.detail(ctx(),last.rows[0].draftId)).rejects.toThrow();
 });
 it("filters founder history before the deterministic 50-event bound and rechecks the exact session",async()=>{
   const {db,reader,fixture,ctx}=state(),admin=seedAdmin(db,true),disabled=seedAdmin(db);
   await createSeedExecutor(db)(id,"create_seed_profile",input());
   const {draftId}=await selected();
   const {grantId}=fixture.founder;
   const foreignGrant=randomUUID(),foreignEvent=randomUUID(),submittedEvent=randomUUID();
   const eventId=(n:number)=>"a3a30000-0000-4000-8000-"+String(n).padStart(12,"0");

   await db.query(`INSERT INTO ops.admin_grants(id,environment,google_issuer,google_subject_digest,
     verified_email_digest,verified_email_ciphertext,pin_key_version,verified_at,provisioned_at,provision_ref)
     SELECT $2,'production',google_issuer,google_subject_digest,verified_email_digest,
       verified_email_ciphertext,pin_key_version,verified_at,provisioned_at,$3
     FROM ops.admin_grants WHERE id=$1`,[grantId,foreignGrant,randomUUID()]);
   await db.query(`INSERT INTO ops.seed_review_events(id,client_id,draft_id,revision,event_type,founder_grant_id,occurred_at)
     SELECT ('a3a30000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
       $1,$2,1,'approved',$3,'2026-12-01T00:00:00Z'::timestamptz
     FROM generate_series(1,52) AS numbers(n)`,[id,draftId,grantId]);
   // Newer timestamps catch filtering after LIMIT. The production event uses
   // a valid test edition but a grant from the other environment.
   await db.query(`INSERT INTO ops.seed_review_events(id,client_id,draft_id,revision,event_type,founder_grant_id,occurred_at)
     VALUES ($1,$3,$4,1,'published',$5,'2026-12-02T00:00:00Z'),
            ($2,$3,$4,1,'submitted',NULL,'2026-12-02T00:00:00Z')`,
     [foreignEvent,submittedEvent,id,draftId,foreignGrant]);

   const history=await admin.reviewHistory(ctx());
   expect(history.more).toBe(true);
   expect(history.items.map(event=>event.id)).toEqual(Array.from({length:50},(_,i)=>eventId(52-i)));
   expect((await admin.historicalEdition(ctx(),eventId(1))).event).toMatchObject({id:eventId(1),revision:1});
   for(const target of [foreignEvent,submittedEvent,draftId]){
     await expect(admin.historicalEdition(ctx(),target)).rejects.toMatchObject({status:404});
   }
   await expect(admin.historicalEdition(ctx(),"a".repeat(1024))).rejects.toMatchObject({status:422});

   expect(disabled.endpoints.some(endpoint=>endpoint.path.startsWith("/seeding/review-history"))).toBe(false);
   await expect(disabled.reviewHistory(ctx())).rejects.toMatchObject({status:403});
   await expect(disabled.historicalEdition(ctx(),eventId(52))).rejects.toMatchObject({status:403});

   const wrongSession=createAdminContext(reader,{...fixture.founder,tokenDigest:Buffer.alloc(32,0x3a),
     requestId:randomUUID(),now:new Date(),signal:new AbortController().signal});
   await expect(admin.reviewHistory(wrongSession)).rejects.toMatchObject({status:403});
   await expect(admin.historicalEdition(wrongSession,eventId(52))).rejects.toMatchObject({status:403});
 });
});
