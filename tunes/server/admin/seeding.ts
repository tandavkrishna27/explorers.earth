import {z} from "zod/v3";
import type {Pool,PoolClient} from "pg";
import {adminAuthority,type AdminContext} from "./context";
import {AdminError,type AdminEndpoint} from "./endpoints";
import {rehearsal,reviewRow,publishFixture,checkEdition} from "../application/seedPublication";
import {commandReceipt} from "../mcp/seedTools";
import {linkSeedLocation,unlinkSeedLocation,dismissSeedOpportunity,listSeedOpportunities} from "../application/seedOpportunities";
import type {SeedWorkspace,SeedOpportunity} from "../../shared/admin/seedWorkspace";

const uuid=z.string().uuid();
const revision=z.number().int().positive().max(2147483647);
const reviewInput=z.object({draftId:uuid,revision,digest:z.string().regex(/^[a-f0-9]{64}$/),requestKey:uuid,
  action:z.enum(["approve","request_changes","publish","withdraw"]),confirmation:z.string().min(1).max(30),
  reason:z.string().trim().min(1).max(1000).optional()}).strict();
const limit=z.number().int().min(1).max(10000);
const branch=z.object({placeId:z.string().trim().min(1).max(300),username:z.string().trim().min(1).max(30)}).strict();
const settingsInput=z.object({version:revision,paused:z.boolean().optional(),
  link:branch.extend({label:z.string().trim().min(1).max(200),address:z.string().trim().min(1).max(500),
    mapsUrl:z.string().url().max(2048),primary:z.boolean(),operatorReviewed:z.literal(true)}).optional(),
  unlink:branch.optional(),
  thresholds:z.object({people:limit,places:limit,apps:limit,products:limit}).strict().optional(),
  revokeClientId:uuid.optional(),dismiss:z.object({category:z.string().max(20),subject:z.string().max(2200)}).strict().optional()
}).strict().refine(x=>Object.keys(x).length===2);
const stale=()=>new AdminError(409,"stale_record");

export function seedAdmin(pool:Pool){
  async function guarded<T>(ctx:AdminContext,change:boolean,work:(db:PoolClient)=>Promise<T>){
    if(ctx.environment!=="test")throw new AdminError(403,"forbidden");
    const {parameters}=adminAuthority(ctx);
    return rehearsal(pool,async db=>{
      const check=async()=>{
        const r=await db.query(`SELECT verified_at+interval '5 minutes'>clock_timestamp() AS fresh
          FROM ops.require_admin_session($1,$2,$3,$4,$5,$6,$7)`,parameters);
        if(ctx.signal.aborted||!r.rowCount||change&&!r.rows[0].fresh)throw new AdminError(403,"verification_required");
      };
      await check();
      const output=await work(db);
      await check();
      return output;
    }).catch(error=>{
      if(error instanceof AdminError)throw error;
      if(error.code==="28000")throw new AdminError(403,"forbidden");
      if(["conflict","invalid_input","stale_record"].includes(error.message))throw stale();
      throw new AdminError(503,"seeding_unavailable");
    });
  }
  const workspace=(ctx:AdminContext)=>guarded<SeedWorkspace>(ctx,false,async db=>{
    const {rows:[prefs]}=await db.query("SELECT * FROM ops.seed_settings FOR SHARE");
    const drafts=[];
    const ids=await db.query("SELECT id FROM ops.seed_drafts ORDER BY updated_at DESC,id FOR SHARE");
    for(const d of ids.rows)drafts.push(await reviewRow(db,d.id));
    const clients=await db.query(`SELECT id,(write_enabled AND revoked_at IS NULL AND coalesce(expires_at>now(),false)) AS enabled,
      revoked_at IS NOT NULL AS revoked,scopes,(SELECT max(occurred_at) FROM ops.seed_audit WHERE principal=id_outer.id) AS "lastActivity"
      FROM ops.seed_clients id_outer ORDER BY created_at DESC LIMIT 100`);
    const locations=await db.query(`SELECT l.place_id AS "placeId",a.handle AS username,l.branch_label AS label,l.address,
      l.maps_url AS "mapsUrl",l.is_primary AS "primary" FROM ops.seed_location_links l
      JOIN public.creator_accounts a ON a.id=l.account_id ORDER BY a.handle,l.branch_label`);
    const runs=await db.query(`SELECT run_id AS id,client_id AS "clientId",min(at) AS "startedAt",
      jsonb_agg(jsonb_build_object('request',request_key,'outcome',outcome)) FILTER(WHERE NOT saved) AS errors,
      count(*) FILTER(WHERE saved)::int AS saved,count(*) FILTER(WHERE NOT saved)::int AS failed FROM (
      SELECT client_id,run_id,saved_at AS at,true AS saved,request_key,NULL::text AS outcome FROM ops.seed_receipts
      UNION ALL SELECT client_id,run_id,observed_at,false,request_key,outcome FROM ops.seed_match_conflicts
      UNION ALL SELECT principal,run_id,occurred_at,false,id,operation FROM ops.seed_audit WHERE run_id IS NOT NULL AND outcome='error'
      ) events GROUP BY run_id,client_id ORDER BY min(at) DESC LIMIT 100`);
    const opportunities=await listSeedOpportunities(db,prefs.thresholds) as SeedOpportunity[];
    await db.query("INSERT INTO ops.seed_audit(principal,operation,outcome) VALUES($1,'workspace','read')",[ctx.grantId]);
    return {drafts,locations:locations.rows,clients:clients.rows,runs:runs.rows,opportunities,thresholds:prefs.thresholds,paused:prefs.paused,version:prefs.version};
  });
  const settings=(ctx:AdminContext,raw:unknown)=>guarded(ctx,true,async db=>{
    const parsed=settingsInput.safeParse(raw);
    if(!parsed.success)throw new AdminError(422,"invalid_input");
    const x=parsed.data;
    const changed=await db.query(`UPDATE ops.seed_settings SET version=version+1,paused=coalesce($2,paused),
      thresholds=coalesce($3,thresholds) WHERE version=$1`,[x.version,x.paused,x.thresholds]);
    if(!changed.rowCount)throw stale();
    const target=x.link??x.unlink;
    if(target){
      const {rows:[account]}=await db.query("SELECT id FROM public.creator_accounts WHERE handle_key=$1 FOR SHARE",[target.username.toLowerCase()]);
      if(!account)throw stale();
      if(x.link){
        try {await linkSeedLocation(db,{...x.link,accountId:account.id});}
        catch{throw stale();}
      }else if(!await unlinkSeedLocation(db,target.placeId,account.id))throw stale();
    }
    if(x.revokeClientId&&!(await db.query("UPDATE ops.seed_clients SET revoked_at=clock_timestamp(),write_enabled=false WHERE id=$1 AND revoked_at IS NULL",[x.revokeClientId])).rowCount)throw stale();
    if(x.dismiss&&!await dismissSeedOpportunity(db,x.dismiss.category,x.dismiss.subject))throw stale();
    await db.query("INSERT INTO ops.seed_audit(principal,operation,outcome,reason) VALUES($1,'settings','success',$2)",[ctx.grantId,JSON.stringify(x)]);
    return {ok:true};
  });
  const review=(ctx:AdminContext,raw:unknown)=>guarded(ctx,true,async db=>{
    const parsed=reviewInput.safeParse(raw);
    if(!parsed.success)throw new AdminError(422,"invalid_input");
    const x=parsed.data;
    const {rows:[prefs]}=await db.query("SELECT paused FROM ops.seed_settings FOR SHARE");
    await db.query("SELECT pg_advisory_xact_lock(81282,1)");
    return commandReceipt(db,ctx.grantId,x.requestKey,x.action,x,async()=>{
      const {rows:[d]}=await db.query("SELECT * FROM ops.seed_drafts WHERE id=$1 FOR UPDATE",[x.draftId]);
      if(!d)throw stale();
      if(x.action==="approve"||x.action==="publish"){
        const authorized=await db.query("SELECT FROM ops.seed_clients WHERE id=$1 AND environment='test' AND write_enabled AND revoked_at IS NULL AND expires_at>clock_timestamp() AND 'seed:submit'=ANY(scopes)",[d.client_id]);
        if(prefs.paused||!authorized.rowCount)throw stale();
      }
      const row=await reviewRow(db,d.id);
      if(row.claimed||row.revision!==x.revision||row.digest!==x.digest||row.username!==x.confirmation)throw stale();
      const status={approve:"approved",request_changes:"changes_requested",publish:"published",withdraw:"withdrawn"}[x.action];
      if(x.action==="withdraw"){
        if(!row.published)throw stale();
        await db.query("UPDATE ops.seed_publications SET withdrawn_at=clock_timestamp() WHERE draft_id=$1",[d.id]);
      }else if(x.action==="publish"){
        if(row.status!=="approved")throw stale();
        await publishFixture(db,row,d.client_id);
      }else{
        if(row.status!=="submitted"||x.action==="request_changes"&&!x.reason)throw stale();
        if(x.action==="approve")await checkEdition(db,d.id,x.revision);
      }
      await db.query("UPDATE ops.seed_drafts SET status=$2,updated_at=clock_timestamp() WHERE id=$1",[d.id,status]);
      await db.query("INSERT INTO ops.seed_review_events(client_id,draft_id,revision,event_type,founder_grant_id) VALUES($1,$2,$3,$4,$5)",
        [d.client_id,d.id,x.revision,status,ctx.grantId]);
      await db.query("INSERT INTO ops.seed_audit(principal,operation,outcome,draft_id,revision,reason) VALUES($1,$2,'success',$3,$4,$5)",
        [ctx.grantId,x.action,d.id,x.revision,x.reason]);
      return {ok:true};
    });
  });
  const endpoints:AdminEndpoint[]=[
    {method:"GET",path:"/seeding",handler:workspace},{method:"POST",path:"/seeding/review",handler:review},
    {method:"POST",path:"/seeding/settings",handler:settings}];
  return {workspace,review,settings,endpoints};
}
