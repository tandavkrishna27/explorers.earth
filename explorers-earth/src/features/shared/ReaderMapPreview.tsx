import {useEffect,type Ref} from "react";
import {mapsBrowserKey} from "../../lib/publicRuntimeConfig";
import {AdvancedMarker,Map as GoogleMap,Pin,useMap} from "@vis.gl/react-google-maps";
import {GoogleMapsProvider} from "../../components/GoogleMapsProvider";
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
  return <section hidden={hidden} aria-label="Itinerary map preview" className="relative isolate min-h-36 overflow-hidden rounded-2xl border border-[var(--category-control-border,#374151)] bg-[var(--category-card,#111827)]">
    {!hidden&&mapsBrowserKey()&&<GoogleMapsProvider><MapThumbnail points={points}/></GoogleMapsProvider>}
    <div className="absolute bottom-0 inset-x-0 flex items-center justify-between gap-3 bg-slate-950/85 px-3 py-2 text-white">
      <span className="text-sm">{points.length} {points.length===1?"mapped stop":"mapped stops"}</span>
      <button ref={triggerRef} type="button" className="min-h-11 rounded-lg border border-slate-400 px-3 font-medium" onClick={onOpen}>{label}</button>
    </div>
  </section>;
}
