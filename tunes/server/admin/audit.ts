import type { PoolClient } from "pg";
import { adminAuthority, type AdminContext } from "./context";

// Actor, request, environment, clock and opaque session reference come from
// the checked transaction. Callers cannot override them or supply a payload.
export type SafeEvent =
  | { eventType: "access_denied"; reasonCode: "scope_required" | "verification_required"; outcomeCode: "denied" }
  | { eventType: "workspace_opened"; reasonCode: "workspace_entry"; outcomeCode: "allowed" };

type AuditState = { ctx: AdminContext; pending: number; failed: boolean };
const transactions = new WeakMap<PoolClient, AuditState>();

export function bindAdminAudit(tx: PoolClient, ctx: AdminContext) {
  if (transactions.has(tx)) throw new Error("Admin audit already bound");
  const state = { ctx, pending: 0, failed: false };
  transactions.set(tx, state);
  return {
    complete: () => state.pending === 0 && !state.failed,
    close: () => transactions.delete(tx),
  };
}

export async function writeAudit(tx: PoolClient, event: SafeEvent): Promise<void> {
  const state = transactions.get(tx);
  if (!state) throw new Error("Missing admin audit transaction");
  state.pending++;
  try {
    await append(tx, state.ctx, event);
  } catch (error) {
    // A caller cannot suppress a failed write, even with a SQL savepoint.
    state.failed = true;
    throw error;
  } finally {
    state.pending--;
  }
}

async function append(tx: PoolClient, ctx: AdminContext, event: SafeEvent) {
  if (!event || Object.keys(event).sort().join(",") !== "eventType,outcomeCode,reasonCode") {
    throw new Error("Invalid admin audit event");
  }
  const { eventType, reasonCode, outcomeCode } = event;
  const allowed = (eventType === "access_denied" && outcomeCode === "denied"
      && (reasonCode === "scope_required" || reasonCode === "verification_required"))
    || (eventType === "workspace_opened" && reasonCode === "workspace_entry" && outcomeCode === "allowed");
  if (!allowed) throw new Error("Invalid admin audit event");
  const result = await tx.query("SELECT ops.append_admin_audit($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
    [...adminAuthority(ctx).parameters, eventType, reasonCode, outcomeCode]);
  if (result.rowCount !== 1) throw new Error("Admin audit unavailable");
}
