import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import type { HoldFilter, HoldPage, HoldRow } from '../../../tunes/shared/admin/records';
import { AdminError } from './api';
import { Avatar, Coverage, Header, Pages, ResultLink, Select, Waiting } from './Common';
import { categories, compact, itemPath, label, usePages, useRead, utc } from './ui';

const types = { '': 'All types', profile: 'Profiles', list: 'Lists', guide: 'Guides', recommendation: 'Recommendations' };

type ReviewStatus = NonNullable<HoldFilter['status']>;

function reviewPath(status: ReviewStatus, accountId?: string, type?: string) {
  const params = new URLSearchParams({ reviews: status });
  if (accountId) params.set('accountId', accountId);
  if (type) params.set('type', type);
  return '/content?' + params;
}

export function HeldContentHint({ accountId, type }: Pick<HoldFilter, 'accountId' | 'type'>) {
  return <div className="between callout">
    <div>Held records are hidden outside private inspection.
      <small>Reviews show deadlines and use only the account and type filters.</small>
    </div>
    <Link className="button" to={reviewPath('active', accountId, type)}>View matching restrictions</Link>
  </div>;
}

export function ReviewTabs({ status, accountId, type }: { status?: ReviewStatus; accountId?: string; type?: string }) {
  return <nav className="tabs" aria-label="Content and restrictions">
    <Link to="/content" aria-current={!status ? 'page' : undefined}>Content library</Link>
    <Link to={reviewPath('active', accountId, type)} aria-current={status === 'active' ? 'page' : undefined}>All active</Link>
    <Link to={reviewPath('due', accountId, type)} aria-current={status === 'due' ? 'page' : undefined}>Due for review</Link>
  </nav>;
}

function ReviewTime({ row }: { row: HoldRow }) {
  return <div><span className={row.due ? 'badge warn' : 'badge'}>{row.due ? 'Due now' : 'Upcoming'}</span>
    <small>Review by {utc(row.reviewDueAt)}</small></div>;
}

function ReviewRow({ row, memory }: { row: HoldRow; memory: string }) {
  const { account, type, targetId, category } = row;
  const details = <>
    <Avatar name={account?.name ?? ''} />
    <div><strong>{label(type)}{category && ' · ' + categories[category]}</strong>
      <small>{account?.name ?? 'Account unavailable'}{account?.handle && ' · @' + account.handle}</small></div>
    <div>{row.available && account ? account.type ?? 'Type not set' : 'Record unavailable'}
      <small>Held since {utc(row.imposedAt)}</small></div>
    <ReviewTime row={row} />
  </>;
  if (!account || !row.available) return <div className="result">{details}</div>;
  // The restriction has its own version. ItemDetail resolves the saved record
  // independently, subject to the normal private inspection rules.
  const to = type === 'profile' ? '/accounts/' + account.id : itemPath({ owner: account, type, id: targetId });
  return <ResultLink memory={memory} to={to} positionKey={row.id}>{details}</ResultLink>;
}

export function HoldReviews({ status }: { status: ReviewStatus }) {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const type = params.get('type') || undefined;
  const accountId = params.get('accountId') || undefined;
  const filter = compact({ status, accountId, type });
  const key = reviewPath(status, accountId, type);
  const pages = usePages(key + ':pages', filter);
  const result = useRead<HoldPage>('/holds/query', { ...filter, cursor: pages.cursor });
  const data = result.data;
  const owner = data?.items[0]?.account;
  const refresh = pages.cursor ? pages.reset : result.retry;
  const stale = result.error instanceof AdminError && result.error.status === 409;
  return <div className="stack">
    <Header title="Restriction reviews" resource={{ ...result, retry: refresh }} />
    <ReviewTabs status={status} accountId={accountId} type={type} />
    <div className="panel between">
      <div className="stack tight">
        <strong>Earliest review first</strong>
        <small>Each active restriction appears once. Private content requires inspection on the account.</small>
        {accountId && <div className="row">
          <Link to={'/accounts/' + encodeURIComponent(accountId)}>{owner?.name ?? 'Selected account'}</Link>
          <Link to={reviewPath(status, undefined, type)}>All accounts</Link>
        </div>}
      </div>
      <Select name="Restriction type" choices={types} value={type}
        set={value => { pages.reset(); navigate(reviewPath(status, accountId, value)); }} />
    </div>
    {!data ? <Waiting resource={stale ? { ...result, retry: refresh } : result} /> : <>
      <Coverage page={data} retry={result.retry} />
      {data.coverage !== 'unavailable' && <>
        <div className="between">
          <strong>{data.coverage === 'complete' ? data.total + (data.total === 1 ? ' restriction' : ' restrictions') : 'Available restrictions'}</strong>
          <small>As of {utc(data.asOf)}</small>
        </div>
        <section className="panel results" aria-label="Restriction results">
          <div className="result-head"><span>Restricted record · Account</span><span>Account type · Start</span><span>Review deadline</span></div>
          {data.items.map(row => <ReviewRow key={row.id} row={row} memory={key} />)}
          {!data.items.length && data.coverage === 'complete' && <p className="empty">
            {pages.cursor ? 'No more restrictions on this page.' : status === 'due' ? 'No restrictions due for review.' : 'No active restrictions.'}
          </p>}
          <Pages pages={pages} next={data.next} />
        </section>
      </>}
    </>}
  </div>;
}

export function RestrictionSummary({ accountId, targetId, type }: { accountId: string; targetId?: string; type?: string }) {
  const result = useRead<HoldPage>('/holds/query', { status: 'active', accountId, type, targetId });
  const data = result.data;
  if ((!data && !result.error) || (data?.coverage === 'complete' && !data.total)) return null;
  return <section className="panel stack tight">
    <h2>{targetId ? 'Restriction details' : 'Restrictions'}</h2>
    {!data ? <Waiting resource={result} /> : <>
      <Coverage page={data} retry={result.retry} />
      {data.coverage !== 'unavailable' && <>
        {data.items.slice(0, 3).map(row => <div key={row.id} className="between rule">
          <div><strong>{label(row.type)}{row.category && ' · ' + categories[row.category]}</strong>
            <small>Held since {utc(row.imposedAt)}</small></div>
          <ReviewTime row={row} />
        </div>)}
        {data.total > 3 && <small>Showing the earliest 3 of {data.total} restrictions.</small>}
      </>}
    </>}
    <Link to={reviewPath('active', accountId)}>View account restrictions</Link>
  </section>;
}
