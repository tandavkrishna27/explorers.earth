import type { PoolClient } from "pg";
import { lockInitialAccountUser } from "../auth/initialAccount";

export class InitialClaimBindingError extends Error {
  constructor(readonly code: "already_has_profile" | "profile_unavailable" | "session_unavailable") {
    super(code);
    this.name = "InitialClaimBindingError";
  }
}

type ClaimSession = { userId: string; sessionId: string; sessionVersion: number };
type VerifiedClaimTarget = { accountId: string; revision: string };

/**
 * Bind a target already matched with a verified provider identity and confirmed
 * by the caller to be a never-owned seed publication.
 * The caller owns the transaction and must commit the claim receipt and freeze
 * agent writes in the same transaction. Never expose this as an account-ID API.
 */
export async function bindFirstClaimedProfile(
  tx: Pick<PoolClient, "query">,
  { userId, sessionId, sessionVersion }: ClaimSession,
  { accountId, revision }: VerifiedClaimTarget,
): Promise<{ accountId: string }> {
  await lockInitialAccountUser(tx, userId);
  const targetLock = await tx.query("SELECT id FROM creator_accounts WHERE id=$1 FOR UPDATE", [accountId]);
  if (!targetLock.rowCount) throw new InitialClaimBindingError("profile_unavailable");

  await tx.query(`
    INSERT INTO user_security_state(user_id)
    SELECT user_id FROM auth_session WHERE id=$1 AND user_id=$2
    ON CONFLICT (user_id) DO NOTHING`, [sessionId, userId]);
  // Lifecycle writes security state before revoking sessions. Keep that order.
  const security = await tx.query(`
    SELECT user_id FROM user_security_state
    WHERE user_id=$1 AND session_version=$2 AND blocked_at IS NULL FOR SHARE`, [userId, sessionVersion]);
  if (!security.rowCount) throw new InitialClaimBindingError("session_unavailable");
  const authority = await tx.query(`
    SELECT s.id FROM auth_session s WHERE s.id=$1 AND s.user_id=$2 AND s.session_version=$3
      AND s.expires_at>(clock_timestamp() AT TIME ZONE 'UTC')
      AND EXISTS (SELECT 1 FROM auth_account p WHERE p.user_id=s.user_id AND p.provider_id='google')
    FOR SHARE OF s`, [sessionId, userId, sessionVersion]);
  if (!authority.rowCount) throw new InitialClaimBindingError("session_unavailable");

  const membership = await tx.query(`
    SELECT 1 FROM initial_account_bindings WHERE user_id=$1
    UNION ALL SELECT 1 FROM account_memberships WHERE user_id=$1 LIMIT 1`, [userId]);
  if (membership.rowCount) throw new InitialClaimBindingError("already_has_profile");

  const eligible = await tx.query(`
    SELECT 1 FROM guest_creator_accounts g
    WHERE g.id=$1 AND g.revision=$2
      AND NOT EXISTS (SELECT 1 FROM account_memberships m WHERE m.account_id=g.id)
      AND NOT EXISTS (SELECT 1 FROM initial_account_bindings b WHERE b.account_id=g.id)`, [accountId, revision]);
  if (!eligible.rowCount) throw new InitialClaimBindingError("profile_unavailable");

  await tx.query("INSERT INTO account_memberships(account_id,user_id) VALUES ($1,$2)", [accountId, userId]);
  await tx.query("INSERT INTO initial_account_bindings(account_id,user_id) VALUES ($1,$2)", [accountId, userId]);
  return { accountId };
}
