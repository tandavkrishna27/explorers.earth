import { SaveAction } from "../../Saved/SaveAction";
import useAuthStore from "../../../store/store";
import { useEffect, useRef, useState } from "react";
import type { ConnectionEdits } from "../../../../../tunes/shared/phase1/connections";
import { request } from "../../Phase1/shareEntry";

type Link = NonNullable<ConnectionEdits["links"]>[number];
type Kind = NonNullable<Link["create"]>["kind"];
type Pending = { title: string; link: Link };
type Draft = { links: Pending[]; dishes: { label: string }[] };
type Match = { targetId: string; title: string; collectionId: string | null; collectionTitle?: string | null; author: string | null; kind: string };
type Edge = Match & { authorId: string | null; id: string };

function labelFor(item: Match) {
  return [item.title, item.author, item.collectionTitle].filter(Boolean).join(" · ");
}
type Existing = { targetId: string; edges: Edge[]; reverse: Edge[]; dishes: { id: string; label: string }[]; hidden?: boolean };
const empty: Draft = { links: [], dishes: [] };
const control = "min-h-11 rounded-xl border border-dashboard-border px-3 py-2 text-left disabled:opacity-50";
const input = control + " bg-dashboard min-w-0 w-full";
const kinds: Kind[] = ["place", "person", "book", "movie", "game", "app", "product", "experience"];

function edits({ links, dishes }: Draft): ConnectionEdits | undefined {
  if (!links.length && !dishes.length) return;
  return {
    ...(links.length && { links: links.map(item => item.link) }),
    ...(dishes.length && { dishes }),
  };
}

export function useConnections(scope: string, id?: string, place = false) {
  const account = useAuthStore(state => state.accountId);
  const key = JSON.stringify([account, scope, id]);
  const [state, set] = useState({ key, draft: empty });
  const draft = state.key === key ? state.draft : empty;
  const connections = edits(draft);
  return {
    patch: connections ? { connections } : {},
    panel: import.meta.env.VITE_PHASE1_CONNECTIONS === "true" && <ConnectedRecommendations key={key} draft={draft} change={next => set({ key, draft: next })}
      collectionId={scope} place={place} source={id ? "recommendations/" + id : undefined} />,
  };
}

export function ListConnections({ collectionId }: { collectionId: string }) {
  const account = useAuthStore(state => state.accountId);
  if (import.meta.env.VITE_PHASE1_CONNECTIONS !== "true") return null;
  return <ListDraft key={JSON.stringify([account, collectionId])} collectionId={collectionId} />;
}

function ListDraft({ collectionId }: { collectionId: string }) {
  const [draft, change] = useState(empty);
  return <ConnectedRecommendations source={"collections/" + collectionId} list draft={draft} change={change} />;
}

export function ConnectedRecommendations({ collectionId, source, place, list, draft, change }: {
  collectionId?: string; source?: string; place?: boolean; list?: boolean; draft: Draft; change: (draft: Draft) => void;
}) {
  const accountId = useAuthStore(state => state.accountId);
  const owns = (edge: Edge) => !!accountId && edge.authorId === accountId;
  const [existing, setExisting] = useState<Existing>();
  const [refresh, reload] = useState(0);
  const [query, search] = useState("");
  const [matches, results] = useState<Match[]>([]);
  const [status, report] = useState("");
  const [error, fail] = useState("");
  const attempt = useRef<{ signature: string; key: string }>();
  const [busy, saving] = useState(false);
  const [dish, setDish] = useState("");
  const [title, setTitle] = useState<string>();
  const [kind, setKind] = useState<Kind>("book");
  const { links, dishes } = draft;
  useEffect(() => {
    if (!source) return;
    let active = true;
    request(source + "/connections").then(data => {
      if (active) setExisting(data);
    }).catch(() => { if (active) fail("Couldn’t load connections."); });
    return () => { active = false; };
  }, [source, refresh]);

  useEffect(() => {
    const text = query.trim();
    if (!text) return;
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const { items } = await request("connections/search?q=" + encodeURIComponent(text) + (list ? "&source=list" : ""));
        if (active) {
          results(items);
          report(items.length ? "" : "No matches. You can add a reference below.");
        }
      } catch { if (active) report("Couldn’t search. Try again."); }
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [query, list]);

  function find(value: string) {
    results([]);
    report("");
    search(value);
  }

  async function persist(removeId?: string) {
    if (!existing || busy) return;
    saving(true);
    previewTarget(undefined);
    fail("");
    try {
      if (removeId) await request("connections/" + removeId, {}, undefined, "DELETE");
      else {
        const path = "targets/" + existing.targetId + "/connections";
        const payload = edits(draft);
        const signature = JSON.stringify([path, payload]);
        if (attempt.current?.signature !== signature) {
          attempt.current = { signature, key: crypto.randomUUID() };
        }
        await request(path, payload, undefined, "POST", attempt.current.key);
        attempt.current = undefined;
        change(empty);
      }
      setExisting(undefined);
      reload(n => n + 1);
    } catch {
      fail("Couldn’t confirm changes. Check your connections before trying again.");
    } finally { saving(false); }
  }

  const [preview, previewTarget] = useState<{ title: string; data: Existing }>();
  async function follow(edge: Edge) {
    saving(true);
    fail("");
    previewTarget(undefined);
    try {
      const data = await request("targets/" + edge.targetId + "/connections");
      previewTarget({ title: labelFor(edge), data });
    } catch {
      fail("Couldn’t open this connection.");
    } finally { saving(false); }
  }

  function row(label: string, remove: () => void, key: string, edge?: Edge) {
    return <li key={key} className="flex items-center justify-between gap-2">
      <span className="break-words min-w-0">{label}</span>
      {!edge && source?.startsWith("recommendations/") && <SaveAction kind="recommendation" id={source.split("/")[1]} collectionId={collectionId} dishId={key} />}
      {edge && owns(edge) && <button type="button" className={control} onClick={() => follow(edge)}>Explore</button>}
      <button className={control} type="button" aria-label={"Unlink " + label} onClick={remove}>Unlink</button>
    </li>;
  }

  return <fieldset disabled={busy} className="grid min-w-0 gap-3 text-sm border-t border-dashboard-border pt-3"
    onKeyDown={event => { if (event.key === "Enter" && event.target instanceof HTMLInputElement) event.preventDefault(); }}>
    <legend className="font-semibold">Connected recommendations (optional)</legend>
    <p>References keep the original credit. To recommend an item yourself, add it to your own list separately.</p>
    {existing && <ul className="grid gap-1">
      {existing.edges.map(edge => row(labelFor(edge), () => void persist(edge.id), edge.id, edge))}
      {existing.dishes.map(item => row(item.label, () => void persist(item.id), item.id))}
      {existing.reverse.map(edge => <li key={edge.id}>
        {owns(edge) ? <button type="button" className={control} onClick={() => follow(edge)}>Linked from {labelFor(edge)}</button>
          : <span>Linked from {labelFor(edge)}</span>}
      </li>)}
    </ul>}
    {preview && <section className="grid gap-2">
      <b>{preview.title}</b>
      {preview.data.dishes.map(item => <span key={item.id}>{item.label}</span>)}
      {preview.data.edges.map(edge => !owns(edge) ? <span key={edge.id}>{labelFor(edge)}</span> : <button key={edge.id} type="button" className={control}
        onClick={() => follow(edge)}>{labelFor(edge)}</button>)}
      {preview.data.reverse.map(edge => !owns(edge) ? <span key={edge.id}>{labelFor(edge)}</span> : <button key={edge.id} type="button" className={control}
        onClick={() => follow(edge)}>Linked from {labelFor(edge)}</button>)}
      <button type="button" className={control} onClick={() => previewTarget(undefined)}>Close preview</button>
    </section>}
    {error && <p role="alert">{error} <button type="button" className={control} onClick={() => {
      fail(""); reload(n => n + 1);
    }}>Reload connections</button></p>}
    {place && <div className="flex items-end gap-2">
      <label className="min-w-0 flex-1">Dish name<input className={input} maxLength={200} value={dish} onChange={e => setDish(e.target.value)} /></label>
      <button type="button" className={control} disabled={!dish.trim() || dishes.length >= 100} onClick={() => {
        change({ links, dishes: [...dishes, { label: dish.trim() }] });
        setDish("");
      }}>Add dish</button>
    </div>}
    <label>Find an item or list<input className={input} type="search" maxLength={120} value={query} onChange={e => find(e.target.value)} /></label>
    {status && <p>{status}</p>}
    {matches.map(item => <button key={item.targetId + item.collectionId} type="button" className={control}
      disabled={links.length >= 100 || item.targetId === existing?.targetId || links.some(({ link }) =>
        link.targetId === item.targetId && (link.collectionId ?? null) === item.collectionId)}
      onClick={() => {
        const link = { targetId: item.targetId, ...(item.collectionId && { collectionId: item.collectionId }) };
        const label = labelFor(item);
        change({ dishes, links: [...links, { title: label, link }] });
        find("");
      }}>{item.title} · {item.kind}{item.author && " · " + item.author}{item.collectionTitle && " · " + item.collectionTitle}</button>)}
    {title === undefined ? <button type="button" className={control} onClick={() => setTitle(query.trim())}>New reference</button>
      : <>
        <label>Reference type<select className={input} value={kind} onChange={e => setKind(e.target.value as Kind)}>
          {kinds.map(value => <option key={value}>{value}</option>)}
        </select></label>
        <label>Reference title<input className={input} value={title} maxLength={200} onChange={e => setTitle(e.target.value)} /></label>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={control} disabled={!title.trim() || links.length >= 100} onClick={() => {
            const create = { kind, title: title.trim() };
            change({ dishes, links: [...links, { title: create.title, link: { create } }] });
            setTitle(undefined);
            find("");
          }}>Add reference</button>
          <button type="button" className={control} onClick={() => setTitle(undefined)}>Cancel reference</button>
        </div>
      </>}
    {(existing?.hidden || !!links.length || !!existing?.edges.length) && <p>Restricted connections stay hidden from public visitors.</p>}
    {(!!links.length || !!dishes.length) && <>
      <b>Pending changes</b>
      <ul className="grid gap-1">
        {dishes.map((item, i) => row(item.label, () => change({ links, dishes: dishes.filter(d => d !== item) }), "dish" + i))}
        {links.map((item, i) => row(item.title, () => change({ dishes, links: links.filter(l => l !== item) }), "link" + i))}
      </ul>
      {list && <button className={control} type="button" disabled={!existing} onClick={() => void persist()}>Save connections</button>}
    </>}
  </fieldset>;
}
