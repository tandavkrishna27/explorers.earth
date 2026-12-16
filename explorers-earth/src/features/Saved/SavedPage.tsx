import { createContext, useContext, useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import type { SavedItem, CopyDraft } from "../../../../tunes/shared/phase1/saved";
import { useSessionBootstrap } from "../../lib/sessionBootstrap";
import { authClient } from "../../lib/authClient";
import useAuthStore from "../../store/store";
import { request } from "../Phase1/shareEntry";
import { control, pendingChoice, SaveAction, useSlow } from "./SaveAction";

type Library = { items: SavedItem[]; copies: CopyDraft[] };
type Write = (path: string, body: unknown, method?: string, clearDraft?: string) => void;
const Drafts = createContext<Map<string,string> | null>(null);
const card = "grid gap-4 rounded-2xl border border-dashboard bg-dashboard-sidebar p-5 break-words";
const path = "viewer/saved";

export default function SavedPage() {
  useSessionBootstrap();
  const { status, generation, isAuthenticated } = useAuthStore();
  const [failed, setFailed] = useState(false);
  return <main className="dashboard-theme dashboard-theme-dark min-h-screen bg-dashboard-bg text-dashboard p-5 font-poppins">
    <div className="mx-auto grid max-w-2xl gap-5 py-8">
      <Link to="/home" className="underline">Dashboard</Link>
      <h1 className="text-3xl font-semibold">Saved</h1>
      {status === "loading" ? <p role="status">Checking account…</p> :
        isAuthenticated && status !== "restricted" ? <LibraryView key={generation} /> :
        status === "signed-out" ? <>
          {failed && <p role="alert">Couldn’t sign in. Try again.</p>}
          <button className={control} onClick={() => void authClient.startGoogleSignIn(false, {route:"/recommendations/saved", action:"visit"}).catch(() => setFailed(true))}>Sign in with Google</button>
        </> : <p role="alert">Saved is unavailable.</p>}
    </div>
  </main>;
}

function LibraryView() {
  const location = useLocation();
  const navigate = useNavigate();
  // LibraryView remounts on session changes. Keep only unfinished edits across access checks.
  const [drafts] = useState(() => new Map<string,string>());
  const choice = pendingChoice(location.state?.save);
  const [library, setLibrary] = useState<Library>();
  const [refresh, reload] = useState(0);
  const [failed, fail] = useState(false);
  const [writing, setWriting] = useState(false);
  const [notice, report] = useState("");
  const attempt = useRef<{signature:string; key:string}>();
  const slow = useSlow(writing || (!failed && !library));

  useEffect(() => {
    let active = true;
    const recheck = () => { setLibrary(undefined); reload(n => n+1); };
    window.addEventListener("focus", recheck);
    fail(false);
    request(path).then(result => { if (active) setLibrary(result); })
      .catch(() => { if (active) fail(true); });
    return () => { active = false; window.removeEventListener("focus", recheck); };
  }, [refresh]);

  const update = () => { setLibrary(undefined); reload(n => n+1); };
  const write: Write = async (url, body, method = "PUT", clearDraft) => {
    if (writing) return;
    setWriting(true);
    report("");
    const signature = JSON.stringify([url, body, method]);
    if (attempt.current?.signature !== signature) attempt.current = {signature, key:crypto.randomUUID()};
    try {
      await request(url, body, undefined, method, attempt.current.key);
      if (clearDraft) drafts.delete(clearDraft);
      attempt.current = undefined;
      report(method === "DELETE" ? "Removed." : method === "POST" ? "Private copy created." : "Changes saved.");
      update();
    } catch (error) {
      if ([403,404,409,410].includes((error as {status:number}).status)) {
        report("This selection changed or is unavailable.");
        update();
      } else report("Couldn’t save changes. Try again.");
    } finally { setWriting(false); }
  };
  return <>
    <p className="text-sm text-dashboard-muted">Only you can see your bookmarks, notes and copies.</p>
    {choice && <section className={card}>
      <p>Save the {choice.dishId ? "dish" : choice.kind === "collection" ? "list" : choice.kind === "recommendation" ? "tip" : "item"} you selected before signing in?</p>
      <SaveAction {...choice} confirm onDone={() => { navigate("/recommendations/saved", {replace:true}); update(); }} />
      <button className={control} onClick={() => navigate("/recommendations/saved", {replace:true})}>Cancel</button>
    </section>}
    {notice && <p role="status">{notice}</p>}
    {writing && <p role="status">{slow ? "Still saving…" : "Saving…"}</p>}
    {failed ? <p role="alert">Couldn’t load bookmarks. <button className={control} onClick={update}>Retry</button></p> :
      !library ? <p role="status">{slow ? "Still loading…" : "Loading bookmarks…"}</p> :
      <Drafts.Provider value={drafts}><fieldset disabled={writing} className="grid min-w-0 gap-5">
        {!library.items.length && <p>Nothing saved yet. Save an item or list to find it here.</p>}
        {library.items.map(item => <Bookmark key={item.savedId} item={item} write={write} />)}
        {!!library.copies.length && <h2 className="text-xl font-semibold">Private copies</h2>}
        {library.copies.map(copy => <Draft key={copy.draftId} copy={copy} write={write} />)}
      </fieldset></Drafts.Provider>}
  </>;
}

function Note({id, value, save}: {id:string; value:string|null; save:(note:string|null)=>void}) {
  const drafts = useContext(Drafts)!;
  const [text, edit] = useState(() => drafts.get(id) ?? value ?? "");
  return <div>
    <label className="grid gap-2">Private note
      <textarea className="rounded-xl bg-dashboard-bg p-3 border border-dashboard" maxLength={2000} value={text} onChange={e => {
        const next = e.target.value;
        if (next === (value ?? "")) drafts.delete(id);
        else drafts.set(id,next);
        edit(next);
      }} />
    </label>
    <button className={control + " mt-2"} disabled={text === (value ?? "")} onClick={() => save(text.trim() || null)}>Save note</button>
  </div>;
}

function Bookmark({item, write}: {item:SavedItem; write:Write}) {
  const publisher = useAuthStore(state => !!state.accountId);
  const [confirm, ask] = useState(false);
  const [share, show] = useState(false);
  const url = path + "/" + item.savedId;
  const original = item.url && /^\/[^/\\]/.test(item.url) ? new URL(item.url, window.location.origin).href : undefined;
  return <article className={card}>
    {item.category && <p className="text-sm text-dashboard-muted">{item.category}</p>}
    {item.title && <h2 className="text-xl font-semibold">{item.title}</h2>}
    {(item.unavailable || !item.title) && <p>Some saved content is unavailable.</p>}
    {item.sources.map(({recommendationId,collectionId,author,tip,dishes}) =>
      <section key={recommendationId + ":" + collectionId} className="grid gap-2 border-l-2 pl-4">
        <strong>{author}</strong>
        {tip && <p>{tip}</p>}
        <ul>{dishes.map(dish => <li key={dish.id}>{dish.label}</li>)}</ul>
        <button className={control} onClick={() => write(url, {recommendationId,collectionId}, "DELETE")}>Remove tip</button>
      </section>)}
    <div className="flex flex-wrap gap-3">
      {original && <>
        <a className={control} href={original}>Open original</a>
        <button className={control} onClick={() => show(!share)}>Share original</button>
        {share && <input className="w-full rounded-xl bg-dashboard-bg p-3" aria-label="Original link" readOnly value={original} onFocus={e => e.target.select()} />}
      </>}
      {publisher && item.category !== "guides" && item.collectionId && item.revision !== undefined && <button className={control}
        onClick={() => write("copies", {sourceId:item.collectionId, revision:item.revision}, "POST")}>Make a copy</button>}
    </div>
    <Note id={item.savedId} value={item.note} save={note => write(url,{kind:"saved",note},"PUT",item.savedId)} />
    {confirm ? <>
      <p>Remove this bookmark and its private note?</p>
      <button className={control} onClick={() => write(url,{confirm:true},"DELETE")}>Confirm removal</button>
      <button className={control} onClick={() => ask(false)}>Cancel</button>
    </> : <button className={control} onClick={() => ask(true)}>Remove bookmark</button>}
  </article>;
}

function Draft({copy,write}:{copy:CopyDraft;write:Write}) {
  const edit = (change:object, clearDraft?:string) => write("copies/" + copy.draftId, {revision:copy.revision,...change}, "PUT", clearDraft);
  return <article className={card}>
    <h3 className="text-xl font-semibold">{copy.title}</h3>
    {copy.author && <p>Original by {copy.author}</p>}
    {copy.category && ["places","movies","books","games","apps","products","people"].includes(copy.category) &&
      <Link className={control} to={"/recommendations/"+copy.category+"/"+copy.draftId+"/add"}>Add my recommendation</Link>}
    {copy.entries.map(({id,title,localNote,local},index) => <section className="grid gap-3 border-t pt-3" key={id}>
      <strong>{title ?? "Entry unavailable"}</strong>
      {!local && <Note id={id} value={localNote} save={note => edit({entryId:id,note},id)} />}
      {index > 0 && <button className={control} onClick={() => {
        const order = copy.entries.map(entry => entry.id);
        order.splice(index,1);
        order.splice(index-1,0,id);
        edit({order});
      }}>Move up</button>}
      {!local && <button className={control} onClick={() => edit({entryId:id,remove:true})}>Remove entry</button>}
    </section>)}
  </article>;
}
