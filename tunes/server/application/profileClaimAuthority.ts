import { createHash } from "node:crypto";
import type { Pool } from "pg";
import type { ClaimPublication, ProfileClaimAuthority } from "./profileClaimFlow";

export function createProfileClaimAuthority(pool: Pick<Pool, "query">, pilotHandle: string): ProfileClaimAuthority {
  const projection = `SELECT publication_id AS "publicationId", account_id AS "accountId",
    revision, handle_key AS handle, display_name AS "displayName", NULL::text AS "photoUrl",
    instagram_handle AS "instagramHandle"
    FROM public.guest_seed_claim_targets WHERE handle_key=$1`;
  return {
    async findByHandle(handle) {
      if (handle !== pilotHandle) return null;
      const { rows } = await pool.query<ClaimPublication>(projection, [pilotHandle]);
      return rows[0] ?? null;
    },
    async findPublication(publicationId) {
      const { rows } = await pool.query<ClaimPublication>(projection + " AND publication_id=$2", [pilotHandle, publicationId]);
      return rows[0] ?? null;
    },
    async ownsProfile(userId) {
      const { rows } = await pool.query<{ owns: boolean }>(`
        SELECT EXISTS(SELECT FROM public.initial_account_bindings WHERE user_id=$1)
          OR EXISTS(SELECT FROM public.account_memberships WHERE user_id=$1) AS owns`, [userId]);
      return rows[0].owns;
    },
    async confirm(intentId, session) {
      const digest = createHash("sha256").update(intentId).digest();
      const { rows } = await pool.query<{ claimed: boolean }>(
        "SELECT public.confirm_seeded_profile_claim($1,$2,$3,$4) AS claimed",
        [digest, session.userId, session.sessionId, pilotHandle],
      );
      if (rows[0]?.claimed !== true) throw Error("Claim is unavailable");
    },
  };
}
