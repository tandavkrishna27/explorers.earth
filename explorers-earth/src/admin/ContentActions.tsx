import { useEffect, useRef, useState } from 'react';
import type { ContentDetail } from '../../../tunes/shared/admin/records';
import { AdminError, post } from './api';
import { Waiting } from './Common';
import { useRead, utc } from './ui';

type Target = { accountId: string; id: string; type: 'list' | 'guide' };
type HistoryStatus = {
  id: string; version: string; archived: boolean; canPublish?: boolean; canUnpublish?: boolean;
  undo: null | { revisionId: string; expiresAt: string };
};
type Change = { type: 'edit'; title: string; description: string | null } | { type: 'archive' } |
  { type: 'publish' } | { type: 'unpublish' } | { type: 'undo'; revisionId: string };
type PreviewInput = Target & { requestKey: string; version: string; change: Change; reason: string };
type Preview = { requestKey: string; previewId: string; expiresAt: string; confirmation: string; summary: string; targetTitle?: string; targetSlug?: string };
type CommitInput = PreviewInput & { previewId: string; confirmation: string };
type Receipt = { requestKey: string; actionId: string; state: 'applied'; version: string; archived: boolean };
type Props = Target & { version?: string; record?: ContentDetail; showVersion: (version: string) => void };

const verbs = { edit: 'Edit', archive: 'Archive', publish: 'Publish', unpublish: 'Unpublish', undo: 'Undo' };
const feedbackByChange: Partial<Record<Change['type'], string>> = {
  publish: 'Content published.',
  unpublish: 'Content unpublished.',
  undo: 'Change undone.',
};
const descriptionLimit = 5_000;
const historyPath = '/content/history/';

export function ContentActions({ accountId, id, type, version, record, showVersion }: Props) {
  const status = useRead<HistoryStatus>(historyPath + 'status', { accountId, id, type });
  const current = status.data?.id === id && typeof status.data.version === 'string' && status.data.version &&
    typeof status.data.archived === 'boolean' ? status.data : undefined;
  const [choice, choose] = useState<Change>();
  const [reason, setReason] = useState('correction');
  const [preview, setPreview] = useState<{ input: PreviewInput; result: Preview }>();
  const [confirmation, setConfirmation] = useState('');
  const [pending, setPending] = useState<CommitInput>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [now, setNow] = useState(Date.now);
  const active = useRef<AbortController>();
  const confirmationInput = useRef<HTMLInputElement>(null);
  const undoEnds = Date.parse(current?.undo?.expiresAt ?? '');
  const previewEnds = Date.parse(preview?.result.expiresAt ?? '');
  const undo = current?.undo?.revisionId && undoEnds > now ? current.undo : undefined;
  const canEdit = !!record && !!current && record.version === current.version && !record.archived && !current.archived;

  const canPublish = !current?.archived && current?.canPublish === true;
  const canUnpublish = canEdit && record.guestVisible && record.publication === 'published' && current.canUnpublish === true;

  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => { if (preview) confirmationInput.current?.focus(); }, [preview]);
  useEffect(() => {
    const remaining = Math.min(...[undoEnds, previewEnds].filter(end => end > now)) - Date.now();
    if (!Number.isFinite(remaining)) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.min(Math.max(remaining, 0), 2_147_483_647));
    return () => clearTimeout(timer);
  }, [undoEnds, previewEnds, now]);

  function canChange(change: Change) {
    switch (change.type) {
      case 'publish': return canPublish;
      case 'unpublish': return canUnpublish;
      case 'undo': return change.revisionId === undo?.revisionId && undoEnds > Date.now();
      default: return canEdit;
    }
  }

  function select(change?: Change) {
    choose(change);
    setReason('correction');
    setPreview(undefined);
    setConfirmation('');
    setError('');
  }

  function recheck(message: string) {
    select();
    setPending(undefined);
    setError(message);
    status.retry();
  }

  async function submit(input: PreviewInput | CommitInput) {
    if (active.current) return;
    const commit = 'previewId' in input ? input : undefined;
    const controller = active.current = new AbortController();
    setBusy(true);
    setError('');
    setFeedback('');
    try {
      if (!commit) {
        const result = await post<Preview>(historyPath + 'preview', input, controller.signal);
        if (controller.signal.aborted) return;
        if (result?.requestKey !== input.requestKey || !result.previewId || !result.confirmation ||
            typeof result.summary !== 'string' || !(Date.parse(result.expiresAt) > Date.now())) {
          setError('This preview is unavailable. Preview the change again.');
          return;
        }
        setPreview({ input, result });
        setNow(Date.now());
        return;
      }
      const receipt = await post<Receipt>(historyPath + 'commit', commit, controller.signal);
      if (controller.signal.aborted) return;
      if (receipt?.requestKey !== commit.requestKey || receipt.state !== 'applied' || !receipt.actionId ||
          typeof receipt.version !== 'string' || !receipt.version || typeof receipt.archived !== 'boolean') {
        setError('The outcome is unconfirmed. Retry the same change to check the result.');
        return;
      }
      select();
      setPending(undefined);
      setFeedback(feedbackByChange[commit.change.type] ?? (receipt.archived ? 'Content archived.' : 'Content updated.'));
      showVersion(receipt.version);
      status.retry();
    } catch (failure) {
      if (controller.signal.aborted) return;
      if (failure instanceof AdminError && failure.code === 'expired') {
        recheck('This preview or Undo window has expired. Review the current content.');
      } else if (failure instanceof AdminError && failure.code === 'verification_required') {
        recheck('Sign out of Super Admin and sign in again with Google before previewing a change.');
      } else if (failure instanceof AdminError && failure.status === 409) {
        recheck('This change is no longer available. Review the current content before trying again.');
      } else if (failure instanceof AdminError && [403, 404, 410].includes(failure.status)) {
        recheck('This action is unavailable. Check the current content and your access.');
      } else if (failure instanceof AdminError && failure.status === 422) {
        if (commit) recheck('The change was rejected. Review the current content before trying again.');
        else setError('Check the title and description before previewing the change again.');
      } else {
        setError(commit ? 'The outcome is unconfirmed. Retry the same change to check the result.'
          : 'Preview unavailable. Check your changes and try again.');
      }
    } finally {
      if (!controller.signal.aborted) {
        active.current = undefined;
        setBusy(false);
      }
    }
  }

  function prepare() {
    if (!choice || !current || pending || !canChange(choice)) return;
    const change = choice.type === 'edit'
      ? { ...choice, title: choice.title.trim(), description: choice.description?.trim() || null }
      : choice;
    if (change.type === 'edit' && (!change.title || (change.description?.length ?? 0) > descriptionLimit)) return;
    const input: PreviewInput = { accountId, id, type, version: current.version, requestKey: crypto.randomUUID(), change, reason };
    if (new TextEncoder().encode(JSON.stringify(input)).length > 32_000) {
      setError('The change is too large. Shorten the description and try again.');
      return;
    }
    void submit(input);
  }

  function apply() {
    if (pending || !preview || confirmation !== preview.result.confirmation) return;
    if (current?.version !== preview.input.version || !(previewEnds > Date.now()) || !canChange(preview.input.change)) {
      recheck('The preview is no longer available. Review the current content again.');
      return;
    }
    const commit = { ...preview.input, previewId: preview.result.previewId, confirmation };
    setPending(commit);
    void submit(commit);
  }

  return <section className="panel stack" aria-label="Content actions">
    <h2>Content actions</h2>
    {feedback && <p role="status">{feedback}</p>}
    {error && <p role="alert" className="callout">{error}</p>}
    {pending ? <div className="row">
      {busy ? <span role="status">Applying change…</span> :
        <button onClick={() => void submit(pending)}>Retry same change</button>}
    </div> : !current ? <>
      {status.data || (status.error instanceof AdminError && [403, 404].includes(status.error.status))
        ? <p>Content actions are unavailable for this record.</p> : <Waiting resource={status} />}
    </> : <>
      {current.archived && <p>Content is archived.</p>}
      {undo ? <small>Undo available until {utc(undo.expiresAt)}</small>
        : <small>{current.undo ? 'Undo has expired.' : 'No change is available to undo.'}</small>}
      {!current.archived && version !== current.version &&
        <div><button disabled={busy} onClick={() => { select(); showVersion(current.version); }}>Load current version</button></div>}
      {!choice ? <div className="row">
        {canEdit && record && <>
          <button onClick={() => select({ type: 'edit', title: record.title, description: record.description })}>Edit {type}</button>
          <button onClick={() => select({ type: 'archive' })}>Archive {type}</button>
        </>}
        {canUnpublish && <button onClick={() => select({ type: 'unpublish' })}>Unpublish {type}</button>}
        {canPublish && <button onClick={() => select({ type: 'publish' })}>Publish {type}</button>}
        {undo && <button onClick={() => select({ type: 'undo', revisionId: undo.revisionId })}>Undo last change</button>}
      </div> : <div className="stack rule">
        <h3>{verbs[choice.type]} {choice.type === 'undo' ? 'last change' : type}</h3>
        {preview ? <>
          <p>{preview.result.summary}</p>
          {preview.input.change.type === 'edit' && <div className="stack tight">
            <strong>{preview.input.change.title}</strong>
            {preview.input.change.description && <p className="prose">{preview.input.change.description}</p>}
          </div>}
          {previewEnds > now && (choice.type !== 'undo' || undo) ? <>
            {preview.result.targetTitle && <strong>{preview.result.targetTitle}</strong>}
            {preview.result.targetSlug && <small>URL slug {preview.result.targetSlug}</small>}
            <small>Preview expires {utc(preview.result.expiresAt)}</small>
            <p>Type <strong>{preview.result.confirmation}</strong> exactly to confirm.</p>
            <label>Confirmation<input ref={confirmationInput} autoComplete="off" autoCapitalize="none" spellCheck={false}
              value={confirmation} onChange={event => setConfirmation(event.target.value)} /></label>
            <div className="row">
              <button className="primary" disabled={confirmation !== preview.result.confirmation} onClick={apply}>Apply change</button>
              <button onClick={() => select()}>Cancel</button>
            </div>
          </> : <>
            <p role="status">The preview is no longer available.</p>
            <div><button onClick={() => select()}>Close preview</button></div>
          </>}
        </> : <>
          <fieldset className="stack decision-fields" disabled={busy}>
            {choice.type === 'edit' && <>
              <label>Title<input maxLength={200} value={choice.title}
                onChange={event => choose({ ...choice, title: event.target.value })} /></label>
              <label>Description<textarea aria-label="Description" rows={4} maxLength={descriptionLimit} value={choice.description ?? ''}
                onChange={event => choose({ ...choice, description: event.target.value })} /></label>
              <small>Up to {descriptionLimit.toLocaleString()} characters.</small>
            </>}
            <label>Reason<select value={reason} onChange={event => setReason(event.target.value)}>
              <option value="correction">Correction</option>
              <option value="support">Support</option>
              <option value="moderation">Moderation</option>
            </select></label>
          </fieldset>
          <div className="row">
            <button className="primary" disabled={busy || !canChange(choice) ||
              (choice.type === 'edit' && (!choice.title.trim() || (choice.description?.trim().length ?? 0) > descriptionLimit))} onClick={prepare}>
              {busy ? 'Checking…' : 'Preview change'}
            </button>
            <button disabled={busy} onClick={() => select()}>Cancel</button>
          </div>
        </>}
      </div>}
    </>}
  </section>;
}
