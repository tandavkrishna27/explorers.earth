import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { AccountRecord } from '../../../tunes/shared/admin/records';
import { Modal } from './Common';
import { utc } from './ui';
import { relationship, restrictions } from './accounts/accessReview';

export function ProfileActions({ record }: { record: AccountRecord }) {
  const [open, show] = useState(false);
  const relation = relationship(record);
  const blocks = restrictions(record);
  const verificationType = record.type === 'Creator' || record.type === 'Business';
  const allowedAt = record.handleChangeAllowedAt;
  return <>
    <button onClick={() => show(true)}>Review profile</button>
    {open && <Modal className="review-dialog" title="Review profile" close={() => show(false)}>
      <div className="between"><h3>{record.name}</h3><span className="badge">Read only</span></div>
      <section className="stack tight rule">
        <h3>Profile edits</h3>
        <p>{relation === 'unclaimed' ? 'Unclaimed profiles require a separate publication review.'
          : relation !== 'connected' ? 'Review login ownership before making profile changes.'
          : 'Editing profile details is disabled. These checks leave the login, privacy settings and content unchanged.'}</p>
        {!!blocks.length && <div className="callout">{blocks.join(' · ')} · <Link to={'/accounts/' + record.id + '/account'}>Account controls</Link></div>}
      </section>
      <section className="stack tight rule">
        <h3>Account type</h3>
        <div className="row">{['Personal', 'Creator', 'Business'].map(type =>
          <span className={record.type === type ? 'badge good' : 'badge'} key={type}>{type}{type === record.type && ' · Current'}</span>)}</div>
        {!record.type && <small>No account type selected.</small>}
        {record.onboarding !== 'complete' && <small>Complete onboarding before changing type.</small>}
      </section>
      <section className="stack tight rule">
        <h3>Internal verification</h3>
        <p>{record.verified ? 'Verified' : 'Unverified'} · Visible only to administrators.</p>
        <small>{verificationType ? 'Verification requires a reason, an evidence reference and a date.' :
          'Only Creator and Business accounts can be verified.'}</small>
      </section>
      <section className="stack tight rule">
        <h3>Username</h3>
        <p>{record.handle ? '@' + record.handle : 'No username'}</p>
        <small>{allowedAt === null ? 'No cooldown reported.' : allowedAt ? '30-day cooldown ends ' + utc(allowedAt) : 'Cooldown unknown.'}
          {' '}Availability and redirects require a separate check.</small>
        <Link className="row" to={'/accounts/' + record.id + '/links'}>Review links &amp; QR</Link>
      </section>
    </Modal>}
  </>;
}
