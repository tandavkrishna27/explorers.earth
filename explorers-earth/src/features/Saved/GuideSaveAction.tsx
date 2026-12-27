import {useCallback, useEffect, useId, useRef, useState} from "react";
import {Link, useLocation, useNavigate} from "react-router-dom";
import {Heart} from "lucide-react";
import useAuthStore from "../../store/store";
import {readViewer} from "../../lib/authClient";
import {useSessionBootstrap} from "../../lib/sessionBootstrap";
import {guideSaveIntent, guideSaveResumeSchema, type GuideReaderSection} from "../Authentication/returnIntent";
import {request} from "../Phase1/shareEntry";
import {publicProfileGatewayClient} from "../PublicHome/api/publicProfileGatewayClient";
import {readerCoverActionClass} from "../shared/PublicJourneyReader";
import {control, useSlow} from "./SaveAction";

type Props = {id:string; handle:string; slug:string; day:string; section:GuideReaderSection; label:string};
type Phase = "ready" | "checking" | "check-failed" | "confirm" | "signing-in" | "sign-in-failed" |
  "saving" | "retry" | "saved" | "unavailable" | "session-changed";

function unavailable(error:unknown){
  const status=(error as {status?:number}|null)?.status;
  return status===401||status===403||status===404||status===410||
    (error instanceof Error&&/^PUBLIC_PROFILE_(401|403|404|410)$/.test(error.message));
}

export function GuideSaveAction(props:Props){
  const generation=useAuthStore(state=>state.generation);
  const {pathname}=useLocation();
  if(import.meta.env.VITE_PHASE1_SAVED!=="true"||!guideSaveIntent(pathname,props.id,props.day,props.section))return null;
  return <Action key={generation+":"+pathname+":"+props.id} {...props} generation={generation}/>;
}

function Action({id,handle,slug,day,section,label,generation}:Props&{generation:number}){
  useSessionBootstrap();
  const location=useLocation();
  const navigate=useNavigate();
  const {status,isAuthenticated}=useAuthStore();
  const headingId=useId();
  const trigger=useRef<HTMLButtonElement>(null);
  const prompt=useRef<HTMLHeadingElement>(null);
  const live=useRef(true);
  const attempt=useRef<string>();
  const writing=useRef(false);
  const saveCheck=useRef<AbortController>();
  const [resume,setResume]=useState(()=>{
    const returnState=guideSaveResumeSchema.safeParse(location.state?.guideSave);
    return returnState.success&&isAuthenticated&&status!=="restricted"&&returnState.data.targetId===id&&
      returnState.data.path===location.pathname&&returnState.data.generation===generation&&
      returnState.data.expiresAt>Date.now()?returnState.data:null;
  });
  const [phase,setPhase]=useState<Phase>(resume?"checking":"ready");
  const slow=useSlow(phase==="saving"||phase==="signing-in");

  const current=useCallback(()=>{
    const state=useAuthStore.getState();
    return live.current&&state.generation===generation&&state.isAuthenticated&&state.status!=="restricted";
  },[generation]);
  const stillPublic=useCallback(async(signal:AbortSignal)=>{
    const detail=await publicProfileGatewayClient.detail(handle,"guides",slug,signal,true) as {guides?:{documentId?:string}[]}|null;
    return Array.isArray(detail?.guides)&&detail.guides[0]?.documentId===id;
  },[handle,slug,id]);

  useEffect(()=>{
    live.current=true;
    return()=>{live.current=false;saveCheck.current?.abort();};
  },[]);
  useEffect(()=>{
    if(!location.state?.guideSave)return;
    const {guideSave:_used,...rest}=location.state;
    navigate({pathname:location.pathname,search:location.search,hash:location.hash},{replace:true,state:rest});
  },[location.pathname,location.search,location.hash,location.state,navigate]);
  useEffect(()=>{
    if(phase!=="checking"||!resume)return;
    const controller=new AbortController();
    void stillPublic(controller.signal).then(eligible=>{
      if(!controller.signal.aborted&&current())setPhase(eligible?"confirm":"unavailable");
    }).catch(error=>{
      if(!controller.signal.aborted&&current())setPhase(unavailable(error)?"unavailable":"check-failed");
    });
    return()=>controller.abort();
  },[phase,resume,current,stillPublic]);
  useEffect(()=>{
    if(!resume||phase==="saving"||phase==="saved"||phase==="unavailable"||phase==="session-changed")return;
    const expire=()=>{setResume(null);setPhase("ready");};
    const timer=setTimeout(expire,Math.max(0,resume.expiresAt-Date.now()));
    return()=>clearTimeout(timer);
  },[phase,resume]);
  useEffect(()=>{if(phase==="confirm")prompt.current?.focus();},[phase]);

  function cancel(){
    setResume(null);
    setPhase("ready");
    requestAnimationFrame(()=>trigger.current?.focus());
  }
  async function save(){
    if(writing.current||status==="loading"||status==="restricted")return;
    if(!isAuthenticated){
      const intent=guideSaveIntent(location.pathname,id,day,section);
      if(!intent)return;
      writing.current=true;
      setPhase("signing-in");
      try{
        const {authClient}=await import("../../lib/authClient");
        await authClient.startGoogleSignIn(false,intent);
      }catch{if(live.current)setPhase("sign-in-failed");}
      finally{writing.current=false;}
      return;
    }
    if(resume&&resume.expiresAt<=Date.now()){cancel();return;}
    writing.current=true;
    setPhase("saving");
    const {user,accountId}=useAuthStore.getState();
    const controller=new AbortController();
    saveCheck.current=controller;
    let submitted=false;
    try{
      if(!await stillPublic(controller.signal)){if(current())setPhase("unavailable");return;}
      if(!current()||controller.signal.aborted)return;
      const viewer=await readViewer();
      if(!current()||controller.signal.aborted)return;
      const active=useAuthStore.getState();
      if(!user||!viewer?.intent||viewer.loginId!==user.id||viewer.publisherId!==accountId||
        active.user?.id!==user.id||active.accountId!==accountId||
        (viewer.state!=="viewer"&&viewer.state!=="publisher")){
        setPhase("session-changed");
        return;
      }
      if(resume&&resume.expiresAt<=Date.now()){cancel();return;}
      attempt.current??=crypto.randomUUID();
      submitted=true;
      await request("viewer/saved/"+encodeURIComponent(id),{kind:"collection",scope:"public-guide"},undefined,"PUT",
        attempt.current,{viewerIntent:viewer.intent});
      if(current()){setResume(null);setPhase("saved");}
    }catch(error){
      if(!current()||controller.signal.aborted)return;
      const status=(error as {status?:number}|null)?.status;
      if(submitted&&(status===401||status===403))setPhase("session-changed");
      else setPhase(unavailable(error)?"unavailable":"retry");
    }
    finally{writing.current=false;saveCheck.current=undefined;}
  }

  if(status==="restricted")return null;
  if(phase==="saved")return <span className="inline-flex flex-wrap items-center gap-2">
    <span role="status">Guide saved.</span> <Link className={control} to="/recommendations/saved">View saved</Link>
  </span>;
  if(phase==="unavailable")return <span role="alert">This Guide is no longer available to save.</span>;
  if(phase==="session-changed")return <span role="alert">Your sign-in changed. Reopen this Guide before saving.</span>;
  if(resume)return <section aria-labelledby={headingId} className="grid gap-2 rounded-xl border border-current p-3">
    <h2 id={headingId} ref={prompt} tabIndex={-1}>Save this Guide?</h2>
    {phase==="checking"&&<p role="status">Checking if this Guide can be saved…</p>}
    {phase==="check-failed"&&<p role="alert">Couldn’t check this Guide. Try again.</p>}
    {phase==="retry"&&<p role="alert">Couldn’t save this Guide.</p>}
    <div className="flex flex-wrap gap-2">
      {phase==="check-failed"&&<button className={control} type="button" onClick={()=>setPhase("checking")}>Retry</button>}
      {(phase==="confirm"||phase==="retry"||phase==="saving")&&<button className={control} type="button" disabled={phase==="saving"}
        onClick={()=>void save()}>{phase==="retry"?"Retry":phase==="saving"?(slow?"Still saving…":"Saving…"):"Confirm save"}</button>}
      {!attempt.current&&<button className={control} type="button" disabled={phase==="saving"} onClick={cancel}>Cancel</button>}
    </div>
  </section>;
  const busy=phase==="saving"||phase==="signing-in";
  return <span className="inline-flex flex-wrap items-center gap-2">
    {(phase==="retry"||phase==="sign-in-failed")&&<span role="alert">
      {phase==="retry"?"Couldn’t save this Guide.":"Couldn’t sign in. Try again."}
    </span>}
    <button ref={trigger} className={phase==="ready"?readerCoverActionClass+" min-w-11":control}
      aria-label={phase==="ready"?label:undefined} title={phase==="ready"?label:undefined}
      type="button" disabled={busy||status==="loading"} onClick={()=>void save()}>
      {phase==="signing-in"?"Opening Google…":phase==="saving"?(slow?"Still saving…":"Saving…"):
        (phase==="retry"||phase==="sign-in-failed")?"Retry":<Heart size={18} aria-hidden="true"/>}
    </button>
  </span>;
}
