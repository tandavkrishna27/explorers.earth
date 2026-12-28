import {useState,type ReactNode} from "react";

export default function TripCoverImage({mediaId,fill=false,alt="Trip cover image",loading,fallback}:{
  mediaId?:string|null;fill?:boolean;alt?:string;loading?:"lazy"|"eager";fallback?:ReactNode;
}){
  const [unavailable,setUnavailable]=useState<string>();
  return <div className={fill?"size-full":"aspect-[3/1] overflow-hidden rounded-2xl bg-[var(--category-panel,#1F2937)]"}>
    {mediaId&&mediaId!==unavailable?<img alt={alt} loading={loading}
      src={"/api/explorers/v1/media/"+encodeURIComponent(mediaId)+"/content"}
      className="h-full w-full object-cover" onError={()=>setUnavailable(mediaId)}/>:fallback}
  </div>;
}
