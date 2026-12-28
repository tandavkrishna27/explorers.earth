import {z} from "zod";

import {planSection} from "./planWriter";
import {localTime} from "./runs";
import type {ListLinkCategory} from "../explorersListLinkContract";

const id=z.uuid();
export const TRIP_TOP_PICKS_LIMIT=5;
const orderedTripPicks=z.array(id.toLowerCase()).max(TRIP_TOP_PICKS_LIMIT)
  .refine(ids=>new Set(ids).size===ids.length);
export const tripTopPicksInput=z.strictObject({previous:orderedTripPicks,ids:orderedTripPicks});
const revision=z.int().positive();
const timeZone=z.string().trim().min(1).max(80).refine(zone=>{
  try {
    new Intl.DateTimeFormat("en",{timeZone:zone});
    return /^[A-Za-z][A-Za-z0-9_+/-]*$/.test(zone);
  } catch {
    return false;
  }
},"Use a named time zone");
const groupOrigin=z.string().trim().min(1).max(120).regex(/^[^\u0000-\u001f\u007f-\u009f\u2028\u2029]+$/u);

export const tripSource=z.discriminatedUnion("kind",[
  z.strictObject({kind:z.literal("blank")}),
  z.strictObject({kind:z.literal("guide"),guideId:id,expectedRevision:revision,expectedLegacyRevision:z.int().nonnegative()}),
  z.strictObject({kind:z.literal("saved"),targetIds:z.array(id).min(1).max(120).refine(ids=>new Set(ids).size===ids.length)}),
]);

export function tripEndFromDayCount(startDate:string,dayCount:number):string|null{
  if(!z.iso.date().safeParse(startDate).success||!Number.isSafeInteger(dayCount)||dayCount<1)return null;
  // The start is a civil calendar date. UTC arithmetic avoids local timezone and DST shifts.
  const end=new Date(Date.parse(startDate+"T00:00:00Z")+(dayCount-1)*86400000);
  if(!Number.isFinite(end.getTime())||end.getUTCFullYear()>9999)return null;
  return end.toISOString().slice(0,10);
}

export const tripInput=z.strictObject({
  title:z.string().trim().min(1).max(200),
  source:tripSource,
  startDate:z.iso.date().optional(),
  endDate:z.iso.date().optional(),
  timeZone:timeZone.optional(),
  departure:localTime.optional(),
  groupOrigin:groupOrigin.optional(),
}).superRefine((trip,ctx)=>{
  const {startDate,endDate,timeZone:zone,departure}=trip;
  if((startDate||endDate||zone)&&(!startDate||!zone||endDate&&endDate<startDate)){
    ctx.addIssue({code:"custom",path:["endDate"],message:"Enter a start date and time zone, and an end date on or after the start if you choose one."});
  }
  if(departure&&(departure.date!==startDate||departure.zone!==zone)){
    ctx.addIssue({code:"custom",path:["departure"],message:"Use the selected start date and time zone for the departure."});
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

export const maxTripDestinations=52;
const destinationName=z.string().trim().min(1,"Enter a destination name.").max(500)
  .regex(/^[^\u0000-\u001f\u007f-\u009f\u2028\u2029]+$/u,"Use one line for a destination name.")
  .refine(name=>!/^[-+]?(?:\d+(?:\.\d+)?|\.\d+)\s*,\s*[-+]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(name),"Enter a destination name in place of coordinates.");
export const tripDestinationsInput=z.strictObject({
  expectedTripRevision:revision,expectedCollectionRevision:revision,
  destinations:z.array(destinationName).max(maxTripDestinations),
});
export type TripDestinationsInput=z.output<typeof tripDestinationsInput>;

const tripRelatedListRevisions={expectedTripRevision:revision,expectedCollectionRevision:revision};
export const tripRelatedListBody=z.strictObject({...tripRelatedListRevisions,
  action:z.enum(["add","remove"]),collectionId:id.optional(),linkId:id.optional(),
});
export const tripRelatedListInput=z.discriminatedUnion("action",[
  z.strictObject({...tripRelatedListRevisions,action:z.literal("add"),collectionId:id}),
  z.strictObject({...tripRelatedListRevisions,action:z.literal("remove"),linkId:id}),
]);
export type TripRelatedListInput=z.output<typeof tripRelatedListInput>;
export type PublicTripRelatedList={title:string;handle:string;category:ListLinkCategory;slug:string};
export type TripRelatedListBinding={linkId:string;collection:{id:string;title:string;category:ListLinkCategory;
  publicPath:{handle:string;slug:string}|null;ownerPath:boolean}|null};

const safeWebUrl=z.string().trim().max(2048).url().refine(value=>new URL(value).protocol==="https:","Use an HTTPS link");
export const tripOverviewSchema=z.strictObject({
  summary:z.string().trim().max(3000),
  relatedPostUrl:safeWebUrl.nullable(),
  included:z.array(z.string().trim().min(1).max(200)).max(20),
  excluded:z.array(z.string().trim().min(1).max(200)).max(20),
  optional:z.array(z.string().trim().min(1).max(200)).max(20),
  estimatedExtraCosts:z.string().trim().min(1).max(2000).nullable().optional(),
});
export type TripOverview=z.infer<typeof tripOverviewSchema>;
export const emptyTripOverview:TripOverview={summary:"",relatedPostUrl:null,included:[],excluded:[],optional:[]};
const tripMeetingSchema=z.strictObject({
  generalArea:z.string().trim().max(300).nullable(),
  detailAudience:z.enum(["viewers","confirmed"]),
  placeName:z.string().trim().max(200).nullable(),
  latitude:z.number().finite().min(-90).max(90).nullable(),
  longitude:z.number().finite().min(-180).max(180).nullable(),
  instructions:z.string().trim().max(2000).nullable(),
}).superRefine((value,ctx)=>{
  if((value.latitude===null)!==(value.longitude===null))ctx.addIssue({code:"custom",path:["latitude"],message:"Enter both coordinates."});
});
export type TripMeeting=z.infer<typeof tripMeetingSchema>;
export const emptyTripMeeting:TripMeeting={generalArea:null,detailAudience:"viewers",placeName:null,latitude:null,longitude:null,instructions:null};

export const tripUpdate=z.strictObject({
  title:tripInput.shape.title,
  expectedTripRevision:revision,
  expectedCollectionRevision:revision,
  expectedAccessRevision:revision.optional(),confirmScheduleChange:z.boolean().optional(),
  overview:tripOverviewSchema.optional(),
  meeting:tripMeetingSchema.optional(),
  groupOrigin:groupOrigin.nullable().optional(),
  publicSections:z.object({transport:z.boolean(),stay:z.boolean(),tips:z.boolean()}).strict().optional(),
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

export const tripEndEarlyInput=z.strictObject({
  expectedRevision:revision,expectedAccessRevision:revision,confirm:z.literal(true),
});
export type TripEndEarlyInput=z.output<typeof tripEndEarlyInput>;

export const tripLifecycleInput=z.strictObject({
  expectedRevision:revision,
  expectedAccessRevision:revision,
  confirm:z.literal(true),
  action:z.enum(["complete","archive","restore","delete"]),
  confirmation:z.string().min(1).max(200).optional(),
}).refine(input=>(input.action==="delete")===(input.confirmation!==undefined),{
  path:["confirmation"],
});
export type TripLifecycleInput=z.output<typeof tripLifecycleInput>;
export type TripLifecycleAction=TripLifecycleInput["action"];

export const tripBlocksInput=z.strictObject({
  expectedRevision:revision,expectedPlanRevision:revision,blocks:planSection.shape.blocks,
});
export type TripBlocksInput=z.output<typeof tripBlocksInput>;

export const tripReplaceLinkInput=z.strictObject({
  expectedRevision:revision,expectedPlanRevision:revision,localId:z.string().trim().min(1).max(100),
  targetId:id,fromSaved:z.boolean(),confirmMove:z.literal(true),
});
export type TripReplaceLinkInput=z.output<typeof tripReplaceLinkInput>;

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
