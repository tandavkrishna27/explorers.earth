import { useEffect, useRef, useState } from 'react';
import type { DecisionReceipt, DecisionRequest, Target } from '../../../tunes/shared/admin/contracts';
import { AdminError, adminFetch, post } from './api';
import { useMemory } from './ui';

type Attempt = Pick<DecisionRequest, 'requestKey' | 'target'> & { refusal?: 'stale_record' | 'conflict' };

function outcome(receipt: DecisionReceipt, attempt: Attempt) {
  if (receipt?.requestKey !== attempt.requestKey || receipt.target?.type !== attempt.target.type ||
    receipt.target.id !== attempt.target.id || receipt.target.version !== attempt.target.version) return;
  if (receipt.state === 'applied' && receipt.receiptId) return 'Change applied.';
  if (receipt.state === 'previewed' && attempt.refusal) return attempt.refusal === 'stale_record'
    ? 'The account changed. Review the updated record before trying again.'
    : 'The change could not be applied. Review the updated account and choose another value.';
  if (receipt.state === 'rejected') return 'Change rejected. Review the current account before trying again.';
  if (receipt.state === 'expired') return 'Change expired. Nothing was applied.';
  if (receipt.state === 'cancelled') return 'Change cancelled.';
}

// This hook lives above the editor. Navigating away drops the form, while the
// same signed-in session can still check an uncertain result by its original key.
export function useDecision(target: Target, refresh: (message: string, appliedId?: string) => void, basePath = '/actions') {
  const [pending, remember] = useMemory<Attempt | undefined>('decision:' + basePath + ':' + target.type + ':' + target.id, undefined);
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController>();
  useEffect(() => () => active.current?.abort(), []);

  async function resolve(attempt: Attempt, request?: DecisionRequest) {
    if (active.current) return;
    const controller = active.current = new AbortController();
    const { signal } = controller;
    setBusy(true);
    remember(attempt);
    let message: string | undefined;
    let receipt: DecisionReceipt | undefined;
    if (request) {
      try {
        receipt = await post<DecisionReceipt>(basePath + '/commit', request, signal);
        message = outcome(receipt, attempt);
      } catch (error) {
        // A refusal is definitive only after checking this exact request.
        if (!signal.aborted && error instanceof AdminError && error.status === 409 &&
            (error.code === 'stale_record' || error.code === 'conflict')) {
          attempt = { ...attempt, refusal: error.code };
          remember(attempt);
        }
      }
    }
    if (!message && !signal.aborted) {
      try {
        receipt = await adminFetch<DecisionReceipt>(basePath + '/' + encodeURIComponent(attempt.requestKey), { signal });
        message = outcome(receipt, attempt);
      } catch { /* Keep the attempt available for a read-only status check. */ }
    }
    if (signal.aborted) return;
    active.current = undefined;
    setBusy(false);
    if (message) {
      remember(undefined);
      refresh(message, receipt?.state === 'applied' ? receipt.receiptId ?? undefined : undefined);
    }
  }

  return {
    pending, busy,
    check: () => { if (pending) void resolve(pending); },
    apply: (request: DecisionRequest) => {
      if (!pending && request.target.id === target.id && request.target.type === target.type &&
          request.target.version === target.version) void resolve({ requestKey: request.requestKey, target }, request);
    },
  };
}
