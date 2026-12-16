import { useId } from 'react';
import { Link } from 'react-router-dom';
import { BookOpen, List, Star } from 'lucide-react';
import type { AccountRecord, Category, ContentKind, ContentPage } from '../../../../tunes/shared/admin/records';
import { CreateContent } from '../CreateContent';
import { useAdmin } from '../session';
import { Coverage, Pages, ResultLink, Waiting } from '../Common';
import { categories, itemPath, usePages, useRead, utc } from '../ui';

const categoryKeys = Object.keys(categories) as Category[];

export function readContentCategory(search: string) {
  const category = new URLSearchParams(search).get('category');
  return categoryKeys.find(key => key === category);
}

export function ContentCategories({ record, path, category, inspectionId }: {
  record: AccountRecord; path: string; category?: Category; inspectionId?: string;
}) {
  const heading = useId();
  const { session } = useAdmin();
  const countsRead = useRead<ContentPage>(inspectionId ? '/content/query' : null, { accountId: record.id, inspectionId });
  const counts = inspectionId ? countsRead.data?.categoryCounts : record.categoryCounts;
  return <section className="panel stack tight" aria-labelledby={heading}>
    <div className="between">
      <h2 id={heading}>Content by category</h2>
      {category && <Link to={path}>All content</Link>}
    </div>
    <small>{inspectionId ? 'Content available in this inspection' : record.guestVisible
      ? 'Content available to guests' : 'Account restricted from guest view'}</small>
    {!inspectionId && record.status === 'active' && record.handle && session.environment === 'test' &&
      session.capabilities.includes('contentUndo') && <CreateContent key={record.id} record={record} initialCategory={category} />}
    {inspectionId && !!countsRead.error && <Waiting resource={countsRead} />}
    <nav className="row content-categories" aria-label="Content categories">
      {categoryKeys.map(key => {
        const name = categories[key];
        const count = counts ? counts[key] ?? 0 : undefined;
        const countLabel = count === undefined ? 'Count unavailable' : count + (count === 1 ? ' item' : ' items');
        return <Link key={key} to={path + '?category=' + key} className="category-link"
          aria-current={category === key ? 'page' : undefined} aria-label={'Browse category ' + name + ', ' + countLabel}>
          <strong>{name}</strong><small>{countLabel}</small>
        </Link>;
      })}
    </nav>
  </section>;
}

const groupIcons = { guide: BookOpen, list: List, recommendation: Star };
const groupTitles = { guide: 'Guides', list: 'Lists', recommendation: 'Standalone recommendations' };

function CategoryGroup({ accountId, category, type, inspectionId }: {
  accountId: string; category: Category; type: ContentKind; inspectionId?: string;
}) {
  const heading = useId();
  const key = 'category:' + accountId + ':' + category + ':' + type;
  const filter = { accountId, category, type, standalone: type === 'recommendation' || undefined, inspectionId };
  const pages = usePages(key, filter);
  const resource = useRead<ContentPage>('/content/query', { ...filter, cursor: pages.cursor });
  const page = resource.data;
  const Icon = groupIcons[type];
  return <section className="panel stack tight" aria-labelledby={heading}>
    <h3 id={heading}>{groupTitles[type]}</h3>
    {!page ? <Waiting resource={resource} /> : <>
      <Coverage page={page} retry={resource.retry} />
      {page.coverage === 'complete' && page.items.length === 0 && <p className="muted">No items available.</p>}
      {page.items.map(row => <ResultLink key={row.id} to={itemPath(row) + '?category=' + category} memory={key}
        version={row.version} scopedVersion={!!inspectionId}>
        <span aria-hidden><Icon size={18} /></span>
        <div><strong>{row.title}</strong>
          {type === 'list' && <small>{row.size} {row.size === 1 ? 'recommendation' : 'recommendations'}</small>}
        </div>
        <div><span className={row.guestVisible ? 'badge good' : 'badge'}>
          {row.guestVisible ? 'Public item' : 'Restricted item'}
        </span></div>
        <div><small>{utc(row.updatedAt)}</small></div>
      </ResultLink>)}
      <Pages pages={pages} next={page.next} />
    </>}
  </section>;
}

export function CategoryContent(props: { accountId: string; category: Category; inspectionId?: string }) {
  return <div className="stack">
    <h2>{categories[props.category]}</h2>
    {props.category === 'guides' && <CategoryGroup {...props} type="guide" />}
    <CategoryGroup {...props} type="list" />
    <CategoryGroup {...props} type="recommendation" />
  </div>;
}
