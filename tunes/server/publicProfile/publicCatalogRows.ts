import type { PoolClient } from 'pg';

/** Resolve each pin against its exact live membership. OFFSET 0 prevents flattening the lateral lookup. */
export async function readPublicCatalogPins(
  db: PoolClient,
  accountId: string,
  category: 'books' | 'movies',
) {
  return (await db.query(`
    SELECT member.*, pin.position AS pin_order
    FROM public.category_recommendation_pins pin
    JOIN LATERAL (
      SELECT r.id, r.account_id, r.entity_id, r.user_rating,
        CASE WHEN octet_length(r.note::text) <= 1048576 THEN r.note END AS note,
        octet_length(r.note::text) AS note_bytes,
        CASE WHEN octet_length(o.display_values::text) <= 1048576 THEN o.display_values END AS display_values,
        octet_length(o.display_values::text) AS override_bytes,
        ci.display_order, c.id AS collection_id, c.title AS collection_title, c.slug AS collection_slug
      FROM public.collection_items ci
      JOIN public.guest_collections c
        ON (c.id, c.account_id, c.category) = (ci.collection_id, ci.account_id, ci.category)
      JOIN public.guest_recommendations r
        ON (r.id, r.account_id, r.category) = (ci.recommendation_id, ci.account_id, ci.category)
      LEFT JOIN public.recommendation_display_overrides o
        ON (o.recommendation_id, o.account_id) = (r.id, r.account_id)
      WHERE (ci.collection_id, ci.recommendation_id, ci.account_id, ci.category)
        = (pin.collection_id, pin.recommendation_id, pin.account_id, pin.category)
      OFFSET 0
    ) member ON true
    WHERE pin.account_id = $1 AND pin.category = $2
    ORDER BY pin.position, pin.recommendation_id
    LIMIT 16
  `, [accountId, category])).rows;
}

/** Scope list reads to the collection's indexed memberships. Apply offsets after guest visibility. */
export async function readPublicCatalogListItems(
  db: PoolClient,
  accountId: string,
  collectionId: string,
  category: 'books' | 'movies',
  limit: number,
  offset: number,
) {
  return (await db.query(`
    SELECT r.id, r.account_id, r.entity_id, r.user_rating,
      CASE WHEN octet_length(r.note::text) <= 1048576 THEN r.note END AS note,
      octet_length(r.note::text) AS note_bytes,
      CASE WHEN octet_length(o.display_values::text) <= 1048576 THEN o.display_values END AS display_values,
      octet_length(o.display_values::text) AS override_bytes,
     ci.display_order,c.id AS collection_id,c.title AS collection_title,c.slug AS collection_slug,
     CASE WHEN tp.collection_id=c.id THEN tp.position END AS pin_order
     FROM public.collection_items ci
     JOIN public.guest_collections c ON (c.id,c.account_id,c.category) = (ci.collection_id,ci.account_id,ci.category)
     JOIN LATERAL (
       SELECT r.id,r.account_id,r.category,r.entity_id,r.user_rating,r.note
       FROM public.guest_recommendations r
       WHERE (r.id,r.account_id,r.category) = (ci.recommendation_id,ci.account_id,ci.category)
       OFFSET 0
     ) r ON true
     LEFT JOIN public.recommendation_display_overrides o ON o.recommendation_id=r.id AND o.account_id=r.account_id
     LEFT JOIN public.category_recommendation_pins tp ON tp.recommendation_id=r.id AND tp.account_id=r.account_id AND tp.category=r.category
     WHERE ci.account_id=$1 AND ci.collection_id=$2 AND ci.category=$3
     ORDER BY ci.display_order,ci.recommendation_id LIMIT $4 OFFSET $5
  `, [accountId, collectionId, category, limit, offset])).rows;
}
