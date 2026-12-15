import type { PoolClient } from "pg";
import { adminAuthority, type AdminContext } from "./context";

// Actor, request, environment, clock and opaque session reference come from
// the checked transaction. Callers cannot override them or supply a payload.
export type SafeEvent =
  | { eventType: "access_denied"; reasonCode: "scope_required" | "verification_required"; outcomeCode: "denied" }
  | { eventType: "workspace_opened"; reasonCode: "workspace_entry"; outcomeCode: "allowed" };

const maxEvents = 32;
type AuditState = { events: SafeEvent[]; failed: boolean };
const transactions = new WeakMap<PoolClient, AuditState>();

export function bindAdminAudit(client: PoolClient, ctx: AdminContext) {
  const state: AuditState = { events: [], failed: false };
  // A retained callback reference must not be able to issue a late ROLLBACK
  // TO SAVEPOINT during the flush or use the next request's pooled client.
  const tx = new Proxy(client, {
    get(target, key) {
      if (key !== "query") throw new Error("Only transaction queries are available");
      return (...args: unknown[]) => {
        if (!transactions.has(tx)) throw new Error("Admin transaction closed");
        return Reflect.apply(target.query, target, args);
      };
    },
  });
  transactions.set(tx, state);
  const close = () => transactions.delete(tx);
  return {
    tx, close,
    async flush(transactionId: string) {
      if (!close() || state.failed) throw new Error("Admin audit unavailable");
      for (const { eventType, reasonCode, outcomeCode } of state.events) {
        // Do not emit a success event in autocommit or a replacement
        // transaction if the callback ended its original transaction.
        const result = await client.query(
          `SELECT ops.append_admin_audit($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
           WHERE pg_catalog.pg_current_xact_id_if_assigned()::text = $11`,
          [...adminAuthority(ctx).parameters, eventType, reasonCode, outcomeCode, transactionId]);
        if (result.rowCount !== 1) throw new Error("Admin audit unavailable");
      }
    },
  };
}

// Capture a copy synchronously. Only withAdminTx writes the queue, after all
// callback savepoint operations and before returning any private result.
export async function writeAudit(tx: PoolClient, event: SafeEvent): Promise<void> {
  const state = transactions.get(tx);
  if (!state) throw new Error("Missing admin audit transaction");
  try {
    if (state.events.length >= maxEvents) throw new Error("Admin audit queue full");
    state.events.push(validateEvent(event));
  } catch (error) {
    state.failed = true;
    throw error;
  }
}

function validateEvent(event: SafeEvent): SafeEvent {
  if (!event || Object.keys(event).sort().join(",") !== "eventType,outcomeCode,reasonCode") {
    throw new Error("Invalid admin audit event");
  }
  const { eventType, reasonCode, outcomeCode } = event;
  if (eventType === "access_denied" && outcomeCode === "denied"
      && (reasonCode === "scope_required" || reasonCode === "verification_required")) {
    return { eventType, reasonCode, outcomeCode };
  }
  if (eventType === "workspace_opened" && reasonCode === "workspace_entry" && outcomeCode === "allowed") {
    return { eventType, reasonCode, outcomeCode };
  }
  throw new Error("Invalid admin audit event");
}
