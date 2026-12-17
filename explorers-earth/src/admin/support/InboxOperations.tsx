import {useRef,useState,type FormEvent} from 'react';
import {useNavigate} from 'react-router-dom';
import type {QueueStatus} from '../../../../tunes/shared/admin/inbox';
import {AdminError,adminFetch} from '../api';
import {Modal,Select,Waiting} from '../Common';
import {useMemory,useRead,utc} from '../ui';
import {threadPath} from './queue';

type Receipt = {id:string};
type NotePage = {items:{id:string;ticketId:string|null;authorId:string;body:string;at:string}[];more:boolean};
type Command = {key:string;body:string;subject?:string;topic?:string;ticketId?:string};

function useInboxCommand(path:string,scope:string,onSuccess:(receipt:Receipt)=>void) {
  const [pending,setPending]=useMemory<Command|null>('inbox-command:'+scope,null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const running=useRef(false);
  async function run(payload:Command) {
    if(running.current)return;
    running.current=true;
    setBusy(true);setError('');setPending(payload);
    try {
      const result=await adminFetch<Receipt>(path,{method:'POST',body:JSON.stringify(payload)});
      if(typeof result?.id!=='string')throw new Error('Receipt unavailable');
      setPending(null);
      onSuccess(result);
    } catch(error) {
      if(error instanceof AdminError&&[400,401,403,404,409,422].includes(error.status)) {
        setPending(null);
        setError('The request could not be saved. Check the current record and try again.');
      }
    } finally {
      running.current=false;
      setBusy(false);
    }
  }
  return {busy,error,pending,run};
}

export function AccountSupportNotes({accountId,ticketId}:{accountId:string;ticketId?:string}) {
  const path='/inbox/accounts/'+encodeURIComponent(accountId)+'/notes';
  const scope=accountId+':'+(ticketId??'account');
  const [open,setOpen]=useState(false);
  const read=useRead<NotePage>(open?path+'/read':null,ticketId?{ticketId}:{});
  const [draft,setDraft]=useMemory('account-note-draft:'+scope,'');
  const [saved,setSaved]=useState(false);
  const command=useInboxCommand(path,scope,()=>{
    setDraft('');
    setSaved(true);
    read.retry();
  });
  function save(event:FormEvent) {
    event.preventDefault();
    if(!draft.trim()||command.pending)return;
    setSaved(false);
    void command.run({key:crypto.randomUUID(),body:draft,ticketId});
  }
  return <details className="panel stack tight" onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>Account notes</summary>
    {open&&(!read.data?<Waiting resource={read}/>:<>
      <p className="muted">Private to Super Admin. Notes stay with this account.</p>
      {read.data.items.map(note=><article key={note.id} className="s-message note">
        <small>Founder · {utc(note.at)}</small><p>{note.body}</p>
      </article>)}
      {read.data.more&&<small>Showing the latest 25 retained notes.</small>}
      <form className="stack tight" onSubmit={save}>
        <label>Account note<textarea required maxLength={4000} disabled={!!command.pending} value={draft}
          onChange={event=>setDraft(event.target.value)}/></label>
        <button className="primary" disabled={!draft.trim()||!!command.pending}>Save account note</button>
      </form>
      {saved&&<p role="status">Account note saved.</p>}
      {command.error&&<p role="alert">{command.error}</p>}
      {command.pending&&!command.busy&&<button onClick={()=>void command.run(command.pending!)}>Retry same account note</button>}
    </>)}
  </details>;
}

const topics={account_access:'Account access',technical:'Technical',incorrect_content:'Incorrect content',other:'Other'};
export function CreateSupportTicket({anchor,status}:{anchor:string;status:QueueStatus}) {
  const navigate=useNavigate();
  const [open,setOpen]=useState(false);
  const [preview,setPreview]=useState(false);
  const [subject,setSubject]=useMemory('founder-ticket-subject:'+anchor,'');
  const [body,setBody]=useMemory('founder-ticket-message:'+anchor,'');
  const [topic,setTopic]=useState('other');
  const command=useInboxCommand('/inbox/'+encodeURIComponent(anchor)+'/create-ticket','create:'+anchor,receipt=>{
    setSubject('');setBody('');
    window.dispatchEvent(new Event('ee:inbox-updated'));
    navigate(threadPath(receipt.id,status)+'#ticket-actions');
  });
  const close=()=>{if(!command.busy){setOpen(false);setPreview(false);}};
  return <>
    <button type="button" className="primary" onClick={()=>setOpen(true)}>Create ticket</button>
    {open&&<Modal title={preview||command.pending?'Send ticket to requester':'Create ticket'} close={close}>
      <p>The requester will see the ticket subject and first message in this support conversation.</p>
      {preview||command.pending?<>
        <strong>{command.pending?.subject??subject}</strong>
        <p className="s-preview">{command.pending?.body??body}</p>
        <div className="row">
          {!command.pending&&<button type="button" onClick={()=>setPreview(false)}>Back</button>}
          <button type="button" className="primary" disabled={command.busy} onClick={()=>void command.run(command.pending??
            {key:crypto.randomUUID(),subject,body,topic})}>{command.busy?'Creating…':command.pending?'Retry same ticket':'Create and send'}</button>
        </div>
      </>:<form className="stack" onSubmit={event=>{event.preventDefault();setPreview(true);}}>
        <Select name="Issue type" choices={topics} value={topic} set={setTopic}/>
        <label>Subject<input maxLength={160} required value={subject} onChange={event=>setSubject(event.target.value)}/></label>
        <label>First message<textarea maxLength={4000} required value={body} onChange={event=>setBody(event.target.value)}/></label>
        <button className="primary" disabled={!subject.trim()||!body.trim()}>Preview ticket</button>
      </form>}
      {command.error&&<p role="alert">{command.error}</p>}
    </Modal>}
  </>;
}
