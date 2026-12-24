import type { Pool, PoolClient } from "pg";
import { catalogIntent, catalogPage, catalogQuery, catalogSelection, providerItem, providerPage, providerQuery,
  type CatalogIntent, type CatalogQuery, type CatalogSelection, type ProviderQuery } from "../../../shared/phase1/catalog";
import { publicProfileGate } from "../../publicProfile/publicProfilePolicy";
import { CommandError, type CommandActor } from "./command";

// Only public catalog data is returned, even to an owner. Search and save
// deliberately share the eligibility predicate. No implicit title matching on save.
export const catalogRecommendationGate = `d.approved_at <= now() AND d.archived_at IS NULL AND f.active`;
const eligible = `${catalogRecommendationGate} AND ($1='recommend' OR (d.form='shared' AND d.reusable))`;

export async function readCatalogExperienceTitle(db:Pick<Pool,"query">, targetId:string, intent:CatalogIntent="recommend"):Promise<string|undefined> {
  const {rows:[row]}=await db.query<{title:string}>(`
    SELECT d.reviewed_title AS title FROM public.experience_entity_details d
    JOIN public.experience_families f ON f.code=d.family
    WHERE ${eligible} AND d.target_id=$2`, [intent,targetId]);
  return row?.title;
}

export const catalogCoverGate = `d.form='original' AND d.approved_at <= now() AND d.archived_at IS NULL
  AND EXISTS (SELECT FROM public.experience_families family WHERE family.code=d.family AND family.active)
  AND m.slot='cover' AND m.approved_at <= now() AND m.revoked_at IS NULL AND m.reuse_allowed
  AND asset.status='ready' AND asset.purpose='experience' AND asset.account_id=m.account_id
  AND asset.deleted_at IS NULL AND asset.delete_requested_at IS NULL
  AND EXISTS (SELECT FROM public.media_objects obj WHERE obj.media_id=asset.id AND obj.variant='original'
    AND obj.object_key=obj.storage_environment||'/'||asset.account_id||'/'||asset.id AND obj.deleted_at IS NULL AND (obj.content_sha256,obj.mime_type,obj.byte_size)=
      (asset.content_sha256,asset.mime_type,asset.byte_size))
  AND ${publicProfileGate}
  AND EXISTS (SELECT FROM public.experience_assignments x WHERE x.entity_id=d.entity_id
    AND x.provider_id=m.account_id AND x.status='assigned')`;

// Opaque keys from the reviewed art registry, never URLs supplied by an author.
export {registry as catalogArtworkRegistry};
const registry = {
  "hampta-pass":"outdoor", "campuhan-ridge":"outdoor", "canggu-surf":"outdoor",
  "ubud-pottery":"classes", "ubud-yoga":"wellness", "academy-yoga-25":"wellness",
};
const pageSize = 20;
export async function searchCatalog(db:Pool, _actor:CommandActor, input:CatalogQuery) {
  const {intent,q,cursor} = catalogQuery.parse(input);
  const {rows} = await db.query(`
    SELECT d.target_id AS "targetId", d.reviewed_title AS title, d.family, d.revision,
      (
        SELECT 'media/'||m.media_id FROM public.experience_media m
        JOIN public.media_assets asset ON asset.id=m.media_id
        JOIN public.creator_accounts a ON a.id=m.account_id
        WHERE m.parent_id=d.target_id AND ${catalogCoverGate}
      ) cover, CASE WHEN d.artwork_version=1 AND ($4::jsonb->>d.artwork_key)=d.family THEN d.artwork_key END AS catalog_art,
      CASE WHEN f.art_version=1 AND f.art_key='experience/'||f.code
        AND btrim(f.rights_ref)<>'' AND btrim(f.source_ref)<>'' THEN f.art_key END AS family_art,
      CASE WHEN d.form='shared' AND d.reusable THEN jsonb_strip_nulls(jsonb_build_object(
        'summary',d.summary,'delivery',d.delivery,'formatLabel',d.format_label,
        'durationQty',d.duration_qty,'durationUnit',d.duration_unit,'extraMinutes',d.extra_minutes,
        'flexible',d.flexible,'practical',d.practical,'season',d.season)) END AS defaults
    FROM public.experience_entity_details d JOIN public.entities e ON e.id=d.entity_id
    JOIN public.experience_families f ON f.code=d.family
    WHERE ${eligible} AND ($3::uuid IS NULL OR d.target_id>$3)
      AND (strpos(lower(d.reviewed_title),lower($2))>0 OR EXISTS (
        SELECT FROM public.experience_terms t WHERE t.entity_id=d.entity_id AND strpos(t.normalized,lower($2))>0))
    ORDER BY d.target_id LIMIT $5`,[intent,q,cursor??null,registry,pageSize+1]);
  return catalogPage.parse({
    items:rows.slice(0,pageSize).map(({cover,catalog_art,family_art,defaults,revision,...item}) => {
      const artwork=catalog_art??family_art??"experience/generic";
      return {...item, revision:Number(revision), artwork:cover??artwork,
        ...(family_art ? {familyArtwork:family_art} : {}),
        ...(cover ? {fallbackArtwork:artwork} : {}), ...(defaults ? {defaults} : {})};
    }),
    nextCursor:rows.length>pageSize ? rows[pageSize-1].targetId : null,
  });
}

// Caller holds the transaction through the recommendation or hosting write.
export async function resolveSubject(tx:PoolClient, _actor:CommandActor, input:CatalogSelection, intent:CatalogIntent) {
  const selection = catalogSelection.safeParse(input);
  if (!selection.success || !catalogIntent.safeParse(intent).success) throw new CommandError("INVALID_INPUT");
  const {targetId,expectedRevision} = selection.data;
  await tx.query("SELECT public.phase1_lock_experience($1)",[targetId]);
  const {rows:[row]} = await tx.query(`SELECT d.entity_id,d.revision
    FROM public.experience_entity_details d JOIN public.experience_families f ON f.code=d.family
    WHERE ${eligible} AND d.target_id=$2`,[intent,targetId]);
  if (!row) throw new CommandError("NOT_FOUND");
  if (Number(row.revision)!==expectedRevision) throw new CommandError("CONFLICT");
  return {targetId,activityId:row.entity_id as string,kind:"entity" as const};
}

const profileFields = `a.id AS "profileId", a.display_name AS name, a.handle`;
const visibleProfile = `${publicProfileGate} AND a.display_name IS NOT NULL AND a.handle IS NOT NULL`;

export async function searchProviders(db:Pool, _actor:CommandActor, input:ProviderQuery) {
  const {q,cursor} = providerQuery.parse(input);
  const {rows} = await db.query(`SELECT ${profileFields}, v.venue
    FROM public.creator_accounts a
    LEFT JOIN LATERAL (
      SELECT string_agg(matches.title, ', ' ORDER BY matches.title) venue FROM (
        SELECT DISTINCT e.title FROM public.place_profile_matches p JOIN public.entities e ON e.id=p.place_id
        WHERE p.account_id=a.id AND p.accepted_at<=now() AND p.revoked_at IS NULL
          AND public.phase1_public('entity',p.place_id) AND $1<>'' AND strpos(lower(e.title),lower($1))>0
        ORDER BY e.title LIMIT 3
      ) matches
    ) v ON true
    WHERE ${visibleProfile} AND ($2::uuid IS NULL OR a.id>$2)
      AND (strpos(lower(a.display_name),lower($1))>0 OR strpos(lower('@'||a.handle),lower($1))>0 OR v.venue IS NOT NULL)
    ORDER BY a.id LIMIT $3`,[q,cursor??null,pageSize+1]);
  return providerPage.parse({
    items:rows.slice(0,pageSize).map(({venue,...item})=>venue ? {...item,venue} : item),
    nextCursor:rows.length>pageSize ? rows[pageSize-1].profileId : null,
  });
}

// Use only after the calling Places or People projection permits the Person.
export async function resolvePersonProfile(db:Pick<Pool,"query">, personId:string) {
  const {rows:[row]} = await db.query(`SELECT ${profileFields} FROM public.person_profile_matches p
    JOIN public.creator_accounts a ON a.id=p.account_id
    WHERE p.person_id=$1 AND p.accepted_at<=now() AND p.revoked_at IS NULL
      AND public.phase1_public('entity',p.person_id) AND ${visibleProfile}`,[personId]);
  return row ? providerItem.parse(row) : null;
}
