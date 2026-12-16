import type { PoolClient } from "pg";
import { z } from "zod";
import { openContentRevision, seal, type AuthKeys } from "./auth/keys";
import { AdminError } from "./endpoints";

type RecommendationTarget = { accountId: string; id: string; type: "recommendation" };
type CollectionTarget = { accountId: string; id: string; type: "list" | "guide" };
type SnapshotRow = Record<string, unknown>;
type Parent = {
  id: string;
  position: number;
  revision: string;
  slug: string;
  visibility: string;
  publication: string;
};

const relatedTables = [
  "recommendation_display_overrides",
  "recommendation_taxonomy",
  "book_recommendation_context",
  "movie_recommendation_context",
  "product_recommendation_context",
  "place_recommendation_context",
  "recommendation_media",
  "recommendation_book_covers",
  "recommendation_movie_media",
  "recommendation_app_screenshots",
  "recommendation_place_photos",
  "collection_place_pins",
] as const;

const collectionTables = [
  "collection_items",
  "collection_media",
  "collection_slug_redirects",
  "place_collection_details",
  "guide_collection_details",
  "guide_sections",
  "collection_place_pins",
] as const;

export type CollectionRevision = {
  target: CollectionTarget;
  revision: string;
  record: SnapshotRow;
  categoryPins: SnapshotRow[];
  categoryPinRevision: string | null;
  related: Record<(typeof collectionTables)[number], SnapshotRow[]>;
  listLinks: SnapshotRow[];
  placeLinks: SnapshotRow[];
  sectionPhotos: SnapshotRow[];
  linkedRevisions: { id: string; revision: string }[];
};

export type RecommendationRevision = {
  target: RecommendationTarget;
  revision: string;
  record: SnapshotRow;
  parents: Parent[];
  categoryPins: SnapshotRow[];
  categoryPinRevision: string | null;
  related: Record<(typeof relatedTables)[number], SnapshotRow[]>;
};

// Call inside the transaction that will apply the authorized content change.
// Creator commands serialize on the same account row. Lock collections by ID
// before the recommendation to match the archive path.
export function captureRevision(tx:PoolClient,target:RecommendationTarget): Promise<RecommendationRevision>;
export function captureRevision(tx:PoolClient,target:CollectionTarget): Promise<CollectionRevision>;
export async function captureRevision(tx:PoolClient,target:RecommendationTarget | CollectionTarget) {
  const owner = await tx.query("SELECT id FROM public.creator_accounts WHERE id=$1 AND status<>'deleted' FOR UPDATE", [target.accountId]);
  if (!owner.rowCount) throw new AdminError(404,"not_found");
  return target.type==="recommendation" ? captureRecommendation(tx,target) : captureCollection(tx,target);
}

async function captureRecommendation(tx:PoolClient,target:RecommendationTarget): Promise<RecommendationRevision> {
  const scope = [target.accountId, target.id];

  const { rows: parents } = await tx.query<Parent>(
    `SELECT c.id,ci.display_order AS position,c.revision::text,c.slug,c.visibility,
            c.publication_state AS publication
       FROM public.collection_items ci
       JOIN public.collections c ON c.id=ci.collection_id AND c.account_id=ci.account_id
      WHERE ci.account_id=$1 AND ci.recommendation_id=$2
      ORDER BY c.id FOR UPDATE OF c,ci`, scope);

  const recommendation = await tx.query<{ revision: string; category: string; value: SnapshotRow }>(
    `SELECT r.revision::text,r.category,to_jsonb(r)-'revision' AS value
       FROM public.recommendations r WHERE r.account_id=$1 AND r.id=$2 FOR UPDATE`, scope);
  const record = recommendation.rows[0];
  if (!record) throw new AdminError(404,"not_found");

  const categoryPinRevision = await capturePinRevision(tx,target.accountId,record.category);

  const pins = await tx.query<{ value: SnapshotRow }>(
    `SELECT to_jsonb(p) AS value FROM public.category_recommendation_pins p
      WHERE p.account_id=$1 AND p.recommendation_id=$2 ORDER BY p.position FOR UPDATE`, scope);

  const related = {} as RecommendationRevision["related"];
  for (const table of relatedTables) {
    // Identifiers come exclusively from the fixed allowlist above.
    const result = await tx.query<{ value: SnapshotRow }>(
      `SELECT to_jsonb(r) AS value FROM public.${table} r
        WHERE r.account_id=$1 AND r.recommendation_id=$2
        ORDER BY to_jsonb(r)::text FOR UPDATE`, scope);
    related[table] = result.rows.map(row => row.value);
  }

  return {
    target: { ...target },
    revision: record.revision,
    record: record.value,
    parents: parents.sort((a,b) => a.position-b.position || a.id.localeCompare(b.id)),
    categoryPins: pins.rows.map(row => row.value),
    categoryPinRevision,
    related,
  };
}

async function capturePinRevision(tx:PoolClient,accountId:string,category:string) {
  const state = await tx.query<{ revision: string }>(
    `SELECT revision::text FROM public.account_category_pin_state
      WHERE account_id=$1 AND category=$2 FOR UPDATE`, [accountId,category]);
  return state.rows[0]?.revision ?? null;
}

async function captureCollection(tx:PoolClient,target:CollectionTarget): Promise<CollectionRevision> {
  const scope = [target.accountId,target.id];
  const locked = await tx.query<{ id: string; revision: string; category: string; value: SnapshotRow }>(
    `SELECT c.id,c.revision::text,c.category,to_jsonb(c)-'revision' AS value
       FROM public.collections c WHERE c.account_id=$1 AND (
         c.id=$2 OR EXISTS (SELECT FROM public.collection_list_links l WHERE l.account_id=$1 AND
           ((l.host_collection_id=$2 AND l.linked_collection_id=c.id) OR
            (l.linked_collection_id=$2 AND l.host_collection_id=c.id)))
         OR EXISTS (SELECT FROM public.collection_location_links l WHERE l.account_id=$1 AND
           ((l.child_collection_id=$2 AND l.location_collection_id=c.id) OR
            (l.location_collection_id=$2 AND l.child_collection_id=c.id)))
       ) ORDER BY c.id FOR UPDATE`, scope);
  const record = locked.rows.find(row=>row.id===target.id);
  if (!record || (record.category==="guides")!==(target.type==="guide")) throw new AdminError(404,"not_found");
  const categoryPinRevision = await capturePinRevision(tx,target.accountId,record.category);
  const related = {} as CollectionRevision["related"];
  for (const table of collectionTables) {
    const result = await tx.query<{ value: SnapshotRow }>(
      `SELECT to_jsonb(r) AS value FROM public.${table} r
        WHERE r.account_id=$1 AND r.collection_id=$2
        ORDER BY to_jsonb(r)::text FOR UPDATE`, scope);
    related[table] = result.rows.map(row=>row.value);
  }
  const links = await tx.query<{ value: SnapshotRow }>(
    `SELECT to_jsonb(l) AS value FROM public.collection_list_links l
      WHERE l.account_id=$1 AND (l.host_collection_id=$2 OR l.linked_collection_id=$2)
      ORDER BY l.id FOR UPDATE`, scope);
  const places = await tx.query<{ value: SnapshotRow }>(
    `SELECT to_jsonb(l) AS value FROM public.collection_location_links l
      WHERE l.account_id=$1 AND (l.child_collection_id=$2 OR l.location_collection_id=$2)
      ORDER BY l.child_collection_id FOR UPDATE`, scope);
  const photos = await tx.query<{ value: SnapshotRow }>(
    `SELECT to_jsonb(p) AS value FROM public.guide_section_photos p
      JOIN public.guide_sections s ON s.id=p.section_id AND s.account_id=p.account_id
      WHERE p.account_id=$1 AND s.collection_id=$2 ORDER BY p.section_id,p.media_id FOR UPDATE OF p`, scope);
  const pins = await tx.query<{ value: SnapshotRow }>(
    `SELECT to_jsonb(p) AS value FROM public.category_recommendation_pins p
      WHERE p.account_id=$1 AND p.collection_id=$2 ORDER BY p.position,p.recommendation_id FOR UPDATE`, scope);
  return {
    target: {...target},
    revision: record.revision,
    record: record.value,
    categoryPins: pins.rows.map(row=>row.value),
    categoryPinRevision,
    related,
    listLinks: links.rows.map(row=>row.value),
    placeLinks: places.rows.map(row=>row.value),
    sectionPhotos: photos.rows.map(row=>row.value),
    linkedRevisions: locked.rows.filter(row=>row.id!==target.id).map(({id,revision})=>({id,revision})),
  };
}

const retentionMilliseconds = 30 * 24 * 60 * 60 * 1000;
const envelopeHeader = z.object({
  version: z.literal(1),
  capturedAt: z.iso.datetime(),
  target: z.object({
    accountId: z.uuid(),
    id: z.uuid(),
    type: z.enum(["recommendation","list","guide"]),
  }),
}).passthrough();

// Persist the envelope and routing metadata once the history store is enabled.
// Restore must compare the decrypted target with the command target.
export function sealContentRevision(
  keys: AuthKeys, id: string, value: RecommendationRevision | CollectionRevision, capturedAt: Date,
) {
  const expiresAt = new Date(capturedAt.valueOf() + retentionMilliseconds);
  const encrypted = seal(keys,"content_revisions.before_ciphertext",id,
    JSON.stringify({version:1,capturedAt:capturedAt.toISOString(), ...value}));
  return { encrypted, expiresAt };
}

export function readRetainedContentRevision(
  keys: AuthKeys, id: string, encrypted: Buffer, expected: RecommendationTarget | CollectionTarget, now: Date,
) {
  const data = envelopeHeader.parse(openContentRevision(keys,id,encrypted));
  const { target } = data;
  if (target.accountId!==expected.accountId || target.id!==expected.id || target.type!==expected.type) {
    throw new AdminError(409,"revision_target_changed");
  }
  const captured = Date.parse(data.capturedAt);
  const time = now.valueOf();
  if (!(time >= captured && time < captured + retentionMilliseconds)) {
    throw new AdminError(410,"revision_expired");
  }
  return data;
}
