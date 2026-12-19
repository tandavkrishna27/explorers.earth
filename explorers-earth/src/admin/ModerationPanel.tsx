import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { VisibilityVerification } from '../../../tunes/shared/admin/contracts';
import type { AccountRecord, ContentDetail, HoldPage, HoldRow } from '../../../tunes/shared/admin/records';
import { Coverage, Pages, Waiting } from './Common';
import { DecisionReview } from './DecisionReview';
import { RestrictionSummary } from './HoldReviews';
import { RenewReview, type Renewal } from './RenewReview';
import { useAdmin } from './session';
import { useMessageOrigin } from './support/queue';
import { label, useMemory, usePages, useRead, utc } from './ui';
import { useDecision } from './useDecision';

type Props = {
  accountId: string; type: HoldRow['type']; targetId: string; record?: AccountRecord | ContentDetail;
  inspecting: boolean; refresh: () => void;
};
type Feedback = { message: string; actionId?: string; due?: string };
type Choice = { action: 'hide' } | { action: 'restore' | 'renew'; row: HoldRow };

export function ModerationPanel(props: Props) {
  const { session } = useAdmin();
  if (session.environment !== 'test' || !session.capabilities.includes('moderation') || props.inspecting) {
    const profile = props.type === 'profile';
    return <RestrictionSummary accountId={props.accountId} type={profile ? undefined : props.type}
      targetId={profile ? undefined : props.targetId} />;
  }
  const scope = ['moderation', props.accountId, props.type, props.targetId].join(':');
  return <Review key={scope} scope={scope} {...props} />;
}

function Review({ accountId, type, targetId, record, refresh, scope }: Props & { scope: string }) {
  const [choice, choose] = useState<Choice>();
  const origin = useMessageOrigin(accountId);
  const [feedback, setFeedback] = useState<Feedback & { visible?: boolean }>();
  const [pending, report] = useMemory<Feedback | undefined>(scope + ':result', undefined);
  const [renewal, resume] = useMemory<Renewal | undefined>(scope + ':renew', undefined);
  const filter = { status: 'active', accountId, type, targetId };
  const pages = usePages(scope + ':pages', filter);
  const holds = useRead<HoldPage>('/holds/query', { ...filter, cursor: pages.cursor });
  const data = holds.data;
  const rows = data?.items.filter(row => row.account?.id === accountId && row.type === type && row.targetId === targetId) ?? [];
  const complete = data?.coverage === 'complete' && data.items.length === rows.length;
  const version = rows[0]?.targetVersion ?? record?.version ?? '';
  const target = { id: targetId, type, version };

  function finished(message: string, actionId?: string, due?: string) {
    report({ message, actionId, due });
    resume(undefined);
    pages.reset();
    refresh();
  }

  const decision = useDecision(target, finished);
  const [checkedId, setCheckedId] = useState<string>();
  const interrupted = complete && !pending && data.unverifiedActionId !== checkedId
    ? data.unverifiedActionId : undefined;
  const actionId = pending?.actionId;
  // The receipt confirms the write. A separate read establishes what guests
  // can see now, including other restrictions on the same content.
  const verification = useRead<VisibilityVerification>(actionId ? '/moderation/verify' : null, { actionId });
  const verified = verification.data?.actionId === actionId && verification.data?.verified === true &&
    typeof verification.data.guestVisible === 'boolean';
  const blocked = !!actionId && !verified;
  // Keep only unfinished checks across navigation. Revisiting an old success
  // must not add an audit event or show an outdated guest result.
  useEffect(() => {
    if (pending && !blocked) {
      if (pending.actionId) setCheckedId(pending.actionId);
      setFeedback({ ...pending, visible: verification.data?.guestVisible });
      report(undefined);
    }
  }, [pending, blocked, report, verification.data]);
  const subject = record ? ('title' in record ? record.title : record.name) : label(type) + ' · ' + rows[0]?.account?.name;
  const accountUrl = '/content?reviews=active&accountId=' + encodeURIComponent(accountId);
  const hide = complete && data.total === 0 && record?.guestVisible && !record.held && version;
  const renew = choice?.action === 'renew' ? choice.row : renewal;
  const selected = choice?.action === 'restore' ? choice.row : undefined;

  return <section className="panel stack">
    <div className="between"><h2>{type === 'profile' ? 'Restrictions' : 'Restriction details'}</h2>
      <span className="badge warn">Test environment</span></div>
    {feedback && <div className="stack tight" role="status">
      {!feedback.actionId ? <><strong>{feedback.message}</strong>{feedback.due && <small>Next review · {utc(feedback.due)}</small>}</>
        : <><strong>Guest visibility verified</strong>
          <span>{feedback.visible ? 'Visible to guests.' : 'This record is still hidden from guests.'}</span></>}
      <div><button className="quiet" onClick={() => setFeedback(undefined)}>Dismiss</button></div>
    </div>}
    {interrupted && <div className="callout stack tight" role="status">
      <strong>A saved change still needs a guest visibility check.</strong>
      <button onClick={() => report({ actionId: interrupted, message: 'Change saved' })}>Retry verification</button>
    </div>}
    {blocked && <div role="status">
      {verification.error || verification.data ? <div className="callout stack tight">
          <strong>Change saved. Guest visibility is unconfirmed.</strong>
          <button onClick={verification.retry}>Retry verification</button>
        </div> : <span>Checking guest visibility…</span>}
    </div>}
    {decision.pending ? <div className="row">
      <span role="status">{decision.busy ? 'Checking change…' : 'The outcome is unconfirmed. Check the original decision.'}</span>
      {!decision.busy && <button onClick={decision.check}>Check status</button>}
    </div> : renew ? <RenewReview key={renew.id} row={renew} resume={resume} close={() => choose(undefined)}
      finish={(message, due) => finished(message, undefined, due)} /> : !blocked && !interrupted && <>
      {!data ? <Waiting resource={{ ...holds, retry: pages.cursor ? pages.reset : holds.retry }} /> : <>
        <Coverage page={data} retry={holds.retry} />
        {!complete && data.coverage === 'complete' && <p role="alert">The restriction does not match this record. Refresh the account.</p>}
        {hide && <div className="between"><small>Publicly visible</small>
          <button onClick={() => choose({ action: 'hide' })}>Hide {type}</button></div>}
        {complete && data.total === 0 && !hide && <small>No direct restrictions on this {type}.</small>}
        {complete && rows.map(row => <div key={row.id} className="stack tight rule">
          <div className="between"><strong>{label(row.type)} · Held since {utc(row.imposedAt)}</strong>
            <span className={row.due ? 'badge warn' : 'badge'}>{row.due ? 'Due now' : 'Upcoming'}</span></div>
          <small>Review by {utc(row.reviewDueAt)}</small>
          {row.available && row.targetVersion && row.targetVersion === version ? <div className="row">
            <button onClick={() => choose({ action: 'restore', row })}>Restore visibility</button>
            <button onClick={() => choose({ action: 'renew', row })}>Renew review</button>
          </div> : <small>The current record could not be confirmed.</small>}
        </div>)}
        <Pages pages={pages} next={data.next} />
      </>}
      {choice && <DecisionReview title={selected ? 'Restore visibility' : 'Hide ' + type}
        subject={subject} target={target} ticket={origin?.ticket} close={() => choose(undefined)}
        apply={request => { choose(undefined); setFeedback(undefined); decision.apply(request); }}
        draft={selected
          ? { action: 'restore', change: { type: 'restore', accountId, holdId: selected.id, holdVersion: selected.version } }
          : { action: 'hide', change: { type: 'hide', accountId, notice: 'under_review' } }}
        changes={selected ? <p>Only the restriction from {utc(selected.imposedAt)} will be removed.</p>
          : <p>Owner notice · Under review</p>}>
        {selected ? <p>Remove the restriction from {utc(selected.imposedAt)}. Other restrictions and privacy settings still apply.</p>
          : <p>Hide this {type} from guests. The original content stays saved. Review the restriction in seven days.</p>}
      </DecisionReview>}
    </>}
    <small>Guest checks reflect current site data. Previously downloaded files and external previews may remain visible.</small>
    <Link to={accountUrl}>View account restrictions</Link>
  </section>;
}
