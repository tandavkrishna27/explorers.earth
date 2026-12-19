import { randomBytes } from "node:crypto";
import type { InspectionPurpose, InspectionScope } from "../../../shared/admin/records";
import type { AdminContext } from "../context";
import { AdminError } from "../endpoints";
import { inspectionDeadline } from "./inputs";

type Entry = { scope: InspectionScope; principal: string; expires: number };

function principal(ctx: AdminContext) {
  return JSON.stringify([ctx.environment,ctx.sessionId,ctx.sessionGeneration,ctx.grantId,ctx.grantVersion,ctx.verifiedAt]);
}

// Single-instance deployment only. No scope survives a restart, a changed
// verification time or generation. Keep the server copy out of the DTO.
export class InspectionStore {
  private readonly entries = new Map<string, Entry>();

  open(ctx: AdminContext, accountId: string, purpose: InspectionPurpose, until: number): InspectionScope {
    this.clear(ctx);
    const expires = Math.min(inspectionDeadline(ctx), until);
    if (!(ctx.now.getTime() < expires)) throw new AdminError(403,"inspection_expired");
    if (this.entries.size >= 256) throw new AdminError(503,"scope_capacity");
    const id = randomBytes(32).toString("base64url");
    const scope = {id,accountId,purpose,expiresAt:new Date(expires).toISOString()};
    this.entries.set(ctx.sessionId, {scope,principal:principal(ctx),expires});
    return {...scope};
  }

  require(ctx: AdminContext, id: string, accountId?: string): InspectionScope {
    const entry = this.entries.get(ctx.sessionId);
    if (!entry || entry.principal !== principal(ctx) || entry.scope.id !== id
      || ctx.now.getTime() >= entry.expires || ctx.signal.aborted
      || (accountId && entry.scope.accountId !== accountId)) {
      throw new AdminError(403,"inspection_required");
    }
    return {...entry.scope};
  }

  constrain(ctx: AdminContext, id: string, until: number): InspectionScope {
    this.require(ctx,id);
    const entry = this.entries.get(ctx.sessionId)!;
    entry.expires = Math.min(entry.expires,until);
    if (!(entry.expires>ctx.now.getTime())) throw new AdminError(403,"inspection_expired");
    entry.scope.expiresAt = new Date(entry.expires).toISOString();
    return {...entry.scope};
  }

  leave(ctx: AdminContext, accountId?: string) {
    if (this.entries.get(ctx.sessionId)?.scope.accountId !== accountId) this.clear(ctx);
  }

  forget(ctx: AdminContext, id: string) {
    if (this.entries.get(ctx.sessionId)?.scope.id === id) this.clear(ctx);
  }

  clear(ctx: AdminContext) {
    for (const [session, entry] of this.entries) {
      if (session === ctx.sessionId || entry.expires <= ctx.now.getTime()) this.entries.delete(session);
    }
  }
}
