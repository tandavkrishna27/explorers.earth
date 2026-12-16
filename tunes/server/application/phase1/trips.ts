import type {Pool} from "pg";
import {tripReceipt,type TripUpdate} from "../../../shared/phase1/trips";
import {CommandError,runCommand,type CommandActor} from "./command";
import {readTrip} from "./tripCopy";
import {resolveSchedule} from "./schedule";

export async function updateTrip(pool:Pool,actor:CommandActor,tripId:string,patch:TripUpdate,requestId:string){
  await readTrip(pool,actor,tripId);
  const start=patch.schedule?.departure?resolveSchedule(patch.schedule.departure):null;
  const input={
    title:patch.title,startDate:patch.schedule?.startDate??null,endDate:patch.schedule?.endDate??null,
    timeZone:patch.schedule?.timeZone??null,departureTime:start?.time??null,
    departureOffset:start?.offset??null,startsAt:start?.instant??null,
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
