import type {PoolClient} from "pg";
import {lockContentCategories} from "../db/explorers-content-lock";
import {insertCanonicalSeedContent,parseCanonicalSeedContent} from "./canonicalSeedContent";
import {digest,snapshot,type SeedAccountPilot} from "./seedPublication";

const accountTypes: Record<string,string> = {personal:"Personal",creator:"Creator",business:"Business"};
const categories = ["guides","places"] as const;

type ContentState = {category:string;revision:string|null;visibility:boolean|null};
type PublishedAccount = {id:string;revision:string};
type Mapping = {
  account_id: string;
  revision: number;
  canonical_content_state: ContentState[];
};

async function currentContentState(db:PoolClient,accountId:string) {
  const {rows}=await db.query<ContentState>(`
    SELECT k.category,c.revision::text,s.is_public AS visibility
    FROM unnest($2::text[]) AS k(category)
    LEFT JOIN public.account_category_content_state c ON c.account_id=$1 AND c.category=k.category
    LEFT JOIN public.account_category_settings s ON s.account_id=$1 AND s.category=k.category
    ORDER BY k.category`,[accountId,categories]);
  return rows;
}

const unownedAccount = `
  AND NOT EXISTS(SELECT FROM public.account_memberships m WHERE m.account_id=a.id)
  AND NOT EXISTS(SELECT FROM public.initial_account_bindings b WHERE b.account_id=a.id)
  AND NOT EXISTS(SELECT FROM ops.creator_milestones m WHERE m.account_id=a.id AND m.milestone='first_ownership')
  AND NOT EXISTS(SELECT FROM ops.account_history h
    WHERE h.account_scope_ref=sha256(convert_to('account:'||a.id::text,'UTF8'))
      AND h.event_type IN ('member_removed','ownership_changed','claim_completed','member_added'))
  AND NOT EXISTS(SELECT FROM ops.profile_provenance v WHERE v.account_id=a.id)
`;

async function assertUnchangedContent(db:PoolClient,mapping:Mapping) {
  await lockContentCategories(db,mapping.account_id,categories);
  if(digest(await currentContentState(db,mapping.account_id))!==digest(mapping.canonical_content_state)) {
    throw Error("conflict");
  }
}

/**
 * Unmounted writer for a private seed review command that has already authenticated
 * the founder and checked the exact approval receipt with the seed allocation and
 * draft locked in this transaction. Invoke through publishApproved, and write withdrawal evidence
 * and update withdrawn_at in the caller's transaction. No credentials originate here.
 */
export const canonicalSeedMaterializer:SeedAccountPilot={
  async prepare(db,{draftId,revision}) {
    const {content}=await snapshot(db,draftId,revision);
    parseCanonicalSeedContent(content);
  },
  async lockPromotionAccount(db,{draftId,clientId,revision}) {
    const draft=await db.query(`
      SELECT FROM ops.seed_drafts d
      WHERE d.id=$1 AND d.client_id=$2 AND d.revision=$3 AND d.status='approved'
        AND EXISTS (SELECT FROM ops.seed_review_events e
          WHERE (e.draft_id,e.client_id,e.revision)=(d.id,d.client_id,d.revision)
            AND e.event_type='approved')
      FOR UPDATE OF d`,[draftId,clientId,revision]);
    if(!draft.rowCount)throw Error("conflict");
    // Self-serve renames and claims lock the account before competing for its handle.
    await db.query(`
      SELECT FROM ops.seed_publications p JOIN public.creator_accounts a ON a.id=p.account_id
      WHERE p.draft_id=$1 FOR UPDATE OF p,a`,[draftId]);
  },
  async promote(db,{draftId,username},{profile,identity,content}) {
    if(profile.username!==username)throw Error("conflict");
    const parsed=parseCanonicalSeedContent(content);
    const {rows:[prior]}=await db.query<Mapping & {canonical_materialized:boolean}>(`
      SELECT account_id,revision,canonical_materialized,canonical_content_state
      FROM ops.seed_publications WHERE draft_id=$1 FOR UPDATE`,[draftId]);
    const social=JSON.stringify([{platform:identity.platform,url:identity.url,visible:true}]);
    let account:PublishedAccount;
    if(prior){
      if(!prior.canonical_materialized)throw Error("conflict");
      const previous=await snapshot(db,draftId,prior.revision);
      // Keep guest URLs and internal Guide references stable. Changes to the
      // content graph need stable seed-key mappings and in-place updates.
      if(digest(previous.content)!==digest(content)||digest(previous.identity)!==digest(identity))throw Error("conflict");
      await assertUnchangedContent(db,prior);
      const {rows:[updated]}=await db.query<PublishedAccount>(`
        UPDATE public.creator_accounts a SET display_name=$3,account_type=$4,bio_plain=$5,
          public_profile=true,revision=a.revision+1,updated_at=clock_timestamp()
        FROM ops.seed_publications p WHERE p.draft_id=$1 AND p.account_id=a.id
          AND p.canonical_materialized AND p.claimed_at IS NULL AND p.username=$2
          AND a.handle_key=$2 AND a.revision=p.published_account_version AND a.status='active'
          AND a.onboarding_status='complete' AND a.public_profile=(p.withdrawn_at IS NULL)
          AND EXISTS(SELECT FROM public.account_presentation t WHERE t.account_id=a.id AND t.social_links=$6::jsonb)
          ${unownedAccount}
        RETURNING a.id,a.revision`,[draftId,username,profile.name,accountTypes[profile.accountType],profile.bio??null,social]);
      if(!updated)throw Error("conflict");
      account=updated;
    }else{
      const {rows:[created]}=await db.query<PublishedAccount>(`
        INSERT INTO public.creator_accounts(handle,display_name,account_type,bio_plain,onboarding_status,public_profile)
        VALUES($1,$2,$3,$4,'complete',true) RETURNING id,revision`,
        [username,profile.name,accountTypes[profile.accountType],profile.bio??null]);
      account=created;
      await db.query("INSERT INTO public.account_presentation(account_id,social_links) VALUES($1,$2::jsonb)",
        [account.id,social]);
      if(parsed.lists.length||parsed.guides.length){
        await lockContentCategories(db,account.id,categories);
        await insertCanonicalSeedContent(db,account.id,parsed);
      }
    }
    if(!(await db.query("SELECT FROM public.guest_creator_accounts WHERE id=$1",[account.id])).rowCount)throw Error("conflict");
    return {...account,canonicalContentState:JSON.stringify(await currentContentState(db,account.id))};
  },
  async withdraw(db,draftId) {
    const result=await db.query(`
      WITH hidden AS (
        UPDATE public.creator_accounts a SET public_profile=false,
          revision=a.revision+1,updated_at=clock_timestamp()
        FROM ops.seed_publications p WHERE p.draft_id=$1 AND p.account_id=a.id
          AND p.canonical_materialized AND p.claimed_at IS NULL AND p.withdrawn_at IS NULL
          AND a.handle_key=p.username AND a.revision=p.published_account_version AND a.public_profile
          ${unownedAccount}
        RETURNING a.revision
      )
      UPDATE ops.seed_publications p SET published_account_version=hidden.revision
      FROM hidden WHERE p.draft_id=$1`,[draftId]);
    if(!result.rowCount)throw Error("conflict");
  },
};
