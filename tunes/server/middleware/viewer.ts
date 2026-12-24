import { fromNodeHeaders } from "#auth-runtime";
import type { Request } from "express";
import type { Pool } from "pg";
import type { Viewer } from "../../shared/phase1/identity";
import type { ExplorersAuth } from "../auth/betterAuth";
import { AuthorizationError } from "../application/authorization";
import type { CommandActor } from "../application/phase1/command";

export type ViewerActor = CommandActor & { viewer: Viewer };

export async function resolveViewer(db: Pick<Pool, "query">, userId: string, sessionId: string): Promise<ViewerActor> {
  const result = await db.query<{
    version: string; google: boolean; blocked: boolean; account_id: string | null;
    status: string | null; deactivated: boolean; owner: boolean; unbound_owner: boolean; claim: string | null;
  }>(`SELECT s.session_version::text AS version, u.blocked_at IS NOT NULL AS blocked,
      EXISTS (SELECT FROM public.auth_account p WHERE p.user_id=s.user_id AND p.provider_id='google') AS google,
      b.account_id, a.status, m.user_id IS NOT NULL AS owner,
      a.status='suspended' AND u.blocked_at IS NOT NULL AND EXISTS (
        SELECT FROM public.account_lifecycle_operations l WHERE l.account_id=a.id
          AND l.requested_by_user_id=s.user_id AND l.kind='deactivate' AND l.state='succeeded'
          AND l.expected_revision=a.revision-1
      ) AS deactivated,
      b.user_id IS NULL AND EXISTS (SELECT FROM public.account_memberships x WHERE x.user_id=s.user_id) AS unbound_owner,
      CASE WHEN b.user_id IS NULL THEN public.phase1_claim_state(s.user_id,s.id) END AS claim
    FROM public.auth_session s
    JOIN public.user_security_state u ON u.user_id=s.user_id AND u.session_version=s.session_version
    LEFT JOIN public.initial_account_bindings b ON b.user_id=s.user_id
    LEFT JOIN public.creator_accounts a ON a.id=b.account_id
    LEFT JOIN public.account_memberships m ON m.user_id=s.user_id AND m.account_id=b.account_id AND m.role='owner'
    WHERE s.id=$1 AND s.user_id=$2 AND s.expires_at>(clock_timestamp() AT TIME ZONE 'UTC')`, [sessionId,userId]);
  const row = result.rows[0];
  if (!row) throw new AuthorizationError(401, "UNAUTHENTICATED", "Session is unavailable");
  if (!row.google) throw new AuthorizationError(403, "FORBIDDEN", "Google identity is required");

  let state: Viewer["state"] = "restricted";
  if (row.owner && (row.status === "pending_deletion" || row.deactivated)) state = "recovery";
  else if (!row.blocked && row.owner && row.status === "active") state = "publisher";
  else if (!row.blocked && !row.account_id && !row.unbound_owner) {
    if (row.claim === "pending") state = "claim-pending";
    else if (row.claim === null) state = "viewer";
  }
  return { userId, sessionId, sessionVersion: Number(row.version),
    viewer: { loginId: userId, publisherId: row.owner ? row.account_id : null, state } };
}

export async function requireViewer(req: Request, auth: ExplorersAuth, db: Pick<Pool, "query">, allowedQuery?:string|{cursor?:string;limit?:string;after?:string;offset?:string;scope?:string;query?:string;source?:string;afterOrder?:string;tripRevision?:string;collectionRevision?:string}): Promise<ViewerActor> {
  const cookieName = (await auth.$context).authCookies.sessionToken.name;
  const cookies = req.headers.cookie?.split(";").filter(part => part.split("=",1)[0].trim() === cookieName);
  if (cookies?.length !== 1 || ["authorization", "x-account-id", "x-user-id"].some(name => req.headers[name] !== undefined))
    throw new AuthorizationError(401, "UNAUTHENTICATED", "A single session is required");
  const allowed:Record<string,string|undefined> = typeof allowedQuery==="string" ? {targetId:allowedQuery} : allowedQuery??{};
  if (Object.entries(req.query).some(([k,v])=>!Object.hasOwn(allowed,k) || !allowed[k] || allowed[k]!==v) || Object.keys(req.body ?? {}).length)
    throw new AuthorizationError(422, "INVALID_INPUT", "Identity parameters are not accepted");
  const session = await auth.api.getSession({headers: fromNodeHeaders(req.headers)});
  if (!session?.user?.id || !session.session?.id)
    throw new AuthorizationError(401, "UNAUTHENTICATED", "Sign in is required");
  return resolveViewer(db, session.user.id, session.session.id);
}
