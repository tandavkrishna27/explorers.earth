import { useEffect, useRef, useState } from 'react';
import type { HoldReviewResult } from '../../../tunes/shared/admin/contracts';
import type { HoldRow } from '../../../tunes/shared/admin/records';
import { AdminError, post } from './api';
import { Modal } from './Common';
import { label, utc } from './ui';

type Review = Pick<HoldRow, 'id' | 'version' | 'imposedAt' | 'type'>;
export type Renewal = Review & { requestKey: string };
type Props = {
  row: Review | Renewal; resume: (attempt: Renewal) => void; close: () => void;
  finish: (message: string, due?: string) => void;
};

export function RenewReview({ row, resume, close, finish }: Props) {
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController>();
  useEffect(() => () => active.current?.abort(), []);

  async function renew() {
    if (active.current) return;
    const controller = active.current = new AbortController();
    const { id, version, imposedAt, type } = row;
    const requestKey = 'requestKey' in row ? row.requestKey : crypto.randomUUID();
    // Save only the original renewal intent. The same request key is mandatory
    // if a response is lost or the operator leaves this screen while saving.
    resume({ id, version, imposedAt, type, requestKey });
    close();
    setBusy(true);
    try {
      const result = await post<HoldReviewResult>('/holds/' + encodeURIComponent(id) + '/review',
        { requestKey, version, reasonCode: 'moderation' }, controller.signal);
      if (!controller.signal.aborted && result.id === id && BigInt(result.version) === BigInt(version) + 1n
          && Number.isFinite(Date.parse(result.reviewDueAt))) finish('Review renewed', result.reviewDueAt);
    } catch (error) {
      if (!controller.signal.aborted && error instanceof AdminError) {
        if (error.status === 409 || error.status === 404) finish('Restriction changed. Review the current record.');
        else if (error.status === 403) finish('Renewal unavailable. Sign in again with Google.');
      }
    } finally {
      if (!controller.signal.aborted) {
        active.current = undefined;
        setBusy(false);
      }
    }
  }

  if (busy) return <p role="status">Renewing review…</p>;
  if ('requestKey' in row) return <div className="stack tight callout">
    <p role="alert">The review date is unconfirmed. Retry this same request to check it.</p>
    <button onClick={() => void renew()}>Retry renewal</button>
  </div>;
  return <Modal title="Renew review" close={close}>
    <strong>{label(row.type)} · Held since {utc(row.imposedAt)}</strong>
    <p>Keep this restriction and schedule the next review in seven days. Guest visibility stays unchanged.</p>
    <small>Reason · Moderation</small>
    <div className="row">
      <button className="primary" onClick={() => void renew()}>Renew for 7 days</button>
      <button onClick={close}>Cancel</button>
    </div>
  </Modal>;
}
