import type {PoolClient} from "pg";
import {guideCollectionDetailsSchema,guideEmptySectionBlocks,guideSectionBlocksSchema,type GuideDayItem} from "../../../shared/explorersGuideContract";
import {emptyPlaceCollectionDetails,emptyPlaceContext,emptyPlaceDetails,placeEntityDetailsSchema} from "../../../shared/explorersPlaceContract";
import {richNoteFromEditor} from "../../../shared/explorersRichNoteContract";
import {normalizeRichNote} from "../../application/richNote";
import {parseContent} from "../../application/seedContent";
import {lockContentCategories} from "../../db/explorers-content-lock";
import {createGuideSection,writeGuideDetails} from "../../repositories/guideRepository";
import {insertPlaceDetails,writePlaceCollectionDetails,writePlaceContext} from "../../repositories/placeCatalogRepository";

type ListItem = Extract<GuideDayItem,{kind:"listItem"}>;
const escapeText=(text:string)=>text.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");

// The fixture account and the approved seed edition are already locked. Keep
// canonical writes in the publication transaction so a guest sees one edition.
export async function publishCanonicalSeedContent(db:PoolClient,accountId:string,document:unknown):Promise<void>{
  const parsed=parseContent(document);
  if(!parsed.success)throw Error("invalid_input");
  const {lists,guides}=parsed.data;
  if(lists.some(list=>list.category!=="places"||list.slug==="map"||list.items.some(item=>item.entity.kind!=="manual"))){
    throw Error("invalid_input");
  }
  const {rows:[previous]}=await db.query<{collection_ids:string[];recommendation_ids:string[]}>(`
    SELECT collection_ids,recommendation_ids FROM ops.fixture_seed_accounts WHERE account_id=$1`,[accountId]);
  if(!previous)throw Error("conflict");
  if(!lists.length&&!guides.length&&!previous.collection_ids.length)return;

  await lockContentCategories(db,accountId,["guides","places"]);
  // Only replace collections and recommendations written by this fixture.
  await db.query("DELETE FROM public.collections WHERE account_id=$1 AND id=ANY($2::uuid[])",
    [accountId,previous.collection_ids]);
  const {rows:removed}=await db.query<{entity_id:string}>(`
    DELETE FROM public.recommendations WHERE account_id=$1 AND id=ANY($2::uuid[]) RETURNING entity_id`,
    [accountId,previous.recommendation_ids]);
  await db.query(`DELETE FROM public.entities e WHERE id=ANY($1::uuid[]) AND origin='manual'
    AND NOT EXISTS(SELECT FROM public.recommendations r WHERE r.entity_id=e.id)`,[removed.map(row=>row.entity_id)]);

  for(const [category,hasContent] of [["places",lists.length>0],["guides",guides.length>0]] as const){
    await db.query(`INSERT INTO public.account_category_settings(account_id,category,is_public,display_order)
      SELECT $1,$2,$3,coalesce(max(display_order)+1,0) FROM public.account_category_settings WHERE account_id=$1
      ON CONFLICT(account_id,category) DO UPDATE SET is_public=excluded.is_public`,[accountId,category,hasContent]);
  }
  const collectionIds:string[]=[];
  const recommendationIds:string[]=[];
  async function createCollection(category:"places"|"guides",index:number,collection:{title:string;slug:string;description?:string}){
    const {rows:[created]}=await db.query<{id:string}>(`
      INSERT INTO public.collections(account_id,category,title,slug,description,visibility,publication_state,display_order)
      VALUES($1,$2,$3,$4,$5,'public','published',$6) RETURNING id`,
      [accountId,category,collection.title,collection.slug,collection.description??null,index]);
    collectionIds.push(created.id);
    return created.id;
  }

  const references=new Map<string,Map<string,Pick<ListItem,"ref"|"snapshot">>>();
  for(const [index,list] of lists.entries()){
    const collectionId=await createCollection("places",index,list);
    await writePlaceCollectionDetails(db,collectionId,accountId,emptyPlaceCollectionDetails());
    const items=new Map<string,Pick<ListItem,"ref"|"snapshot">>();
    references.set(list.key,items);
    for(const [position,item] of list.items.entries()){
      if(item.entity.kind!=="manual"||item.entity.category!=="places")throw Error("invalid_input");
      const {title,...fields}=item.entity.details;
      const details=placeEntityDetailsSchema.parse({...emptyPlaceDetails(),...fields});
      const {rows:[{id:entityId}]}=await db.query<{id:string}>(`
        INSERT INTO public.entities(kind,title,origin,search_document)
        VALUES('place',$1,'manual',to_tsvector('simple',$1)) RETURNING id`,[title]);
      await insertPlaceDetails(db,entityId,details);
      const note=item.note===undefined?null:normalizeRichNote(richNoteFromEditor(`<p>${escapeText(item.note)}</p>`));
      const {rows:[{id:recommendationId}]}=await db.query<{id:string}>(`
        INSERT INTO public.recommendations(account_id,entity_id,category,note,user_rating,publication_state)
        VALUES($1,$2,'places',$3::jsonb,$4,'published') RETURNING id`,
        [accountId,entityId,note===null?null:JSON.stringify(note),item.rating?.value??null]);
      recommendationIds.push(recommendationId);
      await writePlaceContext(db,recommendationId,accountId,emptyPlaceContext());
      await db.query(`INSERT INTO public.collection_items(collection_id,recommendation_id,account_id,category,display_order)
        VALUES($1,$2,$3,'places',$4)`,[collectionId,recommendationId,accountId,position]);
      items.set(item.key,{
        ref:{recommendationId,collectionId,category:"places"},
        snapshot:{title,collectionTitle:list.title,geometry:details.latitude!=null&&details.longitude!=null
          ?{location:{lat:details.latitude,lng:details.longitude}}:null},
      });
    }
  }

  const guideRevision=async()=>Number((await db.query(`SELECT revision FROM public.account_category_content_state
    WHERE account_id=$1 AND category='guides'`,[accountId])).rows[0].revision);
  for(const [index,guide] of guides.entries()){
    const collectionId=await createCollection("guides",index,guide);
    const details=guideCollectionDetailsSchema.parse({guideType:null,multiCity:false,numberOfDays:guide.sections.length,
      estimatedBudget:null,budgetCurrency:null,budgetType:null,bestTimeToVisit:[],categories:[],tags:[],tipsNotes:null,
      place:{},locationEntityId:null});
    await writeGuideDetails(db,collectionId,accountId,await guideRevision(),details);
    for(const section of guide.sections){
      const items=section.items.map((item):GuideDayItem=>{
        const entry={localId:item.key,timeLabel:item.timeLabel??null};
        if(item.kind==="note")return {...entry,kind:"note",text:item.text};
        if(item.kind==="place")return {...entry,kind:"place",place:{
          ...item.place,localId:item.key,formattedAddress:item.place.formattedAddress??null,
          geometry:item.place.geometry??null,tips:item.place.tips??null,types:[],photos:[],priceLevel:null,priceRange:null,
          customBudget:null,budgetAmount:null,budgetCurrency:null,source:"google",verified:false,
        }};
        const target=references.get(item.listKey)?.get(item.itemKey);
        if(!target)throw Error("invalid_input");
        return {...entry,kind:"listItem",...target};
      });
      const blocks=guideSectionBlocksSchema.parse({...guideEmptySectionBlocks,items});
      await createGuideSection(db,collectionId,accountId,await guideRevision(),{
        title:section.title,description:section.description??null,blocks,
      });
    }
  }
  await db.query("UPDATE ops.fixture_seed_accounts SET collection_ids=$2,recommendation_ids=$3 WHERE account_id=$1",
    [accountId,collectionIds,recommendationIds]);
}
