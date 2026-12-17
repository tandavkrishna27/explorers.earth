import type {z} from "zod";
import type {publicRegionChoice} from "../../../shared/phase1/explore";

type RegionChoice=NonNullable<z.infer<typeof publicRegionChoice>["region"]>;
export type ExploreOriginRegion=RegionChoice & {parentKey:string|null};
export type ExploreOriginEndorsement={
  targetId:string;
  listId:string;
  authorId:string;
  publicRegion:RegionChoice|null;
};

type OriginCount={targetId:string;authorCount:number};

/** Independent reference for verifying regional counts from an eligible fixture. */
export function countExploreOrigins(
  endorsements:Iterable<ExploreOriginEndorsement>,
  regions:ReadonlyMap<string,ExploreOriginRegion>,
  mode:"items"|"lists",
  area?:string,
):OriginCount[]{
  function matchesArea(choice:RegionChoice){
    let region=regions.get(choice.regionKey);
    if(!region||region.precision!==choice.precision)return false;
    if(area===undefined)return true;
    const visited=new Set<string>();
    while(region&&!visited.has(region.regionKey)){
      if(region.regionKey===area)return true;
      visited.add(region.regionKey);
      region=region.parentKey===null?undefined:regions.get(region.parentKey);
    }
    return false;
  }

  const authorsByTarget=new Map<string,Set<string>>();
  for(const endorsement of endorsements){
    if(area!==undefined&&(!endorsement.publicRegion||!matchesArea(endorsement.publicRegion)))continue;
    const targetId=mode==="items"?endorsement.targetId:endorsement.listId;
    const authors=authorsByTarget.get(targetId)??new Set<string>();
    authors.add(endorsement.authorId);
    authorsByTarget.set(targetId,authors);
  }
  return Array.from(authorsByTarget,([targetId,authors])=>({targetId,authorCount:authors.size}))
    .sort((a,b)=>a.targetId.localeCompare(b.targetId));
}
