import { useState } from 'react';
import type { AccountRecord, Category, ContentPage, PublicTarget } from '../../../../tunes/shared/admin/records';
import { Coverage, Pages, Waiting } from '../Common';
import { categories, usePages, useRead } from '../ui';
import { PublicPreview } from './PublicPreview';

export function Links({ record }: { record: AccountRecord }) {
  const profile: PublicTarget = { type: 'account', id: record.id, version: record.version };
  const [target, select] = useState<PublicTarget>(profile);
  const [kind, set] = useState('');
  const pages = usePages('links:' + record.id, kind);
  const result = useRead<ContentPage>(kind ? '/content/query' : null, { accountId: record.id, type: kind, cursor: pages.cursor });
  return <div className="stack">
    <div className="filters">
      <label>Destination
        <select value={kind || target.category || ''} onChange={e => {
          const value = e.target.value;
          pages.reset();
          if (value === 'list' || value === 'guide') { set(value); select(profile); }
          else { set(''); select(value ? { ...profile, category: value as Category } : profile); }
        }}>
          <option value="">Profile</option>
          <optgroup label="Categories">{record.categories.map(c =>
            <option key={c.category} value={c.category}>{categories[c.category]}</option>)}</optgroup>
          <option value="list">Lists</option><option value="guide">Guides</option>
        </select>
      </label>
      {kind && result.data && <label>{kind === 'list' ? 'List' : 'Guide'}
        <select value={target.type === 'account' ? '' : target.id} onChange={e => {
          const row = result.data?.items.find(item => item.id === e.target.value);
          select(row ? { type: row.type, id: row.id, version: row.version } : profile);
        }}>
          <option value="">Select an item</option>
          {result.data.items.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
        </select>
      </label>}
    </div>
    {kind && (!result.data ? <Waiting resource={result} /> : <>
      <Coverage page={result.data} retry={result.retry} />
      {!result.data.items.length && <p className="muted">No eligible items in this view.</p>}
      <Pages pages={{ ...pages, change: cursor => { select(profile); pages.change(cursor); } }} next={result.data.next} />
    </>)}
    {(!kind || target.type !== 'account') && <PublicPreview target={target} />}
  </div>;
}
