import type {Pool} from "pg";

type Db=Pick<Pool,"query">;
type GuideSummary={dayCount:number;stopCount:number;canPublish:boolean;reason:"MAPPED_STOP_REQUIRED"|null};

/** Read only itinerary stops. Advice, destination labels and archived days do not qualify. */
export async function guidePublication(db:Db,collectionId:string):Promise<GuideSummary>{
  const {rows:[row]}=await db.query<{guide_type:string|null;day_count:number;stop_count:number}>([
    "SELECT d.guide_type,",
    "(SELECT count(*)::int FROM guide_sections WHERE collection_id=c.id AND archived_at IS NULL) AS day_count,",
    "(SELECT count(*)::int FROM guide_sections s",
    "CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(s.blocks->'items')='array' THEN s.blocks->'items' ELSE '[]'::jsonb END) item",
    "CROSS JOIN LATERAL (SELECT item#>'{place,geometry,location}' point) g",
    "WHERE s.collection_id=c.id AND s.archived_at IS NULL AND item->>'kind'='place'",
    "AND jsonb_typeof(g.point->'lat')='number' AND jsonb_typeof(g.point->'lng')='number'",
    "AND CASE WHEN jsonb_typeof(g.point->'lat')='number' AND jsonb_typeof(g.point->'lng')='number'",
    "THEN (g.point->>'lat')::numeric BETWEEN -90 AND 90 AND (g.point->>'lng')::numeric BETWEEN -180 AND 180 ELSE false END) AS stop_count",
    "FROM collections c LEFT JOIN guide_collection_details d ON d.collection_id=c.id",
    "WHERE c.id=$1 AND c.category='guides' AND c.archived_at IS NULL",
  ].join(" "),[collectionId]);
  const stopCount=row?.stop_count??0;
  const canPublish=row?.guide_type!=="itinerary"||stopCount>0;
  return {dayCount:row?.day_count??0,stopCount,canPublish,reason:canPublish?null:"MAPPED_STOP_REQUIRED"};
}

/** Return null if the current editor no longer owns an active session for this Guide. */
export async function violatesGuidePublication(db:Db,collectionId:string,userId:string,sessionId:string|null):Promise<boolean|null>{
  const {rows:[row]}=await db.query<{required:boolean|null}>(
    "SELECT public.phase1_guide_mapped_stop_required($1,$2,$3) AS required",[collectionId,userId,sessionId]);
  if(row.required===null)return null;
  return row.required&&!(await guidePublication(db,collectionId)).canPublish;
}
