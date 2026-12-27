import {randomUUID} from "node:crypto";
import {guideEmptySectionBlocks,guideReadableBlocksSchema,GUIDE_SECTION_LIMIT} from "../../../shared/explorersGuideContract";
import type {z} from "zod/v3";

type Blocks=z.output<typeof guideReadableBlocksSchema>;
type Kind="catalogItem"|"experience"|"list";
type Selection={
  targetId:string;
  kind:Kind;
  title:string;
  source?:{collectionId:string;recommendationId:string};
};
type SourceDay={id:string;title:string;description:string|null;blocks:Blocks};
type CopiedRef={localId:string;targetId:string;sourceListId:string|null;sourceRecommendationId:string|null;sourceRequired:boolean};
type CopiedDay={id:string;title:string;description:string|null;blocks:Blocks;references:CopiedRef[]};

type Options={
  /** Omit a reference with null, or abort when it could not be resolved for review. */
  selectReference:(sectionId:string,localId:string)=>Selection|null|undefined;
  /** Explicit IDs for regular notes the caller is authorized to carry over. */
  copyNote?:(sectionId:string,localId:string)=>boolean;
  /** Section descriptions are off by default because they can contain operational instructions. */
  copyDescription?:(sectionId:string)=>boolean;
  copyStayCheckout?:boolean;
  omitSourceDetails?:boolean;
  /** Supply the already-authorized recipient-owned asset or omit the photo. */
  photoForRecipient?:(mediaId:string)=>string|undefined;
  newId?:()=>string;
};

export class TripCopyNeedsReview extends Error {}

export function blankTripPlan(days=1,newId:()=>string=randomUUID):CopiedDay[]{
  if(!Number.isInteger(days)||days<1||days>60) throw new TripCopyNeedsReview("Invalid number of days.");
  return Array.from({length:days},()=>({
    id:newId(),title:"",description:null,blocks:structuredClone(guideEmptySectionBlocks),references:[]
  }));
}

/** Inputs come from one authorized source snapshot. Each day's local IDs form a separate scope. */
export function copyTripPlan(sections:readonly SourceDay[],options:Options):CopiedDay[]{
  if(sections.length>GUIDE_SECTION_LIMIT) throw new TripCopyNeedsReview("This plan has too many sections.");
  if(new Set(sections.map(section=>section.id)).size!==sections.length) throw new TripCopyNeedsReview("Duplicate source section.");
  const newId=options.newId??randomUUID;
  const newSectionIds=new Map(sections.map(section=>[section.id,newId()]));
  const sectionOrder=new Map(sections.map((section,index)=>[section.id,index]));
  return sections.map(section=>{
    const original=guideReadableBlocksSchema.safeParse(section.blocks);
    if(!original.success) throw new TripCopyNeedsReview("A source section needs review.");

    const localIds=new Map<string,string>();
    const references:CopiedRef[]=[];
    const sourceEntries=new Set<string>();
    function allocate(localId:string){
      if(localIds.has(localId)) throw new TripCopyNeedsReview("Duplicate local ID in a source section.");
      const id=newId();
      localIds.set(localId,id);
      return id;
    }
    function copyPlace(place:Blocks["stay"]["accommodations"][number]){
      return {...place,localId:allocate(place.localId),tips:null,photos:place.photos.flatMap(photo=>{
        const mediaId=options.photoForRecipient?.(photo.mediaId);
        return mediaId?[{...photo,mediaId}]:[];
      })};
    }

    const {dayTips:_privateDayTips,...blocks}=original.data;
    const items:unknown[]=[];
    for(const item of blocks.items){
      if(item.kind==="place"){
        const place=copyPlace(item.place);
        items.push({...item,localId:place.localId,place});
      }else if(item.kind==="note"){
        if(options.copyNote?.(section.id,item.localId)) items.push({...item,localId:allocate(item.localId)});
      }else{
        const selection=options.selectReference(section.id,item.localId);
        if(selection===undefined) throw new TripCopyNeedsReview("A source reference needs review.");
        if(selection===null) continue;
        if("targetId" in item&&selection.targetId!==item.targetId) throw new TripCopyNeedsReview("The chosen target changed.");
        const localId=allocate(item.localId);
        items.push({kind:selection.kind,localId,timeLabel:item.timeLabel,targetId:selection.targetId,
          snapshot:{title:selection.title}});
        if(options.omitSourceDetails&&selection.source)sourceEntries.add(item.localId);
        references.push({
          localId,targetId:selection.targetId,sourceListId:selection.source?.collectionId??null,
          sourceRecommendationId:selection.source?.recommendationId??null,sourceRequired:!!selection.source
        });
      }
    }

    const accommodations=blocks.stay.accommodations.map(copyPlace);
    const checkoutDays=options.copyStayCheckout?blocks.stay.checkoutDays?.flatMap(checkout=>{
      const departure=newSectionIds.get(checkout.sectionId);
      const localId=localIds.get(checkout.localId);
      if(!departure||!localId||(sectionOrder.get(checkout.sectionId)??-1)<sectionOrder.get(section.id)!)return [];
      return [{localId,sectionId:departure}];
    }):undefined;
    const stay={accommodations,...(checkoutDays?.length&&{checkoutDays})};
    const activities={activities:blocks.activities.activities.map(copyPlace)};
    type Checklist=Blocks["packingList"];
    const resetChecklist=(list:Checklist)=>({items:list.items.map(item=>({...item,localId:allocate(item.localId),done:false}))});
    const packingList=resetChecklist(blocks.packingList);
    const preTasks=resetChecklist(blocks.preTasks);
    const transport={segments:blocks.transport.segments.flatMap(leg=>{
      if(sourceEntries.has(leg.fromLocalId)||sourceEntries.has(leg.toLocalId))return [];
      const fromLocalId=localIds.get(leg.fromLocalId);
      const toLocalId=localIds.get(leg.toLocalId);
      return fromLocalId&&toLocalId?[{...leg,fromLocalId,toLocalId}]:[];
    })};
    const budget={entries:blocks.budget.entries.flatMap(entry=>{
      if(sourceEntries.has(entry.localId))return [];
      const localId=localIds.get(entry.localId);
      return localId?[{...entry,localId}]:[];
    }),...(blocks.budget.standalone&&{
      standalone:blocks.budget.standalone.map(expense=>({...expense,localId:newId()})),
    })};
    const copy=guideReadableBlocksSchema.safeParse({
      ...blocks,version:references.length?"guide-section-blocks/v3":blocks.version,
      items,stay,activities,packingList,preTasks,transport,budget,
      mapDetails:sourceEntries.size?null:blocks.mapDetails
    });
    if(!copy.success) throw new TripCopyNeedsReview("A copied section exceeds its plan limits.");
    return {id:newSectionIds.get(section.id)!,title:section.title,description:options.copyDescription?.(section.id)?section.description:null,
      blocks:copy.data,references};
  });
}
