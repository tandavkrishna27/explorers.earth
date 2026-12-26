import { createHash } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { lockInitialAccountUser } from "../auth/initialAccount";
import type { ProfileClaimIdentity } from "../auth/claimOAuth";
import type { InstagramLoginIdentity } from "../auth/instagramLoginProvider";

type VerifiedTarget = { publicationId: string; accountId: string; revision: string };
type SessionBinding = { userId: string; sessionId: string };
type IntentRow = {
  publication_id: string;
  account_id: string;
  publication_revision: string;
  user_id: string | null;
  session_id: string | null;
};

function digest(intentId: string) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(intentId)) throw Error("Claim intent is invalid");
  return createHash("sha256").update(intentId).digest();
}

const activeIntent = "closed_at IS NULL AND expires_at>clock_timestamp()";
const ownedIntent = `intent_digest=$1 AND user_id=$2 AND session_id=$3 AND ${activeIntent}
  AND EXISTS (SELECT 1 FROM auth_session s LEFT JOIN user_security_state u ON u.user_id=s.user_id
    WHERE s.id=$3 AND s.user_id=$2 AND s.expires_at>(clock_timestamp() AT TIME ZONE 'UTC')
      AND u.blocked_at IS NULL AND coalesce(u.session_version,1)=s.session_version
      AND EXISTS (SELECT 1 FROM auth_account a WHERE a.user_id=s.user_id AND a.provider_id='google'))`;

export function createProfileClaimIntents(pool: Pick<Pool, "query" | "connect">) {
  const identity: ProfileClaimIdentity = {
    async canStart(intentId) {
      const result = await pool.query(`
        SELECT 1 FROM profile_claim_intents WHERE intent_digest=$1 AND user_id IS NULL AND ${activeIntent}
      `, [digest(intentId)]);
      return result.rowCount === 1;
    },
    async bindGoogleSession({ intentId, userId, sessionId }) {
      const tx = await pool.connect();
      try {
        await tx.query("BEGIN");
        await lockInitialAccountUser(tx, userId);
        const { rows: [security] } = await tx.query<{ blocked_at: Date | null }>(`
          SELECT blocked_at FROM user_security_state WHERE user_id=$1 FOR SHARE`, [userId]);
        if (security?.blocked_at) throw Error("Claim session is unavailable");
        const verified = await tx.query(`
          SELECT s.id FROM auth_session s LEFT JOIN user_security_state u ON u.user_id=s.user_id
          WHERE s.id=$1 AND s.user_id=$2 AND s.expires_at>(clock_timestamp() AT TIME ZONE 'UTC')
            AND coalesce(u.session_version,1)=s.session_version AND u.blocked_at IS NULL
            AND EXISTS (SELECT 1 FROM auth_account p WHERE p.user_id=s.user_id AND p.provider_id='google')
          FOR SHARE OF s`, [sessionId, userId]);
        if (!verified.rowCount) throw Error("Claim session is unavailable");
        const bound = await tx.query(`
          UPDATE profile_claim_intents SET user_id=$2,session_id=$3
          WHERE intent_digest=$1 AND user_id IS NULL AND ${activeIntent}
        `, [digest(intentId), userId, sessionId]);
        if (!bound.rowCount) throw Error("Claim intent is unavailable");
        await tx.query(`
          UPDATE profile_claim_intents SET closed_at=clock_timestamp()
          WHERE user_id=$2 AND intent_digest<>$1 AND ${activeIntent}
        `, [digest(intentId), userId]);
        await tx.query("COMMIT");
      } catch (error) {
        await tx.query("ROLLBACK").catch(() => undefined);
        throw error;
      } finally {
        tx.release();
      }
    },
    async hasPendingClaim(tx, userId) {
      const result = await tx.query(`
        SELECT 1 FROM profile_claim_intents i JOIN auth_session s ON s.id=i.session_id AND s.user_id=i.user_id
        LEFT JOIN user_security_state u ON u.user_id=i.user_id
        WHERE i.user_id=$1 AND i.closed_at IS NULL AND i.expires_at>clock_timestamp()
          AND s.expires_at>(clock_timestamp() AT TIME ZONE 'UTC')
          AND u.blocked_at IS NULL AND coalesce(u.session_version,1)=s.session_version LIMIT 1
      `, [userId]);
      return result.rowCount === 1;
    },
  };

  return {
    ...identity,
    /** Call only after locating the eligible canonical publication and applying the rollout policy. */
    async begin(intentId: string, target: VerifiedTarget, session: SessionBinding | null) {
      const key = digest(intentId);
      await pool.query(`DELETE FROM profile_claim_intents WHERE intent_digest IN (
        SELECT intent_digest FROM profile_claim_intents WHERE expires_at<=clock_timestamp()
        ORDER BY expires_at LIMIT 100 FOR UPDATE SKIP LOCKED
      )`);
      await pool.query(`WITH issued AS (SELECT clock_timestamp() AS at)
        INSERT INTO profile_claim_intents(intent_digest,publication_id,account_id,publication_revision,created_at,expires_at)
        SELECT $1,$2,$3,$4,at,at+interval '5 minutes' FROM issued`,
      [key, target.publicationId, target.accountId, target.revision]);
      if (session) {
        try {
          await identity.bindGoogleSession({ intentId, ...session });
        } catch (error) {
          await pool.query("DELETE FROM profile_claim_intents WHERE intent_digest=$1 AND user_id IS NULL", [key]);
          throw error;
        }
      }
    },
    async read(intentId: string, session: SessionBinding | null, tx?: PoolClient): Promise<VerifiedTarget | null> {
      const { rows: [row] } = await (tx ?? pool).query<IntentRow>(`
        SELECT publication_id,account_id,publication_revision::text,user_id,session_id
        FROM profile_claim_intents WHERE intent_digest=$1 AND ${activeIntent}`, [digest(intentId)]);
      if (!row || (row.user_id !== null && (row.user_id !== session?.userId || row.session_id !== session.sessionId))) return null;
      return { publicationId: row.publication_id, accountId: row.account_id, revision: row.publication_revision };
    },
    async startInstagram(intentId: string, session: SessionBinding, state: string) {
      const result = await pool.query(`
        UPDATE profile_claim_intents
        SET instagram_state_digest=$4,instagram_consumed_at=NULL,instagram_account_id=NULL,instagram_handle=NULL
        WHERE ${ownedIntent}`, [digest(intentId), session.userId, session.sessionId, digest(state)]);
      if (!result.rowCount) throw Error("Claim session is unavailable");
    },
    async consumeInstagram(intentId: string, session: SessionBinding, state: string) {
      const result = await pool.query(`
        UPDATE profile_claim_intents SET instagram_consumed_at=clock_timestamp()
        WHERE ${ownedIntent} AND instagram_state_digest=$4 AND instagram_consumed_at IS NULL
      `, [digest(intentId), session.userId, session.sessionId, digest(state)]);
      if (!result.rowCount) throw Error("Claim verification is unavailable");
    },
    async verifyInstagram(intentId: string, session: SessionBinding, state: string, verified: InstagramLoginIdentity) {
      const result = await pool.query(`
        UPDATE profile_claim_intents SET instagram_account_id=$5,instagram_handle=$6
        WHERE ${ownedIntent} AND instagram_state_digest=$4 AND instagram_consumed_at IS NOT NULL
          AND instagram_account_id IS NULL
      `, [digest(intentId), session.userId, session.sessionId, digest(state), verified.providerAccountId, verified.username]);
      if (!result.rowCount) throw Error("Claim verification is unavailable");
    },
    async readInstagram(intentId: string, session: SessionBinding, tx?: PoolClient): Promise<InstagramLoginIdentity | null> {
      const { rows: [row] } = await (tx ?? pool).query<{ instagram_account_id: string; instagram_handle: string }>(`
        SELECT instagram_account_id,instagram_handle FROM profile_claim_intents
        WHERE ${ownedIntent} AND instagram_account_id IS NOT NULL
      `, [digest(intentId), session.userId, session.sessionId]);
      return row ? { providerAccountId: row.instagram_account_id, username: row.instagram_handle } : null;
    },
    async close(tx: PoolClient, intentId: string, session: SessionBinding) {
      const result = await tx.query(`
        UPDATE profile_claim_intents SET closed_at=clock_timestamp()
        WHERE intent_digest=$1 AND user_id=$2 AND session_id=$3 AND ${activeIntent}
      `, [digest(intentId), session.userId, session.sessionId]);
      if (!result.rowCount) throw Error("Claim intent is unavailable");
    },
  };
}
