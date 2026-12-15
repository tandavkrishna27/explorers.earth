import type {Pool} from "pg";

type Receipt = {id:string; outcome:"delivered"|"unsent"|"uncertain"};

/** Owner-only recovery step. Supply independently reconciled delivery IDs.
 * The operator must separately reconcile suppression, sessions and storage before resume. */
export async function reconcileRestoredMail(pool:Pool, receipts:readonly Receipt[]) {
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    const gate = await db.query("SELECT epoch FROM phase1_delivery_state WHERE paused FOR UPDATE");
    if (gate.rowCount !== 1) throw Error("RESTORE_NOT_PAUSED");
    // Prevent a concurrent enqueue from silently extending the restored snapshot.
    await db.query("LOCK TABLE deliveries IN SHARE ROW EXCLUSIVE MODE");
    const result = await db.query(`WITH evidence AS (
      SELECT id,outcome FROM jsonb_to_recordset($1::jsonb) AS x(id uuid,outcome text)
    ), queue AS (
      SELECT id FROM deliveries WHERE channel='email' AND state IN ('pending','leased')
    )
    SELECT count(*) AS n, count(DISTINCT q.id) AS matched,
      count(*) FILTER (WHERE q.id IS NULL OR e.id IS NULL OR e.outcome IS NULL
        OR e.outcome NOT IN ('delivered','unsent','uncertain')) AS invalid
    FROM queue q FULL JOIN evidence e ON q.id=e.id`,[JSON.stringify(receipts)]);
    const {n,matched,invalid}=result.rows[0];
    if(n!==matched || Number(invalid)!==0) throw Error("UNRECONCILED_MAIL");
    await db.query(`UPDATE deliveries d SET
        state=CASE e.outcome WHEN 'delivered' THEN 'delivered' WHEN 'unsent' THEN CASE WHEN d.attempts>=5 THEN 'failed' ELSE 'pending' END ELSE 'failed' END,
        outcome=CASE WHEN e.outcome='uncertain' THEN 'uncertain' WHEN e.outcome='unsent' AND d.attempts>=5 THEN 'exhausted' END,
        lease_id=NULL,lease_until=NULL,sending=false
      FROM jsonb_to_recordset($1::jsonb) AS e(id uuid,outcome text)
      WHERE d.id=e.id AND d.channel='email' AND d.state IN ('pending','leased')`,[JSON.stringify(receipts)]);
    await db.query("UPDATE phase1_delivery_state SET epoch=gen_random_uuid() WHERE paused");
    await db.query("COMMIT");
    return Number(matched);
  } catch(error) {
    await db.query("ROLLBACK").catch(()=>undefined);
    throw error;
  } finally { db.release(); }
}
