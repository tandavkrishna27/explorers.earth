import type {PoolClient} from "pg";
import {AccountLifecycleFailure} from "../application/accountLifecycle";

/** Call while holding the account lock. Both proof consumers must respect the same boundary. */
export async function cancelPendingRetirement(db:PoolClient, accountId:string) {
  const active=await db.query(`SELECT state FROM account_lifecycle_operations
    WHERE account_id=$1 AND kind IN ('delete','retire_publisher')
    AND state IN ('pending','running') FOR UPDATE`,[accountId]);
  if(active.rows.some(row=>row.state==="running"))
    throw new AccountLifecycleFailure(409,"CONFLICT","Deletion is finalizing");
  await db.query(`UPDATE account_lifecycle_operations SET state='cancelled',completed_at=clock_timestamp(),
    updated_at=clock_timestamp() WHERE account_id=$1 AND kind IN ('delete','retire_publisher')
    AND state='pending'`,[accountId]);
}
