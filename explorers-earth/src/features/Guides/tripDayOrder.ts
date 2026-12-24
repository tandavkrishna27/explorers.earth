export type TripDayOrderSnapshot={
  tripId:string;tripRevision:number;collectionRevision:number;sectionCount:number;
  sections:{id:string;displayOrder:number}[];
  hostedDates?:{sectionId:string}[];
};

const fixedSessionMovePrompt="Move these itinerary days? Fixed Experience event times and attendance stay unchanged; the Trip may show a date conflict.";

export function tripDayMoveDownTarget(plan:TripDayOrderSnapshot,dayId:string,confirmMove:(message:string)=>boolean){
  const day=plan.sections.find(row=>row.id===dayId);
  if(!day||day.displayOrder>=plan.sectionCount-1)return null;
  const next=plan.sections.find(row=>row.displayOrder===day.displayOrder+1);
  if(!next)return null;
  const fixed=(plan.hostedDates??[]).some(hosted=>hosted.sectionId===day.id||hosted.sectionId===next.id);
  if(fixed&&!confirmMove(fixedSessionMovePrompt))return null;
  return next.id;
}

export type TripDayReorderAction="move"|"swap";

export function tripDayOrderRequest(plan:TripDayOrderSnapshot,action:"add"|"up"|"remove"|"duplicate"|{change:TripDayReorderAction;toOrder:number}){
  const revisions={expectedRevision:plan.tripRevision,expectedPlanRevision:plan.collectionRevision};
  return typeof action==="string"?{...revisions,change:action}:{...revisions,...action};
}

export function previewTripDayOrder<T extends TripDayOrderSnapshot["sections"][number]>(
  sections:readonly T[],dayId:string,toOrder:number,change:TripDayReorderAction,
){
  const sorted=[...sections].sort((a,b)=>a.displayOrder-b.displayOrder);
  const from=sorted.findIndex(day=>day.id===dayId);
  if(from<0||!Number.isInteger(toOrder)||toOrder<0||toOrder>=sorted.length||toOrder===from)return [];
  if(change==="swap")return [
    {day:sorted[toOrder],toOrder:from},{day:sorted[from],toOrder},
  ].sort((a,b)=>a.toOrder-b.toOrder);
  const [source]=sorted.splice(from,1);
  sorted.splice(toOrder,0,source);
  const first=Math.min(from,toOrder),last=Math.max(from,toOrder);
  return sorted.slice(first,last+1).map((day,index)=>({day,toOrder:first+index}));
}
