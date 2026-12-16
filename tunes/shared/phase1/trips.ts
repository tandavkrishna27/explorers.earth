import {z} from "zod";

import {planSection} from "./planWriter";
import {localTime} from "./runs";

const id=z.uuid();
const revision=z.int().positive();
const timeZone=z.string().trim().min(1).max(80).refine(zone=>{
  try {
    new Intl.DateTimeFormat("en",{timeZone:zone});
    return /^[A-Za-z][A-Za-z0-9_+/-]*$/.test(zone);
  } catch {
    return false;
  }
},"Use a named time zone");

export const tripSource=z.discriminatedUnion("kind",[
  z.strictObject({kind:z.literal("blank")}),
  z.strictObject({kind:z.literal("guide"),guideId:id,expectedRevision:revision,expectedLegacyRevision:z.int().nonnegative()}),
  z.strictObject({kind:z.literal("saved"),targetIds:z.array(id).min(1).max(120).refine(ids=>new Set(ids).size===ids.length)}),
]);

export const tripInput=z.strictObject({
  title:z.string().trim().min(1).max(200),
  source:tripSource,
  startDate:z.iso.date().optional(),
  endDate:z.iso.date().optional(),
  timeZone:timeZone.optional(),
}).superRefine((trip,ctx)=>{
  const {startDate,endDate,timeZone:zone}=trip;
  if ((startDate||endDate||zone)&&(!startDate||!endDate||!zone||endDate<startDate)){
    ctx.addIssue({code:"custom",path:["endDate"],message:"Enter an ordered date range and its time zone."});
  }
});

const tripPlanContinuation=z.strictObject({
  afterOrder:z.string().regex(/^(0|[1-9][0-9]{0,2})$/).transform(Number).pipe(z.int().min(0).max(199)),
  tripRevision:z.string().regex(/^[1-9][0-9]*$/).transform(Number).pipe(revision),
  collectionRevision:z.string().regex(/^[1-9][0-9]*$/).transform(Number).pipe(revision),
});
export const tripPlanPageQuery=z.union([tripPlanContinuation,z.strictObject({}).transform(()=>undefined)]);
export type TripPlanContinuation=z.output<typeof tripPlanContinuation>;

export const tripReceipt=z.strictObject({
  tripId:id,targetId:id,itineraryId:id,tripRevision:revision,collectionRevision:revision,
});
export type TripInput=z.infer<typeof tripInput>;
export type TripReceipt=z.infer<typeof tripReceipt>;

export const tripUpdate=z.strictObject({
  title:tripInput.shape.title,
  expectedTripRevision:revision,
  expectedCollectionRevision:revision,
  expectedAccessRevision:revision.optional(),confirmScheduleChange:z.boolean().optional(),
  schedule:z.strictObject({startDate:z.iso.date(),endDate:z.iso.date(),timeZone,
    departure:localTime.optional()}).nullable()
}).refine(({schedule})=>!schedule||(schedule.endDate>=schedule.startDate&&(!schedule.departure||
  (schedule.departure.date===schedule.startDate&&schedule.departure.zone===schedule.timeZone))));
export type TripUpdate=z.output<typeof tripUpdate>;

export const tripParticipationInput=z.strictObject({
  expectedRevision:revision,expectedAccessRevision:revision,
  mode:z.enum(["view","instant","request"]),
  capacity:z.int().min(1).max(10000).nullable(),
});
export type TripParticipationInput=z.output<typeof tripParticipationInput>;

export const tripBlocksInput=z.strictObject({
  expectedRevision:revision,expectedPlanRevision:revision,blocks:planSection.shape.blocks,
});
export type TripBlocksInput=z.output<typeof tripBlocksInput>;

export type TripHostedDate={
  targetId:string;title:string;handle:string|null;startsAt:string;endsAt:string;
};

export function tripDateConflict(
  trip:{startDate:string|null;endDate:string|null;timeZone:string|null}, hosted:TripHostedDate, dayOrder?:number,
){
  if(!trip.startDate||!trip.endDate||!trip.timeZone)return null;
  try{
    const format=new Intl.DateTimeFormat("en-CA",{timeZone:trip.timeZone,year:"numeric",month:"2-digit",day:"2-digit"});
    const date=(time:number)=>{
      const parts=format.formatToParts(time);
      return ["year","month","day"].map(type=>parts.find(part=>part.type===type)?.value).join("-");
    };
    const first=date(Date.parse(hosted.startsAt)),last=date(Date.parse(hosted.endsAt)-1);
    if(first<trip.startDate||last>trip.endDate)return "outside-trip";
    if(dayOrder===undefined)return null;
    const day=new Date(Date.parse(trip.startDate+"T00:00:00Z")+dayOrder*86400000).toISOString().slice(0,10);
    return day<first||day>last?"different-day":null;
  }catch{return null;}
}
