import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import type { ContentFilter, ContentRow } from '../../../tunes/shared/admin/records';
import { ResultLink } from './Common';
import { categories, itemPath, label, utc } from './ui';
import './content-results.css';

type Sort = NonNullable<ContentFilter['sort']>;
type Direction = NonNullable<ContentFilter['direction']>;

export const contentSort = { updated: 'Last updated', created: 'Created', title: 'Title', size: 'Item count' };
export const defaultDirection = (sort: Sort): Direction => sort === 'title' ? 'asc' : 'desc';

const countUnits = {
  list: ['recommendation', 'recommendations'],
  guide: ['section', 'sections'],
  recommendation: ['collection', 'collections'],
};

function count(row: ContentRow) {
  if (row.size == null) return 'Unknown';
  return row.size.toLocaleString() + ' ' + countUnits[row.type][row.size === 1 ? 0 : 1];
}

export function ContentResults({ rows, memory, sort, direction, sortBy }: {
  rows: ContentRow[]; memory: string; sort: Sort; direction: Direction; sortBy: (sort: Sort) => void;
}) {
  function heading(key: Sort) {
    const active = sort === key;
    const Icon = active ? direction === 'asc' ? ArrowUp : ArrowDown : ArrowUpDown;
    return <th scope="col" aria-sort={active ? direction === 'asc' ? 'ascending' : 'descending' : undefined}>
      <button className="quiet" onClick={() => sortBy(key)}>{contentSort[key]}<Icon size={14} aria-hidden /></button>
    </th>;
  }

  return <div className="content-table-scroll" role="region" aria-label="Content results" tabIndex={0}>
    <table className="content-table" aria-label="Content results">
      <thead><tr>
        {heading('title')}
        <th scope="col">Category</th>
        {heading('size')}
        <th scope="col">Owner</th>
        <th scope="col">Publication</th>
        <th scope="col">Guest visibility</th>
        {heading('updated')}
        {sort === 'created' && heading('created')}
      </tr></thead>
      <tbody>
        {rows.map(row => <tr key={row.type + row.id}>
          <th scope="row"><ResultLink className="content-title-link" memory={memory} to={itemPath(row)} version={row.version}>
            <strong>{row.title}</strong>
          </ResultLink><small>{label(row.type)}</small></th>
          <td>{categories[row.category]}</td>
          <td>{count(row)}</td>
          <td>{row.owner.name}{row.owner.handle && <small>@{row.owner.handle}</small>}</td>
          <td>{label(row.publication)}
            {(row.archived || row.sample || row.held) && <small>
              {[row.archived && 'Archived', row.sample && 'Sample', row.held && 'On hold'].filter(Boolean).join(' · ')}
            </small>}
          </td>
          <td><span className={row.guestVisible ? 'badge good' : 'badge'}>{row.guestVisible ? 'Public' : 'Restricted'}</span></td>
          <td><time dateTime={row.updatedAt}>{utc(row.updatedAt)}</time></td>
          {sort === 'created' && <td><time dateTime={row.createdAt}>{utc(row.createdAt)}</time></td>}
        </tr>)}
      </tbody>
    </table>
  </div>;
}
