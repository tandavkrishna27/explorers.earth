import type { PoolClient } from "pg";
import { APIError, addOAuthServerContext, deleteSessionCookie, getOAuthState } from "#auth-runtime";
import { claimContinuationPath, claimIntentCookie, resolveClaimOAuthStart, verifyClaimOAuthContinuation } from "./claimContinuation";
import { recoveryCookieOptions, recoveryIntentCookie, recoveryProofCookie, recoveryProofCookieOptions, type OAuthHookContext } from "./recoveryCallback";
import type { ExplorersAuthConfig } from "./betterAuth";

export interface ProfileClaimIdentity {
  canStart(intentId: string): Promise<boolean>;
  bindGoogleSession(input: { intentId: string; userId: string; sessionId: string }): Promise<void>;
  /** Runs under the same per-user lock as default account provisioning. */
  hasPendingClaim(tx: PoolClient, userId: string): Promise<boolean>;
}

export function createClaimOAuthHooks(config: ExplorersAuthConfig, claims?: ProfileClaimIdentity) {
  const cookie = claimIntentCookie(config);
  const before = async (ctx: OAuthHookContext): Promise<boolean> => {
    const result = resolveClaimOAuthStart(ctx.body, ctx.getCookie(cookie.name), config);
    if (result.kind === "ordinary") return false;
    if (result.kind === "invalid" || !claims || !(await claims.canStart(result.serverContext.explorersClaimIntent))) {
      throw new APIError("FORBIDDEN", { message: "Claim intent is unavailable" });
    }
    await addOAuthServerContext(result.serverContext);
    return true;
  };
  const after = async (ctx: OAuthHookContext): Promise<boolean> => {
    if (ctx.path !== "/callback/:id" || ctx.params?.id !== "google") return false;
    const stateIntent = (await getOAuthState())?.serverContext?.explorersClaimIntent;
    if (typeof stateIntent !== "string") return false;

    const pending = ctx.context.newSession;
    const intentId = verifyClaimOAuthContinuation(ctx.getCookie(cookie.name), stateIntent, config.secret);
    // A marked claim takes precedence over a stale recovery cookie.
    ctx.setCookie(recoveryIntentCookie, "", { ...recoveryCookieOptions(config), maxAge: 0 });
    ctx.setCookie(recoveryProofCookie, "", { ...recoveryProofCookieOptions(config), maxAge: 0 });
    if (pending && claims && intentId) {
      try {
        await claims.bindGoogleSession({ intentId, userId: pending.user.id, sessionId: pending.session.id });
        return true;
      } catch {
        // Any failed bind must leave no new ordinary session capable of provisioning.
      }
    }
    ctx.setCookie(cookie.name, "", { ...cookie.options, maxAge: 0 });
    if (pending) {
      deleteSessionCookie(ctx, true);
      ctx.context.setNewSession(null);
      await ctx.context.internalAdapter.deleteSession(pending.session.token);
    }
    throw ctx.redirect(`${config.baseURL}${claimContinuationPath}?error=claim_unavailable`);
  };
  return { before, after };
}
