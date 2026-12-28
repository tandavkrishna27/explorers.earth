import { Link } from "react-router-dom";
import { useId,useRef,useState } from "react";
import {publicJourneyHostSchema,type PublicJourneyHost as Host} from "../../../../tunes/shared/phase1/journeyHosts";

function HostAvatar({host,outlined,surfaceClasses}:{host:Host;outlined:boolean;surfaceClasses:string}){
  const [failed,setFailed]=useState(false);
  const monogram=Array.from(host.displayName.replace(/^@/,"")).slice(0,2).join("").toUpperCase();
  return <span aria-hidden="true" data-journey-host-avatar
    className={`grid size-9 shrink-0 place-items-center overflow-hidden rounded-full text-xs font-semibold ${surfaceClasses} ${outlined?"border-2 border-current":""}`}>
    {host.avatarMediaId&&!failed?<img alt="" className="size-full object-cover"
      src={`/api/explorers/v1/media/${host.avatarMediaId}/content`} onError={()=>setFailed(true)}/>:monogram}
  </span>;
}

/** Share the cover and organizer byline using only profiles in the authorized payload. */
export function PublicJourneyHost({handle,hosts,surface="cover"}:{handle?:string;hosts?:unknown;surface?:"cover"|"workspace"}){
  const [expanded,setExpanded]=useState(false);
  const overflowButton=useRef<HTMLButtonElement>(null);
  const listId=useId();
  const ownerNameId=useId();
  const unique=new Map<string,Host>();
  if(Array.isArray(hosts)){
    hosts.forEach(value=>{
      const parsed=publicJourneyHostSchema.safeParse(value);
      if(parsed.success&&!unique.has(parsed.data.handle.toLowerCase()))unique.set(parsed.data.handle.toLowerCase(),parsed.data);
    });
  }else if(hosts===undefined&&handle){
    unique.set(handle,{handle,displayName:`@${handle}`,avatarMediaId:null});
  }
  const profiles=[...unique.values()];
  const first=profiles[0];
  if(!first)return null;
  const extra=profiles.length-3;
  const href=(host:Host)=>`/${encodeURIComponent(host.handle)}`;
  const surfaceClasses=surface==="workspace"?"bg-dashboard text-dashboard":"bg-[var(--category-panel,#111827)] text-[var(--category-text,#F9FAFB)]";
  return <div className={surface==="workspace"?"text-dashboard":"text-white"} onKeyDown={event=>{
    if(event.key==="Escape"&&expanded&&extra>0){
      event.preventDefault();event.stopPropagation();setExpanded(false);overflowButton.current?.focus();
    }
  }}>
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <div className="flex items-center">
        {profiles.slice(0,3).map((host,index)=><Link key={host.handle} to={href(host)} title={host.displayName}
          aria-label={index===0?`Hosted by @${host.handle}`:`${host.displayName} (@${host.handle})`}
          aria-describedby={index===0?ownerNameId:undefined}
          className={`relative grid min-h-11 min-w-11 place-items-center rounded-full bg-transparent focus-visible:z-10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 ${index?"-ml-4":""}`}>
          <HostAvatar key={host.avatarMediaId??"no-image"} host={host} outlined={surface==="workspace"} surfaceClasses={surfaceClasses}/>
        </Link>)}
      </div>
      {extra>0&&<button type="button" ref={overflowButton} aria-expanded={expanded} aria-controls={listId}
        aria-label={`Show all ${profiles.length} hosts`} className={`min-h-11 min-w-11 rounded-full border-2 border-current text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 ${surfaceClasses}`}
        onClick={()=>setExpanded(value=>!value)}>+{extra}</button>}
      <span className="min-w-0 break-words text-sm">Hosted by <span id={ownerNameId}>{first.displayName}</span></span>
    </div>
    {extra>0&&<ul id={listId} aria-label="All credited hosts" hidden={!expanded}
      className={`mt-2 max-w-xs rounded-lg border border-current px-3 py-2 ${surfaceClasses}`}>
      {profiles.map(host=><li key={host.handle}><Link to={href(host)} className="block min-h-10 content-center break-words underline focus-visible:outline">
        {host.displayName}
      </Link></li>)}
    </ul>}
  </div>;
}
