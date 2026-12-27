import { useContext, useRef, useState } from "react";
import { QueryClientContext } from "@tanstack/react-query";
import { QRCodeSVG } from "qrcode.react";
import type { Audience, InvitationRole } from "../../../../tunes/shared/phase1/access";
import type { InvitationStatus } from "../../../../tunes/shared/phase1/sharing";
import { getBaseUrl } from "../../utils/getCurrentDomain";
import { exportElementPng, savePng } from "../../utils/exportElementPng";
import { refreshOwnerCaches } from "../shared/samples/useSampleCommands";
import { tripAction, tripField, WorkspaceEditorDialog } from "../Guides/TripWorkspacePresentation";
import { request } from "./shareEntry";

type Props = {
  data:{targetId:string;revision:number;published:boolean;audience:Audience};
  reload:()=>void;
  children?:React.ReactNode;
  allowPublic?:boolean;
  subject?:"list"|"trip"|"guide";
  editorOnly?:boolean;
  audienceInPlace?:boolean;
  visibilityDialog?:{initialAudience?:Audience;onClose:()=>void};
};
const button="min-h-11 rounded-xl border border-dashboard px-4 disabled:opacity-50";
const audienceLabels:Record<Audience,string>={
  public:"Public",private:"Only me",invited:"Invited people",link:"Anyone with the link",
};
const linkActions={issue:"Create link",rotate:"Rotate link",revoke:"Revoke link"};
type LinkAction=keyof typeof linkActions;

export function SharePanel({data,reload,children,allowPublic,subject="list",editorOnly=false,audienceInPlace=false,visibilityDialog}:Props){
  const client=useContext(QueryClientContext);
  const card=useRef<HTMLDivElement>(null);
  const working=useRef(false);
  const [url,setUrl]=useState("");
  const [busy,setBusy]=useState(false);
  const [status,setStatus]=useState("");
  const [failed,setFailed]=useState(false);
  const [email,setEmail]=useState("");
  const [role,setRole]=useState<InvitationRole>(data.published?"viewer":"editor");
  const [rows,setRows]=useState<InvitationStatus[]>();
  const [more,setMore]=useState(false);
  const [draft,setDraft]=useState(Boolean(visibilityDialog&&visibilityDialog.initialAudience===undefined&&data.audience==="invited"&&!data.published));
  const [choice,setChoice]=useState<Audience>(visibilityDialog?.initialAudience??data.audience);
  const [dialog,setDialog]=useState<"audience"|LinkAction|undefined>(visibilityDialog?"audience":undefined);
  const path="targets/"+data.targetId;
  const expectedRevision=data.revision;
  const workspace=subject!=="list";
  const audienceDialog=Boolean(visibilityDialog)||(workspace&&!audienceInPlace);
  const field=workspace?" rounded-lg border border-dashboard-border bg-[var(--dash-search-bg)] px-3 py-2 text-dashboard":"";
  const subjectName=subject==="guide"?"Guide":subject==="trip"?"Trip":"list";
  async function run(work:()=>Promise<void>){
    if(working.current) return;
    working.current=true;
    setBusy(true);
    setFailed(false);
    setStatus("");
    try{await work();}
    catch{setFailed(true);}
    finally{working.current=false;setBusy(false);}
  }
  function openDialog(action:"audience"|LinkAction,opener:HTMLButtonElement){
    opener.focus({preventScroll:true});
    setFailed(false);
    setStatus("");
    if(action==="audience"){
      setChoice(data.audience);
      setDraft(data.audience==="invited"&&!data.published);
    }
    setDialog(action);
  }
  function closeDialog(){
    if(working.current) return;
    setFailed(false);
    setChoice(data.audience);
    setDraft(false);
    setDialog(undefined);
    visibilityDialog?.onClose();
  }
  function link(action:LinkAction){
    setUrl("");
    void run(async()=>{
      const result=await request(path+"/links",{action,expectedRevision});
      if(action==="revoke"){
        setStatus("Previous links and QR codes are disabled.");
        setDialog(undefined);
        return;
      }
      const next=new URL(result.url);
      if(next.origin!==new URL(getBaseUrl()).origin || next.pathname!=="/recommendations/access/"+data.targetId ||
        next.search || next.username || next.password || !next.hash) throw Error();
      setUrl(next.href);
      setDialog(undefined);
    });
  }
  function chooseLink(action:LinkAction,opener:HTMLButtonElement){
    if(workspace) openDialog(action,opener);
    else link(action);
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
  const published=choice!=="private" && !(choice==="invited"&&draft);
  const dirty=!editorOnly&&(!audienceDialog||dialog==="audience")
    &&(choice!==data.audience||(dialog==="audience"&&published!==data.published));
  const failure=failed&&<div role="alert">Couldn’t confirm this action. <button type="button" className={button} onClick={()=>{
    setDialog(undefined);
    reload();
  }}>Reload access</button></div>;
  const audienceSelect=<select className={workspace?tripField:button} aria-label="Audience" value={choice}
    data-autofocus={dialog==="audience"?true:undefined}
    onChange={event=>{
      setChoice(event.target.value as Audience);
      if(!audienceDialog)setUrl("");
    }}>
    {(allowPublic||data.audience==="public") && <option value="public">{audienceLabels.public}</option>}
    <option value="private">{audienceLabels.private}</option>
    <option value="invited">{audienceLabels.invited}</option>
    <option value="link">{audienceLabels.link}</option>
  </select>;
  const publicationChoice=choice==="invited"&&(choice!==data.audience||!data.published)&&<label>
    <input type="checkbox" checked={draft} onChange={event=>setDraft(event.target.checked)} /> Keep as a draft for editors only
  </label>;
  const audienceImpact=dirty&&<>
    {choice!==data.audience&&<p>Changing the audience revokes existing links, pending invitations and access grants.</p>}
    <p>{choice==="link"?`Anyone with this link can view the published ${subjectName}, including people it is forwarded to.`
      :choice==="invited"?`Only invited accounts can access this ${subjectName}.`
      :choice==="public"?`Anyone can open the public ${subjectName} when your profile and category allow it.`:"Only you will have access."}</p>
  </>;
  async function saveAudience(){
    if(!dirty)return;
    setUrl("");
    await run(async()=>{
      await request(path+"/access",{expectedRevision,audience:choice,published},undefined,"PATCH");
      await refreshOwnerCaches(client);
      setDialog(undefined);
      reload();
    });
  }
  const visibleRows=editorOnly?rows?.filter(row=>row.role==="editor"):rows;
  if(editorOnly&&data.audience!=="invited") return null;
  return <>
    {!visibilityDialog&&<fieldset disabled={busy} className="grid min-w-0 gap-3 p-4 text-sm">
    <legend className="font-semibold">{editorOnly?"Editor access":`Who can see this ${subjectName}?`}</legend>
    {!editorOnly && (audienceDialog?<div className="flex flex-wrap items-center gap-3">
      <span>{data.audience==="private"?"Draft · Only me":audienceLabels[data.audience]}</span>
      <button type="button" className={tripAction} onClick={event=>openDialog("audience",event.currentTarget)}>
        {data.audience==="private"?`Publish ${subjectName}`:"Change visibility"}
      </button>
    </div>:audienceSelect)}
    {!audienceDialog && dirty ? <>
      {audienceImpact}
      {publicationChoice}
      <button type="button" className={button} onClick={saveAudience}>Save audience</button>
    </> : !dirty&&<>
      {data.audience==="link" && data.published && <>
        <p>Anyone with the link can view this {subjectName}. Rotating or revoking disables earlier links and QR codes.</p>
        <div className="flex flex-wrap gap-2">
          {!url && <button type="button" className={button} onClick={event=>chooseLink("issue",event.currentTarget)}>Get link</button>}
          {url && <button type="button" className={button} onClick={event=>chooseLink("rotate",event.currentTarget)}>Rotate link</button>}
          {url && <button type="button" className={button} onClick={event=>chooseLink("revoke",event.currentTarget)}>Revoke link</button>}
        </div>
        {url && <>
          <input aria-label="Restricted link" className={"min-w-0"+field} readOnly value={url} />
          <button type="button" className={button} onClick={()=>run(async()=>{await navigator.clipboard.writeText(url);setStatus("Copied");})}>Copy link</button>
          <div ref={card} className="w-fit bg-white p-4"><QRCodeSVG value={url} size={180} /></div>
          <button type="button" className={button} onClick={()=>run(async()=>savePng(await exportElementPng(card.current,{}),"list-qr.png"))}>Download QR</button>
        </>}
      </>}
      {data.audience==="invited" && <>
        {!editorOnly && !data.published && !audienceDialog && <button type="button" className={button} onClick={()=>run(async()=>{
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
    {!dialog&&failure}
  </fieldset>}
    {!visibilityDialog && !dirty && !busy && children}
    {dialog==="audience"&&<WorkspaceEditorDialog title={`${subjectName} visibility`} onClose={closeDialog} busy={busy}>
      <fieldset className="grid min-w-0 gap-3 text-sm" disabled={busy}>
        <label className="grid gap-2">Who can see this {subjectName}?{audienceSelect}</label>
        {publicationChoice}
        <div aria-live="polite" className="grid gap-2">{audienceImpact}</div>
        {failure}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className={tripAction} onClick={closeDialog}>Cancel</button>
          <button type="button" className={tripAction} disabled={!dirty} onClick={saveAudience}>Save visibility</button>
        </div>
      </fieldset>
    </WorkspaceEditorDialog>}
    {dialog&&dialog!=="audience"&&<WorkspaceEditorDialog
      title={`${dialog==="issue"?"Create":dialog==="rotate"?"Rotate":"Revoke"} ${subjectName} viewer link?`} onClose={closeDialog} busy={busy}>
      <fieldset className="grid min-w-0 gap-3 text-sm" disabled={busy}>
        <p>{dialog==="issue"?`Anyone with the new link can view this ${subjectName}.`:"Earlier viewer links and QR codes will stop working."}</p>
        {failure}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" data-autofocus className={tripAction} onClick={closeDialog}>Cancel</button>
          <button type="button" className={tripAction} onClick={()=>link(dialog)}>{linkActions[dialog]}</button>
        </div>
      </fieldset>
    </WorkspaceEditorDialog>}
  </>;
}
