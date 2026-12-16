import {guideEmptySectionBlocks,guideReadableBlocksSchema,type GuidePlanSection} from "../../../shared/explorersGuideContract";
import type {Pool} from "pg";
import {tripReceipt,type TripUpdate,type TripParticipationInput,type TripBlocksInput} from "../../../shared/phase1/trips";
import {CommandError,runCommand,type CommandActor} from "./command";
import {readTrip} from "./tripCopy";
import {resolveSchedule} from "./schedule";
import {prepareGuideSectionBudget} from "../../repositories/guideRepository";
import {RecommendationFailure} from "../../repositories/explorersRecommendationRepository";

export async function updateTrip(pool:Pool,actor:CommandActor,tripId:string,patch:TripUpdate,requestId:string){
  await readTrip(pool,actor,tripId);
  const start=patch.schedule?.departure?resolveSchedule(patch.schedule.departure):null;
  const input={
    title:patch.title,startDate:patch.schedule?.startDate??null,endDate:patch.schedule?.endDate??null,
    timeZone:patch.schedule?.timeZone??null,departureTime:start?.time??null,
    departureOffset:start?.offset??null,startsAt:start?.instant??null,
    expectedAccessRevision:patch.expectedAccessRevision??null,confirmScheduleChange:patch.confirmScheduleChange??false,
  };
  try{
    return await runCommand({
      pool,actor,requestId,scopeId:tripId,operation:"trip.edit",payload:patch,
      expectedVersions:{trip:patch.expectedTripRevision,collection:patch.expectedCollectionRevision},
      async authorize(client){await readTrip(client,actor,tripId);},
      async readResult({client},receipt){
        const {itineraryId,targetId,tripRevision,collectionRevision}=await readTrip(client,actor,tripId);
        if(tripRevision!==receipt.revision) throw new CommandError("CONFLICT");
        return tripReceipt.parse({tripId,itineraryId,targetId,tripRevision,collectionRevision});
      },
    },{logins:[actor.userId]},async({client,actionId})=>{
      const {rows:[row]}=await client.query("SELECT public.phase1_update_trip($1,$2,$3,$4,$5,$6) AS trip",
        [actor.sessionId,actionId,tripId,patch.expectedTripRevision,patch.expectedCollectionRevision,input]);
      if(!row?.trip) throw new CommandError("NOT_FOUND");
      const result=tripReceipt.parse(row.trip);
      return {resultRef:tripId,revision:result.tripRevision};
    });
  }catch(error){
    const code=(error as {code?:string})?.code;
    if(code==="42501") throw new CommandError("NOT_FOUND");
    if(code==="23514"||code==="23503"||code==="22007") throw new CommandError("INVALID_INPUT");
    throw error;
  }
}

export async function tripSummary(pool:Pick<Pool,"query">,target:string,actor?:Pick<CommandActor,"userId"|"sessionId">){
  const {rows:[row]}=await pool.query("SELECT public.phase1_trip_summary($1,$2,$3,NULL,$4) AS trip",
    [target,actor?.userId??null,actor?.sessionId??null,!actor]);
  if(!row?.trip)throw new CommandError("NOT_FOUND");
  return row.trip;
}

export async function configureTripParticipation(pool:Pool,actor:CommandActor,target:string,input:TripParticipationInput|{expectedRevision:number;expectedAccessRevision:number;cancel:true},requestId:string){
  async function owned(client:Pick<Pool,"query">){
    const summary=await tripSummary(client,target,actor);
    if(!summary.owner)throw new CommandError("NOT_FOUND");
    return summary;
  }
  const cancelling="cancel" in input;
  try{
    return await runCommand({pool,actor,requestId,operation:cancelling?"trip.cancel":"trip.participation",scopeId:target,payload:input,
      expectedVersions:{trip:input.expectedRevision,access:input.expectedAccessRevision},
      async authorize(client){await owned(client);},
      async readResult({client},receipt){
        const summary=await owned(client);
        if(summary.revision!==receipt.revision)throw new CommandError("CONFLICT");
        return summary;
      }
    },{logins:[actor.userId]},async({client,actionId})=>{
      const args=[target,actor.userId,actor.sessionId,actionId,input.expectedRevision,input.expectedAccessRevision];
      const {rows:[row]}=cancelling
        ?await client.query("SELECT public.phase1_cancel_trip($1,$2,$3,$4,$5,$6)::float8 AS revision",args)
        :await client.query("SELECT public.phase1_configure_trip_pool($1,$2,$3,$4,$5,$6,$7,$8)::float8 AS revision",
          [...args,input.mode,input.capacity]);
      if(!row?.revision)throw new CommandError("NOT_FOUND");
      return {resultRef:target,revision:row.revision};
    });
  }catch(error){
    if((error as {code?:string}).code==="23514")throw new CommandError("INVALID_INPUT");
    throw error;
  }
}

type TripLinkInput={expectedRevision:number;expectedPlanRevision:number;targetId:string;fromSaved:boolean};

export async function searchTripLinks(pool:Pool,actor:CommandActor,term:string,source:"experiences"|"saved"|"lists"){
  if(source==="lists")return (await pool.query("SELECT * FROM public.phase1_search_trip_lists($1)",[term])).rows;
  const candidates=source==="saved"
    ?"SELECT target_id FROM public.saved WHERE user_id=$2 AND direct_target AND target_id IS NOT NULL"
    :"SELECT target_id FROM public.participation_targets WHERE status='active' AND (run_id IS NOT NULL OR session_id IS NOT NULL)";
  const {rows}=await pool.query(
    'SELECT choice.*, candidate.target_id AS "targetId" FROM ('+candidates+') candidate '+
    "CROSS JOIN LATERAL public.phase1_trip_link_choice(candidate.target_id,$2,$3,$4) choice "+
    "WHERE strpos(lower(choice.title),lower($1))>0 ORDER BY lower(choice.title)=lower($1) DESC,choice.title,candidate.target_id LIMIT 20",
    [term,actor.userId,actor.sessionId,source==="saved"]);
  return rows;
}

export async function editTripDay(pool:Pool,actor:CommandActor,tripId:string,dayId:string,input:{
  expectedRevision:number;expectedPlanRevision:number;title:string;description:string|null;
}|TripBlocksInput|TripLinkInput|{expectedRevision:number;expectedPlanRevision:number;collectionId:string;recommendationId:string}|{expectedRevision:number;expectedPlanRevision:number;change:"add"|"up"|"remove"},requestId:string,allowStandaloneExpenses=false){
  const editsBlocks="blocks" in input;
  const changesDays="change" in input;
  const addsRecommendation="recommendationId" in input;
  const addsLink="fromSaved" in input;
  return runCommand({
    pool,actor,requestId,scopeId:tripId,operation:addsRecommendation?"trip.add.recommendation":addsLink?"trip.add.link":changesDays?"trip.days.change":editsBlocks?"trip.edit.blocks":"trip.edit.day",payload:{...input,dayId},
    expectedVersions:{trip:input.expectedRevision,collection:input.expectedPlanRevision},
    async authorize(client){await readTrip(client,actor,tripId);},
    async readResult({client},receipt){
      const current=await readTrip(client,actor,tripId);
      if(current.collectionRevision!==receipt.revision)throw new CommandError("CONFLICT");
      return {collectionRevision:receipt.revision,dayId:receipt.resultRef};
    },
  },{logins:[actor.userId]},async({client,actionId})=>{
    const args=[actor.sessionId,actor.userId,actionId,tripId,dayId,input.expectedRevision,input.expectedPlanRevision];
    let editedBlocks:GuidePlanSection["blocks"]|undefined;
    if(editsBlocks){
      let prior:GuidePlanSection["blocks"]["budget"]["standalone"];
      if(input.blocks.budget.standalone===undefined||!allowStandaloneExpenses){
        let page=await readTrip(client,actor,tripId);
        while(true){
          if(page.tripRevision!==input.expectedRevision||page.collectionRevision!==input.expectedPlanRevision)
            throw new CommandError("CONFLICT");
          const section=page.sections.find((row:{id:string})=>row.id===dayId);
          if(section){
            const parsed=guideReadableBlocksSchema.safeParse(section.blocks);
            if(!parsed.success) throw new CommandError("CONFLICT");
            prior=parsed.data.budget.standalone;
            break;
          }
          if(page.nextOrder==null) throw new CommandError("NOT_FOUND");
          page=await readTrip(client,actor,tripId,{afterOrder:page.nextOrder,
            tripRevision:input.expectedRevision,collectionRevision:input.expectedPlanRevision});
        }
      }
      try {
        const checked=guideReadableBlocksSchema.safeParse(prepareGuideSectionBudget(input.blocks,prior,allowStandaloneExpenses));
        if(!checked.success) throw new CommandError("INVALID_INPUT");
        editedBlocks=checked.data;
      } catch(error){
        if(error instanceof RecommendationFailure) throw new CommandError("INVALID_INPUT");
        throw error;
      }
    }
    const selectedDay=changesDays&&input.change==="add"?actionId:dayId;
    args[4]=selectedDay;
    const {rows:[row]}=addsRecommendation
      ?await client.query("SELECT public.phase1_add_trip_recommendation($1,$2,$3,$4,$5,$6,$7,$8,$9)::float8 AS revision",
        [...args,input.collectionId,input.recommendationId])
      :addsLink
      ?await client.query("SELECT public.phase1_add_trip_link($1,$2,$3,$4,$5,$6,$7,$8,$9)::float8 AS revision",
        [...args,input.targetId,input.fromSaved])
      :changesDays
      ?await client.query("SELECT public.phase1_change_trip_days($1,$2,$3,$4,$5,$6,$7,$8,$9)::float8 AS revision",[...args,input.change,guideEmptySectionBlocks])
      :editsBlocks
      ?await client.query("SELECT public.phase1_edit_trip_blocks($1,$2,$3,$4,$5,$6,$7,$8)::float8 AS revision",[...args,editedBlocks])
      :await client.query("SELECT public.phase1_edit_trip_day($1,$2,$3,$4,$5,$6,$7,$8,$9)::float8 AS revision",[...args,input.title,input.description]);
    if(!row?.revision)throw new CommandError("NOT_FOUND");
    return {resultRef:selectedDay,revision:row.revision};
  });
}
