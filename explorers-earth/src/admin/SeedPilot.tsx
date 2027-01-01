import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AdminError, post } from './api';
import { useAdmin } from './session';
import { label, utc } from './ui';

type Operation = 'publish' | 'withdraw';
type Step = 'preview' | 'commit' | 'receipt';
type Preview = {
  previewId: string;
  expiresAt: string;
  operation: Operation;
  username: string;
  displayName: string;
  accountType: string;
  bio: string;
  source: string;
  attribution: string;
  publicationId: string | null;
};
type Review = { requestKey: string; result: Preview };
type CommitInput = { requestKey: string; previewId: string; confirmation: string; rightsConfirmed?: true };
type Receipt = {
  requestKey: string;
  operation: Operation;
  publicationId: string;
  accountId: string;
  draftId: string;
  revision: number;
  username: string;
  rightsConfirmed?: true;
  source?: string;
  attribution?: string;
};

const profileHandle = /^[a-z][a-z0-9-]{2,29}$/;
const unavailable = 'This pilot action is unavailable. Open a new preview to check the current publication.';

function isPreview(result: Preview | undefined, operation: Operation): result is Preview {
  return !!result && result.operation === operation && typeof result.previewId === 'string' && !!result.previewId &&
    typeof result.username === 'string' && profileHandle.test(result.username) &&
    [result.displayName, result.accountType, result.bio, result.source, result.attribution].every(value => typeof value === 'string') &&
    (result.publicationId === null ? operation === 'publish' : typeof result.publicationId === 'string' && !!result.publicationId) &&
    Date.parse(result.expiresAt) > Date.now();
}

function matchesReceipt(receipt: Receipt | undefined, review: Review): receipt is Receipt {
  return !!receipt && receipt.requestKey === review.requestKey && receipt.operation === review.result.operation &&
    receipt.username === review.result.username && typeof receipt.publicationId === 'string' && !!receipt.publicationId &&
    (review.result.publicationId === null || receipt.publicationId === review.result.publicationId) &&
    typeof receipt.accountId === 'string' && !!receipt.accountId && typeof receipt.draftId === 'string' && !!receipt.draftId &&
    Number.isSafeInteger(receipt.revision) && receipt.revision > 0;
}

function instagramSource(source: string) {
  try {
    const url = new URL(source);
    if (!['https://www.instagram.com', 'https://instagram.com'].includes(url.origin) || url.username || url.password) return;
    const match = /^\/([a-z\d_.]{1,30})\/?$/i.exec(url.pathname);
    if (match && match[1] !== '.' && match[1] !== '..') return 'https://www.instagram.com/' + match[1] + '/';
  } catch {
    // The source can also be plain attribution text.
  }
}

function Source({ source }: { source: string }) {
  const url = instagramSource(source);
  return url ? <a className="row" href={url} target="_blank" rel="noreferrer">{url}</a> : <span>{source}</span>;
}

export function SeedPilot() {
  const { session, lock } = useAdmin();
  const [review, setReview] = useState<Review>();
  const [confirmation, setConfirmation] = useState('');
  const [rightsConfirmed, confirmRights] = useState(false);
  const [pending, setPending] = useState<CommitInput>();
  const [receipt, setReceipt] = useState<Receipt>();
  const [busy, setBusy] = useState<Step>();
  const [error, setError] = useState('');
  const [verify, setVerify] = useState(false);
  const [expired, setExpired] = useState(false);
  const [receiptMissing, setReceiptMissing] = useState(false);
  const active = useRef<AbortController>();
  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => {
    if (!review) return;
    const timeout = setTimeout(() => setExpired(true), Math.max(0, Date.parse(review.result.expiresAt) - Date.now()));
    return () => clearTimeout(timeout);
  }, [review]);

  function reset() {
    setReview(undefined);
    setPending(undefined);
    setReceiptMissing(false);
    setConfirmation('');
    confirmRights(false);
  }

  function send<T>(step: Step, body: unknown, done: (result: T) => void, failed: (failure: unknown) => void) {
    if (active.current) return;
    const controller = active.current = new AbortController();
    setBusy(step);
    setError('');
    void post<T>('/seed-pilot/' + step, body, controller.signal).then(
      result => { if (!controller.signal.aborted) done(result); },
      failure => {
        if (controller.signal.aborted) return;
        if (failure instanceof AdminError && failure.code === 'verification_required') {
          if (step !== 'receipt') reset();
          setVerify(true);
        } else failed(failure);
      },
    ).finally(() => {
      if (!controller.signal.aborted) {
        active.current = undefined;
        setBusy(undefined);
      }
    });
  }

  function preview(operation: Operation) {
    if (pending || verify || active.current) return;
    const requestKey = crypto.randomUUID();
    setReceipt(undefined);
    send<Preview>('preview', { requestKey, operation }, result => {
      if (!isPreview(result, operation)) {
        setError('A current preview could not be verified. Try opening a new preview.');
        return;
      }
      setExpired(false);
      setReview({ requestKey, result });
    }, failure => {
      setError(failure instanceof AdminError && [403, 404, 409, 410].includes(failure.status)
        ? operation === 'withdraw' ? 'There is no unclaimed pilot publication available to withdraw.' : unavailable
        : 'Could not open the pilot preview. Try again.');
    });
  }

  function accept(receiptResult: Receipt, expected: Review) {
    if (!matchesReceipt(receiptResult, expected)) {
      setError('The outcome is unconfirmed. Check the receipt for this request.');
      return;
    }
    reset();
    setReceipt(receiptResult);
  }

  function commit(input: CommitInput, expected: Review) {
    setPending(input);
    setReceiptMissing(false);
    send<Receipt>('commit', input, result => accept(result, expected), failure => {
      if (failure instanceof AdminError && [400, 403, 404, 409, 410, 422].includes(failure.status)) {
        reset();
        setError(unavailable);
      } else {
        setError('The outcome is unconfirmed. Check the receipt for this request.');
      }
    });
  }

  function checkReceipt(input: CommitInput, expected: Review) {
    send<Receipt>('receipt', { requestKey: input.requestKey }, result => accept(result, expected), failure => {
      if (failure instanceof AdminError && failure.status === 404 && failure.code === 'unavailable') {
        setReceiptMissing(true);
        setError('No receipt exists for this request.');
      } else {
        setError('Could not check the receipt. Try again.');
      }
    });
  }

  const isPublish = review?.result.operation === 'publish';
  const canCommit = review && !expired && confirmation === review.result.username && (!isPublish || rightsConfirmed);

  return <div className="stack">
    <h1>Founder seed pilot</h1>
    <section className="panel stack" aria-label="Pilot publication">
      <p>Review the fixed pilot profile before publishing it for a verified claim. You can also withdraw an unclaimed publication.</p>
      {error && <p role="alert" className="callout">{error}</p>}
      {busy && <p role="status">{busy === 'preview' ? 'Opening preview…' : busy === 'commit' ? 'Submitting action…' : 'Checking receipt…'}</p>}
      {receipt && <div className="stack tight" role="status">
        <h2>{receipt.operation === 'publish' ? 'Profile published' : 'Profile withdrawn'}</h2>
        <p>@{receipt.username} · Revision {receipt.revision}</p>
        <small>Publication {receipt.publicationId}</small>
        <div className="row">
          {receipt.operation === 'publish' && <a href={'/' + receipt.username} target="_blank" rel="noreferrer">View public profile</a>}
          {session.capabilities.includes('records') && <Link to={'/accounts/' + encodeURIComponent(receipt.accountId)}>View admin profile</Link>}
        </div>
      </div>}
      {verify ? <div className="stack tight">
        <p role="alert">Fresh Google verification is required. Sign out of Super Admin, then continue with Google to return to this page.</p>
        <div><button className="primary" onClick={lock} disabled={!!busy}>Sign out to verify with Google</button></div>
      </div> : pending && review ? <div className="row">
        <button onClick={() => checkReceipt(pending, review)} disabled={!!busy}>Check receipt</button>
        {receiptMissing && <button disabled={!!busy} onClick={() => {
          if (Date.parse(review.result.expiresAt) > Date.now()) commit(pending, review);
          else { reset(); setError('The preview expired. Open a new preview to continue.'); }
        }}>{expired ? 'Return to preview options' : 'Retry the same action'}</button>}
      </div> : review ? <form className="stack" onSubmit={event => {
        event.preventDefault();
        if (!canCommit || active.current || !(Date.parse(review.result.expiresAt) > Date.now())) return;
        commit({
          requestKey: review.requestKey,
          previewId: review.result.previewId,
          confirmation,
          ...(isPublish ? { rightsConfirmed: true } : {}),
        }, review);
      }}>
        <h2>{isPublish ? 'Publication preview' : 'Withdrawal preview'}</h2>
        <dl className="stack tight">
          <div><dt>Profile</dt><dd>{review.result.displayName} (@{review.result.username})</dd></div>
          <div><dt>Account type</dt><dd>{label(review.result.accountType)}</dd></div>
          <div><dt>Bio</dt><dd className="prose">{review.result.bio}</dd></div>
          <div><dt>Source</dt><dd><Source source={review.result.source} /></dd></div>
          <div><dt>Attribution</dt><dd>{review.result.attribution}</dd></div>
        </dl>
        {expired ? <p role="status">The preview expired. Open a new preview to continue.</p>
          : <small>Preview expires {utc(review.result.expiresAt)}</small>}
        {isPublish && <label className="row">
          <input type="checkbox" checked={rightsConfirmed} onChange={event => confirmRights(event.target.checked)} disabled={expired || !!busy} />
          I confirm that Explorers has permission to publish this profile and its source material.
        </label>}
        <label>Type {review.result.username} to confirm
          <input value={confirmation} onChange={event => setConfirmation(event.target.value)} autoComplete="off" disabled={expired || !!busy} />
        </label>
        <div className="row">
          <button className="primary" type="submit" disabled={!canCommit || !!busy}>{isPublish ? 'Publish profile' : 'Withdraw publication'}</button>
          <button type="button" onClick={reset} disabled={!!busy}>{expired ? 'Return to preview options' : 'Cancel preview'}</button>
        </div>
      </form> : <div className="row">
        <button className="primary" onClick={() => preview('publish')} disabled={!!busy}>Preview publication</button>
        <button onClick={() => preview('withdraw')} disabled={!!busy}>Preview withdrawal</button>
      </div>}
    </section>
  </div>;
}
