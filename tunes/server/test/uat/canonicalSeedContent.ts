import type {PoolClient} from "pg";
import {insertCanonicalSeedContent,parseCanonicalSeedContent} from "../../application/canonicalSeedContent";
import {lockContentCategories} from "../../db/explorers-content-lock";

export async function publishCanonicalSeedContent(db:PoolClient,accountId:string,document:unknown):Promise<void>{
  const content=parseCanonicalSeedContent(document);
  const {rows:[previous]}=await db.query<{collection_ids:string[];recommendation_ids:string[]}>(`
    SELECT collection_ids,recommendation_ids FROM ops.fixture_seed_accounts WHERE account_id=$1`,[accountId]);
  if(!previous)throw Error("conflict");
  if(!content.lists.length&&!content.guides.length&&!previous.collection_ids.length)return;

  await lockContentCategories(db,accountId,["guides","places"]);
  // Only replace collections and recommendations written by this fixture.
  await db.query("DELETE FROM public.collections WHERE account_id=$1 AND id=ANY($2::uuid[])",
    [accountId,previous.collection_ids]);
  const {rows:removed}=await db.query<{entity_id:string}>(`
    DELETE FROM public.recommendations WHERE account_id=$1 AND id=ANY($2::uuid[]) RETURNING entity_id`,
    [accountId,previous.recommendation_ids]);
  await db.query(`DELETE FROM public.entities e WHERE id=ANY($1::uuid[]) AND origin='manual'
    AND NOT EXISTS(SELECT FROM public.recommendations r WHERE r.entity_id=e.id)`,[removed.map(row=>row.entity_id)]);

  const {collectionIds,recommendationIds}=await insertCanonicalSeedContent(db,accountId,content);
  await db.query("UPDATE ops.fixture_seed_accounts SET collection_ids=$2,recommendation_ids=$3 WHERE account_id=$1",
    [accountId,collectionIds,recommendationIds]);
}
