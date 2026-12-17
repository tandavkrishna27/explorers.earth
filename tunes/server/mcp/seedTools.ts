import type {Pool,PoolClient} from "pg";
import {categoryKeys} from "../../shared/explorersContract";
import {handleRuleViolations} from "../../shared/explorersReservedHandles";
import type {SeedSubmission} from "../../shared/admin/seeding";
import {rehearsal,snapshot,digest,checkEdition} from "../application/seedPublication";
import {createSeedIdentity,matchSubject,chooseUsername} from "../application/seedIdentity";
import {normalizeIdentity,type SeedIdentity} from "../application/seedMatch";
import {listSeedOpportunities} from "../application/seedOpportunities";
import {seedProfileSchema} from "../application/seedDrafts";
import {validateContent} from "../application/seedContent";
import {createSeedAccess} from "./seedAccess";

export function fixtureAccess(pool:Pool){
  return createSeedAccess({
    limitPerMinute:60,
    lookup:key=>rehearsal(pool,async db=>{
      const {rows:[r]}=await db.query(`SELECT c.* FROM ops.seed_clients c,ops.seed_settings s
        WHERE c.credential_digest=$1 AND c.environment='test' AND NOT s.paused AND c.write_enabled AND c.expires_at>now()`,[key]);
      return r?{clientId:r.id,scopes:r.scopes,expiresAt:r.expires_at.getTime(),revoked:!!r.revoked_at}:null;
    }),
    reserve:({digest,clientId,tool,scope,limit})=>rehearsal(pool,async db=>{
      // The query after the client lock needs a fresh snapshot of prior reservations.
      const {rows:[settings]}=await db.query(`SELECT paused,current_setting('transaction_isolation') AS isolation
        FROM ops.seed_settings FOR SHARE`);
      if(settings?.isolation!=="read committed")throw Error("denied");
      await db.query("SELECT FROM ops.seed_clients WHERE id=$1 FOR UPDATE",[clientId]);
      const {rows:[grant]}=await db.query<{scopes:string[];used:number}>(`SELECT scopes,
        (SELECT count(*)::int FROM ops.seed_audit WHERE principal=$1
          AND occurred_at > statement_timestamp()-interval '60 seconds'
          AND (outcome='attempt' OR (outcome='denied' AND reason='scope'))) AS used
        FROM ops.seed_clients WHERE id=$1 AND credential_digest=$2 AND environment='test'
          AND write_enabled AND revoked_at IS NULL AND expires_at>statement_timestamp()`,[clientId,digest]);
      let outcome:"denied"|"limited"|"attempt"="denied";
      let reason:string|null=null;
      if(settings.paused===false && grant){
        if(grant.used>=limit)outcome="limited";
        else if(scope && !grant.scopes.includes(scope))reason="scope";
        else outcome="attempt";
      }
      await db.query("INSERT INTO ops.seed_audit(principal,operation,outcome,reason) VALUES($1,$2,$3,$4)",
        [clientId,tool,outcome,reason]);
      return outcome==="attempt" ? grant.scopes : outcome;
    }),
    audit:event=>rehearsal(pool,async db=>{
      await db.query("INSERT INTO ops.seed_audit(principal,operation,outcome) VALUES($1,$2,$3)",[event.clientId,event.tool,event.outcome]);
    }),
  });
}
const writes=new Set(["create_seed_profile","update_seed_profile","create_list","add_recommendations","update_recommendation","create_guide","attach_source"]);
const categories={
  places:"manual title and optional latitude/longitude pair or google_places/place ID",
  movies:"manual title and mediaType movie or tv, or tmdb/movie or tmdb/tv",
  books:"manual title or google_books/volume or open_library/edition",
  games:"manual title or igdb/game",apps:"manual title and appUrl",products:"manual title and productUrl",
  people:"manual title and optional socialUrls, no ratings",
  guides:"key, slug, title, evidence and ordered sections with key, title and items (note, place or listItem with listKey and itemKey)"
};
export async function commandReceipt<T>(db:PoolClient,principal:string,key:string,action:string,input:unknown,work:()=>Promise<T>):Promise<T>{
  const hash=digest([action,input]);
  const {rows:[prior]}=await db.query("SELECT digest,response FROM ops.seed_commands WHERE principal=$1 AND request_key=$2",[principal,key]);
  if(prior){
    if(hash!==prior.digest)throw Error("conflict");
    return prior.response;
  }
  const result=await work();
  await db.query("INSERT INTO ops.seed_commands(principal,request_key,operation,digest,response) VALUES($1,$2,$3,$4,$5)",[principal,key,action,hash,result]);
  return result;
}
type Args=Record<string,unknown>;
export function createSeedExecutor(pool:Pool){
  return async (clientId:string,tool:string,args:Args):Promise<unknown>=>rehearsal(pool,async db=>{
    const {rows:[settings]}=await db.query("SELECT * FROM ops.seed_settings FOR SHARE");
    const submit=tool==="submit_for_review";
    const scope=submit?"seed:submit":writes.has(tool)?"seed:write":"seed:read";
    const auth=await db.query(`SELECT FROM ops.seed_clients WHERE id=$1 AND environment='test' AND write_enabled
      AND revoked_at IS NULL AND expires_at>clock_timestamp() AND $2=ANY(scopes) FOR UPDATE`,[clientId,scope]);
    if(settings.paused||!auth.rowCount)throw Error("forbidden");
    const ctx={clientId,environment:"test" as const,scopes:[scope]};
    switch(tool){
      case "get_profile_schema":return {required:["accountType","name","sources"],optional:["username","bio"],
        accountType:["personal","creator","business"],identity:["platform","handle","url","providerId?"],sources:[{field:"name",url:"https://example.org/profile"}]};
      case "get_category_schema":{
        const category=args.category as keyof typeof categories|undefined;
        if(category&&!Object.hasOwn(categories,category))throw Error("invalid_input");
        return {categories:category?{[category]:categories[category]}:categories,keys:categoryKeys,
          list:["key","title","category","slug","items"],item:["key","entity","evidence","note?"],
          evidence:["url","attribution","visibility=public"],manual:["kind=manual","category","details"],
          provider:["kind=provider","category","provider","externalKind","externalId"]};
      }
      case "search_accounts":return (await db.query(`SELECT handle,display_name AS name FROM public.guest_creator_accounts
        WHERE position(lower($1) in lower(handle))>0 OR position(lower($1) in lower(display_name))>0 ORDER BY handle LIMIT 20`,[args.query])).rows;
      case "check_username":{
        const name=String(args.username).toLowerCase().trim();
        const suggested=await chooseUsername(db,name,name);
        return {available:!handleRuleViolations(name).length&&name===suggested,suggested};
      }
      case "find_duplicates":return {decision:await matchSubject(db,normalizeIdentity(args.identity as SeedIdentity))};
      case "list_seed_opportunities":return (await listSeedOpportunities(db,settings.thresholds)).slice(0,50);
      case "get_seed_run":return (await db.query(`SELECT draft_id AS "draftId",revision,saved_at AS "savedAt" FROM ops.seed_receipts
        WHERE client_id=$1 AND run_id=$2 ORDER BY saved_at LIMIT 100`,[clientId,args.runId])).rows;
      case "get_seed_status":case "validate_seed":{
        const {rows:[draft]}=await db.query("SELECT revision,status FROM ops.seed_drafts WHERE id=$1 AND client_id=$2",[args.draftId,clientId]);
        if(!draft)throw Error("forbidden");
        if(tool==="get_seed_status")return draft;
        if(draft.revision!==args.revision)throw Error("stale_record");
        const edition=await snapshot(db,String(args.draftId),draft.revision);
        if(!seedProfileSchema.safeParse(edition.profile).success)return {valid:false,errors:[{path:"profile",code:"invalid_input"}]};
        return validateContent(edition.content);
      }
    }
    if(!writes.has(tool)&&!submit)throw Error("forbidden");
    const {requestKey,externalKey,expectedRevision,runId}=args;
    await db.query("SELECT pg_advisory_xact_lock(81282,1)");
    return commandReceipt(db,clientId,String(requestKey),tool,args,async()=>{
      const {rows:[current]}=await db.query(`SELECT * FROM ops.seed_drafts WHERE client_id=$1 AND external_key=$2 FOR UPDATE`,[clientId,externalKey]);
      if((current?.revision??0)!==expectedRevision)throw Error("stale_record");
      if(!current&&tool!=="create_seed_profile")throw Error("forbidden");
      if(current&&tool==="create_seed_profile")throw Error("conflict");
      if(submit){
        if(current.status!=="draft")throw Error("conflict");
        await checkEdition(db,current.id,current.revision);
        await db.query("UPDATE ops.seed_drafts SET status='submitted',updated_at=clock_timestamp() WHERE id=$1",[current.id]);
        await db.query("INSERT INTO ops.seed_review_events(client_id,draft_id,revision,event_type) VALUES($1,$2,$3,'submitted')",[clientId,current.id,current.revision]);
        return {draftId:current.id,revision:current.revision,status:"submitted",reviewUrl:"/super-admin/seeding?draftId="+current.id+"&revision="+current.revision};
      }
      if(current?.status==="published"||current?.status==="withdrawn"){
        // Re-open a private working copy only. The publication points at its immutable prior revision.
        await db.query("UPDATE ops.seed_drafts SET status='changes_requested' WHERE id=$1",[current.id]);
      }
      let identity=args.identity as SeedIdentity;
      let payload=args.payload,content=args.content;
      if(tool!=="create_seed_profile"&&tool!=="update_seed_profile"){
        const old=await snapshot(db,current.id,current.revision);
        identity=old.identity;payload=old.profile;content=old.content;
        if(tool==="create_list")old.content.lists.push(args.list);
        if(tool==="create_guide")old.content.guides.push(args.guide);
        if(tool==="attach_source")old.profile.sources.push(args.source);
        if(tool==="add_recommendations"||tool==="update_recommendation"){
          const list=old.content.lists.find((l:{key:string})=>l.key===args.listKey);
          if(!list)throw Error("invalid_input");
          if(tool==="add_recommendations"){
            if(!Array.isArray(args.items)||!args.items.length||args.items.length>25)throw Error("invalid_input");
            list.items.push(...args.items);
          }else{
            const index=list.items.findIndex((item:{key:string})=>item.key===(args.item as Args).key);
            if(index<0)throw Error("invalid_input");
            list.items[index]=args.item;
          }
        }
      }
      try {
        const saved=await createSeedIdentity(pool,db).prepareDraft(ctx,identity,
          {requestKey,externalKey,expectedRevision,runId,payload,content} as SeedSubmission);
        return {...saved,...(tool==="add_recommendations"?{items:(args.items as Args[]).map(item=>({key:item.key,revision:saved.revision}))}:{})};
      } catch(error) {
        // Commit only a sanitized refusal and restore any previously published state.
        if(!(error instanceof Error)||!["review","existing","blocked"].includes(error.message))throw error;
        if(current?.status==="published"||current?.status==="withdrawn"){
          await db.query("UPDATE ops.seed_drafts SET status=$2 WHERE id=$1",[current.id,current.status]);
        }
        return {refused:error.message};
      }
    });
  }).then(result=>{
    if(result && typeof result==="object" && "refused" in result)throw Error(String(result.refused));
    return result;
  });
}
