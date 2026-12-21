import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { DecisionInput, DecisionPreview, DecisionRequest, Target } from '../../../tunes/shared/admin/contracts';
import { AdminError, post } from './api';
import { Modal, Select } from './Common';
import { utc } from './ui';

const reasons = { '': 'Select a reason', support: 'Support', correction: 'Correction', moderation: 'Moderation', verification: 'Verification' };
export type Draft<D = DecisionInput> = D extends DecisionInput ? Pick<D, 'action' | 'change'> : never;
type Preview = { input: DecisionInput; result: DecisionPreview };
type Props = {
  title: string; subject: string; target: Target; draft?: Draft; ticket?: DecisionInput['ticket']; children: ReactNode; changes: ReactNode;
  basePath?: string;
  close: () => void; apply: (request: DecisionRequest) => void;
};

export function DecisionReview({ title, subject, target, draft, ticket, children, changes, close, apply, basePath = '/actions' }: Props) {
  const moderation = draft?.action === 'hide' || draft?.action === 'restore';
  const reasonChoices = basePath === '/profile-corrections'
    ? { '': reasons[''], support: reasons.support, correction: reasons.correction } : reasons;
  const [reason, setReason] = useState(moderation ? 'moderation' : '');
  const [note, setNote] = useState('');
  const [confirmation, confirm] = useState('');
  const [preview, setPreview] = useState<Preview>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const active = useRef<AbortController>();
  const previous = useRef<{ body: string; key: string }>();
  const field = useRef<HTMLInputElement>(null);

  function edit(message = '') {
    previous.current = undefined;
    setPreview(undefined);
    confirm('');
    setError(message);
  }
  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => {
    if (!preview) return;
    field.current?.focus();
    const timer = setTimeout(() => edit('Preview expired. Review the change again.'), Date.parse(preview.result.expiresAt) - Date.now());
    return () => clearTimeout(timer);
  }, [preview]);

  async function prepare() {
    if (active.current || !draft || !reason || note.length > 500) return;
    const details = { ...draft, target, reasonCode: reason, ...(moderation && ticket ? { ticket } : {}),
      ...(note.trim() ? { explanation: note.trim() } : {}) };
    // Retry an unchanged preview with the same key if its response was lost.
    const body = JSON.stringify(details);
    if (previous.current?.body !== body) previous.current = { body, key: crypto.randomUUID() };
    const input: DecisionInput = { ...details, requestKey: previous.current.key };
    const controller = active.current = new AbortController();
    setBusy(true);
    setError('');
    try {
      const result = await post<DecisionPreview>(basePath + '/preview', input, controller.signal);
      if (controller.signal.aborted) return;
      if (result?.requestKey !== input.requestKey || !result.previewId || !result.confirmation?.trim() || !result.summary) {
        edit('The preview could not be verified. Review the change again.');
      } else if (!(Date.parse(result.expiresAt) > Date.now())) {
        edit('Preview expired. Review the change again.');
      } else {
        setPreview({ input, result });
      }
    } catch (failure) {
      if (!controller.signal.aborted) {
        setError(failure instanceof AdminError && failure.code === 'verification_required'
          ? 'Sign out of Super Admin, sign in again with Google, then review the change.'
          : failure instanceof AdminError && failure.status === 409
          ? 'This change is no longer available. Close and refresh the account before trying again.'
          : failure instanceof AdminError && failure.status === 403 ? 'Permission denied. Check your founder session.'
          : 'Preview unavailable. Check your changes and try again.');
      }
    } finally {
      if (!controller.signal.aborted) {
        active.current = undefined;
        setBusy(false);
      }
    }
  }

  function commit() {
    if (!preview || confirmation !== preview.result.confirmation) return;
    if (!(Date.parse(preview.result.expiresAt) > Date.now())) return edit('Preview expired. Review the change again.');
    apply({ ...preview.input, previewId: preview.result.previewId, confirmation });
  }

  return <Modal className="review-dialog" title={title} close={close}>
    <div className="between"><strong>{subject}</strong><span className="badge warn">Test environment</span></div>
    {moderation && ticket && <p className="callout">Linked support message · Version {ticket.version}. This decision will be recorded against that message.</p>}
    {preview ? <>
      <div className="stack tight rule"><h3>{preview.result.summary}</h3>{changes}</div>
      <div className="stack tight rule">
        <span>Reason · {reasons[reason as keyof typeof reasons]}</span>
        {preview.input.explanation && <p className="prose">{preview.input.explanation}</p>}
        <small>Preview expires {utc(preview.result.expiresAt)}</small>
      </div>
      <div className="stack tight">
        <p id="review-instruction">Type <strong>{preview.result.confirmation}</strong> exactly to confirm.</p>
        <label>Confirmation<input ref={field} autoComplete="off" autoCapitalize="none" spellCheck={false}
          aria-describedby="review-instruction" value={confirmation} onChange={e => confirm(e.target.value)} /></label>
      </div>
      <div className="row">
        <button className="primary" disabled={confirmation !== preview.result.confirmation} onClick={commit}>Apply change</button>
        <button onClick={() => edit()}>Edit change</button>
        <button className="quiet" onClick={close}>Cancel</button>
      </div>
    </> : <>
      <fieldset className="stack decision-fields" disabled={busy}>
        {children}
        {moderation ? <p>Reason · Moderation</p> : <Select name="Reason" choices={reasonChoices} value={reason} set={setReason} />}
        <label>Explanation (optional)<textarea rows={2} maxLength={500} autoComplete="off" value={note}
          onChange={event => setNote(event.target.value)} /></label>
      </fieldset>
      {error && <p role="alert" className="callout">{error}</p>}
      <div className="row">
        <button className="primary" disabled={busy || !draft || !reason || note.length > 500} onClick={() => void prepare()}>
          {busy ? 'Checking…' : 'Preview change'}
        </button>
        <button onClick={close}>Cancel</button>
      </div>
    </>}
  </Modal>;
}
