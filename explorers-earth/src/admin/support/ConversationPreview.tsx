import { useId, useRef, useState, type MouseEvent } from 'react';
import { Link } from 'react-router-dom';
import { LockKeyhole } from 'lucide-react';
import { z } from 'zod';
import type { FounderThread, QueueStatus } from '../../../../tunes/shared/admin/inbox';
import { useAdmin } from '../session';
import { label, useRead, utc } from '../ui';
import { threadPath } from './queue';

const previewSchema = z.object({
  tickets: z.array(z.object({
    id: z.uuid(), reference: z.uuid(), subject: z.string().nullable(),
    status: z.enum(['new', 'in_review', 'waiting', 'resolved']), updatedAt: z.string(),
  })),
  messages: z.array(z.object({
    ticketId: z.uuid(), id: z.uuid(), body: z.string().nullable(),
    kind: z.enum(['note', 'reply', 'requester', 'system']), at: z.string(),
  })),
  moreTickets: z.boolean(),
  moreMessages: z.boolean(),
  coverage: z.enum(['partial', 'complete']),
});

const kinds = { note: 'Private note', reply: 'Founder reply', requester: 'Requester', system: 'System' };
const unavailable = 'Conversation preview unavailable.';

type PreviewProps = { ticket: Pick<FounderThread, 'id' | 'userId'>; status: QueueStatus };

function PreviewContents({ id, status, close }: { id: string; status: QueueStatus; close: () => void }) {
  const read = useRead<unknown>('/inbox/' + encodeURIComponent(id) + '/conversation-preview', {});
  const loading = read.data === undefined && read.error === undefined;
  const response = previewSchema.safeParse(read.data);
  const preview = response.success ? response.data : undefined;
  const tickets = new Map(preview?.tickets.map(ticket => [ticket.id, ticket]));
  function originClick(event: MouseEvent<HTMLAnchorElement>, ticketId: string) {
    if (ticketId === id && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) close();
  }

  return <div className="stack">
    <div><button type="button" onClick={read.retry} disabled={loading}>Refresh conversation preview</button></div>
    {loading ? <p role="status">Loading conversation preview…</p> : !preview ? <p role="status">{unavailable}</p> : <>
      {(preview.coverage === 'partial' || preview.moreTickets || preview.moreMessages) &&
        <ul aria-label="Conversation coverage">
          {preview.coverage === 'partial' && <li>Some retained records are unavailable in this preview.</li>}
          {preview.moreTickets && <li>More tickets are outside this preview.</li>}
          {preview.moreMessages && <li>More messages are outside this preview.</li>}
        </ul>}
      <div className="stack tight">
        <h3>Tickets</h3>
        {preview.tickets.length === 0 ? <p className="muted">No tickets are available in this preview.</p> :
          <ul className="stack tight">
            {preview.tickets.map(ticket => <li key={ticket.id}>
              <div className="row">
                <Link to={threadPath(ticket.id, status)} onClick={event => originClick(event, ticket.id)}>
                  {ticket.subject ?? 'Subject unavailable'}
                </Link>
                <span className="badge">{label(ticket.status)}</span>
              </div>
              <small>Reference {ticket.reference} · Updated {utc(ticket.updatedAt)}</small>
            </li>)}
          </ul>}
      </div>
      <div className="stack tight">
        <h3>Messages</h3>
        {preview.messages.length === 0 && <p className="muted">No messages are available in this preview.</p>}
        {preview.messages.map(message => {
          const source = tickets.get(message.ticketId);
          return <article key={message.id} className={'s-message ' + message.kind}>
            <div className="between">
              <strong className="row">{message.kind === 'note' && <LockKeyhole size={14} aria-hidden/>}
                {kinds[message.kind]}</strong>
              <small>{utc(message.at)}</small>
            </div>
            <div className="row">
              <Link to={threadPath(message.ticketId, status)} onClick={event => originClick(event, message.ticketId)}>
                <small>Source ticket · {source?.subject ?? source?.reference ?? message.ticketId}</small>
              </Link>
              {source && <small>{label(source.status)}</small>}
            </div>
            <p>{message.body ?? 'Message no longer retained.'}</p>
          </article>;
        })}
      </div>
    </>}
  </div>;
}

function PreviewControl({ id, status }: { id: string; status: QueueStatus }) {
  const headingId = useId();
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  function close() {
    setOpen(false);
    toggle.current?.focus();
  }
  return <section className="panel stack s-conversation-preview" aria-labelledby={headingId}>
    <div className="between">
      <h2 id={headingId}>Requester conversation preview</h2>
      <button type="button" ref={toggle} aria-expanded={open} aria-controls={panelId}
        onClick={() => open ? close() : setOpen(true)}>
        {open ? 'Close conversation preview' : 'Open conversation preview'}
      </button>
    </div>
    <div id={panelId} hidden={!open}>
      {open && <PreviewContents id={id} status={status} close={close}/>}
    </div>
  </section>;
}

export function ConversationPreview({ ticket, status }: PreviewProps) {
  const { session } = useAdmin();
  if (session.environment !== 'test' || !session.capabilities.includes('support') || !ticket.userId) return null;
  return <PreviewControl key={JSON.stringify([session.sessionId, session.generation, ticket.id, ticket.userId])}
    id={ticket.id} status={status}/>;
}
