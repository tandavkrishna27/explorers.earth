import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Avatar, Modal, Waiting } from './Common';
import { itemPath, useLookup } from './ui';

export function Search({ close }: { close: () => void }) {
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [selected, select] = useState(-1);
  const results = useLookup(query.trim() ? { query: query.trim() } : null);
  const data = results.data;
  const sections = data ? [
    { name: 'Accounts', page: data.accounts, rows: data.accounts.items.map(row => ({
      to: '/accounts/' + row.id, title: row.name, detail: [row.handle && '@' + row.handle, row.manager?.email].filter(Boolean).join(' · '),
      version: row.version,
    })) },
    { name: 'Users', page: data.users, rows: data.users.items.map(row => ({
      to: '/users/' + row.id, title: row.name, detail: row.email, version: undefined,
    })) },
    { name: 'Content', page: data.content, rows: data.content.items.map(row => ({
      to: itemPath(row), title: row.title, detail: row.owner.name, version: row.version,
    })) },
  ] : [];
  const options = sections.flatMap<{ to: string; title: string; detail: string; version?: string }>(section => section.rows);
  function open(index: number) {
    const option = options[index];
    if (option) { close(); navigate(option.to, { state: { version: option.version } }); }
  }
  useEffect(() => {
    document.getElementById('result-' + selected)?.scrollIntoView?.({ block: 'nearest' });
  }, [selected]);
  return <Modal title="Search" close={close} className="search-dialog">
    <input type="search" aria-label="Search workspace" placeholder="Name, email, @username, link or ID" autoComplete="off"
      aria-controls="search-results" aria-activedescendant={selected >= 0 ? 'result-' + selected : undefined}
      value={query} onChange={e => { setQuery(e.target.value); select(-1); }}
      onKeyDown={e => {
        if (!options.length) return;
        if (e.key === 'Enter') { e.preventDefault(); open(Math.max(0, selected)); }
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          select(e.key === 'ArrowDown' ? (selected + 1) % options.length : (selected <= 0 ? options.length : selected) - 1);
        }
      }} />
    {!query.trim() ? <p className="muted">Search accounts, users and published content. Enter at least three characters for names.</p>
      : !data ? <Waiting resource={results} /> : !options.length && <p>No matching records.</p>}
    <div id="search-results" role="listbox" aria-label="Search results">
      {sections.map(section => <div role="group" aria-label={section.name + ' · ' + (section.page.coverage === 'complete' ? section.page.total : 'Incomplete')} key={section.name}>
        <span aria-hidden="true" className="eyebrow">{section.name} · {section.page.coverage === 'complete' ? section.page.total : 'Incomplete'}</span>
        {section.rows.map(row => {
          const i = options.indexOf(row);
          return <button className="search-option" role="option" key={row.to} id={'result-' + i}
            aria-selected={selected === i} tabIndex={-1} onClick={() => open(i)}>
            <Avatar name={row.title} /><span><strong>{row.title}</strong><small>{row.detail}</small></span>
          </button>;
        })}
      </div>)}
    </div>
  </Modal>;
}
