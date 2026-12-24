import {useState} from "react";

export default function TripCoverImage({mediaId}:{mediaId?:string|null}){
  const [unavailable,setUnavailable]=useState<string>();
  return <div className="aspect-[3/1] overflow-hidden rounded-2xl bg-[var(--category-panel,#1F2937)]">
    {mediaId&&mediaId!==unavailable&&<img alt="Trip cover image"
      src={"/api/explorers/v1/media/"+encodeURIComponent(mediaId)+"/content"}
      className="h-full w-full object-cover" onError={()=>setUnavailable(mediaId)}/>}
  </div>;
}
