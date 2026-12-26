import {useEffect,type Ref} from "react";
import {Maximize2,MapPin} from "lucide-react";
import {mapsBrowserKey} from "../../lib/publicRuntimeConfig";
import {AdvancedMarker,Map as GoogleMap,Pin,useMap} from "@vis.gl/react-google-maps";
import {GoogleMapsProvider} from "../../components/GoogleMapsProvider";
import {readerBorderClass} from "./PublicJourneyReader";
import {useMapsUsable} from "../PublicHome/components/useMapsUsable";

export type ReaderMapPoint={id:string;lat:number;lng:number};

function PreviewCamera({points}:{points:ReaderMapPoint[]}){
  const map=useMap();
  useEffect(()=>{
    if(!map||!points.length)return;
    const bounds=new google.maps.LatLngBounds();
    for(const {lat,lng} of points)bounds.extend({lat,lng});
    if(points.length===1)map.setCenter(points[0]);
    else map.fitBounds(bounds,30);
  },[map,points]);
  return null;
}

function MapThumbnail({points}:{points:ReaderMapPoint[]}){
  const usable=useMapsUsable();
  if(!usable)return null;
  return <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden" ref={node=>{node?.setAttribute("inert","");}}>
    <GoogleMap defaultCenter={points[0]} defaultZoom={12} mapId="readerMapPreview" disableDefaultUI
      gestureHandling="none" keyboardShortcuts={false} clickableIcons={false} style={{width:"100%",height:"100%"}}>
      <PreviewCamera points={points}/>
      {points.map((point,index)=><AdvancedMarker key={point.id} position={point}><Pin>{index+1}</Pin></AdvancedMarker>)}
    </GoogleMap>
  </div>;
}

export default function ReaderMapPreview({points,label,onOpen,hidden,triggerRef}:{points:ReaderMapPoint[];label:string;onOpen:()=>void;hidden?:boolean;triggerRef?:Ref<HTMLButtonElement>}){
  if(!points.length)return null;
  return <section hidden={hidden} aria-label="Itinerary map preview" className={`relative isolate min-h-[7.5rem] overflow-hidden rounded-2xl border ${readerBorderClass} bg-[var(--category-card,#111827)]`}>
    <div aria-hidden="true" className="absolute inset-0 grid place-items-center bg-gradient-to-br from-[var(--category-panel,#1F2937)] to-[var(--category-card,#111827)] text-[var(--category-muted,#9CA3AF)]">
      <MapPin size={26} strokeWidth={1.5}/>
    </div>
    {!hidden&&mapsBrowserKey()&&<GoogleMapsProvider><MapThumbnail points={points}/></GoogleMapsProvider>}
    <button ref={triggerRef} type="button" aria-haspopup="dialog"
      className="absolute right-2 top-2 inline-flex min-h-11 items-center gap-2 rounded-lg border border-white/30 bg-slate-950/90 px-3 text-sm font-medium text-white hover:bg-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
      onClick={onOpen}><Maximize2 size={15} aria-hidden="true"/>{label}</button>
    <span className="absolute bottom-2 left-2 rounded-md bg-slate-950/90 px-2 py-1 text-xs text-white">
      {points.length} {points.length===1?"mapped stop":"mapped stops"}
    </span>
  </section>;
}
