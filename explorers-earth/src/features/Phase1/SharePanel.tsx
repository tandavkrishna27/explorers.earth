import { useContext, useRef, useState } from "react";
import { QueryClientContext } from "@tanstack/react-query";
import { QRCodeSVG } from "qrcode.react";
import type { Audience, InvitationRole } from "../../../../tunes/shared/phase1/access";
import type { InvitationStatus } from "../../../../tunes/shared/phase1/sharing";
import { getBaseUrl } from "../../utils/getCurrentDomain";
import { exportElementPng, savePng } from "../../utils/exportElementPng";
import { refreshOwnerCaches } from "../shared/samples/useSampleCommands";
import { request } from "./shareEntry";

type Props = {
  data:{targetId:string;revision:number;published:boolean;audience:Audience};
  reload:()=>void;
  children?:React.ReactNode;
  allowPublic?:boolean;
  subject?:"list"|"trip"|"guide";
  editorOnly?:boolean;
};
const button="min-h-11 rounded-xl border border-dashboard px-4 disabled:opacity-50";

export function SharePanel({data,reload,children,allowPublic,subject="list",editorOnly=false}:Props){
  const client=useContext(QueryClientContext);
  const card=useRef<HTMLDivElement>(null);
  const [url,setUrl]=useState("");
  const [busy,setBusy]=useState(false);
  const [status,setStatus]=useState("");
  const [failed,setFailed]=useState(false);
  const [email,setEmail]=useState("");
  const [role,setRole]=useState<InvitationRole>(data.published?"viewer":"editor");
  const [rows,setRows]=useState<InvitationStatus[]>();
  const [more,setMore]=useState(false);
  const [draft,setDraft]=useState(false);
  const [choice,setChoice]=useState<string>(data.audience);
  const path="targets/"+data.targetId;
  const expectedRevision=data.revision;
  const field=subject!=="list"?" rounded-lg border border-dashboard-border bg-[var(--dash-search-bg)] px-3 py-2 text-dashboard":"";
  async function run(work:()=>Promise<void>){
    if(busy) return;
    setBusy(true);
    setFailed(false);
    setStatus("");
    try{await work();}
    catch{setFailed(true);}
    finally{setBusy(false);}
  }
  function link(action:"issue"|"rotate"|"revoke"){
    setUrl("");
    void run(async()=>{
      const result=await request(path+"/links",{action,expectedRevision});
      if(action==="revoke"){
        setStatus("Previous links and QR codes are disabled.");
        return;
      }
      const next=new URL(result.url);
      if(next.origin!==new URL(getBaseUrl()).origin || next.pathname!=="/recommendations/access/"+data.targetId ||
        next.search || next.username || next.password || !next.hash) throw Error();
      setUrl(next.href);
    });
  }
  async function loadMore(append=false){
    const params=new URLSearchParams({scope:"access"});
    if(append&&rows?.length)params.set("after",rows[rows.length-1].id);
    const {invitations}=await request(path+"/invitations?"+params);
    if(!Array.isArray(invitations)) throw Error();
    setRows([...(append?rows??[]:[]),...invitations]);
    setMore(invitations.length===50);
  }
  function invite(row?:InvitationStatus){
    void run(async()=>{
      await request(path+"/invitations",row
        ? {expectedRevision,email:row.email,role:row.role,invitationId:row.id,generation:row.generation}
        : {expectedRevision,email:email.trim(),role:editorOnly?"editor":role});
      setEmail("");
      setStatus("Invitation queued.");
      await loadMore();
    });
  }
  function revoke(row:InvitationStatus){
    void run(async()=>{
      if(row.state==="accepted") await request("grants/"+row.id+"/revoke",{});
      else await request("invitations/"+row.id+"/decision",{action:"revoke"});
      await loadMore();
    });
  }
  const dirty=!editorOnly&&choice!==data.audience;
  const visibleRows=editorOnly?rows?.filter(row=>row.role==="editor"):rows;
  if(editorOnly&&data.audience!=="invited") return null;
  return <>
    <fieldset disabled={busy} className="grid min-w-0 gap-3 p-4 text-sm">
    <legend className="font-semibold">{editorOnly?"Editor access":`Who can see this ${subject==="guide"?"Guide":subject}?`}</legend>
    {!editorOnly &&
    <select className={button+field} aria-label="Audience" value={choice} onChange={event=>{setChoice(event.target.value);setUrl("");}}>
      {(allowPublic||data.audience==="public") && <option value="public">Public</option>}
      <option value="private">Only me</option>
      <option value="invited">Invited people</option>
      <option value="link">Anyone with the link</option>
    </select>}
    {dirty ? <>
      <p>Changing the audience revokes existing links, pending invitations and access grants.</p>
      <p>{choice==="link"?"Anyone with this link can view the published list, including people it is forwarded to."
        :choice==="invited"?"Only invited accounts can access this list.":"Only you will have access."}</p>
      {choice==="invited" && <label><input type="checkbox" checked={draft} onChange={event=>setDraft(event.target.checked)} /> Keep as a draft for editors only</label>}
      <button type="button" className={button} onClick={()=>run(async()=>{
        await request(path+"/access",{expectedRevision,audience:choice,published:choice!=="private" && !(choice==="invited" && draft)} ,undefined,"PATCH");
        await refreshOwnerCaches(client);
        reload();
      })}>Save audience</button>
    </> : <>
      {data.audience==="link" && data.published && <>
        <p>Anyone with the link can view this list. Rotating or revoking disables earlier links and QR codes.</p>
        <div className="flex flex-wrap gap-2">
          {!url && <button type="button" className={button} onClick={()=>link("issue")}>Get link</button>}
          {url && <button type="button" className={button} onClick={()=>link("rotate")}>Rotate link</button>}
          {url && <button type="button" className={button} onClick={()=>link("revoke")}>Revoke link</button>}
        </div>
        {url && <>
          <input aria-label="Restricted link" className={"min-w-0"+field} readOnly value={url} />
          <button type="button" className={button} onClick={()=>run(async()=>{await navigator.clipboard.writeText(url);setStatus("Copied");})}>Copy link</button>
          <div ref={card} className="w-fit bg-white p-4"><QRCodeSVG value={url} size={180} /></div>
          <button type="button" className={button} onClick={()=>run(async()=>savePng(await exportElementPng(card.current,{}),"list-qr.png"))}>Download QR</button>
        </>}
      </>}
      {data.audience==="invited" && <>
        {!editorOnly && !data.published && <button type="button" className={button} onClick={()=>run(async()=>{
          await request(path+"/access",{expectedRevision,audience:"invited",published:true},undefined,"PATCH");
          await refreshOwnerCaches(client);
          reload();
        })}>Publish for invited viewers</button>}
        <label>Email address<input type="email" className={"block w-full rounded-xl border p-3"+field} value={email} onChange={e=>setEmail(e.target.value)} /></label>
        {!editorOnly && <select className={button+field} aria-label="Invitation role" value={role} onChange={e=>setRole(e.target.value as InvitationRole)}>
          {data.published && <option value="viewer">Viewer</option>}
          <option value="editor">Editor</option>
        </select>}
        <button className={button} type="button" disabled={!email.trim()} onClick={()=>invite()}>{editorOnly?"Invite editor":"Invite by email"}</button>
      </>}
      {data.audience==="invited" && <button type="button" className={button} onClick={()=>run(()=>loadMore())}>{editorOnly?"Manage editor invitations":"Manage invitations"}</button>}
      {visibleRows?.length===0 && <p>{editorOnly?(more?"No editor invitations in the results shown.":"No editor invitations yet."):"No invitations yet."}</p>}
      {visibleRows?.map(row=><div key={row.id} className="grid gap-2 border-t pt-3">
        <span className="break-all">{row.email ?? "Recipient"} · {row.role} · {row.state}</span>
        {row.state==="pending" && <small>Expires {new Date(row.expiresAt).toLocaleString()}</small>}
        {data.audience==="invited" && row.email && row.state==="pending" &&
          <button type="button" className={button} onClick={()=>invite(row)}>Resend</button>}
        {row.state==="expired" && <small>Enter the email address again to send a new invitation.</small>}
        {["pending","accepted"].includes(row.state) && <button type="button" className={button} onClick={()=>revoke(row)}>Revoke</button>}
      </div>)}
      {more && <button type="button" className={button} onClick={()=>run(()=>loadMore(true))}>Show more</button>}
    </>}
    {status && <p role="status">{status}</p>}
    {failed && <div role="alert">Couldn’t confirm this action. <button type="button" className={button} onClick={reload}>Reload access</button></div>}
  </fieldset>
    {!dirty && !busy && children}
  </>;
}
