import type {Pool} from "pg";
import {rehearsal,type SeedAccountPilot} from "../../application/seedPublication";
import {publishCanonicalSeedContent} from "./canonicalSeedContent";

const accountTypes:Record<string,string>={personal:"Personal",creator:"Creator",business:"Business"};

export async function canonicalSeedPilot(pool:Pool):Promise<SeedAccountPilot>{
  await rehearsal(pool,async db=>{
    await db.query(`
      CREATE TABLE IF NOT EXISTS ops.fixture_seed_accounts(
        draft_id uuid PRIMARY KEY REFERENCES ops.seed_drafts(id),
        account_id uuid NOT NULL UNIQUE REFERENCES public.creator_accounts(id),
        collection_ids uuid[] NOT NULL DEFAULT '{}',
        recommendation_ids uuid[] NOT NULL DEFAULT '{}'
      );
      REVOKE ALL ON ops.fixture_seed_accounts FROM PUBLIC;
    `);
  });
  return {
    async prepare(db,{draftId}){
      // The founder review holds the seed allocation lock and exact draft.
      await db.query(`
        WITH private_account AS (
          INSERT INTO public.creator_accounts(public_profile)
          SELECT false WHERE NOT EXISTS(SELECT FROM ops.fixture_seed_accounts WHERE draft_id=$1)
          RETURNING id
        )
        INSERT INTO ops.fixture_seed_accounts(draft_id,account_id) SELECT $1,id FROM private_account
      `,[draftId]);
    },
    async lockPromotionAccount(db,{draftId}){
      const account=await db.query(`
        SELECT FROM ops.fixture_seed_accounts f JOIN public.creator_accounts a ON a.id=f.account_id
        WHERE f.draft_id=$1 FOR UPDATE OF a
      `,[draftId]);
      if(!account.rowCount)throw Error("conflict");
    },
    async promote(db,{draftId,username},{profile,identity,content}){
      const {rows:[account]}=await db.query<{id:string;revision:string}>(`
        UPDATE public.creator_accounts a SET handle=$2,display_name=$3,account_type=$4,bio_plain=$5,
          onboarding_status='complete',public_profile=true,revision=a.revision+1,updated_at=clock_timestamp()
        FROM ops.fixture_seed_accounts f LEFT JOIN ops.seed_publications p ON p.draft_id=f.draft_id
        WHERE f.draft_id=$1 AND a.id=f.account_id AND a.status='active'
          AND NOT EXISTS(SELECT FROM public.account_memberships WHERE account_id=a.id)
          AND NOT EXISTS(SELECT FROM ops.creator_milestones WHERE account_id=a.id AND milestone='first_ownership')
          AND NOT EXISTS(SELECT FROM ops.profile_provenance WHERE account_id=a.id)
          AND ((p.draft_id IS NULL AND a.revision=1 AND a.handle IS NULL AND NOT a.public_profile)
            OR (p.account_id=f.account_id AND p.claimed_at IS NULL AND a.handle_key=$2
              AND a.revision=p.published_account_version AND a.public_profile=(p.withdrawn_at IS NULL)))
        RETURNING a.id,a.revision
      `,[draftId,username,profile.name,accountTypes[profile.accountType],profile.bio??null]);
      if(!account)throw Error("conflict");
      await db.query(`
        INSERT INTO public.account_presentation(account_id,social_links) VALUES($1,$2::jsonb)
        ON CONFLICT(account_id) DO UPDATE SET social_links=excluded.social_links
      `,[account.id,JSON.stringify([{platform:identity.platform,url:identity.url,visible:true}])]);
      await publishCanonicalSeedContent(db,account.id,content);
      if(!(await db.query("SELECT FROM public.guest_creator_accounts WHERE id=$1",[account.id])).rowCount){
        throw Error("conflict");
      }
      return account;
    },
    async withdraw(db,draftId){
      const result=await db.query(`
        WITH withdrawn AS (
          UPDATE public.creator_accounts a SET public_profile=false,
            revision=a.revision+1,updated_at=clock_timestamp()
          FROM ops.fixture_seed_accounts f JOIN ops.seed_publications p USING(draft_id,account_id)
          WHERE f.draft_id=$1 AND a.id=f.account_id AND a.handle_key=p.username
            AND a.revision=p.published_account_version AND a.public_profile
            AND p.claimed_at IS NULL AND p.withdrawn_at IS NULL
            AND NOT EXISTS(SELECT FROM public.account_memberships WHERE account_id=a.id)
            AND NOT EXISTS(SELECT FROM ops.creator_milestones WHERE account_id=a.id AND milestone='first_ownership')
            AND NOT EXISTS(SELECT FROM ops.profile_provenance WHERE account_id=a.id)
          RETURNING a.revision
        )
        UPDATE ops.seed_publications p SET published_account_version=withdrawn.revision
        FROM withdrawn WHERE p.draft_id=$1
      `,[draftId]);
      if(!result.rowCount)throw Error("conflict");
    },
  };
}
