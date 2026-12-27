import type {Pool,PoolClient} from 'pg';
import {randomUUID} from 'node:crypto';
import {
 GUIDE_DAY_ITEM_LIMIT,GUIDE_SECTION_BLOCK_VERSION,GUIDE_SECTION_LIMIT,GUIDE_SECTION_PAGE_LIMIT,
 guideCollectionDetailsSchema,guideEmptySectionBlocks,guideSectionBlocksSchema,guideSectionDtoSchema,guidePlanSectionSchema,guideReadableBlocksSchema,
 type GuideCollectionDetails,type GuideDayItem,type GuideDayPlace,type GuideSectionBlocks,type GuideSectionDto,type GuideStayCheckout,type GuideTimeLabel,
} from '../../shared/explorersGuideContract';
import {minorUnitsOf} from '../../shared/currency';
import {commandErrors} from '../../shared/phase1/command';
import {RecommendationFailure} from './explorersRecommendationRepository';

/**
 * Ticket 5.3. The guide aggregate: the parent's own fields and its ordered sections.
 *
 * Two things in here carry the weight, and neither is obvious from the signatures.
 *
 * The revision. Every write states the revision it was composed against and this layer
 * compares it under a row lock before touching anything, so eight separate micro editors
 * can edit one guide without overwriting each other. A stale revision is a 409 that
 * changes nothing - the caller keeps what the creator typed and re-reads.
 *
 * The photo registry. Section photo ids live inside the block JSON, and 0050 holds a
 * deferred trigger asserting that the registry table and the JSON name exactly the same
 * assets. So every blocks write must re-sync the registry in the SAME transaction, which
 * is what syncSectionPhotos does. Forgetting it does not corrupt anything - the
 * transaction is refused - but it does turn a save into an opaque 23514.
 */

/** 23514 is a CHECK or constraint-trigger violation; 23503 a foreign key. */
const CHECK_VIOLATION='23514';
const MISSING_REFERENCE='23503';

function mapWriteFailure(error:unknown):never{
 const code=(error as {code?:string}).code,message=(error as {message?:string}).message??'';
 if(code===CHECK_VIOLATION){
  // A registry/JSON mismatch is this layer failing to call syncSectionPhotos, not anything
  // the caller did, so it propagates as an unhandled error and becomes a 500 at the
  // boundary. Dressing a bug here as a client error would hide it behind a retry. Note it
  // will usually surface from the caller's COMMIT rather than here at all, because 0050's
  // trigger is deferred - which is exactly why the asset check in syncSectionPhotos is
  // explicit and immediate instead of relying on this mapping.
  if(/photo registry must match/.test(message))throw error;
  if(/ready owned guide image/.test(message))throw new RecommendationFailure(422,'Guide photo must be a ready owned guide image');
  throw new RecommendationFailure(422,'Invalid guide section');
 }
 if(code===MISSING_REFERENCE)throw new RecommendationFailure(422,'Invalid guide reference');
 throw error;
}

/**
 * numeric(14,3) hands back three decimals ("42000.500"). The amount keeps its currency's
 * natural precision. Whole-unit currencies drop an all-zero fraction. For other codes
 * a padded third zero is removed, and a nonzero third decimal stays exact.
 */
export const amountText=(value:string,currency?:string|null):string=>
 currency&&minorUnitsOf(currency)===0 ? value.replace(/\.0+$/,'') : value.replace(/(\.[0-9]{2})0$/,'$1');

const DETAIL_COLUMNS=`guide_type,multi_city,number_of_days,estimated_budget::text AS estimated_budget,budget_currency,budget_estimate_public,budget_type,budget_tier,
 best_time_to_visit,categories,tags,tips_notes,place_snapshot,location_entity_id,to_char(start_date,'YYYY-MM-DD') AS start_date,
 public_sections,related_post_url`;

/**
 * The guide's own fields, or null when the collection has none yet.
 *
 * estimated_budget comes back as text, not a number: numeric(14,3) through a JavaScript
 * double is exactly the rounding the contract's decimal strings exist to avoid.
 */
export async function readGuideDetails(db:Pick<Pool,'query'>,collectionId:string,accountId:string):Promise<GuideCollectionDetails|null>{
 const row=(await db.query(`SELECT ${DETAIL_COLUMNS} FROM guide_collection_details WHERE collection_id=$1 AND account_id=$2`,[collectionId,accountId])).rows[0];
 if(!row)return null;
 const parsed=guideCollectionDetailsSchema.safeParse({
  guideType:row.guide_type,multiCity:row.multi_city,numberOfDays:row.number_of_days,
  estimatedBudget:row.estimated_budget===null?null:amountText(row.estimated_budget,row.budget_currency),budgetCurrency:row.budget_currency,
  budgetEstimatePublic:row.budget_estimate_public??false,budgetType:row.budget_type,budgetTier:row.budget_tier,startDate:row.start_date,
  publicSections:row.public_sections??{transport:true,stay:true,tips:true},
  bestTimeToVisit:row.best_time_to_visit,categories:row.categories,tags:row.tags,tipsNotes:row.tips_notes,
  place:row.place_snapshot,locationEntityId:row.location_entity_id,relatedPostUrl:row.related_post_url??undefined,
 });
 // Stored content that no longer satisfies the contract is a 422 rather than a silent
 // coercion: returning a half-understood guide is how an editor saves back a guide with
 // fields quietly emptied.
 if(!parsed.success)throw new RecommendationFailure(422,'Invalid stored guide details');
 return parsed.data;
}

export async function countGuideSections(db:Pick<Pool,'query'>,collectionId:string,accountId:string):Promise<number>{
 return Number((await db.query('SELECT count(*)::int AS count FROM guide_sections WHERE collection_id=$1 AND account_id=$2 AND archived_at IS NULL',
  [collectionId,accountId])).rows[0].count);
}

export function toPlanSectionDto(row:Record<string,unknown>){
 const blocks=guideReadableBlocksSchema.safeParse(row.blocks);
 if(!blocks.success||row.block_version!==blocks.data.version)
  throw new RecommendationFailure(422,'Unsupported guide section block version','UNSUPPORTED_GUIDE_VERSION');
 return guidePlanSectionSchema.parse({
  id:row.id,collectionId:row.collection_id,title:row.title,description:row.description,
  displayOrder:row.display_order,blocks:blocks.data,archived:row.archived_at!==null,
  createdAt:(row.created_at as Date).toISOString(),updatedAt:(row.updated_at as Date).toISOString(),
 });
}
function toSectionDto(row:Record<string,unknown>):GuideSectionDto{
 const section=toPlanSectionDto(row);
 if(section.blocks.version!==GUIDE_SECTION_BLOCK_VERSION)
  throw new RecommendationFailure(422,'Open this Guide with the current editor','UNSUPPORTED_GUIDE_VERSION');
 return {...section,blocks:section.blocks};
}

/**
 * One page of sections in the owner's order.
 *
 * The cursor is the last display_order seen rather than an offset, so inserting a section
 * mid-walk cannot make the next page skip or repeat one.
 */
export async function queryGuideSectionRows(db:Pick<Pool,'query'>,collectionId:string,accountId:string,
 options:{afterOrder?:number;limit?:number;includeArchived?:boolean}={}){
 const limit=Math.min(options.limit??GUIDE_SECTION_PAGE_LIMIT,GUIDE_SECTION_PAGE_LIMIT);
 const rows=(await db.query(`SELECT id,collection_id,title,description,display_order,block_version,blocks,archived_at,created_at,updated_at
   FROM guide_sections WHERE collection_id=$1 AND account_id=$2 AND display_order>$3
   ${options.includeArchived?'':'AND archived_at IS NULL'}
   ORDER BY display_order LIMIT $4`,[collectionId,accountId,options.afterOrder??-1,limit+1])).rows;
 return rows;
}

export async function readGuideSectionPage(db:Pick<Pool,'query'>,collectionId:string,accountId:string,
 options:{afterOrder?:number;limit?:number;includeArchived?:boolean}={}):Promise<{sections:GuideSectionDto[];nextCursor:number|null}>{
 const limit=Math.min(options.limit??GUIDE_SECTION_PAGE_LIMIT,GUIDE_SECTION_PAGE_LIMIT);
 const rows=await queryGuideSectionRows(db,collectionId,accountId,options);
 const page=rows.slice(0,limit).map(toSectionDto);
 return {sections:page,nextCursor:rows.length>limit?page[page.length-1].displayOrder:null};
}

/**
 * Locks the guide and returns its current revision, refusing a write composed against an
 * older one.
 *
 * The lock is on the collection row, so two concurrent section writes to one guide
 * serialise rather than both reading the same revision and both believing they are
 * current. The revision itself is the category content revision that 0031 maintains, which
 * is what the owner surfaces already compare.
 */
async function lockGuideAtRevision(db:PoolClient,collectionId:string,accountId:string,expected:number,allowVersioned=false):Promise<void>{
 const guide=(await db.query(`SELECT c.id FROM collections c WHERE c.id=$1 AND c.account_id=$2 AND c.category='guides' FOR UPDATE`,
  [collectionId,accountId])).rows[0];
 if(!guide)throw new RecommendationFailure(404,'Resource unavailable');
 const current=Number((await db.query("SELECT coalesce((SELECT revision FROM account_category_content_state WHERE account_id=$1 AND category='guides'),0) AS revision",
  [accountId])).rows[0].revision);
 if(current!==expected)throw new RecommendationFailure(409,'Guide changed; reload and retry');
 const upgraded=await db.query("SELECT 1 FROM guide_sections WHERE collection_id=$1 AND block_version<>$2 LIMIT 1",
  [collectionId,GUIDE_SECTION_BLOCK_VERSION]);
 if(upgraded.rowCount&&!allowVersioned)throw new RecommendationFailure(409,'Open this Guide with the current editor','UNSUPPORTED_GUIDE_VERSION');
}

/**
 * Replaces the registry rows for one section with exactly the asset ids its blocks name.
 *
 * Delete-then-insert rather than a diff: the set is at most ten per place and the
 * correctness that matters is that the end state equals the JSON, which 0050's deferred
 * trigger checks at COMMIT either way.
 */
/** Every place snapshot in a v2 block that can carry photos. List refs and notes carry none. */
export function sectionPlaces(blocks:GuideSectionBlocks):GuideDayPlace[]{
 return [...blocks.items.flatMap(item=>item.kind==='place'?[item.place]:[]),...blocks.activities.activities,...blocks.stay.accommodations];
}

/** Call within the writer's collection lock, once the final section order is in place. */
export async function assertGuideStayCheckout(db:PoolClient,collectionId:string,accountId:string):Promise<void>{
 const {rowCount}=await db.query(`SELECT 1 FROM guide_sections arrival
  JOIN collections plan ON plan.id=arrival.collection_id AND plan.account_id=arrival.account_id
  CROSS JOIN LATERAL jsonb_array_elements(coalesce(arrival.blocks#>'{stay,checkoutDays}','[]'::jsonb)) checkout(value)
  LEFT JOIN guide_sections departure ON departure.collection_id=arrival.collection_id
   AND departure.account_id=arrival.account_id AND departure.archived_at IS NULL AND departure.id::text=(checkout.value->>'sectionId')
  WHERE arrival.collection_id=$1 AND arrival.account_id=$2 AND arrival.archived_at IS NULL
   AND (plan.trip_copy IS NOT NULL OR departure.id IS NULL OR departure.display_order<arrival.display_order)
  LIMIT 1`,[collectionId,accountId]);
 if(rowCount)throw new RecommendationFailure(...commandErrors.STAY_CHECKOUT_CONFLICT,'STAY_CHECKOUT_CONFLICT');
}

export function preserveGuideStayCheckout<T extends {stay:GuideSectionBlocks["stay"]}>(blocks:T,prior?:GuideStayCheckout[]):T{
 if(blocks.stay.checkoutDays!==undefined||!prior?.length)return blocks;
 const localIds=new Set(blocks.stay.accommodations.map(stay=>stay.localId));
 return {...blocks,stay:{...blocks.stay,checkoutDays:prior.filter(checkout=>localIds.has(checkout.localId))}};
}

export async function syncSectionPhotos(db:PoolClient,sectionId:string,accountId:string,blocks:GuideSectionBlocks):Promise<void>{
 const ids=new Set<string>();
 for(const place of sectionPlaces(blocks))
  for(const photo of place.photos)ids.add(photo.mediaId);
 await db.query('DELETE FROM guide_section_photos WHERE section_id=$1 AND account_id=$2',[sectionId,accountId]);
 const unique=Array.from(ids);
 if(!unique.length)return;
 // FOR SHARE locks the rows, so a concurrent purpose or status change serialises against
 // this check rather than racing past it into the commit.
 const usable=(await db.query(`SELECT id FROM media_assets
   WHERE id=ANY($1::uuid[]) AND account_id=$2 AND status='ready' AND purpose='guide'
     AND mime_type IN ('image/png','image/jpeg','image/gif','image/webp') AND byte_size BETWEEN 1 AND 5242880
   FOR SHARE`,[unique,accountId])).rowCount;
 if(usable!==unique.length)throw new RecommendationFailure(422,'Guide photo must be a ready owned guide image');
 await db.query(`INSERT INTO guide_section_photos(section_id,account_id,media_id)
   SELECT $1,$2,id FROM unnest($3::uuid[]) id`,[sectionId,accountId,unique]);
}

export async function writeGuideDetails(db:PoolClient,collectionId:string,accountId:string,revision:number,details:GuideCollectionDetails,
 allowBudgetEstimateConsent=false,allowVersioned=false):Promise<void>{
 await lockGuideAtRevision(db,collectionId,accountId,revision,allowVersioned);
 const prior=(await db.query<{budget_estimate_public:boolean}>(
  "SELECT budget_estimate_public FROM guide_collection_details WHERE collection_id=$1 AND account_id=$2",[collectionId,accountId])).rows[0];
 const budgetEstimatePublic=allowBudgetEstimateConsent?details.budgetEstimatePublic:(prior?.budget_estimate_public??false);
 try{
  await db.query(`INSERT INTO guide_collection_details(collection_id,account_id,guide_type,multi_city,number_of_days,
    estimated_budget,budget_currency,budget_estimate_public,public_sections,budget_type,best_time_to_visit,categories,tags,tips_notes,place_snapshot,location_entity_id,budget_tier,start_date,related_post_url)
   VALUES($1,$2,$3,$4,$5,$6::numeric,$7,$8,$9::jsonb,$10,$11::jsonb,$12::jsonb,$13::jsonb,$14::jsonb,$15::jsonb,$16,$17,$18::date,$19)
   ON CONFLICT(collection_id) DO UPDATE SET guide_type=excluded.guide_type,multi_city=excluded.multi_city,
    number_of_days=excluded.number_of_days,estimated_budget=excluded.estimated_budget,budget_currency=excluded.budget_currency,
    budget_estimate_public=excluded.budget_estimate_public,
    public_sections=excluded.public_sections,
    budget_type=excluded.budget_type,best_time_to_visit=excluded.best_time_to_visit,categories=excluded.categories,
    tags=excluded.tags,tips_notes=excluded.tips_notes,place_snapshot=excluded.place_snapshot,
    location_entity_id=excluded.location_entity_id,budget_tier=excluded.budget_tier,start_date=excluded.start_date,
    related_post_url=CASE WHEN $20::boolean THEN excluded.related_post_url ELSE guide_collection_details.related_post_url END`,
   [collectionId,accountId,details.guideType,details.multiCity,details.numberOfDays,details.estimatedBudget,
    details.budgetCurrency,budgetEstimatePublic,JSON.stringify(details.publicSections??{transport:true,stay:true,tips:true}),details.budgetType,JSON.stringify(details.bestTimeToVisit),JSON.stringify(details.categories),
    JSON.stringify(details.tags),details.tipsNotes===null?null:JSON.stringify(details.tipsNotes),
    JSON.stringify(details.place),details.locationEntityId,details.budgetTier,details.startDate,
    details.relatedPostUrl??null,details.relatedPostUrl!==undefined]);
 }catch(error){mapWriteFailure(error);}
}

/**
 * Inserts a section, optionally at a position, shifting the sections after it.
 *
 * The shift runs before the insert and both are in the caller's transaction, so the
 * deferrable unique on (collection_id,display_order) permits the moment in between where
 * two rows share a position.
 */
type SectionBudget=GuideSectionBlocks["budget"];

export function prepareGuideSectionBudget<T extends {budget:SectionBudget}>(blocks:T,
 prior:SectionBudget["standalone"],allowStandaloneExpenses:boolean):T {
 const {standalone:requested,...budget}=blocks.budget;
 const standalone=requested??prior;
 const expenseValues=(entries:SectionBudget["standalone"])=>JSON.stringify(
  (entries??[]).map(({localId,name,budgetAmount,budgetCurrency})=>[localId,name,budgetAmount,budgetCurrency]));
 if(requested!==undefined&&!allowStandaloneExpenses&&expenseValues(standalone)!==expenseValues(prior))
  throw new RecommendationFailure(422,'Standalone Guide expenses are unavailable');
 return {...blocks,budget:standalone?.length?{...budget,standalone}:budget};
}

export async function createGuideSection(db:PoolClient,collectionId:string,accountId:string,revision:number,
 input:{title:string;description:string|null;blocks:GuideSectionBlocks;position?:number;id?:string;deferCheckoutValidation?:boolean},allowStandaloneExpenses=true):Promise<string>{
 const blocks=prepareGuideSectionBudget(input.blocks,undefined,allowStandaloneExpenses);
 await lockGuideAtRevision(db,collectionId,accountId,revision);
 const count=await countGuideSections(db,collectionId,accountId);
 if(count>=GUIDE_SECTION_LIMIT)throw new RecommendationFailure(422,'Guide already holds the maximum number of sections');
 const position=input.position===undefined?count:Math.min(input.position,count);
 try{
  if(position<count)await db.query('UPDATE guide_sections SET display_order=display_order+1 WHERE collection_id=$1 AND account_id=$2 AND display_order>=$3',
   [collectionId,accountId,position]);
  const id=(await db.query(`INSERT INTO guide_sections(collection_id,account_id,display_order,block_version,title,description,blocks,id)
    VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,coalesce($8::uuid,gen_random_uuid())) RETURNING id`,
   [collectionId,accountId,position,GUIDE_SECTION_BLOCK_VERSION,input.title,input.description,JSON.stringify(blocks),input.id??null])).rows[0].id as string;
  await syncSectionPhotos(db,id,accountId,blocks);
  if(blocks.stay.checkoutDays?.length&&!input.deferCheckoutValidation)await assertGuideStayCheckout(db,collectionId,accountId);
  return id;
 }catch(error){mapWriteFailure(error);}
}

/**
 * Replaces one section's title, description and complete block state.
 *
 * There is no partial block patch on purpose. Each micro editor assembles the whole
 * validated block from its form, so a field the modal does not show cannot arrive as a
 * null that erases what another modal wrote.
 */
export async function updateGuideSection(db:PoolClient,collectionId:string,accountId:string,revision:number,
 sectionId:string,input:{title:string;description:string|null;blocks:GuideSectionBlocks;deferCheckoutValidation?:boolean},allowStandaloneExpenses=true):Promise<void>{
 await lockGuideAtRevision(db,collectionId,accountId,revision);
 try{
  let prior:SectionBudget["standalone"];
  let dayTips=input.blocks.dayTips;
  let priorCheckout:GuideStayCheckout[]|undefined;
  if(input.blocks.budget.standalone===undefined||!allowStandaloneExpenses||dayTips===undefined||input.blocks.stay.checkoutDays===undefined){
   const {rows:[row]}=await db.query(`SELECT blocks#>'{budget,standalone}' AS standalone,blocks->'dayTips' AS day_tips,
    blocks#>'{stay,checkoutDays}' AS checkout_days
    FROM guide_sections WHERE id=$3 AND collection_id=$1 AND account_id=$2`,[collectionId,accountId,sectionId]);
   if(!row) throw new RecommendationFailure(404,'Resource unavailable');
   prior=row.standalone??undefined;
   dayTips??=row.day_tips??undefined;
   priorCheckout=row.checkout_days??undefined;
  }
  const blocks=preserveGuideStayCheckout(prepareGuideSectionBudget(input.blocks,prior,allowStandaloneExpenses),priorCheckout);
  const checked=guideSectionBlocksSchema.safeParse(dayTips===undefined?blocks:{...blocks,dayTips});
  if(!checked.success) throw new RecommendationFailure(422,checked.error.issues[0]?.message??'Invalid Guide section');
  // The collection_id in the predicate is what makes a section id from another guide a
  // 404 rather than a cross-guide write.
  const result=await db.query(`UPDATE guide_sections SET title=$4,description=$5,blocks=$6::jsonb,block_version=$7,updated_at=now()
    WHERE id=$3 AND collection_id=$1 AND account_id=$2`,
   [collectionId,accountId,sectionId,input.title,input.description,JSON.stringify(checked.data),GUIDE_SECTION_BLOCK_VERSION]);
  if(!result.rowCount)throw new RecommendationFailure(404,'Resource unavailable');
  await syncSectionPhotos(db,sectionId,accountId,checked.data);
  if(checked.data.stay.checkoutDays?.length&&!input.deferCheckoutValidation)await assertGuideStayCheckout(db,collectionId,accountId);
 }catch(error){
  if(error instanceof RecommendationFailure)throw error;
  mapWriteFailure(error);
 }
}

/**
 * Reorders every section in one transaction.
 *
 * The caller names the complete new order, and a list that is not exactly the guide's
 * current section set is refused: a reorder composed against a guide someone has since
 * added a section to fails loudly instead of dropping that section to the end. The
 * renumber passes through duplicate positions, which only the deferrable unique allows.
 */
export async function reorderGuideSections(db:PoolClient,collectionId:string,accountId:string,revision:number,sectionIds:string[]):Promise<void>{
 await lockGuideAtRevision(db,collectionId,accountId,revision);
 const present=(await db.query('SELECT id FROM guide_sections WHERE collection_id=$1 AND account_id=$2 ORDER BY display_order',
  [collectionId,accountId])).rows.map(row=>row.id as string);
 if(present.length!==sectionIds.length||present.some(id=>!sectionIds.includes(id)))
  throw new RecommendationFailure(409,'Guide sections changed; reload and retry');
 try{
  await db.query(`UPDATE guide_sections s SET display_order=ordered.ordinal-1,updated_at=now()
    FROM unnest($3::uuid[]) WITH ORDINALITY AS ordered(id,ordinal)
    WHERE s.id=ordered.id AND s.collection_id=$1 AND s.account_id=$2`,[collectionId,accountId,sectionIds]);
  await assertGuideStayCheckout(db,collectionId,accountId);
 }catch(error){mapWriteFailure(error);}
}

type Day={id:string;displayOrder:number;title:string;description:string|null;blocks:GuideSectionBlocks};

async function lockedDays(db:PoolClient,collectionId:string,accountId:string):Promise<Day[]>{
 const rows=(await db.query(`SELECT id,display_order,title,description,block_version,blocks FROM guide_sections
  WHERE collection_id=$1 AND account_id=$2 AND archived_at IS NULL ORDER BY display_order FOR UPDATE`,[collectionId,accountId])).rows;
 return rows.map(r=>{
  const blocks=guideSectionBlocksSchema.safeParse(r.blocks);
  if(r.block_version!==GUIDE_SECTION_BLOCK_VERSION||!blocks.success)throw new RecommendationFailure(422,'Unsupported guide section block version');
  return {id:r.id,displayOrder:r.display_order,title:r.title,description:r.description,blocks:blocks.data};
 });
}
function dayOf(days:Day[],sectionId:string):Day{
 const day=days.find(d=>d.id===sectionId);
 if(!day)throw new RecommendationFailure(404,'Resource unavailable');
 return day;
}
async function writeBlocks(db:PoolClient,accountId:string,day:Day,blocks:GuideSectionBlocks):Promise<void>{
 const parsed=guideSectionBlocksSchema.safeParse(blocks);
 if(!parsed.success)throw new RecommendationFailure(422,'Invalid guide section');
 try{
  await db.query('UPDATE guide_sections SET blocks=$3::jsonb,updated_at=now() WHERE id=$1 AND account_id=$2',[day.id,accountId,JSON.stringify(parsed.data)]);
  await syncSectionPhotos(db,day.id,accountId,parsed.data);
 }catch(error){if(error instanceof RecommendationFailure)throw error;mapWriteFailure(error);}
}
/** GD-20/24: Manage's day count is the live day count, written in the same command. */
async function syncNumberOfDays(db:PoolClient,collectionId:string,accountId:string):Promise<void>{
 await db.query(`INSERT INTO guide_collection_details(collection_id,account_id,number_of_days)
  SELECT $1,$2,count(*)::int FROM guide_sections WHERE collection_id=$1 AND account_id=$2 AND archived_at IS NULL
  ON CONFLICT(collection_id) DO UPDATE SET number_of_days=excluded.number_of_days`,[collectionId,accountId]);
}
async function renumber(db:PoolClient,collectionId:string,accountId:string,ids:string[]):Promise<void>{
 await db.query(`UPDATE guide_sections s SET display_order=o.ordinal-1,updated_at=now() FROM unnest($3::uuid[]) WITH ORDINALITY AS o(id,ordinal)
  WHERE s.id=o.id AND s.collection_id=$1 AND s.account_id=$2`,[collectionId,accountId,ids]);
}
/** Items, transport and budget lose an entry together, so no segment or price points at nothing. */
function withoutItem(blocks:GuideSectionBlocks,localId:string):GuideSectionBlocks{
 return {...blocks,items:blocks.items.filter(i=>i.localId!==localId),
  transport:{segments:blocks.transport.segments.filter(s=>s.fromLocalId!==localId&&s.toLocalId!==localId)},
  budget:{...blocks.budget,entries:blocks.budget.entries.filter(e=>e.localId!==localId)}};
}
const insertAt=<T,>(list:readonly T[],index:number,value:T)=>[...list.slice(0,index),value,...list.slice(index)];
const freshId=()=>randomUUID();

export async function addGuideDay(db:PoolClient,collectionId:string,accountId:string,revision:number,input:{at?:number;title:string}):Promise<string>{
 const id=await createGuideSection(db,collectionId,accountId,revision,{title:input.title,description:null,blocks:guideEmptySectionBlocks,position:input.at});
 await syncNumberOfDays(db,collectionId,accountId);
 return id;
}
export async function moveGuideDay(db:PoolClient,collectionId:string,accountId:string,revision:number,sectionId:string,toIndex:number):Promise<void>{
 await lockGuideAtRevision(db,collectionId,accountId,revision);
 const days=await lockedDays(db,collectionId,accountId);
 dayOf(days,sectionId);
 const rest=days.map(d=>d.id).filter(id=>id!==sectionId);
 try{
  await renumber(db,collectionId,accountId,insertAt(rest,Math.min(toIndex,rest.length),sectionId));
  await assertGuideStayCheckout(db,collectionId,accountId);
 }catch(error){mapWriteFailure(error);}
}
/** A copy with new entry handles, so moving an item later never confuses the two days. */
export async function duplicateGuideDay(db:PoolClient,collectionId:string,accountId:string,revision:number,sectionId:string):Promise<string>{
 await lockGuideAtRevision(db,collectionId,accountId,revision);
 const days=await lockedDays(db,collectionId,accountId);
 const source=dayOf(days,sectionId);
 const duplicateId=freshId();
 const map=new Map<string,string>();
 const remap=(id:string)=>{if(!map.has(id))map.set(id,freshId());return map.get(id)!;};
 const b=source.blocks;
 const blocks:GuideSectionBlocks={...b,
  items:b.items.map(i=>i.kind==='place'?{...i,localId:remap(i.localId),place:{...i.place,localId:remap(i.localId)}}:{...i,localId:remap(i.localId)}),
  stay:{accommodations:b.stay.accommodations.map(p=>({...p,localId:remap(p.localId)})),
   ...(b.stay.checkoutDays&&{checkoutDays:b.stay.checkoutDays.map(checkout=>({
    localId:remap(checkout.localId),sectionId:checkout.sectionId===sectionId?duplicateId:checkout.sectionId,
   }))})},
  ...(b.dayTips&&{dayTips:b.dayTips.map(tip=>({...tip,localId:freshId()}))}),
  activities:{activities:b.activities.activities.map(p=>({...p,localId:remap(p.localId)}))},
  transport:{segments:b.transport.segments.map(s=>({...s,fromLocalId:remap(s.fromLocalId),toLocalId:remap(s.toLocalId)}))},
  budget:{entries:b.budget.entries.map(e=>({...e,localId:remap(e.localId)})),
   ...(b.budget.standalone&&{standalone:b.budget.standalone.map(expense=>({...expense,localId:freshId()}))})},
  packingList:{items:b.packingList.items.map(i=>({...i,localId:freshId()}))},
  preTasks:{items:b.preTasks.items.map(i=>({...i,localId:freshId()}))},
 };
 // createGuideSection re-locks at the same revision inside this transaction; the revision has not moved yet.
 const id=await createGuideSection(db,collectionId,accountId,revision,{id:duplicateId,title:source.title,
  description:source.description,blocks,position:source.displayOrder+1});
 await syncNumberOfDays(db,collectionId,accountId);
 return id;
}
export async function clearGuideDay(db:PoolClient,collectionId:string,accountId:string,revision:number,sectionId:string):Promise<void>{
 await lockGuideAtRevision(db,collectionId,accountId,revision);
 const day=dayOf(await lockedDays(db,collectionId,accountId),sectionId);
 const itemIds=new Set(day.blocks.items.map(i=>i.localId));
 await writeBlocks(db,accountId,day,{...day.blocks,items:[],
  transport:{segments:day.blocks.transport.segments.filter(s=>!itemIds.has(s.fromLocalId)&&!itemIds.has(s.toLocalId))},
  budget:{...day.blocks.budget,entries:day.blocks.budget.entries.filter(e=>!itemIds.has(e.localId))}});
}
export async function deleteGuideDay(db:PoolClient,collectionId:string,accountId:string,revision:number,sectionId:string):Promise<void>{
 await lockGuideAtRevision(db,collectionId,accountId,revision);
 const days=await lockedDays(db,collectionId,accountId);
 dayOf(days,sectionId);
 if(days.length<=1)throw new RecommendationFailure(422,'A guide needs at least one day');
 await deleteGuideSection(db,collectionId,accountId,revision,sectionId);
 await syncNumberOfDays(db,collectionId,accountId);
}
export async function addGuideDayItem(db:PoolClient,collectionId:string,accountId:string,revision:number,sectionId:string,item:GuideDayItem,at?:number):Promise<void>{
 await lockGuideAtRevision(db,collectionId,accountId,revision);
 const day=dayOf(await lockedDays(db,collectionId,accountId),sectionId);
 if(day.blocks.items.length>=GUIDE_DAY_ITEM_LIMIT)throw new RecommendationFailure(422,'This day is full');
 await writeBlocks(db,accountId,day,{...day.blocks,items:insertAt(day.blocks.items,Math.min(at??day.blocks.items.length,day.blocks.items.length),item)});
}
/** GD-26/27: one atomic move within or across days. Transport touching the item stays behind; its price travels with it. */
export async function moveGuideDayItem(db:PoolClient,collectionId:string,accountId:string,revision:number,
 input:{fromSectionId:string;localId:string;toSectionId:string;toIndex:number}):Promise<void>{
 await lockGuideAtRevision(db,collectionId,accountId,revision);
 const days=await lockedDays(db,collectionId,accountId);
 const from=dayOf(days,input.fromSectionId),to=dayOf(days,input.toSectionId);
 const item=from.blocks.items.find(i=>i.localId===input.localId);
 if(!item)throw new RecommendationFailure(404,'Resource unavailable');
 if(from.id===to.id){
  const rest=from.blocks.items.filter(i=>i.localId!==input.localId);
  await writeBlocks(db,accountId,from,{...from.blocks,items:insertAt(rest,Math.min(input.toIndex,rest.length),item)});
  return;
 }
 if(to.blocks.items.length>=GUIDE_DAY_ITEM_LIMIT)throw new RecommendationFailure(422,'This day is full');
 const price=from.blocks.budget.entries.filter(e=>e.localId===input.localId);
 await writeBlocks(db,accountId,from,withoutItem(from.blocks,input.localId));
 await writeBlocks(db,accountId,to,{...to.blocks,items:insertAt(to.blocks.items,Math.min(input.toIndex,to.blocks.items.length),item),
  budget:{...to.blocks.budget,entries:[...to.blocks.budget.entries,...price]}});
}
export async function setGuideDayItemTimeLabel(db:PoolClient,collectionId:string,accountId:string,revision:number,sectionId:string,localId:string,timeLabel:GuideTimeLabel|null):Promise<void>{
 await lockGuideAtRevision(db,collectionId,accountId,revision);
 const day=dayOf(await lockedDays(db,collectionId,accountId),sectionId);
 if(!day.blocks.items.some(i=>i.localId===localId))throw new RecommendationFailure(404,'Resource unavailable');
 await writeBlocks(db,accountId,day,{...day.blocks,items:day.blocks.items.map(i=>i.localId===localId?{...i,timeLabel}:i)});
}
export async function setGuideDayNoteText(db:PoolClient,collectionId:string,accountId:string,revision:number,sectionId:string,localId:string,text:string):Promise<void>{
 await lockGuideAtRevision(db,collectionId,accountId,revision);
 const day=dayOf(await lockedDays(db,collectionId,accountId),sectionId);
 const target=day.blocks.items.find(i=>i.localId===localId);
 if(!target)throw new RecommendationFailure(404,'Resource unavailable');
 if(target.kind!=='note')throw new RecommendationFailure(422,'Only a note has text');
 await writeBlocks(db,accountId,day,{...day.blocks,items:day.blocks.items.map(i=>i.localId===localId&&i.kind==='note'?{...i,text}:i)});
}
/** GD-30: removes the day item only; the source list item is never touched. */
export async function removeGuideDayItem(db:PoolClient,collectionId:string,accountId:string,revision:number,sectionId:string,localId:string):Promise<void>{
 await lockGuideAtRevision(db,collectionId,accountId,revision);
 const day=dayOf(await lockedDays(db,collectionId,accountId),sectionId);
 if(!day.blocks.items.some(i=>i.localId===localId))throw new RecommendationFailure(404,'Resource unavailable');
 await writeBlocks(db,accountId,day,withoutItem(day.blocks,localId));
}

/**
 * Deletes a section and closes the gap it leaves.
 *
 * Its photo registry rows go with it by cascade, which releases their RESTRICT on the
 * assets; the assets themselves stay, because the creator deleted a day of the itinerary,
 * not their photographs.
 */
export async function deleteGuideSection(db:PoolClient,collectionId:string,accountId:string,revision:number,sectionId:string):Promise<void>{
 await lockGuideAtRevision(db,collectionId,accountId,revision);
 const row=(await db.query('SELECT display_order FROM guide_sections WHERE id=$1 AND collection_id=$2 AND account_id=$3',
  [sectionId,collectionId,accountId])).rows[0];
 if(!row)throw new RecommendationFailure(404,'Resource unavailable');
 await db.query('DELETE FROM guide_sections WHERE id=$1 AND collection_id=$2 AND account_id=$3',[sectionId,collectionId,accountId]);
 await db.query('UPDATE guide_sections SET display_order=display_order-1 WHERE collection_id=$1 AND account_id=$2 AND display_order>$3',
  [collectionId,accountId,row.display_order]);
 await assertGuideStayCheckout(db,collectionId,accountId);
}

/** The guide's cover, which is an ordinary collection cover in the 'cover' slot. */
export async function readGuideCoverMediaId(db:Pick<Pool,'query'>,collectionId:string,accountId:string):Promise<string|null>{
 const row=(await db.query("SELECT media_id FROM collection_media WHERE collection_id=$1 AND account_id=$2 AND slot='cover'",
  [collectionId,accountId])).rows[0];
 return row?row.media_id as string:null;
}

/**
 * Attaches a new cover, replacing any existing one.
 *
 * Two things make a failed replacement safe here, and it is worth being precise about
 * which does the work.
 *
 * What protects the original is that this is ONE transaction: an upsert that fails rolls
 * back and the existing cover row is untouched, still attached and still served. The
 * statement order is not what saves it - verified by mutation, since deleting the old row
 * first and then failing the insert leaves the original in place just the same.
 *
 * What this function never does is retire the old asset's bytes. It returns the previous
 * id and leaves the asset alone, so the decision to delete it happens later, outside this
 * transaction, once the new cover is committed. That is the real difference from the
 * Strapi path, where deletion was a separate HTTP call issued BEFORE the upload and
 * committed independently of it - so a failed upload left the guide with no image at all.
 */
export async function attachGuideCover(db:PoolClient,collectionId:string,accountId:string,revision:number,mediaId:string|null,allowVersioned=false):Promise<string|null>{
 await lockGuideAtRevision(db,collectionId,accountId,revision,allowVersioned);
 const previous=await readGuideCoverMediaId(db,collectionId,accountId);
 if(previous===mediaId)return null;
 try{
  if(mediaId===null){
   await db.query("DELETE FROM collection_media WHERE collection_id=$1 AND account_id=$2 AND slot='cover'",[collectionId,accountId]);
  }else{
   await db.query(`INSERT INTO collection_media(collection_id,account_id,slot,media_id) VALUES($1,$2,'cover',$3)
   ON CONFLICT(collection_id,slot) DO UPDATE SET media_id=excluded.media_id`,[collectionId,accountId,mediaId]);
  }
 }catch(error){mapWriteFailure(error);}
 return previous;
}
