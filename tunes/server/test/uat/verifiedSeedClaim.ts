import type { Pool } from "pg";
import { bindFirstClaimedProfile } from "../../application/initialClaimBinding";
import { normalizeInstagramHandle } from "../../application/instagramHandle";
import { rehearsal } from "../../application/seedPublication";
import { lockInitialAccountUser } from "../../auth/initialAccount";
import type { InstagramLoginIdentity } from "../../auth/instagramLoginProvider";

type ClaimSession = { userId: string; sessionId: string; sessionVersion: number };
type ReceiptRow = { account_id: string; user_id: string; provider_id: string };

/** Only the disposable harness can create this receipt store or invoke this claim. */
export async function verifiedSeedClaimPilot(pool: Pool) {
  await rehearsal(pool, async tx => {
    await tx.query(`
      CREATE TABLE ops.fixture_verified_seed_claims (
        publication_id uuid PRIMARY KEY,
        account_id uuid NOT NULL UNIQUE REFERENCES public.creator_accounts(id),
        user_id text NOT NULL UNIQUE REFERENCES public.auth_user(id),
        provider_id text NOT NULL UNIQUE,
        verified_handle text NOT NULL,
        occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
      );
      REVOKE ALL ON ops.fixture_verified_seed_claims FROM PUBLIC;
    `);
  });

  return (session: ClaimSession, publicationId: string, verified: InstagramLoginIdentity) =>
    rehearsal(pool, async tx => {
      const handle = normalizeInstagramHandle(verified.username);
      if (!handle || !/^[1-9]\d{0,30}$/.test(verified.providerAccountId)) throw Error("invalid_identity");
      await lockInitialAccountUser(tx, session.userId);
      // Match the seed writer's global/draft/account lock order after the user lock.
      await tx.query("SELECT pg_advisory_xact_lock(81282,1)");
      const { rows: [draft] } = await tx.query<{ draft_id: string }>(`
        SELECT d.id AS draft_id FROM ops.seed_drafts d
        JOIN ops.seed_publications p ON p.draft_id=d.id
        WHERE p.publication_id=$1 FOR UPDATE OF d`, [publicationId]);
      if (!draft) throw Error("stale_record");
      const { rows: [receipt] } = await tx.query<ReceiptRow>(`
        SELECT account_id,user_id,provider_id FROM ops.fixture_verified_seed_claims WHERE publication_id=$1`, [publicationId]);
      if (receipt) {
        if (receipt.user_id !== session.userId || receipt.provider_id !== verified.providerAccountId) throw Error("stale_record");
        const security = await tx.query(`
          SELECT 1 FROM public.user_security_state
          WHERE user_id=$1 AND session_version=$2 AND blocked_at IS NULL FOR SHARE`, [session.userId, session.sessionVersion]);
        if (!security.rowCount) throw Error("stale_record");
        const live = await tx.query(`
          SELECT s.id FROM public.auth_session s
          WHERE s.id=$1 AND s.user_id=$2 AND s.session_version=$3 AND s.expires_at>(clock_timestamp() AT TIME ZONE 'UTC')
            AND EXISTS (SELECT FROM public.auth_account p WHERE p.user_id=s.user_id AND p.provider_id='google')
            AND EXISTS (SELECT FROM public.account_memberships m
              WHERE m.account_id=$4 AND m.user_id=s.user_id AND m.role='owner')
            AND EXISTS (SELECT FROM public.initial_account_bindings b WHERE b.account_id=$4 AND b.user_id=s.user_id)
          FOR SHARE OF s`, [session.sessionId, session.userId, session.sessionVersion, receipt.account_id]);
        if (!live.rowCount) throw Error("stale_record");
        return { accountId: receipt.account_id };
      }

      const { rows: [publication] } = await tx.query<{ account_id: string; revision: string; handle: string }>(`
        SELECT p.account_id,p.published_account_version::text AS revision,i.handle
        FROM ops.seed_publications p JOIN ops.seed_identities i USING (draft_id,client_id,revision)
        WHERE p.publication_id=$1 AND p.claimed_at IS NULL AND p.withdrawn_at IS NULL
          AND i.platform='instagram'
        FOR UPDATE OF p`, [publicationId]);
      if (!publication) throw Error("stale_record");
      if (handle !== publication.handle) throw Error("identity_mismatch");
      await tx.query("SELECT 1 FROM public.creator_accounts WHERE id=$1 FOR UPDATE", [publication.account_id]);
      const { rows: matches } = await tx.query(`
        SELECT p.publication_id FROM ops.seed_publications p
        JOIN ops.seed_identities i USING (draft_id,client_id,revision)
        JOIN public.guest_creator_accounts a ON a.id=p.account_id
        WHERE i.platform='instagram' AND i.handle=$1 AND p.claimed_at IS NULL AND p.withdrawn_at IS NULL
        LIMIT 2`, [handle]);
      if (matches.length !== 1) throw Error("stale_record");
      if ((await tx.query(`
        SELECT 1 FROM ops.creator_milestones WHERE account_id=$1 AND milestone='first_ownership'
        UNION ALL SELECT 1 FROM ops.profile_provenance WHERE account_id=$1 AND event_type='claim_completed'
        LIMIT 1`, [publication.account_id])).rowCount) throw Error("stale_record");
      if ((await tx.query("SELECT FROM ops.fixture_verified_seed_claims WHERE provider_id=$1", [verified.providerAccountId])).rowCount) {
        throw Error("identity_already_claimed");
      }
      const binding = await bindFirstClaimedProfile(tx, session, { accountId: publication.account_id, revision: publication.revision });
      await tx.query(`
        INSERT INTO ops.fixture_verified_seed_claims(publication_id,account_id,user_id,provider_id,verified_handle)
        VALUES ($1,$2,$3,$4,$5)`, [publicationId, binding.accountId, session.userId, verified.providerAccountId, handle]);
      await tx.query("UPDATE ops.seed_publications SET claimed_at=clock_timestamp() WHERE publication_id=$1", [publicationId]);
      await tx.query("UPDATE ops.seed_drafts SET status='frozen',updated_at=now() WHERE id=$1", [draft.draft_id]);
      await tx.query("INSERT INTO ops.seed_audit(operation,outcome,draft_id) VALUES ('verified_claim_fixture','success',$1)", [draft.draft_id]);
      return binding;
    });
}
