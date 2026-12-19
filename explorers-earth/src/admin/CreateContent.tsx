import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { AccountRecord, Category } from '../../../tunes/shared/admin/records';
import { AdminError, post } from './api';
import { categories, itemPath, utc } from './ui';

type CreateInput = {
  accountId: string;
  id: string;
  type: 'list' | 'guide';
  version: string;
  requestKey: string;
  change: { type: 'create'; category: Category; title: string; slug: string; description: string | null };
  reason: string;
};
type Preview = { requestKey: string; previewId: string; expiresAt: string; confirmation: string; summary: string };
type CommitInput = CreateInput & Pick<Preview, 'previewId' | 'confirmation'>;
type Receipt = { requestKey: string; id: string; state: 'applied'; publication: 'draft'; archived: boolean };

export function CreateContent({ record, initialCategory }: { record: AccountRecord; initialCategory?: Category }) {
  const formId = useId();
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<Category>(initialCategory ?? 'books');
  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState('');
  const [description, setDescription] = useState('');
  const [reason, setReason] = useState('support');
  const [confirmation, setConfirmation] = useState('');
  const [preview, setPreview] = useState<{ input: CreateInput; result: Preview }>();
  const [pending, setPending] = useState<CommitInput>();
  const [created, setCreated] = useState<CreateInput>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const active = useRef<AbortController>();
  useEffect(() => () => active.current?.abort(), []);

  async function submit(input: CreateInput | CommitInput) {
    if (active.current) return;
    const committing = 'previewId' in input;
    const controller = active.current = new AbortController();
    setBusy(true);
    setError('');
    try {
      if (!committing) {
        const result = await post<Preview>('/content/history/preview', input, controller.signal);
        if (controller.signal.aborted) return;
        if (result.requestKey !== input.requestKey || !result.previewId || !result.confirmation ||
          typeof result.summary !== 'string' || !(Date.parse(result.expiresAt) > Date.now())) {
          setError('The draft preview is unavailable.');
          return;
        }
        setPreview({ input, result });
        return;
      }
      const receipt = await post<Receipt>('/content/history/commit', input, controller.signal);
      if (controller.signal.aborted) return;
      if (receipt.requestKey !== input.requestKey || receipt.state !== 'applied' || receipt.id !== input.id ||
        receipt.publication !== 'draft' || receipt.archived !== false) {
        setError('The outcome is unconfirmed. Retry the same creation to check the result.');
        return;
      }
      setPending(undefined);
      setPreview(undefined);
      setCreated(input);
    } catch (failure) {
      if (controller.signal.aborted) return;
      if (failure instanceof AdminError && failure.status >= 400 && failure.status < 500) {
        setPending(undefined);
        setPreview(undefined);
        setConfirmation('');
        setError(failure.code === 'verification_required' ? 'Sign in again with Google before creating a draft.'
          : failure.code === 'expired' ? 'This preview expired. Review the draft again.'
          : failure.status === 409 ? 'This account or URL slug changed. Refresh the account and review the draft again.'
          : 'Check the account, title, URL slug and description before trying again.');
      } else {
        setError(committing ? 'The outcome is unconfirmed. Retry the same creation to check the result.'
          : 'The draft preview is unavailable.');
      }
    } finally {
      if (!controller.signal.aborted) {
        active.current = undefined;
        setBusy(false);
      }
    }
  }

  function prepare() {
    const input: CreateInput = { accountId: record.id, id: crypto.randomUUID(), version: record.version,
      type: category === 'guides' ? 'guide' : 'list', requestKey: crypto.randomUUID(), reason,
      change: { type: 'create', category, title: title.trim(), slug: slug.trim(), description: description.trim() || null } };
    void submit(input);
  }

  function apply() {
    if (!preview || confirmation !== preview.result.confirmation) return;
    if (record.version !== preview.input.version || !(Date.parse(preview.result.expiresAt) > Date.now())) {
      setPreview(undefined);
      setConfirmation('');
      setError('The draft preview expired or the account changed. Review the draft again.');
      return;
    }
    const input = { ...preview.input, previewId: preview.result.previewId, confirmation };
    setPending(input);
    void submit(input);
  }

  function reset() {
    setTitle('');
    setSlug('');
    setDescription('');
    setConfirmation('');
    setError('');
    setCreated(undefined);
  }

  if (!open) return <div className="row"><button onClick={() => setOpen(true)}>Create list or guide</button></div>;
  return <section className="panel stack" aria-label="Create list or guide">
    <h2>Create list or guide</h2>
    {error && <p role="alert">{error}</p>}
    {created ? <>
      <p role="status">Private {created.type} draft created.</p>
      <div className="row">
        <Link to={itemPath({ id: created.id, type: created.type, owner: { id: created.accountId } })}>Open draft actions</Link>
        <button onClick={reset}>Create another draft</button>
      </div>
    </> : pending ? <div className="row">
      {busy ? <span role="status">Creating draft…</span> : <button onClick={() => void submit(pending)}>Retry same creation</button>}
    </div> : preview ? <>
      <p>{preview.result.summary}</p>
      <strong>{preview.input.change.title}</strong>
      <small>{categories[preview.input.change.category]} · URL slug {preview.input.change.slug}</small>
      {preview.input.change.description && <p className="prose">{preview.input.change.description}</p>}
      <small>Preview expires {utc(preview.result.expiresAt)}</small>
      <p>Type <strong>{preview.result.confirmation}</strong> exactly to confirm.</p>
      <label>Confirmation<input autoComplete="off" autoCapitalize="none" spellCheck={false}
        value={confirmation} onChange={event => setConfirmation(event.target.value)} /></label>
      <div className="row">
        <button className="primary" disabled={confirmation !== preview.result.confirmation} onClick={apply}>Create private draft</button>
        <button onClick={() => { setPreview(undefined); setConfirmation(''); }}>Edit draft details</button>
      </div>
    </> : <form className="stack" onSubmit={event => { event.preventDefault(); prepare(); }}>
      <fieldset className="stack decision-fields" disabled={busy}>
        <label><span id={formId + '-category'}>Category</span><select aria-labelledby={formId + '-category'} value={category} onChange={event => setCategory(event.target.value as Category)}>
          {Object.entries(categories).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select></label>
        <label>Title<input required maxLength={200} value={title} onChange={event => setTitle(event.target.value)} /></label>
        <label>URL slug<input required maxLength={200} pattern={'[a-z0-9]+(-[a-z0-9]+)*'} value={slug}
          onChange={event => setSlug(event.target.value)} /></label>
        <label>Description<textarea rows={4} maxLength={5000} value={description} onChange={event => setDescription(event.target.value)} /></label>
        <label><span id={formId + '-reason'}>Reason</span><select aria-labelledby={formId + '-reason'} value={reason} onChange={event => setReason(event.target.value)}>
          <option value="support">Support</option>
          <option value="correction">Correction</option>
          <option value="moderation">Moderation</option>
        </select></label>
      </fieldset>
      <div className="row">
        <button className="primary" disabled={busy || !title.trim() || !slug.trim()}>Preview private draft</button>
        <button type="button" disabled={busy} onClick={() => { reset(); setOpen(false); }}>Cancel</button>
      </div>
    </form>}
  </section>;
}
