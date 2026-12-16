import { createHash, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { commandErrors, commandKeySchema, receiptSchema, type CommandErrorCode, type Receipt } from "../../../shared/phase1/command";
import { acquireLocks, extendPlan, type LockPlan } from "./locks";

export class CommandError extends Error {
  readonly status: number;
  constructor(readonly code: CommandErrorCode, readonly details?: { revision?: number; fields?: string[] }) {
    super(commandErrors[code][1]);
    this.status = commandErrors[code][0];
  }
}

export type CommandActor = { userId: string; sessionId: string; sessionVersion: number };
export type CommandTx = {
  client: PoolClient;
  actionId: string;
  restartWith: (additional: LockPlan) => never;
};
export type CommandInput<T> = {
  pool: Pick<Pool, "connect">;
  actor: CommandActor;
  operation: string;
  scopeId: string;
  requestId: string;
  payload: unknown;
  expectedVersions: Readonly<Record<string, number>>;
  /** Rights and lifecycle for both paths. Check expected revisions inside mutate only. */
  authorize: (client: PoolClient, restartWith: CommandTx["restartWith"]) => Promise<void>;
  readResult: (tx: CommandTx, receipt: Receipt) => Promise<T>;
};

/** Better Auth resolves the signed cookie before BEGIN. Repeat the server state check
 * after acquiring the domain locks and hold it through completion or replay. */
export async function commandActor(db: Pick<Pool, "query">, userId: string, sessionId: string): Promise<CommandActor> {
  const result = await db.query<{ version: string; blocked: boolean }>(`
    SELECT s.session_version::text AS version, (u.blocked_at IS NOT NULL OR EXISTS (
      SELECT FROM public.initial_account_bindings b JOIN public.creator_accounts a ON a.id=b.account_id
       WHERE b.user_id=s.user_id AND a.status <> 'active'
    )) AS blocked
    FROM public.auth_session s
    JOIN public.user_security_state u ON u.user_id=s.user_id AND u.session_version=s.session_version
    JOIN public.auth_account p ON p.user_id=s.user_id AND p.provider_id='google'
    WHERE s.id=$1 AND s.user_id=$2 AND s.expires_at>(clock_timestamp() AT TIME ZONE 'UTC')`, [sessionId, userId]);
  const row = result.rows[0];
  if (!row) throw new CommandError("UNAUTHENTICATED");
  if (row.blocked) throw new CommandError("FORBIDDEN");
  return { userId, sessionId, sessionVersion: Number(row.version) };
}

async function recheckSession(client: PoolClient, actor: CommandActor) {
  const locked = await client.query(`SELECT s.id FROM public.auth_session s
    JOIN public.user_security_state u ON u.user_id=s.user_id
    JOIN public.auth_account p ON p.user_id=s.user_id AND p.provider_id='google'
    WHERE s.id=$1 AND s.user_id=$2 FOR SHARE OF s,u,p`, [actor.sessionId, actor.userId]);
  if (!locked.rowCount) throw new CommandError("UNAUTHENTICATED");
  // A WHERE predicate can be evaluated before FOR SHARE waits. Check expiry
  // with the database clock in a fresh statement once all locks are held.
  const current = await commandActor(client, actor.userId, actor.sessionId);
  if (current.sessionVersion !== actor.sessionVersion) throw new CommandError("UNAUTHENTICATED");
}

// Only normalized JSON values cross the service boundary. Object ordering must
// be stable across hosts, while array positions, explicit null and zero matter.
export function commandDigest(payload: unknown, expectedVersions: CommandInput<unknown>["expectedVersions"]) {
  const canonical = JSON.stringify({ payload, expectedVersions }, (_key, value) => {
    if (value !== null && typeof value === "object" && !Array.isArray(value)) {
      return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]));
    }
    if (value === undefined || (typeof value === "number" && !Number.isFinite(value))) {
      throw new CommandError("INVALID_INPUT");
    }
    return value;
  });
  return createHash("sha256").update(canonical).digest();
}

class AdditionalLocks extends Error {
  constructor(readonly plan: LockPlan) { super("Additional locks required"); }
}
function restartWith(plan: LockPlan): never { throw new AdditionalLocks(plan); }

/** A conflict waits for the winning transaction. Under READ COMMITTED the next
 * statement sees its commit. No receipt data is exposed before authorization. */
async function attempt<T>(client: PoolClient, input: CommandInput<T>, plan: LockPlan,
  mutate: (tx: CommandTx) => Promise<Receipt>, actionId: string, hash: Buffer): Promise<T> {
  const { actor, operation, scopeId, requestId } = input;
  const key = [actor.userId, operation, scopeId, requestId];
  const reserved = await client.query(`INSERT INTO public.command_receipts
    (user_id,operation,scope_id,request_id,action_id,payload_digest) VALUES ($1,$2,$3,$4,$5,$6)
    ON CONFLICT (user_id,operation,scope_id,request_id) DO NOTHING`, [...key, actionId, hash]);
  await acquireLocks(client, plan);
  await recheckSession(client, actor);
  await input.authorize(client, restartWith);
  if (reserved.rowCount === 1) {
    const tx = { client, actionId, restartWith };
    const receipt = receiptSchema.parse(await mutate(tx));
    await client.query("SELECT public.complete_phase1_command($1::uuid,$2::uuid,$3::bigint)",
      [actionId, receipt.resultRef, receipt.revision]);
    return input.readResult(tx, receipt);
  }
  const prior = await client.query(`SELECT action_id,payload_digest,result_ref,revision,
      status='complete' AND expires_at>clock_timestamp() AS replayable
    FROM public.command_receipts WHERE user_id=$1 AND operation=$2 AND scope_id=$3 AND request_id=$4`, key);
  const row = prior.rows[0];
  if (!row?.replayable) throw new CommandError("REQUEST_EXPIRED");
  if (!hash.equals(row.payload_digest)) throw new CommandError("REQUEST_MISMATCH");
  const receipt = receiptSchema.parse({ resultRef: row.result_ref, revision: Number(row.revision) });
  return input.readResult({ client, actionId: row.action_id, restartWith }, receipt);
}

/** Callbacks run entirely inside the transaction. No network I/O or effects
 * outside the database: a discovery or a serialization failure restarts it. */
export async function runCommand<T>(input: CommandInput<T>, lockPlan: LockPlan,
  mutate: (tx: CommandTx) => Promise<Receipt>): Promise<T> {
  if (!commandKeySchema.safeParse(input.requestId).success || !commandKeySchema.safeParse(input.scopeId).success) {
    throw new CommandError("INVALID_INPUT");
  }
  const actionId = randomUUID();
  const hash = commandDigest(input.payload, input.expectedVersions);
  let plan = lockPlan;
  for (let number = 1; number <= 3; number++) {
    const client = await input.pool.connect();
    let discard = false;
    try {
      await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
      await client.query("SET LOCAL lock_timeout = '2s'");
      const result = await attempt(client, input, plan, mutate, actionId, hash);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => { discard = true; });
      const code = (error as { code?: string })?.code;
      if (error instanceof AdditionalLocks) plan = extendPlan(plan, error.plan);
      else if (code === "P4090") throw new CommandError("CONFLICT");
      else if (code === "55P03") throw new CommandError("UNAVAILABLE");
      else if (code !== "40001" && code !== "40P01") throw error;
    } finally {
      client.release(discard);
    }
  }
  throw new CommandError("UNAVAILABLE");
}
