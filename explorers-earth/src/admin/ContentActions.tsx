import { useEffect, useRef, useState } from 'react';
import type { ContentDetail } from '../../../tunes/shared/admin/records';
import { AdminError, post } from './api';
import { Waiting } from './Common';
import { useRead, utc } from './ui';

type Target = { accountId: string; id: string; type: 'list' | 'guide' | 'recommendation' };
type HistoryStatus = {
  id: string; version: string; archived: boolean; canPublish?: boolean; canUnpublish?: boolean; rating?: number | null;
  draftEntry?: 'game' | 'section' | null;
  availableGames?: { id: string; title: string; version: string }[];
  undo: null | { revisionId: string; expiresAt: string; creation?: true };
};
type Change = { type: 'edit'; title: string; description: string | null } | { type: 'archive' } |
  { type: 'publish' } | { type: 'unpublish' } | { type: 'undo'; revisionId: string } |
  { type: 'populate'; entry: 'section'; title: string; description: string | null } |
  { type: 'populate'; entry: 'game'; recommendationId: string; recommendationVersion: string } |
  { type: 'edit_rating'; rating: number | null } | { type: 'undo_create'; revisionId: string };
type PreviewInput = Target & { requestKey: string; version: string; change: Change; reason: string };
type Preview = {
  requestKey: string; previewId: string; expiresAt: string; confirmation: string; summary: string;
  entryTitle?: string; targetTitle?: string; targetSlug?: string; rating?: number | null;
};
type CommitInput = PreviewInput & { previewId: string; confirmation: string };
type Receipt = { requestKey: string; actionId: string; state: 'applied'; version: string; archived: boolean };
type Props = Target & { version?: string; record?: ContentDetail; showVersion: (version: string) => void };

const verbs = { populate: 'Add draft content', edit: 'Edit', archive: 'Archive', publish: 'Publish', unpublish: 'Unpublish', undo: 'Undo', undo_create: 'Undo', edit_rating: 'Edit rating' };
const feedbackByChange: Partial<Record<Change['type'], string>> = {
  populate: 'Content added to the private draft.',
  edit_rating: 'Rating updated.',
  publish: 'Content published.',
  unpublish: 'Content unpublished.',
  undo: 'Change undone.',
  undo_create: 'Draft archived.',
};
const descriptionLimit = 5_000;
const historyPath = '/content/history/';
const ratingOptions = Array.from({ length: 10 }, (_, index) => index + 1);

export function isPublicGameRecommendation(record?: ContentDetail) {
  return record?.type === 'recommendation' && record.category === 'games' && record.guestVisible &&
    record.publication === 'published' && !record.archived && !record.sample && !record.held;
}

function isRating(value: unknown): value is number | null {
  return value === null || typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 10;
}

function ratingText(rating: number | null) {
  return rating === null ? 'No rating' : rating + ' out of 10';
}

export function ContentActions({ accountId, id, type, version, record, showVersion }: Props) {
  const status = useRead<HistoryStatus>(historyPath + 'status', { accountId, id, type });
  const current = status.data?.id === id && typeof status.data.version === 'string' && status.data.version &&
    typeof status.data.archived === 'boolean' && (type !== 'recommendation' || isRating(status.data.rating)) ? status.data : undefined;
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
  const matchesRevision = !!record && !!current && record.version === current.version && !record.archived && !current.archived;
  const receivedRating = current?.rating;
  const gameRating = type === 'recommendation' && matchesRevision && isPublicGameRecommendation(record) && isRating(receivedRating)
    ? receivedRating : undefined;
  const undo = current?.undo?.revisionId && undoEnds > now && (type !== 'recommendation' || gameRating !== undefined)
    ? current.undo : undefined;
  const canEdit = type !== 'recommendation' && matchesRevision && current?.draftEntry == null && record.guestVisible;
  const availableGames = current?.availableGames ?? [];

  const canPublish = type !== 'recommendation' && !current?.archived && current?.canPublish === true;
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
      case 'populate':
        if (current?.draftEntry !== change.entry) return false;
        return change.entry === 'section' ? !!change.title.trim() :
          availableGames.some(game => game.id === change.recommendationId && game.version === change.recommendationVersion);
      case 'edit_rating': return gameRating !== undefined && isRating(change.rating) && change.rating !== gameRating;
      case 'publish': return canPublish;
      case 'unpublish': return canUnpublish;
      case 'undo_create':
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
            typeof result.summary !== 'string' || !(Date.parse(result.expiresAt) > Date.now()) ||
            (input.change.type === 'edit_rating' && !isRating(result.rating))) {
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
        else setError(input.change.type === 'edit_rating' ? 'Choose a rating from 1 to 10 or No rating.'
          : input.change.type === 'populate' ? 'Check the draft content before previewing the change again.'
          : 'Check the title and description before previewing the change again.');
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
      : choice.type === 'populate' && choice.entry === 'section'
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
      {gameRating !== undefined && <p>Current rating · <strong>{ratingText(gameRating)}</strong></p>}
      {undo ? <small>Undo available until {utc(undo.expiresAt)}</small>
        : <small>{current.undo && undoEnds > now ? 'Load the current version to review Undo.'
          : current.undo ? 'Undo has expired.' : 'No change is available to undo.'}</small>}
      {!current.archived && version !== current.version &&
        <div><button disabled={busy} onClick={() => { select(); showVersion(current.version); }}>Load current version</button></div>}
      {!choice ? <div className="row">
        {canEdit && record && <>
          <button onClick={() => select({ type: 'edit', title: record.title, description: record.description })}>Edit {type}</button>
          <button onClick={() => select({ type: 'archive' })}>Archive {type}</button>
        </>}
        {current.draftEntry === 'game' && (availableGames.length ?
          <button onClick={() => select({ type: 'populate', entry: 'game', recommendationId: '', recommendationVersion: '' })}>Add recommendation</button>
          : <small>No published Games recommendations are available for this account.</small>)}
        {current.draftEntry === 'section' && <button onClick={() => select({ type: 'populate', entry: 'section', title: '', description: null })}>Add guide section</button>}
        {gameRating !== undefined && <button onClick={() => select({ type: 'edit_rating', rating: gameRating })}>Edit rating</button>}
        {canUnpublish && <button onClick={() => select({ type: 'unpublish' })}>Unpublish {type}</button>}
        {canPublish && <button onClick={() => select({ type: 'publish' })}>Publish {type}</button>}
        {undo && <button onClick={() => select({ type: undo.creation ? 'undo_create' : 'undo', revisionId: undo.revisionId })}>
          {undo.creation ? 'Undo draft creation' : 'Undo last change'}</button>}
      </div> : <div className="stack rule">
        <h3>{choice.type === 'populate' || choice.type === 'edit_rating' ? verbs[choice.type] : verbs[choice.type] + ' ' + (choice.type === 'undo_create' ? 'draft creation' : choice.type === 'undo' ? 'last change' : type)}</h3>
        {preview ? <>
          <p>{preview.result.summary}</p>
          {preview.result.entryTitle && <strong>{preview.result.entryTitle}</strong>}
          {preview.input.change.type === 'populate' && preview.input.change.entry === 'section' && preview.input.change.description &&
            <p className="prose">{preview.input.change.description}</p>}
          {preview.input.change.type === 'edit' && <div className="stack tight">
            <strong>{preview.input.change.title}</strong>
            {preview.input.change.description && <p className="prose">{preview.input.change.description}</p>}
          </div>}
          {preview.input.change.type === 'edit_rating' && isRating(preview.result.rating) && <div className="stack tight">
            <p>Previous rating · <strong>{ratingText(preview.result.rating)}</strong></p>
            <p>New rating · <strong>{ratingText(preview.input.change.rating)}</strong></p>
          </div>}
          {previewEnds > now && (!['undo', 'undo_create'].includes(choice.type) || undo) ? <>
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
            {choice.type === 'populate' && choice.entry === 'game' && <label>Recommendation<select
              value={choice.recommendationId} onChange={event => {
                const game = availableGames.find(entry => entry.id === event.target.value);
                choose({ ...choice, recommendationId: game?.id ?? '', recommendationVersion: game?.version ?? '' });
              }}>
              <option value="">Select a published recommendation</option>
              {availableGames.map(game => <option key={game.id} value={game.id}>{game.title}</option>)}
            </select></label>}
            {choice.type === 'populate' && choice.entry === 'section' && <>
              <label>Section title<input maxLength={200} value={choice.title}
                onChange={event => choose({ ...choice, title: event.target.value })} /></label>
              <label>Section description<textarea rows={4} maxLength={2000} value={choice.description ?? ''}
                onChange={event => choose({ ...choice, description: event.target.value })} /></label>
            </>}
            {choice.type === 'edit_rating' && <label>Rating<select value={choice.rating ?? 'none'} onChange={event => {
              const value = event.target.value === 'none' ? null : Number(event.target.value);
              if (isRating(value)) choose({ type: 'edit_rating', rating: value });
            }}>
              <option value="none">No rating</option>
              {ratingOptions.map(rating => <option key={rating} value={rating}>{rating} out of 10</option>)}
            </select></label>}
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
