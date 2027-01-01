import {z} from "zod/v3";
import type {Pool,PoolClient} from "pg";
import {adminAuthority,type AdminContext} from "./context";
import {AdminError,type AdminEndpoint} from "./endpoints";
import {snapshot,rehearsal,reviewRow,publishApproved,checkEdition,type SeedAccountPilot} from "../application/seedPublication";
import {commandReceipt} from "../mcp/seedTools";
import {linkSeedLocation,unlinkSeedLocation,dismissSeedOpportunity,listSeedSuggestions} from "../application/seedOpportunities";
import {seedPageSize,seedPauseReasons,seedRunReceiptLimit,seedStatuses,type SeedHistoricalEdition,type SeedPage,type SeedPauseChange,type SeedReviewEvidence,type SeedReviewHistory,type SeedRun,type SeedWorkspace} from "../../shared/admin/seedWorkspace";

const uuid=z.string().uuid();
const revision=z.number().int().positive().max(2147483647);
const reviewInput=z.object({draftId:uuid,revision,digest:z.string().regex(/^[a-f0-9]{64}$/),requestKey:uuid,
  action:z.enum(["approve","request_changes","publish","withdraw"]),confirmation:z.string().min(1).max(30),
  rightsConfirmed:z.literal(true).optional(),
  reason:z.string().trim().min(1).max(1000).optional()}).strict()
  .refine(x=>(x.action==="approve")===(x.rightsConfirmed===true));
const limit=z.number().int().min(1).max(10000);
const branch=z.object({placeId:z.string().trim().min(1).max(300),username:z.string().trim().min(1).max(30)}).strict();
const settingsInput=z.object({version:revision,paused:z.boolean().optional(),pauseReason:z.enum(seedPauseReasons).optional(),
  link:branch.extend({label:z.string().trim().min(1).max(200),address:z.string().trim().min(1).max(500),
    mapsUrl:z.string().url().max(2048),primary:z.boolean(),operatorReviewed:z.literal(true)}).optional(),
  unlink:branch.optional(),
  thresholds:z.object({people:limit,places:limit,apps:limit,products:limit}).strict().optional(),
  revokeClientId:uuid.optional(),dismiss:z.object({category:z.string().max(20),subject:z.string().max(2200)}).strict().optional()
}).strict().refine(({version,pauseReason,...change})=>Object.keys(change).length===1 &&
  (pauseReason===undefined || change.paused!==undefined));
const stale=()=>new AdminError(409,"stale_record");

// A withdrawal event recorded the current draft revision, which can differ
// from the withdrawn publication. Only events that prove the reviewed
// edition belong in this history.
const reviewEvidence=`SELECT r.id,r.draft_id,r.revision,r.event_type AS event,r.occurred_at AS at,e.payload->>'name' AS name
  FROM ops.seed_review_events r
  JOIN ops.admin_grants g ON g.id=r.founder_grant_id AND g.environment='test'
  JOIN ops.seed_editions e ON (e.client_id,e.draft_id,e.revision)=(r.client_id,r.draft_id,r.revision)
  WHERE r.event_type IN ('approved','changes_requested','published')`;
type ReviewEvidenceRow=Omit<SeedReviewEvidence,"at"> & {draft_id:string;at:Date};
const evidence=({id,revision,event,at,name}:ReviewEvidenceRow):SeedReviewEvidence =>
  ({id,revision,event,at:at.toISOString(),name});

export function seedAdmin(pool:Pool,auditSeedingEnabled=false,pilot?:SeedAccountPilot){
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
      if(error.code==="23505")throw stale();
      if(error.code==="28000")throw new AdminError(403,"forbidden");
      if(["conflict","invalid_input","stale_record"].includes(error.message))throw stale();
      throw new AdminError(503,"seeding_unavailable");
    });
  }
  const queue=(ctx:AdminContext,raw:unknown)=>guarded<SeedPage>(ctx,false,async db=>{
    const parsed=z.object({page:revision,query:z.string().trim().max(160),
      ownership:z.enum(["","claimed","unclaimed","unpublished"]),
      status:z.enum(["",...seedStatuses]),view:z.enum(["queue","inventory"]).optional()}).strict().safeParse(raw);
    if(!parsed.success)throw new AdminError(422,"invalid_input");
    const {query,page,status,ownership,view}=parsed.data;
    // Page before projecting edition content and keep totals in the same statement snapshot.
    const {rows:[result]}=await db.query<SeedPage>(`WITH filtered AS (
      SELECT d.client_id,d.id AS "draftId",d.revision,d.status,d.updated_at AS "updatedAt",
        e.payload->>'name' AS name,e.payload->>'username' AS username,e.payload->>'accountType' AS "accountType",
        p.account_id AS "accountId",p.username AS public_name,p.revision AS "publishedRevision",p.withdrawn_at AS "withdrawnAt",
        p.claimed_at IS NOT NULL AS claimed,p.draft_id IS NOT NULL AND p.withdrawn_at IS NULL AS published,
        CASE WHEN p.draft_id IS NULL THEN 'unpublished'
          WHEN p.claimed_at IS NOT NULL THEN 'claimed' ELSE 'unclaimed' END AS ownership,
        CASE WHEN p.draft_id IS NULL THEN 'unpublished'
          WHEN p.withdrawn_at IS NOT NULL THEN 'withdrawn' ELSE 'published' END AS "publicationStatus"
      FROM ops.seed_drafts d JOIN ops.seed_editions e ON e.client_id=d.client_id AND e.draft_id=d.id AND e.revision=d.revision
      LEFT JOIN ops.seed_publications p ON p.draft_id=d.id
      WHERE ($1='' OR position(lower($1) in lower(concat(e.payload->>'name',' @',e.payload->>'username',' @',p.username)))>0)
        AND ($2='' OR d.status=$2)
        AND ($3='' OR $3=CASE WHEN p.draft_id IS NULL THEN 'unpublished'
          WHEN p.claimed_at IS NOT NULL THEN 'claimed' ELSE 'unclaimed' END)
        AND ($6<>'inventory' OR p.draft_id IS NOT NULL)
        AND ($6<>'queue' OR $1<>'' OR $2<>'' OR $3<>'' OR d.status IN ('draft','submitted','changes_requested','approved'))
    ), slice AS MATERIALIZED (
      SELECT * FROM filtered ORDER BY "updatedAt" DESC,"draftId" LIMIT $4 OFFSET $5
    ), summaries AS (
      SELECT to_jsonb(s)-'client_id'-'public_name' || jsonb_build_object(
        'reviewRevision',s.revision,'reviewEdition',editions.review,'publishedEdition',
        CASE WHEN s."publishedRevision"=s.revision THEN editions.review ELSE editions.published END,
        'guestPath',CASE WHEN s.published THEN '/seeding/preview/'||s.public_name END,
        'firstPublishedAt',dates.first,'lastPublishedAt',dates.last
      ) AS summary,s."updatedAt",s."draftId"
      FROM slice s
      LEFT JOIN LATERAL (
        SELECT min(occurred_at) AS first,max(occurred_at) AS last FROM ops.seed_review_events
        WHERE client_id=s.client_id AND draft_id=s."draftId" AND event_type='published'
      ) dates ON s."publishedRevision" IS NOT NULL
      CROSS JOIN LATERAL (
        SELECT (jsonb_agg(edition) FILTER(WHERE v.revision=s.revision))->0 AS review,
          (jsonb_agg(edition) FILTER(WHERE v.revision<>s.revision))->0 AS published
        FROM (SELECT DISTINCT revision FROM (VALUES (s.revision),(s."publishedRevision")) v(revision)
              WHERE revision IS NOT NULL) v
        LEFT JOIN ops.seed_receipts r ON (r.client_id,r.draft_id,r.revision)=(s.client_id,s."draftId",v.revision)
        LEFT JOIN ops.seed_content c ON (c.client_id,c.draft_id,c.revision)=(s.client_id,s."draftId",v.revision)
        CROSS JOIN LATERAL (
          WITH lists AS (SELECT value FROM jsonb_array_elements(c.document->'lists')),
            guide_count AS (SELECT coalesce(jsonb_array_length(c.document->'guides'),0) AS total),
            categories AS (
              SELECT l.value->>'category' AS category,count(DISTINCT l.value->>'key')::int AS lists,
                0 AS guides,count(DISTINCT i.value->'entity')::int AS recommendations
              FROM lists l LEFT JOIN LATERAL jsonb_array_elements(l.value->'items') i ON true GROUP BY 1
              UNION ALL SELECT 'guides',0,total,0 FROM guide_count WHERE total>0
            )
          SELECT jsonb_build_object('revision',v.revision,'runId',r.run_id,
            'listCount',coalesce(sum(lists),0),'guideCount',coalesce(sum(guides),0),
            'recommendationCount',coalesce(sum(recommendations),0),'categories',
            coalesce(jsonb_object_agg(category,jsonb_build_object('lists',lists,'guides',guides,
              'recommendations',recommendations)),'{}')) AS edition FROM categories
        ) counts
      ) editions
    )
    SELECT count(*)::int AS total,count(*) FILTER(WHERE claimed)::int AS claimed,
      count(*) FILTER(WHERE published)::int AS published,
      count(*) FILTER(WHERE "publishedRevision" IS NOT NULL)::int AS seeded,
      coalesce((SELECT jsonb_agg(summary ORDER BY "updatedAt" DESC,"draftId") FROM summaries),'[]') AS rows FROM filtered`,
      [query,status,ownership,seedPageSize,(page-1)*seedPageSize,view??""]);
    await db.query("INSERT INTO ops.seed_audit(principal,operation,outcome) VALUES($1,'queue','read')",[ctx.grantId]);
    return result;
  });
  const detail=(ctx:AdminContext,id:string)=>guarded(ctx,false,async db=>{
    if(!uuid.safeParse(id).success)throw new AdminError(422,"invalid_input");
    if(!(await db.query("SELECT FROM ops.seed_drafts WHERE id=$1 FOR SHARE",[id])).rowCount)
      throw new AdminError(404,"unavailable");
    const row=await reviewRow(db,id);
    await db.query("INSERT INTO ops.seed_audit(principal,operation,outcome,draft_id,revision) VALUES($1,'detail','read',$2,$3)",[ctx.grantId,id,row.revision]);
    return row;
  });
  const reviewHistory=(ctx:AdminContext)=>guarded<SeedReviewHistory>(ctx,false,async db=>{
    if(!auditSeedingEnabled)throw new AdminError(403,"forbidden");
    const {rows}=await db.query<ReviewEvidenceRow>(
      reviewEvidence+" ORDER BY r.occurred_at DESC,r.id DESC LIMIT 51");
    await db.query("INSERT INTO ops.seed_audit(principal,operation,outcome) VALUES($1,'review_history','read')",[ctx.grantId]);
    return {items:rows.slice(0,50).map(evidence),more:rows.length>50};
  });
  const historicalEdition=(ctx:AdminContext,eventId:string)=>guarded<SeedHistoricalEdition>(ctx,false,async db=>{
    if(!auditSeedingEnabled)throw new AdminError(403,"forbidden");
    if(!uuid.safeParse(eventId).success)throw new AdminError(422,"invalid_input");
    const {rows:[row]}=await db.query<ReviewEvidenceRow>(reviewEvidence+" AND r.id=$1",[eventId]);
    if(!row)throw new AdminError(404,"unavailable");
    // Draft IDs are unique across clients. The reviewed edition's composite
    // key has already been resolved by the immutable review event join.
    const {profile,content,identity}=await snapshot(db,row.draft_id,row.revision);
    await db.query(`INSERT INTO ops.seed_audit(principal,operation,outcome,draft_id,revision)
      VALUES($1,'historical_edition','read',$2,$3)`,[ctx.grantId,row.draft_id,row.revision]);
    return {event:evidence(row),edition:{profile,content,source:identity.url}};
  });
  const preview=(ctx:AdminContext,username:string)=>guarded(ctx,false,async db=>{
    const {rows:[p]}=await db.query("SELECT * FROM ops.seed_publications WHERE username=$1 AND withdrawn_at IS NULL FOR SHARE",[username]);
    if(!p)return {edition:null};
    const {profile,content,identity}=await snapshot(db,p.draft_id,p.revision);
    await db.query("INSERT INTO ops.seed_audit(principal,operation,outcome,draft_id,revision) VALUES($1,'preview','read',$2,$3)",[ctx.grantId,p.draft_id,p.revision]);
    return {edition:{profile,content,source:identity.url},claimed:!!p.claimed_at};
  });
  function readRuns(db:PoolClient,target?:{clientId:string;runId:string}){
    return db.query<SeedRun>(`WITH events AS NOT MATERIALIZED (
      SELECT client_id,run_id,saved_at AS at,true AS saved,request_key,NULL::text AS outcome FROM ops.seed_receipts
      UNION ALL SELECT client_id,run_id,observed_at,false,request_key,outcome FROM ops.seed_match_conflicts
      UNION ALL SELECT a.principal,a.run_id,a.occurred_at,false,a.id,a.operation
      FROM ops.seed_audit a JOIN ops.seed_clients c ON c.id=a.principal
      WHERE a.run_id IS NOT NULL AND a.outcome='error'
    ), recent AS (
      SELECT run_id,client_id,min(at) AS started_at,
        count(*) FILTER(WHERE saved)::int AS saved,count(*) FILTER(WHERE NOT saved)::int AS failed
      FROM events
      WHERE ($2::uuid IS NULL OR (client_id,run_id)=($2::uuid,$3::uuid))
      GROUP BY run_id,client_id ORDER BY min(at) DESC,client_id,run_id LIMIT 100
    )
    SELECT run.run_id AS id,run.client_id AS "clientId",run.started_at AS "startedAt",run.saved,run.failed,
      receipts.items AS "savedReceipts",failures.items AS errors
    FROM recent run
    CROSS JOIN LATERAL (
      SELECT coalesce(jsonb_agg(jsonb_build_object('draftId',r.draft_id,'revision',r.revision,'currentRevision',d.revision)
        ORDER BY r.saved_at DESC,r.request_key),'[]') AS items
      FROM (
        SELECT draft_id,revision,saved_at,request_key FROM ops.seed_receipts
        WHERE (client_id,run_id)=(run.client_id,run.run_id)
        ORDER BY saved_at DESC,request_key LIMIT $1
      ) r JOIN ops.seed_drafts d ON (d.client_id,d.id)=(run.client_id,r.draft_id)
    ) receipts
    CROSS JOIN LATERAL (
      SELECT coalesce(jsonb_agg(CASE WHEN $2::uuid IS NULL
        THEN jsonb_build_object('request',e.request_key,'outcome',e.outcome)
        ELSE jsonb_build_object('outcome',e.outcome) END
        ORDER BY e.at DESC,e.request_key,e.outcome),'[]') AS items
      FROM (
        SELECT at,request_key,outcome FROM events
        WHERE NOT saved AND (client_id,run_id)=(run.client_id,run.run_id)
        ORDER BY at DESC,request_key,outcome LIMIT $1
      ) e
    ) failures
    ORDER BY run.started_at DESC,run.client_id,run.run_id`,[seedRunReceiptLimit,target?.clientId??null,target?.runId??null]);
  }
  const runDetail=(ctx:AdminContext,clientId:string,runId:string)=>guarded<SeedRun>(ctx,false,async db=>{
    if(!auditSeedingEnabled)throw new AdminError(403,"forbidden");
    if(!uuid.safeParse(clientId).success||!uuid.safeParse(runId).success)throw new AdminError(422,"invalid_input");
    const {rows:[run]}=await readRuns(db,{clientId,runId});
    if(!run)throw new AdminError(404,"unavailable");
    await db.query("INSERT INTO ops.seed_audit(principal,operation,outcome,run_id,reason) " +
      "VALUES($1,'run_detail','read',$2,jsonb_build_object('clientId',$3::uuid)::text)",
      [ctx.grantId,run.id,run.clientId]);
    return run;
  });
  const workspace=(ctx:AdminContext)=>guarded<SeedWorkspace>(ctx,false,async db=>{
    const {rows:[prefs]}=await db.query("SELECT * FROM ops.seed_settings FOR SHARE");
    const clients=await db.query(`SELECT id,(write_enabled AND revoked_at IS NULL AND coalesce(expires_at>now(),false)) AS enabled,
      revoked_at IS NOT NULL AS revoked,scopes,(SELECT max(occurred_at) FROM ops.seed_audit WHERE principal=id_outer.id) AS "lastActivity"
      FROM ops.seed_clients id_outer ORDER BY created_at DESC LIMIT 100`);
    const locations=await db.query(`SELECT l.place_id AS "placeId",a.handle AS username,l.branch_label AS label,l.address,
      l.maps_url AS "mapsUrl",l.is_primary AS "primary" FROM ops.seed_location_links l
      JOIN public.creator_accounts a ON a.id=l.account_id ORDER BY a.handle,l.branch_label`);
    const runs=await readRuns(db);
    const {rows:[lastPauseChange]}=await db.query<SeedPauseChange>("SELECT 'Founder' AS actor, occurred_at AS at, " +
      "operation='pause' AS paused, reason FROM ops.seed_audit " +
      "WHERE operation IN ('pause','resume') AND outcome='success' AND reason=ANY($1::text[]) AND principal IS NOT NULL " +
      "ORDER BY occurred_at DESC,id LIMIT 1",[seedPauseReasons]);
    const opportunities=await listSeedSuggestions(db,prefs.thresholds);
    await db.query("INSERT INTO ops.seed_audit(principal,operation,outcome) VALUES($1,'workspace','read')",[ctx.grantId]);
    return {locations:locations.rows,clients:clients.rows,runs:runs.rows,opportunities,thresholds:prefs.thresholds,paused:prefs.paused,version:prefs.version,lastPauseChange:lastPauseChange??null};
  });
  const settings=(ctx:AdminContext,raw:unknown)=>guarded(ctx,true,async db=>{
    const parsed=settingsInput.safeParse(raw);
    if(!parsed.success)throw new AdminError(422,"invalid_input");
    const x=parsed.data;
    if(x.paused!==undefined){
      const {rows:[prior]}=await db.query<{paused:boolean}>(
        "SELECT paused FROM ops.seed_settings WHERE version=$1 FOR UPDATE",[x.version]);
      if(!prior)throw stale();
      if(prior.paused!==x.paused)
        await db.query("INSERT INTO ops.seed_audit(principal,operation,outcome,reason) VALUES($1,$2,'success',$3)",
          [ctx.grantId,x.paused?"pause":"resume",x.pauseReason??"operator_requested"]);
    }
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
      await db.query(`SELECT FROM ops.seed_publications mapping JOIN public.creator_accounts account ON account.id=mapping.account_id
        WHERE mapping.draft_id=$1 FOR UPDATE OF mapping,account`,[d.id]);
      const row=await reviewRow(db,d.id);
      if(row.claimed||row.revision!==x.revision||row.digest!==x.digest||row.username!==x.confirmation)throw stale();
      const edition={draftId:d.id,clientId:d.client_id,revision:x.revision,username:row.username};
      const approval={draftId:d.id,revision:x.revision,digest:x.digest,rightsConfirmed:true,grantVersion:ctx.grantVersion};
      const event={approve:"approved",request_changes:"changes_requested",publish:"published",withdraw:"withdrawn"}[x.action];
      let status=event;
      let publication:Awaited<ReturnType<typeof publishApproved>>|undefined;
      if(x.action==="withdraw"){
        if(!row.published)throw stale();
        if(pilot)await pilot.withdraw(db,d.id);
        const hidden=await db.query("UPDATE ops.seed_publications SET withdrawn_at=clock_timestamp() " +
          "WHERE draft_id=$1 AND ($2 OR NOT canonical_materialized)",[d.id,!!pilot]);
        if(!hidden.rowCount)throw stale();
        // Keep a newer working edition. Withdrawal changes its approval digest,
        // so a previously approved working edition needs another review.
        if(row.publishedRevision!==row.revision)status=row.status==="approved"?"submitted":row.status;
      }else if(x.action==="publish"){
        // The state flag alone does not establish that this founder reviewed this edition.
        if(row.status!=="approved"||!(await db.query(`SELECT FROM ops.seed_commands
          WHERE principal=$1 AND operation='approve' AND response->'approval'=$2::jsonb LIMIT 1`,
          [ctx.grantId,JSON.stringify(approval)])).rowCount)throw stale();
        publication=await publishApproved(db,edition,pilot);
      }else{
        if(x.action==="approve"&&row.status!=="submitted")throw stale();
        if(x.action==="request_changes"&&(!["submitted","approved"].includes(row.status)||!x.reason))throw stale();
        if(x.action==="approve"){
          await checkEdition(db,d.id,x.revision);
          if(pilot)await pilot.prepare(db,edition);
        }
      }
      await db.query("UPDATE ops.seed_drafts SET status=$2,updated_at=clock_timestamp() WHERE id=$1",[d.id,status]);
      await db.query("INSERT INTO ops.seed_review_events(client_id,draft_id,revision,event_type,founder_grant_id) VALUES($1,$2,$3,$4,$5)",
        [d.client_id,d.id,x.revision,event,ctx.grantId]);
      await db.query("INSERT INTO ops.seed_audit(principal,operation,outcome,draft_id,revision,reason) VALUES($1,$2,'success',$3,$4,$5)",
        [ctx.grantId,x.action,d.id,x.revision,x.reason]);
      return x.action==="approve"?{ok:true,approval}:publication?{ok:true,publication}:{ok:true};
    });
  });
  const endpoints:AdminEndpoint[]=[
    {method:"POST",path:"/seeding/query",handler:queue},
    {method:"GET",path:"/seeding/drafts/:id",handler:(ctx,_,p)=>detail(ctx,p.id)},
    ...(auditSeedingEnabled ? [
      {method:"GET",path:"/seeding/runs/:clientId/:runId",handler:(ctx,_,p)=>runDetail(ctx,p.clientId,p.runId)},
      {method:"GET",path:"/seeding/review-history",handler:reviewHistory},
      {method:"GET",path:"/seeding/review-history/:eventId",handler:(ctx,_,p)=>historicalEdition(ctx,p.eventId)},
    ] satisfies AdminEndpoint[] : []),
    {method:"GET",path:"/seeding/preview/:username",handler:(ctx,_,p)=>preview(ctx,p.username)},
    {method:"GET",path:"/seeding",handler:workspace},{method:"POST",path:"/seeding/review",handler:review},
    {method:"POST",path:"/seeding/settings",handler:settings}];
  return {queue,detail,preview,workspace,runDetail,review,settings,reviewHistory,historicalEdition,endpoints};
}
