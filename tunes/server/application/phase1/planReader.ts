import {entryVisibility} from "../../publicProfile/publicGuidesProjection";
import {guidePublication} from "./guidePublication";
import {createHmac,timingSafeEqual} from "node:crypto";
import type {Pool,PoolClient} from "pg";
import {z} from "zod";
import {guidePlanPageSchema,GUIDE_SECTION_PAGE_LIMIT,type GuidePlanPage} from "../../../shared/explorersGuideContract";
import {countGuideSections,queryGuideSectionRows,readGuideCoverMediaId,readGuideDetails,toPlanSectionDto} from "../../repositories/guideRepository";
import {RecommendationFailure} from "../../repositories/explorersRecommendationRepository";
import type {Actor} from "../actor";
import {authorizeOperation} from "../authorization";
import {emptyGuideDetails} from "../guides";
import {OWNER_PAGE_BYTES} from "../ownerContent";

const querySchema=z.strictObject({cursor:z.string().regex(/^[A-Za-z0-9_-]+$/).max(1024).optional()});
const cursorSchema=z.strictObject({
 accountId:z.uuid(),collectionId:z.uuid(),collectionRevision:z.int().positive(),
 legacyRevision:z.int().nonnegative(),after:z.int().nonnegative()
});
type Cursor=z.infer<typeof cursorSchema>;

async function current(db:Pick<Pool,'query'>,accountId:string,collectionId:string){
 const {rows:[row]}=await db.query(
  "SELECT c.revision AS collection,coalesce(cs.revision,0) AS legacy FROM collections c "+
  "LEFT JOIN account_category_content_state cs ON cs.account_id=c.account_id AND cs.category='guides' "+
  "WHERE c.id=$1 AND c.account_id=$2 AND c.category='guides' AND c.archived_at IS NULL",[collectionId,accountId]);
 if(!row) throw new RecommendationFailure(404,"Guide unavailable");
 return {collectionRevision:Number(row.collection),legacyRevision:Number(row.legacy)};
}

export class PlanReader {
 constructor(private readonly pool:Pool,private readonly secret:string){}

 private signature(buffer:Buffer){
  return createHmac("sha256",this.secret).update("phase1.guide.page").update(buffer).digest();
 }

 private encode(cursor:Cursor){
  const payload=Buffer.from(JSON.stringify(cursor));
  return Buffer.concat([this.signature(payload),payload]).toString("base64url");
 }

 private decode(cursor:string):Cursor{
  try{
   const bytes=Buffer.from(cursor,"base64url");
   const payload=bytes.subarray(32);
   if(!timingSafeEqual(this.signature(payload),bytes.subarray(0,32))) throw Error("Invalid signature");
   return cursorSchema.parse(JSON.parse(payload.toString()));
  }catch{
   throw new RecommendationFailure(422,"Invalid Guide page cursor");
  }
 }

 private async snapshot(client:PoolClient,actor:Actor,collectionId:string,cursor?:Cursor):Promise<GuidePlanPage>{
  const {accountId}=actor;
  const observed=await current(client,accountId,collectionId);
  if(cursor&&(cursor.accountId!==accountId||cursor.collectionId!==collectionId||
   cursor.collectionRevision!==observed.collectionRevision||cursor.legacyRevision!==observed.legacyRevision))
   throw new RecommendationFailure(409,"Guide changed while loading");
  const rows=await queryGuideSectionRows(client,collectionId,accountId,{afterOrder:cursor?.after});
  const sectionCount=await countGuideSections(client,collectionId,accountId);
  const details=await readGuideDetails(client,collectionId,accountId)??emptyGuideDetails;
  const coverMediaId=await readGuideCoverMediaId(client,collectionId,accountId);
  const publication=await guidePublication(client,collectionId);
  const page:GuidePlanPage={publication,collectionId,...observed,details,coverMediaId,sections:[],sectionCount,nextCursor:null};
  const copied=(await client.query("SELECT guide_is_copy FROM collections WHERE id=$1",[collectionId])).rows[0];
  const hidden=new Set(copied?.guide_is_copy?(await entryVisibility(client,rows.map(row=>row.id)))
    .filter(ref=>ref.source_required&&!ref.visible).map(ref=>ref.section_id+"/"+ref.local_id):[]);
  for(const [index,row] of rows.slice(0,GUIDE_SECTION_PAGE_LIMIT).entries()){
   const section=toPlanSectionDto(row);
   if(section.blocks.version==="guide-section-blocks/v3"){
    section.blocks.items=section.blocks.items.map(item=>"targetId" in item&&hidden.has(section.id+"/"+item.localId)
      ?{kind:item.kind,localId:item.localId,timeLabel:item.timeLabel,targetId:item.targetId,snapshot:{title:"Unavailable item"}}
      :item);
   }
   const nextCursor=index+1<rows.length?this.encode({accountId,collectionId,...observed,after:section.displayOrder}):null;
   const next={...page,sections:[...page.sections,section],nextCursor};
   if(Buffer.byteLength(JSON.stringify({plan:next}),"utf8")>OWNER_PAGE_BYTES){
    if(!page.sections.length) throw new RecommendationFailure(413,"Guide section exceeds the response byte budget");
    break;
   }
   page.sections=next.sections;
   page.nextCursor=nextCursor;
  }
  return guidePlanPageSchema.parse(page);
 }

 async readPlan(actor:Actor,collectionId:string,query:unknown={}){
  const decoded=querySchema.safeParse(query);
  if(!z.uuid().safeParse(collectionId).success||!decoded.success)
   throw new RecommendationFailure(422,"Invalid Guide page");
  await authorizeOperation(this.pool,actor,"collections:read",actor.accountId);
  const cursor=decoded.data.cursor?this.decode(decoded.data.cursor):undefined;
  const client=await this.pool.connect();
  let page:GuidePlanPage;
  try{
   await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
   page=await this.snapshot(client,actor,collectionId,cursor);
   await client.query("COMMIT");
  }catch(error){
   await client.query("ROLLBACK").catch(()=>undefined);
   throw error;
  }finally{
   client.release();
  }
  await authorizeOperation(this.pool,actor,"collections:read",actor.accountId);
  const revision=await current(this.pool,actor.accountId,collectionId);
  if(revision.collectionRevision!==page.collectionRevision||revision.legacyRevision!==page.legacyRevision)
   throw new RecommendationFailure(409,"Guide changed while loading");
  if(page.sections.some(section=>section.blocks.version==="guide-section-blocks/v3")){
   const copy=(await this.pool.query("SELECT guide_is_copy FROM collections WHERE id=$1",[collectionId])).rows[0];
   if(copy?.guide_is_copy){
    const hidden=new Set((await entryVisibility(this.pool,page.sections.map(section=>section.id)))
      .filter(ref=>ref.source_required&&!ref.visible).map(ref=>ref.section_id+"/"+ref.local_id));
    if(page.sections.some(section=>section.blocks.items.some(item=>"targetId" in item&&
      item.snapshot.title!=="Unavailable item"&&hidden.has(section.id+"/"+item.localId))))
     throw new RecommendationFailure(409,"Guide changed while loading");
   }
  }
  return page;
 }
}
