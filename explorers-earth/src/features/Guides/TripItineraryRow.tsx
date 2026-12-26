import {useState,type ReactNode} from "react";
import {CalendarDays,List,MapPin,NotebookPen} from "lucide-react";
import type {GuidePlanSection} from "../../../../tunes/shared/explorersGuideContract";

type TripEntry=GuidePlanSection["blocks"]["items"][number];

export function tripEntryTitle(item:TripEntry){
  return item.kind==="note"?item.text:item.kind==="place"?item.place.name:item.snapshot.title;
}

export function TripItineraryRow({dayId,item,actions,children}:{dayId:string;item:TripEntry;actions?:ReactNode;children?:ReactNode}){
  const [failedPhoto,setFailedPhoto]=useState<string>();
  const mediaId=item.kind==="place"?item.place.photos[0]?.mediaId:undefined;
  const address=item.kind==="place"?item.place.formattedAddress:null;
  const [Icon,label]=item.kind==="place"?[MapPin,"Place"]:item.kind==="experience"?[CalendarDays,"Experience"]:
    item.kind==="note"?[NotebookPen,"Note"]:[List,item.kind==="list"?"List":"Recommendation"];
  return <li id={"trip-stop-"+dayId+"-"+item.localId} tabIndex={-1}
    className="min-w-0 rounded-sm py-2 focus-visible:outline focus-visible:outline-offset-2">
    <div className="flex min-w-0 items-center gap-2 sm:gap-3">
      <div className="grid h-10 w-12 shrink-0 place-items-center overflow-hidden rounded-md bg-[var(--dash-search-bg)] text-dashboard-muted sm:w-16">
        {mediaId&&mediaId!==failedPhoto?<img alt="" loading="lazy" className="size-full object-cover"
          src={"/api/explorers/v1/media/"+encodeURIComponent(mediaId)+"/content"} onError={()=>setFailedPhoto(mediaId)}/>
          :<Icon size={19} aria-hidden="true"/>}
      </div>
      <div className="min-w-0 grow self-center">
        <p className="break-words text-sm font-semibold">{tripEntryTitle(item)}</p>
        <p className="break-words text-xs text-dashboard-muted">{[item.timeLabel,label,address].filter(Boolean).join(" · ")}</p>
      </div>
      {actions}
    </div>
    {children}
  </li>;
}
