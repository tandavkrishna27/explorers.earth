import { useEffect, useRef, useState } from 'react';
import { Eye, ShieldAlert } from 'lucide-react';
import type { InspectionPurpose, InspectionScope } from '../../../tunes/shared/admin/records';
import { AdminError, apiRoot, post } from './api';
import { Modal, Select } from './Common';
import { useAdmin } from './session';
import { label, utc } from './ui';

import { release, useInspection } from './inspection';

export function InspectionBanner({ accountId, inspection }: {
  accountId: string; inspection: ReturnType<typeof useInspection>;
}) {
  const { session } = useAdmin();
  const [purpose, select] = useState('');
  const [state, setState] = useState<'choose' | 'pending' | 'verify' | 'failed'>();
  const controller = useRef<AbortController>();
  useEffect(() => () => controller.current?.abort(), []);
  function close() {
    if (state === 'pending') return;
    if (purpose && !window.confirm('Discard this inspection request?')) return;
    select('');
    setState(undefined);
  }
  async function open() {
    if (!purpose || state === 'pending') return;
    setState('pending');
    const ac = controller.current = new AbortController();
    try {
      const next = await post<InspectionScope>('/inspections', { accountId, purpose }, ac.signal);
      if (next.accountId !== accountId || next.purpose !== purpose || ac.signal.aborted) {
        await release(next);
        throw new Error('Unmatched inspection');
      }
      inspection.activate(next);
      select('');
      setState(undefined);
    } catch (error) {
      setState(error instanceof AdminError && error.status === 403 && error.code === 'verification_required' ? 'verify' : 'failed');
    }
  }
  if (inspection.scope) return <div className="between callout">
    <div><strong className="row"><ShieldAlert size={18} />Private inspection · {label(inspection.scope.purpose)}</strong>
      <small>Logged access ends at {utc(inspection.scope.expiresAt)} or when you leave this account or tab.</small></div>
    <button onClick={inspection.end}>End inspection</button>
  </div>;
  if (!session.capabilities.includes('privateInspection')) return null;
  return <div>
    <button onClick={() => setState('choose')}><Eye size={17} />Inspect as founder</button>
    {state && <Modal title="Inspect saved content" close={close}>
      <p>Access is read-only. Your purpose and each private record you open will be logged for this account.</p>
      <Select name="Purpose" value={purpose} set={v => { select(v as InspectionPurpose); setState('choose'); }}
        choices={{ '': 'Choose a purpose', support: 'Support', moderation: 'Moderation', diagnosis: 'Diagnosis' }} />
      {state === 'failed' && <p role="alert">Inspection unavailable. No private records were opened.</p>}
      {state === 'verify' ? <form className="stack" action={apiRoot + '/auth/inspection'} method="post">
        <p>Verify your Google account, then open inspection again with the same purpose.</p>
        {Object.entries({ accountId, purpose, csrf: session.csrf, sessionId: session.sessionId, generation: session.generation })
          .map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
        <button className="primary" type="submit">Verify with Google</button>
      </form> : <button className="primary" disabled={!purpose || state === 'pending'} onClick={open}>
        {state === 'pending' ? 'Checking access…' : 'Open inspection'}</button>}
    </Modal>}
  </div>;
}
