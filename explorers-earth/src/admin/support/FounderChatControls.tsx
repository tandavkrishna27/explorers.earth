import { useRef, useState, type FormEvent } from 'react';
import { Check } from 'lucide-react';
import { createPortal } from 'react-dom';
import type { ChatMessage, FounderChat } from '../../../../tunes/shared/admin/support';
import { AdminError, adminFetch } from '../api';
import { Modal } from '../Common';
import { useMemory, utc } from '../ui';

export type ReplyTarget = {id:string; title:string; version?:string; blocked?:boolean};
type Attempt = {path:string; payload:Record<string,unknown>; draft?:string};
const empty:Record<string,string> = {};

export function FounderChatMessage({message,correct}:{message:ChatMessage;correct?:()=>void}) {
  return <article className={'s-message '+message.kind}>
    <div className="between"><strong>{message.kind==='note'?'Private note':message.kind==='reply'?'Founder reply':'Requester'}</strong>
      <small>{utc(message.at)}{message.edited&&' · Edited'}</small></div>
    <p>{message.body}</p>
    {correct&&<button type="button" onClick={correct}>Correct reply</button>}
  </article>;
}

export function FounderChatControls({path,chat,target,clearTarget,edit,setEdit,refresh,privateNoteTarget,headerActions}:{
  path:string;chat:FounderChat;target?:ReplyTarget;clearTarget:()=>void;
  privateNoteTarget?:HTMLElement|null; headerActions:HTMLElement|null;
  edit?:ChatMessage;setEdit:(edit?:ChatMessage)=>void;refresh:()=>void;
}) {
  const memory='support-chat:'+(chat.anchor??chat.id??path);
  const [drafts,saveDrafts]=useMemory(memory+':drafts',empty);
  const [attempt,setAttempt]=useMemory<Attempt|null>(memory+':attempt',null);
  const separateNotes=privateNoteTarget!==undefined;
  const [showNote,setShowNote]=useState(false);
  const noteBody=drafts.note??'';
  const [mode,setMode]=useState<'message'|'note'>('message');
  const [reason,setReason]=useState('accuracy');
  const [confirm,setConfirm]=useState(false);
  const [replyPreview,setReplyPreview]=useState<Attempt>();
  const [feedback,setFeedback]=useState('');
  const [busy,setBusy]=useState(false);
  const sending=useRef(false);
  const draft=edit?'edit:'+edit.id:mode==='note'?'note':target?'ticket:'+target.id:'message';
  const value=drafts[draft]??edit?.body??'';
  const frozen=busy||!!attempt;
  const commands=path+'/commands';

  async function submit(next:Attempt) {
    if(sending.current)return;
    sending.current=true;
    setBusy(true);setAttempt(next);setFeedback('');
    try {
      const result=await adminFetch<{ok:true}>(next.path,{method:'POST',body:JSON.stringify(next.payload)});
      if(result?.ok!==true)throw new Error('Unknown result');
      setAttempt(null);
      if(next.draft){
        const remainder={...drafts};
        delete remainder[next.draft];
        saveDrafts(remainder);
        if(next.draft.startsWith('ticket:')){
          window.dispatchEvent(new CustomEvent('ee:ticket-updated',{detail:next.draft.slice('ticket:'.length)}));
          clearTarget();
        }
        if(next.draft.startsWith('edit:'))setEdit();
        if(next.draft==='note'&&separateNotes)setShowNote(false);
      }
      setConfirm(false);
      setFeedback('Update saved.');
      refresh();
      window.dispatchEvent(new Event('ee:inbox-updated'));
    } catch(error) {
      if(error instanceof AdminError&&[403,404,409,422].includes(error.status)){
        setAttempt(null);setFeedback('Review the latest conversation and try again.');
        if(error.status===409)refresh();
      }
    } finally {
      sending.current=false;
      setBusy(false);
    }
  }

  function compose(event:FormEvent) {
    event.preventDefault();
    const body=value.trim();
    if(frozen||!body||(!edit&&target?.blocked))return;
    const key=crypto.randomUUID();
    if(edit)void submit({path:commands,draft,payload:{operation:'correct',key,messageId:edit.id,version:edit.version,body,reason}});
    else if(mode==='message'&&target)setReplyPreview({path:'/inbox/'+target.id+'/update',draft,
      payload:{operation:'reply',key,version:target.version,body}});
    else void submit({path:commands,draft,payload:{operation:mode,key,body}});
  }

  function setChatState(operation:'open'|'close') {
    void submit({path:commands,payload:{operation,key:crypto.randomUUID(),version:chat.version}});
  }

  return <section className="stack s-chat-controls" aria-label="Chat controls">
    {privateNoteTarget&&createPortal(<details className="panel stack tight" aria-label="Add conversation note">
      <summary>Private conversation note</summary>
      {showNote?<form className="stack tight" onSubmit={event=>{
        event.preventDefault();
        if (frozen||!noteBody.trim()) return;
        void submit({path:commands,draft:'note',payload:{operation:'note',key:crypto.randomUUID(),body:noteBody.trim()}});
      }}>
        <label>Conversation note<textarea maxLength={4000} autoComplete="off" value={noteBody} disabled={frozen}
          onChange={event=>saveDrafts({...drafts,note:event.target.value})}/></label>
        <div className="row"><button className="primary" type="submit" disabled={frozen||!noteBody.trim()}>Save private note</button>
          <button type="button" disabled={frozen} onClick={()=>setShowNote(false)}>Cancel note</button></div>
      </form>:<button type="button" disabled={frozen} onClick={()=>setShowNote(true)}>Add conversation note</button>}
    </details>,privateNoteTarget)}
    {headerActions&&createPortal(<>
      <small className="s-chat-state">Chat {chat.state}</small>
      {feedback==='Update saved.'&&<span className="s-chat-saved" role="status" title="Update saved.">
        <Check size={16} aria-hidden/><span className="s-visually-hidden">Update saved.</span>
      </span>}
      {chat.state==='closed'?<button type="button" disabled={frozen} onClick={()=>setChatState('open')}>Reopen chat</button>:
        <button type="button" disabled={frozen} onClick={()=>chat.openIssues?setConfirm(true):setChatState('close')}>Close chat</button>}
    </>,headerActions)}
    {confirm&&chat.state==='open'&&<Modal title="Close chat with unresolved tickets" close={()=>{if(!frozen)setConfirm(false);}}>
      <p>{chat.openIssues===21?'21 or more':chat.openIssues} unresolved {chat.openIssues===1?'ticket remains':'tickets remain'} in the ticket queue.</p>
      <div className="row">
        <button type="button" disabled={frozen} onClick={()=>setConfirm(false)}>Cancel</button>
        <button type="button" disabled={frozen} onClick={()=>setChatState('close')}>Confirm close chat</button>
      </div>
    </Modal>}
    <form className="s-chat-form" onSubmit={compose}>
      {edit?<div className="between"><strong>Correct founder reply</strong>
        <button type="button" disabled={frozen} onClick={()=>setEdit()}>Cancel correction</button>
      </div>:!separateNotes&&<div className="row s-compose-modes" role="group" aria-label="Chat message type">
        <button type="button" disabled={frozen} aria-pressed={mode==='message'} onClick={()=>setMode('message')}>Reply</button>
        <button type="button" disabled={frozen} aria-pressed={mode==='note'} onClick={()=>setMode('note')}>Private note</button>
      </div>}
      {!edit&&mode==='message'&&<div className="between s-reply-destination">
        <small>Reply destination · <strong>{target?.title??'General chat'}</strong></small>
        {target&&<button type="button" disabled={frozen} onClick={clearTarget}>Switch to general chat</button>}
      </div>}
      {!edit&&target?.blocked&&<small className="s-reply-destination" role="status">This ticket is currently unavailable for replies. Your draft is retained.</small>}
      {edit&&<label>Correction reason
        <select value={reason} disabled={frozen} onChange={event=>setReason(event.target.value)}>
          <option value="accuracy">Accuracy</option><option value="clarity">Clarity</option><option value="privacy">Privacy</option>
        </select>
      </label>}
      <div className="s-chat-entry">
        <textarea required rows={1} maxLength={4000} autoComplete="off" value={value} disabled={frozen}
          aria-label={edit?'Corrected text':mode==='note'?'Private note':'Message to requester'}
          placeholder={edit?'Correct the reply…':mode==='note'?'Write a private note…':'Write a reply…'}
          onChange={event=>saveDrafts({...drafts,[draft]:event.target.value})}/>
        <button className="primary" type="submit" disabled={frozen||!value.trim()||(!edit&&target?.blocked)}>
          {edit?'Save correction':mode==='note'?'Save private note':target?'Preview reply':'Send'}
        </button>
      </div>
    </form>
    {replyPreview&&target&&<Modal title="Send reply" close={()=>setReplyPreview(undefined)}>
      <p>The requester can read this reply in {target.title}.</p>
      <div className="s-preview"><p>{String(replyPreview.payload.body)}</p></div>
      <div className="row"><button type="button" onClick={()=>setReplyPreview(undefined)}>Cancel</button>
        <button type="button" className="primary" onClick={()=>{
          const confirmed=replyPreview;
          setReplyPreview(undefined);
          void submit(confirmed);
        }}>Send reply</button></div>
    </Modal>}
    {attempt&&!busy&&<div className="callout stack" role="status">
      <p>Delivery is unconfirmed. Retry the same request.</p>
      <button type="button" onClick={()=>void submit(attempt)}>Retry same request</button>
    </div>}
    {feedback&&feedback!=='Update saved.'&&<p role="status">{feedback}</p>}
  </section>;
}
