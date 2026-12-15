import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import useAuthStore from "../../store/store";
import { claimAttemptSchema as attemptSchema } from "../../../../tunes/shared/phase1/claims";
import { request } from "./shareEntry";

export function ReviewContent({handle}:{handle:string}){
  const {status,accountId,generation,user}=useAuthStore();
  if(status!=="active-complete" || !accountId || !handle || handle!==user?.username) return null;
  return <Card key={generation+":"+accountId} accountId={accountId} handle={handle} />;
}

function Card({accountId,handle}:{accountId:string;handle:string}){
  const [key,setKey]=useState("");
  useEffect(()=>{
    let live=true;
    void request("claims/current").then(body=>{
      const claim=attemptSchema.parse(body);
      if(!live || claim.state!=="approved" || claim.accountId!==accountId) return;
      const marker="ee-review-dismissed-"+claim.id;
      try {if(localStorage.getItem(marker)) return;} catch { /* Allow review without storage. */ }
      setKey(marker);
    }).catch(()=>{ /* The normal dashboard is available independently. */ });
    return ()=>{live=false;};
  },[accountId]);

  if(!key) return null;
  return <section className="mb-5 grid gap-3 rounded-2xl border border-dashboard bg-dashboard-sidebar p-5 text-sm text-dashboard">
    <h2 className="text-lg font-semibold">Review your profile</h2>
    <p>Your existing lists and recommendations are ready to manage. Preview your profile before changing what people can see.</p>
    <div className="flex flex-wrap items-center gap-4">
      <Link className="underline" to={"/"+encodeURIComponent(handle)}>Preview public profile</Link>
      <Link className="underline" to="/recommendations">Manage recommendations</Link>
      <button type="button" className="min-h-11" onClick={()=>{
        setKey("");
        try {localStorage.setItem(key,"1");} catch { /* Dismiss for the current view. */ }
      }}>Dismiss review</button>
    </div>
  </section>;
}
