import {publicAccountGate as gate, publicCollectionGate as guideGate} from './publicProfilePolicy';
import type {Pool, PoolClient} from 'pg';
import {listSlugPredicate} from '../application/collectionSlug';
import {catalogRecommendationGate} from '../application/phase1/catalog';
import {publicProfileCursorStart} from './publicProfileContract';
import {publicJourneyHostsSql} from './publicJourneyHosts';
import {type GuideDayPlace, GUIDE_SECTION_BLOCK_V3, GUIDE_TYPE_LABELS, guideReadableBlocksSchema, guideRelatedPostUrlSchema, legacyTimelineFromItems} from '../../shared/explorersGuideContract';

/**
 * Ticket 5.3. The public Guides read.
 *
 * Before this there was no public guides projection at all - Apps, Books, Games, Movies,
 * People, Places and Products each had one and Guides did not - so a published guide was
 * reachable only through Strapi. That is why PublicGuideModal and PublicGuideDetailPage
 * were the last Guides consumers left on it.
 *
 * A guide is not a list of recommendations, so this projection does not go through
 * collection_items. It reads the collection, its guide fields and its ordered sections.
 *
 * Three gates, each applied here rather than inherited: the account must be publicly
 * eligible, the Guides category must be public, and the guide itself must be public and
 * published. They are in SQL, not a post-filter, so an unpublished guide never occupies a
 * page count, a cursor position or a byte budget - and a later refactor that drops a
 * filter cannot silently expose one.
 *
 * Sections paginate. A section may be 256KB and a guide may hold 200, so a guide's own
 * page is bounded and continues by cursor, which is what the ticket means by "public
 * pagination beyond initial section previews".
 */
const sectionGate = `gs.archived_at IS NULL`;

async function scope(db: Pick<Pool, 'query'>, username: string) {
 return (await db.query(`SELECT a.id,a.handle,a.revision::text AS account_revision,coalesce(cs.revision::text,'0') AS content_revision
  FROM creator_accounts a JOIN account_category_settings s ON s.account_id=a.id AND s.category='guides'
  LEFT JOIN account_category_content_state cs ON cs.account_id=a.id AND cs.category='guides'
  WHERE a.handle_key=lower($1) AND ${gate}`, [username])).rows[0];
}
const sameScope = (a: any, b: any) => !!a && !!b && a.id === b.id && a.account_revision === b.account_revision && a.content_revision === b.content_revision;

const mediaUrl = (mediaId: string | null) => (mediaId ? `/api/explorers/v1/media/${mediaId}/content` : null);

/**
 * One section, in the shape the public guide views read.
 *
 * A section whose stored block version is not the one this code understands is OMITTED
 * rather than partially rendered. A public page showing half a day's itinerary, with no
 * indication that the rest was not understood, is worse than showing one day fewer.
 */
const publicEndorsementScope=(list:string,recommendation:string)=>[
   "  SELECT FROM public.live_endorsements l",
   "  JOIN public.collection_items ci ON ci.collection_id=l.collection_id AND ci.recommendation_id=l.recommendation_id",
   "  JOIN public.recommendations r ON r.id=ci.recommendation_id",
   "  JOIN public.collections c ON c.id=ci.collection_id AND c.account_id=r.account_id AND c.category=r.category",
   "  JOIN public.creator_accounts a ON a.id=r.account_id",
   "  JOIN public.account_category_settings s ON s.account_id=a.id AND s.category=c.category",
   "  WHERE l.collection_id="+list+" AND l.recommendation_id="+recommendation+" AND l.target_id=ref.target_id",
   "   AND c.visibility='public' AND c.publication_state='published' AND NOT c.is_sample AND c.archived_at IS NULL",
   "   AND r.publication_state='published' AND r.archived_at IS NULL AND NOT r.is_sample",
   "   AND a.status='active' AND a.onboarding_status='complete' AND a.public_profile AND s.is_public",
   "   AND (public.phase1_policy('collection',c.id,NULL,NULL,NULL)->>'publiclyVisible')::boolean",
   "   AND (public.phase1_policy('recommendation',r.id,NULL,NULL,NULL)->>'publiclyVisible')::boolean",
   "   AND public.phase1_public('entity',r.entity_id)",
].join("\n");

export async function publicGuideEndorsement(db:Pick<Pool,"query">,collectionId:string,recommendationId:string,category:string){
 const {rows:[row]}=await db.query<{target_id:string}>(
  "SELECT ref.target_id FROM public.live_endorsements ref "+
  "JOIN public.recommendations scoped ON scoped.id=ref.recommendation_id "+
  "WHERE ref.collection_id=$1 AND ref.recommendation_id=$2 AND scoped.category=$3 "+
  "AND EXISTS ("+publicEndorsementScope("ref.collection_id","ref.recommendation_id")+")",[collectionId,recommendationId,category]);
 return row?.target_id;
}

type EntryVisibility = {section_id:string;local_id:string;target_key:string;visible:boolean;source_required:boolean};
export async function entryVisibility(db:Pick<Pool,"query">,sectionIds:string[]) {
 if(!sectionIds.length) return [];
 const sql=[
 "SELECT ref.section_id,ref.local_id,ref.target_key,ref.source_required,CASE",
   " WHEN ref.target_id IS NULL THEN false",
   " WHEN ref.source_required THEN EXISTS(",
   publicEndorsementScope("ref.source_list_id","ref.source_recommendation_id"),
   " )",
   " ELSE public.phase1_guide_catalog_title(ref.target_id) IS NOT NULL OR EXISTS(",
   "  SELECT FROM public.experience_entity_details d JOIN public.experience_families f ON f.code=d.family",
   "  WHERE d.target_id=ref.target_id AND "+catalogRecommendationGate,
   " ) OR EXISTS(",
   "  SELECT FROM public.phase1_seat_facts(ref.target_id) f",
   "  JOIN public.participation_targets p ON p.target_id=ref.target_id",
   "  WHERE f.audience='public' AND f.eligible AND f.published AND p.status='active'",
   " ) OR EXISTS(",
   "  SELECT FROM public.collections c JOIN public.creator_accounts a ON a.id=c.account_id",
   "  JOIN public.account_category_settings s ON s.account_id=a.id AND s.category=c.category",
   "  WHERE c.id=(policy.selection->>'parentId')::uuid AND policy.selection->>'kind'='collection'",
   "   AND (policy.selection->>'publiclyVisible')::boolean",
   "   AND c.visibility='public' AND c.publication_state='published' AND NOT c.is_sample AND c.archived_at IS NULL",
   "   AND a.status='active' AND a.onboarding_status='complete' AND a.public_profile AND s.is_public",
   " ) END AS visible",
   " FROM public.guide_entry_refs ref",
   " CROSS JOIN LATERAL (SELECT public.phase1_policy('target',ref.target_id,NULL,NULL,NULL) selection OFFSET 0) policy",
   " WHERE ref.section_id=ANY($1::uuid[]) ORDER BY ref.section_id,ref.local_id"
 ].join("\n");
 return (await db.query<EntryVisibility>(sql,[sectionIds])).rows;
}

function projectSection(row: any, refs:EntryVisibility[], settings:{transport:boolean;stay:boolean;tips:boolean},stayDays:ReadonlyMap<string,number>) {
 const blocks = guideReadableBlocksSchema.safeParse(row.blocks);
 if (!blocks.success || row.block_version!==blocks.data.version) return null;
 const data = blocks.data;
 const isV3=data.version===GUIDE_SECTION_BLOCK_V3;
 const permitted=new Map(refs.filter(ref=>ref.visible).map(ref=>[ref.local_id,ref.target_key]));
 const items=data.items.filter(item=>!(isV3&&item.kind==="listItem")&&
  (!("targetId" in item)||permitted.get(item.localId)===item.targetId));
 // Remove private cost keys entirely after schema normalization. Null placeholders
 // still expose internal planning fields to public JSON consumers.
 const sanitizeTip=(entry:GuideDayPlace)=>{
  const {customBudget:_customBudget,budgetAmount:_budgetAmount,budgetCurrency:_budgetCurrency,...publicEntry}=entry as GuideDayPlace&Record<string,unknown>;
  return settings.tips?publicEntry:{...publicEntry,tips:null};
 };
 const stays=settings.stay?data.stay.accommodations.map(sanitizeTip):[];
 const checkouts=settings.stay?data.stay.checkoutDays?.flatMap(checkout=>{
  const order=stayDays.get(checkout.sectionId);
  return order!==undefined&&order>=row.display_order?[{localId:checkout.localId,sequence:order+1}]:[];
 }):undefined;
 const visibleIds=new Set([...items,...stays,...data.activities.activities,...data.packingList.items,...data.preTasks.items].map(item=>item.localId));
 const transport={segments:settings.transport?data.transport.segments.filter(segment=>visibleIds.has(segment.fromLocalId)&&visibleIds.has(segment.toLocalId)):[]};
 const publicItems=items.map(item=>{
  if(item.kind==='place')return {...item,place:sanitizeTip(item.place)};
  if(!settings.tips&&"tip" in item){
   const {tip:_tip,...entry}=item;
   return entry;
  }
  return item;
 });
 const timeline=legacyTimelineFromItems(items.filter(item=>item.kind==='place'));
 const activities=data.activities.activities.map(sanitizeTip);
 return {
  documentId: row.id,
  Title: row.title,
  // 0-based in storage, 1-based in the UI, resolved in exactly one place.
  Sequence: row.display_order + 1,
  Description: row.description,
  Timeline: {morning:timeline.morning.map(sanitizeTip),afternoon:timeline.afternoon.map(sanitizeTip),evening:timeline.evening.map(sanitizeTip)},
  Transport: transport,
  Stay: {accommodations:stays},
  ...(checkouts?.length&&{Stay_Checkouts:checkouts}),
  ...(settings.tips&&data.dayTips?.length&&{Day_Tips:data.dayTips}),
  Recommendation_Activity: {activities},
  // Per-stop and standalone costs are private planning data. The separately consented
  // Guide estimate is projected at the Guide level only.
  Budget: null,
  ...(isV3&&{Plan_Items:publicItems}),
  Map_Details: isV3 && items.length!==data.items.length ? null : data.mapDetails,
  Packing_List: data.packingList.items,
  Pre_Tasks: data.preTasks.items,
  Section_tags: data.tags,
 };
}

/** One guide's sections, bounded and continuing by the last order seen. */
async function sections(db: PoolClient, accountId: string, collectionId: string, limit: number, offset: number, settings:{transport:boolean;stay:boolean;tips:boolean}) {
 const rows = (await db.query(`SELECT gs.id,gs.title,gs.description,gs.display_order,gs.block_version,gs.blocks
  FROM guide_sections gs
  WHERE gs.account_id=$1 AND gs.collection_id=$2 AND ${sectionGate}
  ORDER BY gs.display_order,gs.id LIMIT $3 OFFSET $4`, [accountId, collectionId, limit + 1, offset])).rows;
 const hasMore = rows.length > limit;
 const selected=rows.slice(0,limit);
 const ids=selected.filter(row=>row.block_version===GUIDE_SECTION_BLOCK_V3).map(row=>row.id);
 const visibility=await entryVisibility(db,ids);
 // Checkout can refer to an active section beyond the current public page.
 const stayDays=new Map<string,number>();
 if(settings.stay&&selected.some(row=>row.blocks?.stay?.checkoutDays?.length)){
  const targets=Array.from(new Set(selected.flatMap(row=>{
   const parsed=guideReadableBlocksSchema.safeParse(row.blocks);
   return parsed.success?parsed.data.stay.checkoutDays?.map(checkout=>checkout.sectionId)??[]:[];
  })));
  const {rows}=await db.query<{id:string;display_order:number}>(`SELECT gs.id,gs.display_order FROM guide_sections gs
   WHERE gs.account_id=$1 AND gs.collection_id=$2 AND ${sectionGate} AND gs.id=ANY($3::uuid[])`,[accountId,collectionId,targets]);
  for(const row of rows)stayDays.set(row.id,row.display_order);
 }
 const projected = selected.map(row=>projectSection(row,visibility.filter(ref=>ref.section_id===row.id),settings,stayDays)).filter((section): section is NonNullable<ReturnType<typeof projectSection>> => section !== null);
 return {sections: projected,ids,visibility,nextCursor: hasMore ? `o${offset + limit}` : null};
}

function guideSourceCredit(db:Pick<Pool,"query">,guideId:string){
 return publicGuideCredit(db,guideId,true);
}

export async function publicGuideCredit(db:Pick<Pool,"query">,guideId:string,isCopyId=false){
 const {rows:[row]}=await db.query<{title:string;slug:string;handle:string;display_name:string}>(
  "SELECT c.title,c.slug,a.handle,a.display_name FROM collections c "+
  "JOIN creator_accounts a ON a.id=c.account_id "+
  "JOIN account_category_settings s ON s.account_id=a.id AND s.category='guides' "+
  "WHERE c.id="+(isCopyId?"(SELECT guide_copy_source_id FROM collections WHERE id=$1)":"$1")+
  " AND c.category='guides' AND c.trip_copy IS NULL AND "+gate+" AND "+guideGate,[guideId]);
 return row?{title:row.title,slug:row.slug,handle:row.handle,author:row.display_name}:null;
}

function projectGuide(row: any, account: {id: string; handle: string}) {
 const showEstimate = row.budget_estimate_public === true && row.estimated_budget != null;
 const relatedPostUrl=guideRelatedPostUrlSchema.safeParse(row.related_post_url);
 return {
  documentId: row.id,
  Title: row.title,
  Description: row.description,
  Related_Post_Url:relatedPostUrl.success?relatedPostUrl.data:null,
  // The labels the guide surfaces show and filter on (Theme for a collection guide, the
  // tier under its legacy Budget_Type name). Unset stays null; nothing is guessed.
  Guide_Type: row.guide_type === null || row.guide_type === undefined ? null : GUIDE_TYPE_LABELS[row.guide_type as keyof typeof GUIDE_TYPE_LABELS] ?? null,
  // A guide only reaches this projection when it is public and published, so the flag the
  // consumer reads is true by construction rather than by a column lookup.
  Visibility: true,
  Estimated_Budget: showEstimate ? Number(row.estimated_budget) : null,
  // The amount is meaningless without it, and no currency is ever assumed.
  Estimated_Budget_Currency: showEstimate ? row.budget_currency ?? null : null,
  Estimated_Budget_Basis: showEstimate && row.budget_currency && (row.budget_type === "per-person" || row.budget_type === "total")
   ? row.budget_type : null,
  // The reviewed consent publishes only amount, currency and basis. A planning tier
  // remains private because it has no separate public consent control.
  Budget_Type: null,
  // Public readers use this disclosure policy to suppress inferred Journey connectors
  // as well as the separately rendered Transport tab.
  publicSections: row.public_sections ?? {transport:true,stay:true,tips:true},
  is_Multicity: row.multi_city ?? false,
  slug: row.slug,
  Guide_Media: row.cover_media_id ? [{url: mediaUrl(row.cover_media_id), name: row.title}] : [],
  Place_Details: row.place_snapshot ?? {},
  Number_Of_Days: row.number_of_days,
  Category: row.categories ?? [],
  Best_Time_To_Visit: row.best_time_to_visit ?? [],
  Guide_Tags: row.tags ?? [],
  // Stored blocks, not rendered HTML. The public renderer sanitises what it draws; handing
  // it a pre-built HTML string here would move that decision somewhere it cannot be seen.
  Tips_Notes: row.public_sections?.tips===false?null:row.tips_notes,
  account: {documentId: account.id, username: account.handle},
  is_pinned: row.pin_order !== null,
  pin_order: row.pin_order === null ? null : Number(row.pin_order),
  display_order: row.display_order,
  createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
  updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : row.updated_at,
 };
}

const GUIDE_COLUMNS = `c.id,c.title,c.description,c.slug,c.display_order,c.pin_order,c.created_at,c.updated_at,
 cm.media_id AS cover_media_id,
 d.guide_type,d.multi_city,d.number_of_days,d.estimated_budget::text AS estimated_budget,d.budget_currency,d.budget_estimate_public,d.budget_type,
 d.best_time_to_visit,d.categories,d.tags,d.tips_notes,d.place_snapshot,d.public_sections,d.related_post_url`;
const GUIDE_JOIN = `FROM collections c
 JOIN creator_accounts a ON a.id=c.account_id
 JOIN account_category_settings s ON s.account_id=a.id AND s.category=c.category
 LEFT JOIN collection_media cm ON cm.collection_id=c.id AND cm.account_id=c.account_id AND cm.slot='cover' AND EXISTS(SELECT 1 FROM media_assets m WHERE m.id=cm.media_id AND m.account_id=cm.account_id AND m.status='ready')
 LEFT JOIN guide_collection_details d ON d.collection_id=c.id AND d.account_id=c.account_id`;

const guideHosts=publicJourneyHostsSql('c.account_id',"(public.phase1_policy('collection',c.id,NULL,NULL,NULL)->>'targetId')::uuid");

async function currentGuideHosts(db:Pick<Pool,'query'>,id:string){
 const {rows:[row]}=await db.query(`SELECT ${guideHosts} AS hosts FROM collections c
  JOIN creator_accounts a ON a.id=c.account_id
  JOIN account_category_settings s ON s.account_id=a.id AND s.category=c.category
  WHERE c.id=$1 AND c.category='guides' AND ${gate} AND ${guideGate}`,[id]);
 return row?.hosts;
}

/**
 * The public guides of one creator, or one guide by slug.
 *
 * The scope is re-read after the rows and compared: a guide unpublished while this page
 * was being built means the page is discarded rather than served, which is the same rule
 * every other public projection follows.
 */
export async function publicGuidesProjection(pool: Pool, username: string, limit: number, cursor?: string, slug?: string) {
 const offset = publicProfileCursorStart(cursor);
 if (!Number.isInteger(limit) || limit < 1 || limit > 24) throw new Error('Invalid Guides page size');
 const db = await pool.connect();
 let observed: any;
 let result: any;
 let refs:{ids:string[];visibility:EntryVisibility[]}|undefined;
 let credit:{id:string;value:Awaited<ReturnType<typeof guideSourceCredit>>}|undefined;
 let hosts:{id:string;value:unknown[]}|undefined;
 try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout='2000ms'");
  observed = await scope(db, username);
  if (!observed) {await db.query('COMMIT'); return undefined;}
  const rows = (await db.query(`SELECT ${GUIDE_COLUMNS}${slug?`,${guideHosts} AS hosts`:''} ${GUIDE_JOIN}
   WHERE a.id=$1 AND c.category='guides' AND ${gate} AND ${guideGate} AND ($2::text IS NULL OR ${listSlugPredicate('c','$2')})
   ORDER BY c.pin_order NULLS LAST,c.display_order,c.id LIMIT $3 OFFSET $4`,
   [observed.id, slug ?? null, slug ? 1 : limit + 1, slug ? 0 : offset])).rows;
  if (slug && !rows.length) {await db.query('COMMIT'); return undefined;}
  const guides = [];
  for (const row of rows.slice(0, slug ? 1 : limit)) {
   if (Buffer.byteLength(JSON.stringify(row), 'utf8') > 131072) throw new Error('Public guide exceeds read bound');
   // A single guide read gets its sections; a list page gets none, because a list of
   // guides does not render their days and fetching them would make the page unbounded.
   const page = slug ? await sections(db, observed.id, row.id, 12, offset,row.public_sections??{transport:true,stay:true,tips:true}) : {sections: [],ids:[],visibility:[],nextCursor: null};
   if(page.ids.length) refs=page;
   if(slug)credit={id:row.id,value:await guideSourceCredit(db,row.id)};
   if(slug&&Array.isArray(row.hosts))hosts={id:row.id,value:row.hosts};
   guides.push({
    ...projectGuide(row, observed),
    ...(credit?.value?{Source_Credit:credit.value}:{}),
    ...(hosts?{hosts:hosts.value}:{}),
    guide_sections: page.sections,
    guide_sections_next_cursor: page.nextCursor,
    // Strapi kept a parent-level summary; it is derived here rather than stored twice.
    Guide_Section_Details: page.sections.map((section) => ({documentId: section.documentId, Title: section.Title, Sequence: section.Sequence})),
   });
  }
  result = {guides};
  if (Buffer.byteLength(JSON.stringify(result), 'utf8') > 4 * 1024 * 1024) throw new Error('Public Guides page exceeds read bound');
  await db.query('COMMIT');
 } catch (error) {
  await db.query('ROLLBACK');
  throw error;
 } finally {
  db.release();
 }
 if(!sameScope(observed,await scope(pool,username))) return undefined;
 if(refs&&JSON.stringify(refs.visibility)!==JSON.stringify(await entryVisibility(pool,refs.ids))) return undefined;
 if(credit&&JSON.stringify(credit.value)!==JSON.stringify(await guideSourceCredit(pool,credit.id))) return undefined;
 if(hosts?.value.length&&JSON.stringify(hosts.value)!==JSON.stringify(await currentGuideHosts(pool,hosts.id))) return undefined;
 return result;
}
