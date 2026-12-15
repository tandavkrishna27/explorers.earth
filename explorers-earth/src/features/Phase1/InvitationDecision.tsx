import { useSessionBootstrap } from "../../lib/sessionBootstrap";
import { flushSync } from "react-dom";
import { useEffect, useRef, useState } from "react";
import { useLocation, useParams } from "react-router-dom";
import { z } from "zod";
import useAuthStore from "../../store/store";
import { authClient } from "../../lib/authClient";
import { consumeFragment, request } from "./shareEntry";

const invitePreview = z.object({title:z.string(),role:z.enum(["viewer","editor"]),targetId:z.uuid()});
const view = z.object({title:z.string(),category:z.string(),
  grants:z.array(z.object({id:z.uuid(),role:z.enum(["viewer","editor"])})).optional(),
  items:z.array(z.object({id:z.string(),title:z.string()}))});
const button = "rounded-xl border px-4 py-3 disabled:opacity-50";
type Entry = {kind:"invite";id:string;reference:string;expires:number}|{kind:"link";id:string;proof?:string};

async function exchange(path:string,id:string|undefined,resume:boolean):Promise<Entry>{
  const token=consumeFragment(path);
  if(!id){
    if(!/^[a-f0-9]{32}[A-Za-z0-9_-]{43}$/.test(token)) throw Error();
    const uuid=z.uuid().parse(token.slice(0,32).replace(/^(........)(....)(....)(....)(............)$/,"$1-$2-$3-$4-$5"));
    const {reference}=await request("invitations/"+uuid+"/exchange",{token});
    return {kind:"invite",id:uuid,reference:z.string().min(1).parse(reference),expires:Date.now()+600000};
  }
  z.uuid().parse(id);
  if(resume){
    const key="invite-return-"+id;
    const record=sessionStorage.getItem(key);
    sessionStorage.removeItem(key);
    const ref=z.object({reference:z.string(),expires:z.number().gt(Date.now())}).parse(JSON.parse(record??"null"));
    return {kind:"invite",id,...ref};
  }
  if(!token) return {kind:"link",id};
  const {proof}=await request("links/exchange",{targetId:id,token});
  return {kind:"link",id,proof:z.string().min(1).parse(proof)};
}

export function InvitationDecision(){
  useSessionBootstrap();
  // A second link to this path can arrive as a fragment-only navigation.
  useEffect(()=>{
    const refresh=()=>{if(location.hash) location.reload();};
    window.addEventListener("hashchange",refresh);
    return ()=>window.removeEventListener("hashchange",refresh);
  },[]);
  const {pathname,search}=useLocation();
  const {id}=useParams();
  const generation=useAuthStore(s=>s.generation);
  const loading=useAuthStore(s=>s.status==="loading");
  return <main className="min-h-screen bg-dashboard p-5 text-dashboard">
    <section className="mx-auto mt-16 grid max-w-lg gap-4 rounded-2xl border p-6">
      {loading ? <p role="status">Checking account…</p> :
        <Access key={pathname+search+generation} id={id} path={pathname} resume={search==="?ref=invite"} />}
    </section>
  </main>;
}

function Access({id,path,resume}:{id?:string;path:string;resume:boolean}){
  const signedIn=useAuthStore(s=>s.isAuthenticated);
  const task=useRef<Promise<Entry>|null>(null);
  const [entry,setEntry]=useState<Entry>();
  const [preview,setPreview]=useState<z.infer<typeof invitePreview>>();
  const [content,setContent]=useState<z.infer<typeof view>>();
  const [busy,setBusy]=useState(false);
  const [failed,setFailed]=useState(false);
  const [removed,setRemoved]=useState(false);
  const [declined,setDeclined]=useState(false);
  const [expired,setExpired]=useState(false);
  useEffect(()=>{
    let live=true;
    const hide=()=>{live=false; flushSync(()=>setExpired(true));};
    window.addEventListener("pagehide",hide);
    task.current??=exchange(path,id,resume);
    void task.current.then(async value=>{
      if(!live) return;
      setEntry(value);
      if(value.kind==="link"){
        const result=view.parse(await request("targets/"+value.id+"/view",undefined,value.proof));
        if(live) setContent(result);
      }else if(signedIn){
        const result=invitePreview.parse(await request("invitations/"+value.id+"/preview",{reference:value.reference}));
        if(live) setPreview(result);
      }
    }).catch(()=>{if(live) setFailed(true)});
    return ()=>{live=false; window.removeEventListener("pagehide",hide);};
  },[id,path,resume,signedIn]);

  async function signIn(){
    if(!entry) return;
    try{
      let route="/recommendations/access/"+entry.id;
      if(entry.kind==="invite"){
        sessionStorage.setItem("invite-return-"+entry.id,JSON.stringify({reference:entry.reference,expires:entry.expires}));
        route+="?ref=invite";
      }
      await authClient.startGoogleSignIn(false,{route,action:"visit"});
    }catch{setFailed(true);}
  }

  async function decide(action:"accept"|"decline"){
    if(entry?.kind!=="invite"||!preview||busy) return;
    setBusy(true);
    try{
      const result=await request("invitations/"+entry.id+"/decision",{action,reference:entry.reference});
      if(action==="decline" && result.state==="declined") setDeclined(true);
      else if(action==="accept" && result.state==="accepted" && result.targetId===preview.targetId)
        location.replace("/recommendations/access/"+preview.targetId);
      else throw Error();
    }catch{setFailed(true);}
  }

  async function surrender(grantId:string){
    if (busy || !entry || entry.kind!=="link" || entry.proof || !signedIn) return;
    setBusy(true);
    setContent(undefined);
    try {
      await request("grants/"+grantId+"/revoke",{});
      setRemoved(true);
    } catch { setFailed(true); }
  }

  if(removed) return <p role="status">You gave up this role. Reopen the list to check any remaining access.</p>;
  if(expired) return <p role="alert">Reopen the original link to check access again.</p>;
  if(failed || (!signedIn && entry?.kind==="invite")) return <>
    {failed ? <p role="alert">Access unavailable. Check your account or request a new link.</p> : <h1>Sign in to review your invitation</h1>}
    {entry && <button className={button} onClick={signIn}>{signedIn?"Switch Google account":"Sign in with Google"}</button>}
  </>;
  if(declined) return <p role="status">Invitation declined.</p>;
  if(preview) return <>
    <h1 className="text-xl font-semibold">{preview.title}</h1>
    <p>You've been invited as {preview.role==="editor"?"an editor":"a viewer"}.</p>
    <button className={button} disabled={busy} onClick={()=>decide("accept")}>Accept</button>
    <button className={button} disabled={busy} onClick={()=>decide("decline")}>Decline</button>
  </>;
  if(content) return <>
    <small>{content.category}</small>
    <h1 className="text-xl font-semibold">{content.title}</h1>
    <ul className="divide-y">{content.items.map(item=><li key={item.id} className="py-3">{item.title}</li>)}</ul>
    {signedIn && content.grants?.map(grant=><button className={button} key={grant.id} disabled={busy}
      onClick={()=>surrender(grant.id)}>Give up {grant.role} access</button>)}
  </>;
  return <p role="status">Checking access…</p>;
}
