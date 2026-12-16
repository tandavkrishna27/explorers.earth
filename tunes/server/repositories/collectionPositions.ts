import type { PoolClient } from "pg";

// Callers hold the collection lock. References and recommendations share
// positions, but only authored recommendations become memberships.
export async function appendCollectionMember(db:PoolClient,listId:string,recommendationId:string,accountId:string,category:string) {
  await db.query(`INSERT INTO collection_items(collection_id,recommendation_id,account_id,category,display_order)
    SELECT $1,$2,$3,$4,coalesce(greatest(
      (SELECT max(display_order) FROM collection_items WHERE collection_id=$1),
      (SELECT max(position) FROM copied_entries WHERE collection_id=$1)
    )+1,0)`,[listId,recommendationId,accountId,category]);
}

// A legacy reorder specifies only the local subsequence. Keep references
// interleaved and close gaps in the combined order after removals.
export async function compactCollection(db:PoolClient,listId:string,localOrder?:string[]) {
  await db.query(`WITH slots AS (
      SELECT recommendation_id AS id,display_order AS pos,true AS authored FROM collection_items WHERE collection_id=$1
      UNION ALL SELECT id,position,false FROM copied_entries WHERE collection_id=$1
    ), ranked AS (
      SELECT id,authored,row_number() OVER (ORDER BY pos)-1 AS position,
        row_number() OVER (PARTITION BY authored ORDER BY pos)::int AS ordinal
      FROM slots
    ), refs AS (
      UPDATE copied_entries e SET position=r.position FROM ranked r
      WHERE NOT r.authored AND e.collection_id=$1 AND e.id=r.id AND e.position<>r.position
    )
    UPDATE collection_items i SET display_order=r.position FROM ranked r
    WHERE r.authored AND i.collection_id=$1 AND i.recommendation_id=coalesce(($2::uuid[])[r.ordinal],r.id)
      AND i.display_order<>r.position`,[listId,localOrder??null]);
}
