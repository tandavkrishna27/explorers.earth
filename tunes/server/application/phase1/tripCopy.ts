import type {Pool,PoolClient} from "pg";
import {guideEmptySectionBlocks,guideReadableBlocksSchema} from "../../../shared/explorersGuideContract";
import {tripReceipt,tripDateConflict,tripEndFromDayCount,type TripInput,type TripPlanContinuation} from "../../../shared/phase1/trips";
import {blankTripPlan,copyTripPlan,TripCopyNeedsReview} from "./tripPlanCopy";
import {amountText,readGuideDetails} from "../../repositories/guideRepository";
import {entryVisibility,publicGuideCredit,publicGuideEndorsement} from "../../publicProfile/publicGuidesProjection";
import {readHosted,readTripHostedDates} from "../../publicProfile/publicHostingProjection";
import {readCatalogExperienceTitle} from "./catalog";
import {authorize} from "./access";
import {CommandError,runCommand,type CommandActor} from "./command";
import {resolveSchedule} from "./schedule";

async function account(db:Pick<Pool,"query">,actor:CommandActor){
  const {rows:[owner]}=await db.query<{account_id:string}>(
    "SELECT b.account_id FROM initial_account_bindings b JOIN creator_accounts a ON a.id=b.account_id "+
    "JOIN account_memberships m ON m.account_id=a.id AND m.user_id=b.user_id AND m.role='owner' "+
    "WHERE b.user_id=$1 AND a.status='active'",[actor.userId]);
  if(!owner)throw new CommandError("NOT_FOUND");
  return owner.account_id;
}

async function selection(client:PoolClient,actor:CommandActor,targetId:string){
  const hosted=await readHosted(client,targetId);
  if(hosted&&!hosted.cancelled) return {kind:"experience" as const,targetId,title:hosted.title as string};
  if(await readCatalogExperienceTitle(client,targetId,"host")){
    await client.query("SELECT public.phase1_lock_experience($1)",[targetId]);
    const title=await readCatalogExperienceTitle(client,targetId,"host");
    if(!title)throw new CommandError("NOT_FOUND");
    return {kind:"experience" as const,targetId,title};
  }
  const {rows:[row]}=await client.query("SELECT public.phase1_guide_catalog_title($1) AS title",[targetId]);
  if(row?.title) return {kind:"catalogItem" as const,targetId,title:row.title as string};
  if((await authorize(client,actor,targetId,"read")).allowed){
    const {rows:[list]}=await client.query(
      "SELECT title FROM collections WHERE id=(public.phase1_policy('target',$1,$2,$3,NULL)->>'parentId')::uuid",
      [targetId,actor.userId,actor.sessionId]);
    if(list?.title) return {kind:"list" as const,targetId,title:list.title as string};
  }
  throw new CommandError("NOT_FOUND");
}

type Resolved=Awaited<ReturnType<typeof selection>>;

async function guideSource(db:Pick<Pool,"query">,actor:CommandActor,accountId:string,guideId:string,lock=false){
  const {rows:[guide]}=await db.query<{id:string;account_id:string;title:string;revision:number;legacy:number;dayCount:number}>(
    'SELECT c.id,c.account_id,c.title,c.revision::float8,coalesce(state.revision,0)::float8 AS legacy,'+
    'greatest(1,(SELECT count(*) FROM guide_sections s WHERE s.collection_id=c.id AND s.archived_at IS NULL))::int AS "dayCount" '+
    "FROM collections c LEFT JOIN account_category_content_state state ON state.account_id=c.account_id AND state.category='guides' "+
    "WHERE c.id=$1 AND c.category='guides' AND c.trip_copy IS NULL AND NOT c.is_sample AND c.archived_at IS NULL "+
    "AND (c.account_id=$2 OR (public.phase1_policy('collection',c.id,$3,$4,NULL)->>'publiclyVisible')::boolean)"+
    (lock?" FOR SHARE OF c":""),[guideId,accountId,actor.userId,actor.sessionId]);
  if(!guide)throw new CommandError("NOT_FOUND");
  return guide;
}

export async function tripGuideSource(pool:Pool,actor:CommandActor,guideId:string){
  const guide=await guideSource(pool,actor,await account(pool,actor),guideId);
  return {title:guide.title,dayCount:guide.dayCount,expectedRevision:guide.revision,expectedLegacyRevision:guide.legacy};
}

export async function tripSavedSources(pool:Pool,actor:CommandActor,offset:number){
  await account(pool,actor);
  const pageSize=24;
  const {rows}=await pool.query(
    'SELECT choice.title,choice.detail,b.target_id AS "targetId" FROM saved b '+
    'CROSS JOIN LATERAL public.phase1_trip_link_choice(b.target_id,$1,$2,true) choice '+
    'WHERE b.user_id=$1 AND b.direct_target AND b.target_id IS NOT NULL ORDER BY choice.title,b.target_id LIMIT $3 OFFSET $4',
    [actor.userId,actor.sessionId,pageSize+1,offset]);
  return {items:rows.slice(0,pageSize),nextOffset:rows.length>pageSize?offset+pageSize:null};
}

export async function tripPlan(client:PoolClient,actor:CommandActor,accountId:string,input:TripInput,copyOwnGuide=false){
  const source=input.source;
  if(source.kind==="blank") return {sections:blankTripPlan()};
  if(source.kind==="saved"){
    const {rows}=await client.query(
      "SELECT target_id FROM saved WHERE user_id=$1 AND direct_target AND target_id=ANY($2::uuid[]) ORDER BY target_id FOR SHARE",
      [actor.userId,source.targetIds]);
    if(rows.length!==source.targetIds.length) throw new CommandError("NOT_FOUND");
    const items=[];
    const references=[];
    for(const targetId of source.targetIds){
      const {rows:[selected]}=await client.query<{kind:Resolved["kind"];title:string}>(
        "SELECT kind,title FROM public.phase1_trip_link_choice($1,$2,$3,true)",[targetId,actor.userId,actor.sessionId]);
      if(!selected)throw new CommandError("NOT_FOUND");
      const localId=globalThis.crypto.randomUUID();
      items.push({kind:selected.kind,targetId,localId,timeLabel:null,snapshot:{title:selected.title}});
      references.push({localId,targetId,sourceListId:null,sourceRecommendationId:null,sourceRequired:false});
    }
    const parsed=guideReadableBlocksSchema.safeParse({...guideEmptySectionBlocks,version:"guide-section-blocks/v3",items});
    if(!parsed.success) throw new CommandError("INVALID_INPUT");
    const blocks=parsed.data;
    return {sections:[{id:globalThis.crypto.randomUUID(),title:"",description:null,blocks,references}]};
  }
  const guide=await guideSource(client,actor,accountId,source.guideId,true);
  if(guide.revision!==source.expectedRevision||guide.legacy!==source.expectedLegacyRevision) throw new CommandError("CONFLICT");
  const {rows}=await client.query(
    "SELECT id,title,description,blocks FROM guide_sections WHERE collection_id=$1 AND archived_at IS NULL ORDER BY display_order,id LIMIT 201",
    [guide.id]);
  const resolved=new Map<string,Resolved & {source?:{collectionId:string;recommendationId:string}}>();
  const sectionIds=rows.map(row=>row.id);
  const permitted=new Set((await entryVisibility(client,sectionIds))
    .filter(ref=>ref.visible).map(ref=>ref.section_id+"/"+ref.local_id));
  const sections=[];
  for(const row of rows){
    const parsed=guideReadableBlocksSchema.safeParse(row.blocks);
    if(!parsed.success) throw new CommandError("CONFLICT");
    const blocks=parsed.data;
    if(blocks.version==="guide-section-blocks/v3"){
      const privateIds=new Set(blocks.items.filter(item=>item.kind==="listItem").map(item=>item.localId));
      blocks.items=blocks.items.filter(item=>item.kind!=="listItem");
      blocks.transport.segments=blocks.transport.segments.filter(segment=>
        !privateIds.has(segment.fromLocalId)&&!privateIds.has(segment.toLocalId));
      blocks.budget.entries=blocks.budget.entries.filter(entry=>!privateIds.has(entry.localId));
      if(privateIds.size)blocks.mapDetails=null;
    }
    for(const item of blocks.items){
      if(item.kind==="listItem"){
        const {collectionId,recommendationId,category}=item.ref;
        const targetId=collectionId
          ?await publicGuideEndorsement(client,collectionId,recommendationId,category):undefined;
        if(!collectionId||!targetId)throw new CommandError("CONFLICT");
        const selected=await selection(client,actor,targetId);
        if(selected.kind!=="catalogItem")throw new CommandError("CONFLICT");
        resolved.set(row.id+"/"+item.localId,{...selected,source:{collectionId,recommendationId}});
      }
      if("targetId" in item){
        const {rows:[binding]}=await client.query(
          "SELECT target_id,source_required,source_list_id,source_recommendation_id FROM guide_entry_refs "+
          "WHERE section_id=$1 AND local_id=$2 FOR SHARE",
          [row.id,item.localId]);
        if(binding?.target_id!==item.targetId) throw new CommandError("CONFLICT");
        const key=row.id+"/"+item.localId;
        if(binding.source_required&&(!permitted.has(key)||!binding.source_list_id||!binding.source_recommendation_id))
          throw new CommandError("CONFLICT");
        const selected=await selection(client,actor,item.targetId);
        if(selected.kind!==item.kind)throw new CommandError("CONFLICT");
        const source=binding.source_required?{collectionId:binding.source_list_id,recommendationId:binding.source_recommendation_id}:undefined;
        resolved.set(key,{...selected,source});
      }
    }
    sections.push({...row,blocks});
  }
  const original=await readGuideDetails(client,guide.id,guide.account_id);
  const {guideType,multiCity,estimatedBudget,budgetCurrency,budgetType,budgetTier,bestTimeToVisit,categories,tags,place}=original??{};
  // A copied Trip never inherits public estimate consent.
  const details={guideType,multiCity,estimatedBudget,budgetCurrency,budgetEstimatePublic:false,budgetType,budgetTier,bestTimeToVisit,categories,tags,place};
  if(!sections.length) return {title:guide.title as string,details,sections:blankTripPlan()};
  const preserveNotes=copyOwnGuide&&guide.account_id===accountId;
  return {title:guide.title as string,details,sections:copyTripPlan(sections,{
    selectReference:(sectionId,localId)=>resolved.get(sectionId+"/"+localId),
    copyNote:()=>preserveNotes,
    copyDescription:()=>preserveNotes,
    copyStayCheckout:guide.account_id===accountId||original?.publicSections.stay===true,
    omitSourceDetails:true,
  })};
}

export async function listTrips(pool:Pick<Pool,"query">,actor:CommandActor){
  const {rows:[row]}=await pool.query("SELECT public.phase1_list_trips($1) AS trips",[actor.sessionId]);
  if(!row?.trips)throw new CommandError("NOT_FOUND");
  return row.trips;
}

export async function readTrip(pool:Pick<Pool,"query">,actor:CommandActor,tripId:string,page?:TripPlanContinuation){
  const {rows:[row]}=await pool.query("SELECT public.phase1_read_trip($1,$2,$3) AS trip",
    [actor.sessionId,tripId,page?.afterOrder??null]);
  return checkedTripPage(row?.trip,page);
}

function checkedTripPage<T extends {tripRevision:number;collectionRevision:number}>(trip:T|null|undefined,page?:TripPlanContinuation):T{
  if(!trip)throw new CommandError("NOT_FOUND");
  if(page&&(trip.tripRevision!==page.tripRevision||trip.collectionRevision!==page.collectionRevision))
    throw new CommandError("CONFLICT");
  return trip;
}

type TripReferenceBinding={targetId:string|null;sourceRequired:boolean;collectionId:string|null;recommendationId:string|null;category:string|null};
async function visibleTripReference(db:Pick<Pool,"query">,binding:TripReferenceBinding|undefined,targetId:string,actor?:CommandActor){
  if(binding?.targetId!==targetId)return false;
  if(!binding.sourceRequired){
    if(!actor)return true;
    if(await publicDirectTripReference(db,targetId))return true;
    return (await authorize(db,actor,targetId,"read")).allowed;
  }
  const {collectionId,recommendationId,category}=binding;
  return !!collectionId&&!!recommendationId&&!!category&&
    await publicGuideEndorsement(db,collectionId,recommendationId,category)===targetId;
}

type TripDateSection={id:string;blocks:unknown;referenceBindings?:Record<string,TripReferenceBinding>};
async function itineraryHostedDates(pool:Pick<Pool,"query">,sections:TripDateSection[]){
  const entries=sections.flatMap(day=>{
    const blocks=guideReadableBlocksSchema.safeParse(day.blocks);
    if(!blocks.success)throw new CommandError("CONFLICT");
    return blocks.data.items.flatMap(item=>{
      if(item.kind!=="experience")return [];
      const binding=day.referenceBindings?.[item.localId];
      return binding?.targetId===item.targetId&&!binding.sourceRequired
        ?[{targetId:item.targetId,sectionId:day.id,localId:item.localId}]:[];
    });
  });
  const hosted=new Map((await readTripHostedDates(pool,[...new Set(entries.map(item=>item.targetId))]))
    .map(host=>[host.targetId,host]));
  return entries.flatMap(entry=>{
    const date=hosted.get(entry.targetId);
    return date?[{...date,...entry}]:[];
  });
}

export async function presentTripPlan(pool:Pick<Pool,"query">,actor:CommandActor,id:string,page?:TripPlanContinuation){
  const {rows:[row]}=await pool.query(`WITH base AS MATERIALIZED (SELECT public.phase1_read_trip($1,$2,$3) AS trip)
    SELECT (CASE WHEN related.data IS NOT NULL THEN base.trip||related.data
      WHEN base.trip->>'canManage'='true' THEN base.trip END)
      || CASE WHEN base.trip->>'canManage'='true' THEN jsonb_build_object('stayDays',(
        SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'displayOrder',display_order,'title',title)
          ORDER BY display_order,id),'[]'::jsonb) FROM public.guide_sections
        WHERE collection_id=(base.trip->>'itineraryId')::uuid AND archived_at IS NULL
      )) ELSE '{}'::jsonb END AS trip
    FROM base CROSS JOIN LATERAL (
      SELECT public.phase1_trip_related_lists((base.trip->>'targetId')::uuid,$4,$1,false) AS data OFFSET 0
    ) related`,[actor.sessionId,id,page?.afterOrder??null,actor.userId]);
  // An authorized owner can still load the existing plan when rollout policy omits related lists.
  const trip=checkedTripPage(row?.trip,page);
  trip.sourceCredit=trip.sourceGuideId?await publicGuideCredit(pool,trip.sourceGuideId):null;
  trip.hostedDates=await itineraryHostedDates(pool,trip.sections);
  for(const day of trip.sections){
    const bindings:Record<string,TripReferenceBinding>=day.referenceBindings??{};
    delete day.referenceBindings;
    const blocks=guideReadableBlocksSchema.safeParse(day.blocks);
    if(!blocks.success)throw new CommandError("CONFLICT");
    for(const item of blocks.data.items){
      if("targetId" in item&&!await visibleTripReference(pool,bindings[item.localId],item.targetId,actor)){
        item.snapshot={title:"Unavailable item"};
        delete item.tip;
        blocks.data.budget.entries=blocks.data.budget.entries.filter(entry=>entry.localId!==item.localId);
        blocks.data.transport.segments=blocks.data.transport.segments.filter(segment=>
          segment.fromLocalId!==item.localId&&segment.toLocalId!==item.localId);
      }
    }
    day.blocks=blocks.data;
  }
  return trip;
}

async function publicDirectTripReference(db:Pick<Pool,"query">,targetId:string){
  const {rows:[row]}=await db.query(
    "SELECT public.phase1_guide_catalog_title($1) IS NOT NULL OR "+
    "EXISTS(SELECT FROM public.phase1_trip_link_choice($1,NULL,NULL,false)) AS visible",[targetId]);
  return row?.visible===true||!!await readCatalogExperienceTitle(db,targetId,"host");
}

async function publicTripLink(db:Pick<Pool,"query">,binding:TripReferenceBinding|undefined,targetId:string){
  return await visibleTripReference(db,binding,targetId)&&
    (binding?.sourceRequired===true||await publicDirectTripReference(db,targetId));
}

export async function publicTripPlan(pool:Pick<Pool,"query">,targetId:string,afterOrder?:number){
  const readPlan=async()=>{
    const {rows:[row]}=await pool.query(`WITH base AS MATERIALIZED (SELECT public.phase1_public_trip_plan($1,$2) AS plan)
      SELECT base.plan || public.phase1_trip_related_lists($1,NULL,NULL,true)
        || CASE WHEN base.plan#>>'{publicSections,stay}'='true' THEN jsonb_build_object('stayDayOrders',(
          SELECT coalesce(jsonb_object_agg(id,display_order),'{}'::jsonb) FROM public.guide_sections
          WHERE collection_id=(base.plan->>'itineraryId')::uuid AND archived_at IS NULL
        )) ELSE '{}'::jsonb END AS plan FROM base`,[targetId,afterOrder??null]);
    if(!row?.plan)throw new CommandError("NOT_FOUND");
    return row.plan;
  };
  const plan=await readPlan();
  const settings=plan.publicSections as {transport:boolean;stay:boolean;tips:boolean};
  const stayDayOrders=plan.stayDayOrders as Record<string,number>|undefined;
  const sections=[];
  const hostedDates=await itineraryHostedDates(pool,plan.sections);
  const hostedByEntry=new Map(hostedDates.map(hosted=>[hosted.sectionId+":"+hosted.localId,hosted]));
  const linked: {binding:TripReferenceBinding|undefined;targetId:string}[]=[];
  for(const day of plan.sections){
    const parsed=guideReadableBlocksSchema.safeParse(day.blocks);
    if(!parsed.success)throw new CommandError("CONFLICT");
    const blocks=parsed.data;
    const items=[];
    for(const item of blocks.items){
      if(item.kind==="listItem")continue;
      if("targetId" in item){
        const binding:TripReferenceBinding|undefined=day.referenceBindings?.[item.localId];
        if(!await publicTripLink(pool,binding,item.targetId))continue;
        linked.push({binding,targetId:item.targetId});
        const hosted=item.kind==="experience"?hostedByEntry.get(day.id+":"+item.localId):undefined;
        const conflict=hosted?tripDateConflict(plan,hosted,day.displayOrder):null;
        items.push({kind:item.kind,localId:item.localId,timeLabel:item.timeLabel,
          snapshot:hosted?{title:hosted.title}:item.snapshot,
          ...(hosted?.handle&&{path:"/"+encodeURIComponent(hosted.handle)+"/experiences/hosted/"+hosted.targetId}),
          ...(conflict&&{scheduleConflict:conflict})});
      }else if(item.kind==="place"){
        items.push({kind:item.kind,localId:item.localId,timeLabel:item.timeLabel,place:{name:item.place.name,tips:item.place.tips,
          geometry:item.place.geometry,placeId:item.place.source==="google"?item.place.placeId:null}});
      }else{
        items.push(item);
      }
    }
    const stays=settings.stay?blocks.stay.accommodations:[];
    const checkoutByStay=new Map(blocks.stay.checkoutDays?.map(checkout=>[checkout.localId,stayDayOrders?.[checkout.sectionId.toLowerCase()]]));
    const publicItems=settings.tips?items:items.map(item=>{
      if(item.kind==="place")return {...item,place:{...item.place,tips:null}};
      if("tip" in item)return {...item,tip:null};
      return item;
    });
    const available=new Set([...publicItems.map(item=>item.localId),...stays.map(stay=>stay.localId),
      ...blocks.activities.activities.map(activity=>activity.localId)]);
    sections.push({id:day.id,title:day.title,displayOrder:day.displayOrder,description:day.description,items:publicItems,
      stays:stays.map(stay=>{
        const checkoutOrder=checkoutByStay.get(stay.localId);
        return {name:stay.name,...(checkoutOrder!==undefined&&checkoutOrder>=day.displayOrder&&{checkoutDay:checkoutOrder+1})};
      }),
      activities:blocks.activities.activities.map(activity=>({name:activity.name})),
      transport:settings.transport?blocks.transport.segments.filter(leg=>available.has(leg.fromLocalId)&&available.has(leg.toLocalId)):[],
      ...(settings.tips&&blocks.dayTips?.length&&{dayTips:blocks.dayTips.map(({title,scope,advice})=>({title,scope,advice}))}),
      // Trip planning costs are organizer-only. Never include any budget surface publicly.
      packingList:blocks.packingList.items.map(item=>item.label),preTasks:blocks.preTasks.items.map(item=>item.label)});
  }
  const current=await readPlan();
  if(JSON.stringify(current)!==JSON.stringify(plan))throw new CommandError("CONFLICT");
  for(const item of linked)if(!await publicTripLink(pool,item.binding,item.targetId))throw new CommandError("CONFLICT");
  const sourceCredit=plan.sourceGuideId?await publicGuideCredit(pool,plan.sourceGuideId):null;
  return {sections,nextOrder:plan.nextOrder,sectionCount:plan.sectionCount,sourceCredit,publicSections:settings,
    tripRevision:plan.tripRevision,collectionRevision:plan.collectionRevision,relatedLists:plan.relatedLists};
}

export async function tripExportPlan(client:PoolClient,actor:CommandActor,id:string,revision:number,planRevision:number){
  const trip=await readTrip(client,actor,id);
  if(!trip.canManage)throw new CommandError("NOT_FOUND");
  if(trip.sections.length>200)throw new CommandError("CONFLICT");
  if(trip.tripRevision!==revision||trip.collectionRevision!==planRevision)throw new CommandError("CONFLICT");
  const days=[...trip.sections];
  for(let afterOrder=trip.nextOrder;afterOrder!==null;){
    const next=await readTrip(client,actor,id,{tripRevision:revision,collectionRevision:planRevision,afterOrder});
    if(next.sectionCount!==trip.sectionCount||!next.sections.length||
      (next.nextOrder!==null&&next.nextOrder<=afterOrder))throw new CommandError("CONFLICT");
    days.push(...next.sections);
    afterOrder=next.nextOrder;
  }
  if(days.length!==trip.sectionCount)throw new CommandError("CONFLICT");
  const sections=[];
  const references=new Map<string,Resolved & {source?:{collectionId:string;recommendationId:string}}>();
  for(const day of days){
    const blocks=guideReadableBlocksSchema.safeParse(day.blocks);
    if(!blocks.success) throw new CommandError("CONFLICT");
    for(const item of blocks.data.items){
      if(item.kind==="listItem")throw new CommandError("CONFLICT");
      if("targetId" in item){
        const binding:TripReferenceBinding|undefined=day.referenceBindings?.[item.localId];
        if(!await visibleTripReference(client,binding,item.targetId))throw new CommandError("CONFLICT");
        const checked=await selection(client,actor,item.targetId);
        if(checked.kind!==item.kind)throw new CommandError("CONFLICT");
        const source=binding?.sourceRequired&&binding.collectionId&&binding.recommendationId
          ?{collectionId:binding.collectionId,recommendationId:binding.recommendationId}:undefined;
        references.set(day.id+"/"+item.localId,{...checked,source});
      }
    }
    sections.push({id:day.id,title:day.title,description:null,blocks:blocks.data});
  }
  const details=trip.details;
  try{
    const copied = sections.length
      ? copyTripPlan(sections,{selectReference:(sectionId,localId)=>references.get(sectionId+"/"+localId),omitSourceDetails:true,copyStayCheckout:true})
      : blankTripPlan();
    // An itinerary with linked entries needs the v3 writer for every day, including any
    // v2 days following the linked entries in the exported order.
    const versioned = copied.some(day => day.blocks.version === "guide-section-blocks/v3");
    return {
      title:trip.title as string,
      details:{
        guideType:details?.guide_type??"itinerary",
        multiCity:details?.multi_city??false,
        budgetTier:details?.budget_tier??null,
        budgetType:details?.budget_type??null,
        budgetCurrency:details?.budget_currency??null,
        estimatedBudget:trip.estimatedBudgetText==null?null:amountText(trip.estimatedBudgetText,details?.budget_currency),
        bestTimeToVisit:details?.best_time_to_visit??null,
        categories:details?.categories??[],
        tags:details?.tags??[],
        place:details?.place_snapshot??null,
      },
      sections:versioned?copied.map(day=>({...day,blocks:{...day.blocks,version:"guide-section-blocks/v3" as const}})):copied,
    };
  }catch(error){
    if(error instanceof TripCopyNeedsReview)throw new CommandError("CONFLICT");
    throw error;
  }
}

export async function createTrip(pool:Pool,actor:CommandActor,input:TripInput,requestId:string){
  const accountId=await account(pool,actor);
  const scopeId=accountId;
  try {
    return await runCommand({
      pool,actor,requestId,scopeId,operation:"trip.create",payload:input,expectedVersions:{},
      async authorize(client){if(await account(client,actor)!==accountId)throw new CommandError("NOT_FOUND");},
      async readResult({client},receipt){
        const result=await readTrip(client,actor,receipt.resultRef);
        const {tripId,targetId,itineraryId,tripRevision,collectionRevision}=result.receipt??result;
        const trip=tripReceipt.parse({tripId,targetId,itineraryId,tripRevision,collectionRevision});
        if(trip.tripRevision!==receipt.revision) throw new CommandError("CONFLICT");
        return trip;
      },
    },{logins:[actor.userId],accounts:[accountId],categories:[{accountId,category:"guides"}]},async tx=>{
      const departure=input.departure?resolveSchedule(input.departure):undefined;
      const plan=await tripPlan(tx.client,actor,accountId,input);
      const endDate=input.startDate?input.endDate??tripEndFromDayCount(input.startDate,plan.sections.length):undefined;
      if(input.startDate&&!endDate)throw new CommandError("INVALID_INPUT");
      const {rows:[row]}=await tx.client.query("SELECT public.phase1_create_trip($1,$2,$3,$4) AS trip",
        [actor.sessionId,tx.actionId,{...input,endDate,departureTime:departure?.time,
          departureOffset:departure?.offset,startsAt:departure?.instant},plan]);
      if(!row?.trip) throw new CommandError("NOT_FOUND");
      const trip=tripReceipt.parse(row.trip);
      return {resultRef:trip.tripId,revision:trip.tripRevision};
    });
  }catch(error){
    if(error instanceof TripCopyNeedsReview) throw new CommandError("CONFLICT");
    const code=(error as {code?:string})?.code;
    if(code==="42501") throw new CommandError("NOT_FOUND");
    if(code==="23514"||code==="23503") throw new CommandError("INVALID_INPUT");
    throw error;
  }
}
