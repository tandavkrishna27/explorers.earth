import type { PoolClient } from "pg";
import { targetRefSchema, type TargetRef } from "../../../shared/phase1/access";

const source = {profile:"creator_accounts", collection:"collections", recommendation:"recommendations", entity:"entities"} as const;

/** Operator backfill only. Live writes use the identical database routine in their own transaction. */
export async function mirrorTarget(tx: PoolClient, input: TargetRef) {
  const ref = targetRefSchema.parse(input);
  const parent = await tx.query(`SELECT id FROM public.${source[ref.kind]} WHERE id=$1 FOR UPDATE`,[ref.id]);
  if (!parent.rowCount) throw new Error("Missing target parent");
  const {rows:[{id}]} = await tx.query<{id:string}>("SELECT public.phase1_mirror($1,$2) AS id",[ref.kind,ref.id]);
  const result = await tx.query<{revision:string|null}>(`
    SELECT p.revision FROM public.content_targets t LEFT JOIN public.resource_access p ON p.target_id=t.id
    WHERE t.id=$1 AND t.kind=$2`,[id,ref.kind]);
  const policy = result.rows[0];
  if (!policy || (ref.kind === "entity") !== (policy.revision === null)) throw new Error("Inconsistent access policy");
  // Entity identity is immutable and has no audience or policy version.
  return {targetId:id,revision:Number(policy.revision ?? 0)};
}
