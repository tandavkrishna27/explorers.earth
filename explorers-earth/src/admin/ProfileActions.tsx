import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { AccountRecord } from '../../../tunes/shared/admin/records';
import { Modal } from './Common';
import { ProfileEditor, type ProfileAction } from './ProfileEditor';
import { useDecision } from './useDecision';
import { useAdmin } from './session';
import { utc } from './ui';
import { relationship, restrictions } from './accounts/accessReview';

export function ProfileActions({ record, inspecting, refresh }: {
  record: AccountRecord; inspecting: boolean; refresh: (message: string) => void;
}) {
  const [open, show] = useState(false);
  const [action, choose] = useState<ProfileAction>();
  const { session } = useAdmin();
  const target = { type: 'account' as const, id: record.id, version: record.version };
  const corrections = session.environment === 'production' && session.capabilities.includes('profileCorrections');
  const basePath = corrections ? '/profile-corrections' : '/actions';
  const decision = useDecision(target, refresh, basePath);
  const relation = relationship(record);
  const blocks = restrictions(record);
  const verificationType = record.type === 'Creator' || record.type === 'Business';
  const allowedAt = record.handleChangeAllowedAt;
  const rehearsal = session.environment === 'test' && session.capabilities.includes('decisions');
  const editable = (rehearsal || corrections) && !inspecting && relation === 'connected' && !blocks.length && record.guestVisible &&
    record.onboarding === 'complete' && !!record.handle && !!record.type;
  const canRename = allowedAt === null || !!allowedAt && Date.parse(allowedAt) <= Date.now();
  const canManageAccount = rehearsal && editable;
  if ((rehearsal || corrections) && decision.pending) return <div className="row">
    <small role="status">{decision.busy ? 'Checking change…' : 'Outcome unconfirmed. Check the original change before continuing.'}</small>
    {!decision.busy && <button onClick={decision.check}>Check status</button>}
  </div>;
  if (action && editable && (rehearsal || action === 'edit_profile')) return <ProfileEditor basePath={basePath} action={action} record={record} target={target}
    close={() => { choose(undefined); show(false); }}
    apply={request => { choose(undefined); show(false); decision.apply(request); }} />;
  return <>
    <button onClick={() => show(true)}>Review profile</button>
    {open && <Modal className="review-dialog" title="Review profile" close={() => show(false)}>
      <div className="between"><h3>{record.name}</h3>{(!editable || rehearsal) && <span className="badge">{editable ? 'Test environment' : 'Read only'}</span>}</div>
      <section className="stack tight rule">
        <h3>Profile edits</h3>
        {editable ? <><p>Review one public profile change at a time. Login access and privacy settings stay unchanged.</p>
          <button onClick={() => choose('edit_profile')}>Edit profile</button></> :
          <p>{relation === 'unclaimed' ? 'Unclaimed profiles require a separate publication review.'
          : relation !== 'connected' ? 'Review login ownership before making profile changes.'
          : 'Editing profile details is disabled. These checks leave the login, privacy settings and content unchanged.'}</p>}
        {!!blocks.length && <div className="callout">{blocks.join(' · ')} · <Link to={'/accounts/' + record.id + '/account'}>Account controls</Link></div>}
      </section>
      <section className="stack tight rule">
        <h3>Account type</h3>
        <div className="row">{['Personal', 'Creator', 'Business'].map(type =>
          <span className={record.type === type ? 'badge good' : 'badge'} key={type}>{type}{type === record.type && ' · Current'}</span>)}</div>
        {canManageAccount && <button onClick={() => choose('change_type')}>Change account type</button>}
        {!record.type && <small>No account type selected.</small>}
        {record.onboarding !== 'complete' && <small>Complete onboarding before changing type.</small>}
      </section>
      <section className="stack tight rule">
        <h3>Internal verification</h3>
        <p>{record.verified ? 'Verified' : 'Unverified'} · Visible only to administrators.</p>
        {canManageAccount && verificationType ? <button onClick={() => choose(record.verified ? 'revoke_verification' : 'verify')}>
          {record.verified ? 'Revoke verification' : 'Verify account'}
        </button> : <small>{verificationType ? 'Verification requires a reason, an evidence reference and a date.' :
          'Only Creator and Business accounts can be verified.'}</small>}
      </section>
      <section className="stack tight rule">
        <h3>Username</h3>
        <p>{record.handle ? '@' + record.handle : 'No username'}</p>
        <small>{allowedAt === null ? 'No cooldown reported.' : allowedAt ? '30-day cooldown ends ' + utc(allowedAt) : 'Cooldown unknown.'}
          {' '}Availability and redirects require a separate check.</small>
        {canManageAccount && canRename && <button onClick={() => choose('change_handle')}>Change username</button>}
        <Link className="row" to={'/accounts/' + record.id + '/links'}>Review links &amp; QR</Link>
      </section>
    </Modal>}
  </>;
}
