import {createHash} from "node:crypto";
import type {Pool,PoolClient} from "pg";
import {handleRuleViolations} from "../../shared/explorersReservedHandles";
import type {SeedRow} from "../../shared/admin/seedWorkspace";
import {lockExplorersHandles} from "../repositories/explorersAccountRepository";
import {seedProfileSchema} from "./seedDrafts";
import {validateContent} from "./seedContent";
import {matchSubject} from "./seedIdentity";

type SeedAccountResult = {id:string;revision:string;canonicalContentState?:string};

export function digest(value:unknown):string {
  return createHash("sha256").update(JSON.stringify(value,(_,v)=>v && typeof v==="object" && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v)).digest("hex");
}

// Only the disposable admin integration harness may supply a repository.
export async function rehearsal<T>(pool:Pool,work:(db:PoolClient)=>Promise<T>):Promise<T>{
  if(process.env.NODE_ENV!=="test" || !process.env.MUSIC_C10_STANDALONE_POSTGRES_CONTAINER_ID) throw Error("forbidden");
  const db=await pool.connect();
  try {
    await db.query("BEGIN");
    const {rows:[check]}=await db.query("SELECT current_database() AS name");
    if(!/^admin_workspace_[0-9a-f]{32}$/.test(check.name))throw Error("forbidden");
    const response=await work(db);
    await db.query("COMMIT");
    return response;
  }catch(error){await db.query("ROLLBACK");throw error;}finally{db.release();}
}
export async function snapshot(db:PoolClient,id:string,revision:number){
  const {rows:[r]}=await db.query(`SELECT e.payload,coalesce(c.document,'{"lists":[],"guides":[]}') AS content,
    jsonb_strip_nulls(jsonb_build_object('platform',i.platform,'handle',i.handle,'url',i.profile_url,'providerId',i.provider_id)) AS identity,
    (SELECT jsonb_agg(jsonb_build_object('field',s.field_path,'url',s.source_url) ORDER BY s.ordinal)
      FROM ops.seed_sources s WHERE s.draft_id=e.draft_id AND s.revision=e.revision) AS sources
    FROM ops.seed_editions e LEFT JOIN ops.seed_content c USING(client_id,draft_id,revision)
    LEFT JOIN ops.seed_identities i USING(client_id,draft_id,revision)
    WHERE e.draft_id=$1 AND e.revision=$2`,[id,revision]);
  if(!r)throw Error("stale_record");
  return {profile:{...r.payload,sources:r.sources},content:r.content,identity:r.identity};
}
export async function reviewRow(db:PoolClient,id:string):Promise<SeedRow>{
  const {rows:[d]}=await db.query(`SELECT d.*,p.publication_id,p.revision AS live,p.claimed_at,p.withdrawn_at,p.username AS live_name,
    p.account_id,account.revision AS domain_version,r.run_id,dates.first_published_at,dates.last_published_at
    FROM ops.seed_drafts d LEFT JOIN ops.seed_publications p ON p.draft_id=d.id
    LEFT JOIN public.creator_accounts account ON account.id=p.account_id
    LEFT JOIN ops.seed_receipts r ON (r.client_id,r.draft_id,r.revision)=(d.client_id,d.id,d.revision)
    LEFT JOIN LATERAL (
      SELECT min(occurred_at) AS first_published_at,max(occurred_at) AS last_published_at
      FROM ops.seed_review_events WHERE client_id=d.client_id AND draft_id=d.id AND event_type='published'
    ) dates ON p.draft_id IS NOT NULL WHERE d.id=$1`,[id]);
  if(!d)throw Error("stale_record");
  const full=await snapshot(db,id,d.revision);
  const published=!!d.live&&!d.withdrawn_at;
  const live=published && d.live!==d.revision ? await snapshot(db,id,d.live) : published ? full : undefined;
  return {draftId:id,revision:d.revision,status:d.status,digest:digest([id,d.revision,full,d.publication_id,d.withdrawn_at,d.domain_version]),source:full.identity.url,
    username:full.profile.username,updatedAt:d.updated_at.toISOString(),profile:full.profile,content:full.content,
    previous:live?{profile:live.profile,content:live.content,source:live.identity.url}:undefined,published,claimed:!!d.claimed_at,
    ownership:d.claimed_at?"claimed":d.live?"unclaimed":"unpublished",
    publicationStatus:published?"published":d.live?"withdrawn":"unpublished",publishedRevision:d.live,
    firstPublishedAt:d.first_published_at?.toISOString()??null,lastPublishedAt:d.last_published_at?.toISOString()??null,
    withdrawnAt:d.withdrawn_at?.toISOString()??null,accountId:d.account_id,runId:d.run_id,
    guestPath:published?"/seeding/preview/"+d.live_name:undefined};
}
export async function checkEdition(db:PoolClient,id:string,rev:number){
  const full=await snapshot(db,id,rev);
  const username=full.profile.username;
  if(!seedProfileSchema.safeParse(full.profile).success||!username||handleRuleViolations(username).length||
     !full.identity.handle||!validateContent(full.content).valid) throw Error("invalid_input");
  if(await matchSubject(db,full.identity,id)!=="new") throw Error("conflict");
  if((await db.query(`SELECT FROM public.creator_accounts account WHERE handle_key=$1
      AND NOT EXISTS(SELECT FROM ops.seed_publications WHERE draft_id=$2 AND account_id=account.id)
    UNION ALL SELECT FROM public.account_handle_holds WHERE handle_key=$1 AND held_until>clock_timestamp()
    UNION ALL SELECT FROM ops.seed_publications WHERE username=$1 AND draft_id<>$2`,[username,id])).rowCount)throw Error("conflict");
  return full;
}
export type ApprovedEdition = {draftId:string;clientId:string;revision:number;username:string};

export type SeedAccountPilot = {
  prepare(db:PoolClient,edition:ApprovedEdition):Promise<void>;
  lockPromotionAccount(db:PoolClient,edition:ApprovedEdition):Promise<void>;
  promote(db:PoolClient,edition:ApprovedEdition,full:Awaited<ReturnType<typeof checkEdition>>):Promise<SeedAccountResult>;
  withdraw(db:PoolClient,draftId:string):Promise<void>;
};

export async function publishApproved(db:PoolClient,edition:ApprovedEdition,pilot?:SeedAccountPilot){
  const {draftId,clientId,revision,username}=edition;
  // First promotion can update a private fixture account that has no publication yet.
  if(pilot)await pilot.lockPromotionAccount(db,edition);
  const mapped=!pilot && (await db.query(`
    SELECT FROM ops.seed_publications mapping JOIN public.creator_accounts account ON account.id=mapping.account_id
    WHERE mapping.draft_id=$1 FOR UPDATE OF account`,[draftId])).rowCount;
  await lockExplorersHandles(db,username);
  // A competing handle change may have committed a hold while we waited.
  const full=await checkEdition(db,draftId,revision);
  const {profile}=full;
  const accountType={personal:"Personal",creator:"Creator",business:"Business"}[profile.accountType as "personal"|"creator"|"business"];
  const values=[draftId,username,profile.name,accountType,profile.bio??null];
  const account:SeedAccountResult|undefined=pilot ? await pilot.promote(db,edition,full) : (mapped ? await db.query<{id:string;revision:string}>(`
    UPDATE public.creator_accounts account SET display_name=$3,account_type=$4,bio_plain=$5,
      revision=account.revision+1,updated_at=clock_timestamp()
    FROM ops.seed_publications mapping
    WHERE mapping.draft_id=$1 AND mapping.account_id=account.id AND account.handle_key=$2
      AND NOT mapping.canonical_materialized AND account.revision=mapping.published_account_version
      AND account.status='active' AND NOT account.public_profile
      AND NOT EXISTS(SELECT FROM public.account_memberships WHERE account_id=account.id)
      AND NOT EXISTS(SELECT FROM ops.creator_milestones WHERE account_id=account.id AND milestone='first_ownership')
    RETURNING account.id,account.revision`,values) : await db.query<{id:string;revision:string}>(`
    INSERT INTO public.creator_accounts(handle,display_name,account_type,bio_plain,onboarding_status,public_profile)
    VALUES($1,$2,$3,$4,'complete',false) RETURNING id,revision`,values.slice(1))).rows[0];
  if(!account)throw Error("conflict");
  const {rows:[publication]}=await db.query<{publication_id:string}>(`
    INSERT INTO ops.seed_publications(draft_id,client_id,revision,username,account_id,published_account_version,
      canonical_materialized,canonical_content_state)
    VALUES($1,$2,$3,$4,$5,$6,$7::jsonb IS NOT NULL,$7::jsonb)
    ON CONFLICT(draft_id) DO UPDATE SET revision=excluded.revision,publication_id=gen_random_uuid(),withdrawn_at=NULL,
      published_account_version=excluded.published_account_version,canonical_content_state=excluded.canonical_content_state
    WHERE seed_publications.claimed_at IS NULL AND seed_publications.username=excluded.username
      AND seed_publications.account_id=excluded.account_id
      AND seed_publications.canonical_materialized=excluded.canonical_materialized
    RETURNING publication_id`,[draftId,clientId,revision,username,account.id,account.revision,account.canonicalContentState??null]);
  if(!publication)throw Error("conflict");
  return {accountId:account.id,publicationId:publication.publication_id,revision};
}
export async function readSeedGuest(pool:Pool,username:string){
  return rehearsal(pool,async db=>{
    const {rows:[p]}=await db.query(
      "SELECT * FROM ops.seed_publications WHERE username=$1 AND withdrawn_at IS NULL FOR SHARE",[username]);
    if(!p)return null;
    const {profile,content,identity}=await snapshot(db,p.draft_id,p.revision);
    return {username,profile,content,source:identity.url,unclaimed:!p.claimed_at,path:"/"+username,
      accountId:p.account_id,publicationId:p.publication_id};
  });
}
// Fake Identity handover has no production route or membership writes.
export async function claimFixture(pool:Pool,id:string,revision:number,publicationId:string){
  return rehearsal(pool,async db=>{
    await db.query("SELECT FROM ops.seed_drafts WHERE id=$1 FOR UPDATE",[id]);
    const r=await db.query(`UPDATE ops.seed_publications SET claimed_at=clock_timestamp() WHERE draft_id=$1 AND revision=$2
      AND publication_id=$3 AND NOT canonical_materialized AND claimed_at IS NULL AND withdrawn_at IS NULL`,[id,revision,publicationId]);
    if(!r.rowCount)throw Error("stale_record");
    await db.query("UPDATE ops.seed_drafts SET status='frozen',updated_at=now() WHERE id=$1",[id]);
    await db.query("INSERT INTO ops.seed_audit(operation,outcome,draft_id,revision) VALUES('claim_fixture','success',$1,$2)",[id,revision]);
  });
}
