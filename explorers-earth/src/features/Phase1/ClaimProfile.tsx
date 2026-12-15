import { claimAttemptSchema as attemptSchema, claimOfferSchema as offerSchema, type ClaimOffer as Offer } from "../../../../tunes/shared/phase1/claims";
import { useSessionBootstrap } from "../../lib/sessionBootstrap";
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { z } from "zod";
import { authClient } from "../../lib/authClient";
import useAuthStore, { broadcastSessionChange, broadcastSessionLogout } from "../../store/store";
import { request } from "./shareEntry";

type Profile = {handle:string};
const button = "min-h-11 rounded-xl border border-current px-4 py-2 text-sm font-medium disabled:opacity-50";

export function ClaimProfile({handle}:Profile) {
  const generation = useAuthStore(s=>s.generation);
  if(!offerSchema.shape.handle.safeParse(handle).success) return null;
  return <OfferPanel key={generation+":"+handle} handle={handle} />;
}

function OfferPanel({handle}:Profile) {
  useSessionBootstrap();
  const {status,generation}=useAuthStore();
  const navigate=useNavigate();
  const [offer,setOffer]=useState<Offer>();
  const [review,setReview]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState(false);
  useEffect(()=>{
    let live=true;
    void request("public/profiles/"+encodeURIComponent(handle)+"/claim-offer").then(body=>{
      const result=offerSchema.safeParse(body);
      if(live && result.success && result.data.handle===handle) setOffer(result.data);
    }).catch(()=>{ /* An unavailable or withdrawn offer leaves the public profile unchanged. */ });
    return ()=>{live=false;};
  },[handle]);
  if(!offer || status==="loading") return null;

  async function begin() {
    if(!offer || busy || useAuthStore.getState().generation!==generation) return;
    setBusy(true);
    setError(false);
    try {
      if(status==="signed-out"){
        await authClient.startGoogleSignIn(false,{route:"/"+encodeURIComponent(handle),action:"claim"});
        return;
      }
      if(status!=="viewer") return;
      const result=attemptSchema.parse(await request("claims",{
        handle:offer.handle,publicationId:offer.publicationId,revision:offer.revision,
      }));
      if(useAuthStore.getState().generation!==generation) return;
      if(result.state!=="pending" || result.publicationId!==offer.publicationId) throw Error();
      // Refresh replaces this keyed panel. Navigate while its router is still mounted.
      navigate("/home");
      broadcastSessionChange();
      await authClient.refresh();
    } catch { setError(true); }
    finally { setBusy(false); }
  }

  return <section aria-label="Profile ownership" className="mx-auto my-4 max-w-md space-y-3 rounded-2xl border border-current/20 p-4 text-sm">
    <p>Unclaimed profile</p>
    {!review ? <button type="button" className={button} onClick={()=>setReview(true)}>Claim this profile</button> :
      <>
        {status==="viewer" || status==="signed-out" ? <>
          <p>Only start a claim if you represent @{handle}. Your request stays private until ownership is verified.</p>
          <button type="button" disabled={busy} className={button} onClick={begin}>
            {status==="signed-out"?"Sign in with Google":"Start private claim"}
          </button>
        </> : status==="claim-pending" ? <Link className="underline" to="/home">Review your pending claim</Link> :
          <p>{status==="active-complete" || status==="active-incomplete"
            ? "You already manage a profile. Combining profiles requires a separate review."
            : "Claiming is unavailable for this account."}</p>}
        {error && <p role="alert">Unable to confirm this claim. Refresh the page to check its status.</p>}
        <button type="button" className="ml-3 min-h-11 underline" onClick={()=>setReview(false)}>Close</button>
      </>}
  </section>;
}

// Only a short-lived, opaque reference from the provider flow may be returned.
// Session storage carries no authority. The server verifies each proof against the current attempt.
function readProof(id:string) {
  try {
    const key="ee-claim-proof-"+id;
    const now=Date.now();
    const parsed=z.object({proofRef:z.string().regex(/^[A-Za-z0-9_-]{32,256}$/),
      requestKey:z.uuid().optional(),expires:z.number().gt(now).lte(now+600000)}).safeParse(JSON.parse(sessionStorage.getItem(key)??"null"));
    if(parsed.success) {
      if(parsed.data.requestKey) return parsed.data;
      const retryable={...parsed.data,requestKey:crypto.randomUUID()};
      sessionStorage.setItem(key,JSON.stringify(retryable));
      return retryable;
    }
    sessionStorage.removeItem(key);
  } catch { /* Stay pending if storage is unavailable. */ }
}

export function PendingClaim(){
  const {generation,status}=useAuthStore();
  return status==="claim-pending" ? <PendingPanel key={generation} generation={generation} /> : null;
}

function PendingPanel({generation}:{generation:number}){
  const [claim,setClaim]=useState<z.infer<typeof attemptSchema>>();
  const [pending,setPending]=useState(false);
  const [ready,setReady]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState(false);
  const navigate=useNavigate();
  useEffect(()=>{
    let live=true;
    void request("claims/current").then(body=>{
      if(!live) return;
      const attempt=attemptSchema.parse(body);
      if(attempt.state!=="pending") throw Error();
      setClaim(attempt);
      setReady(!!readProof(attempt.id));
    }).catch(()=>{if(live) setError(true);});
    return ()=>{live=false;};
  },[]);

  async function decide(action:"cancel"|"complete"){
    if(!claim || busy || useAuthStore.getState().generation!==generation) return;
    setBusy(true);
    setError(false);
    try {
      const proof=readProof(claim.id);
      if(action==="complete" && !proof) throw Error();
      const result=await request("claims/"+claim.id+"/"+action,action==="complete"?{proofRef:proof?.proofRef}:{},
        undefined,"POST",action==="complete"?proof?.requestKey:undefined);
      if(useAuthStore.getState().generation!==generation) return;
      if(action==="complete" && result?.state!=="approved" && result?.state!=="pending") throw Error();
      if(action==="complete" && result?.state==="approved" && (typeof result.receipt!=="string" || !result.receipt)) throw Error();
      setReady(false);
      try {sessionStorage.removeItem("ee-claim-proof-"+claim.id);} catch { /* May be disabled. */ }
      if(action==="complete"){
        if(result?.state==="pending"){setPending(true); return;}
        navigate("/login",{replace:true});
        useAuthStore.getState().logout();
        broadcastSessionLogout();
      } else {
        broadcastSessionChange();
        await authClient.refresh();
      }
    } catch { setReady(!!readProof(claim.id)); setError(true); }
    finally { setBusy(false); }
  }

  return <div className="mt-4 flex flex-wrap gap-3">
    {pending && <p role="status">Your claim is still pending. No ownership has changed.</p>}
    {ready && <button type="button" className={button} disabled={busy} onClick={()=>decide("complete")}>Complete claim</button>}
    {claim && <button type="button" className={button} disabled={busy} onClick={()=>decide("cancel")}>Cancel claim</button>}
    {error && <p role="alert">We couldn’t confirm the change. Refresh to check your private claim.</p>}
  </div>;
}
