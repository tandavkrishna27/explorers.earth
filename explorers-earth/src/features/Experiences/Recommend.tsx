import { useConnections } from "../shared/list/ConnectedRecommendations";
import { useRef, useState, type FormEvent } from "react";
import type { CatalogItem } from "../../../../tunes/shared/phase1/catalog";
import {
  recommendExperienceBody, recommendExperienceResult, type RecommendExperienceBody,
} from "../../../../tunes/shared/phase1/recommendExperience";
import { explorersApiClient } from "../../lib/explorersApiClient";
import useAuthStore from "../../store/store";
import { request } from "../Phase1/shareEntry";
import { Artwork, button, CatalogSearch, field, ProviderLookup } from "./CatalogSearch";
import { PlanFields, readPlan } from "./PlanFields";

export type OwnerData = {
  lists: { id: string; title: string; revision: number }[];
  places: { id: string; title: string }[];
  items: { listId: string; recommendationId: string; title: string; note: string | null;
    selfGuided?: boolean; placeTitle?: string | null; sourceUrl?: string | null;
    suggestedProvider?: string | null; providerSuggestion?: string | null }[];
};

export function Recommend({ data, onSaved }: { data: OwnerData; onSaved: () => void }) {
  const [choice, setChoice] = useState<{ title: string; item?: CatalogItem }>();
  const [changing, setChanging] = useState(false);
  const [lists, setLists] = useState(data.lists);
  const [message, setMessage] = useState("");
  const [provider, setProvider] = useState<RecommendExperienceBody["provider"]>();
  const [query, setQuery] = useState("");
  const [listId, setListId] = useState(() => {
    const origin = new URLSearchParams(location.search).get("listId");
    return data.lists.find(list => list.id === origin)?.id ?? "";
  });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const generation = useAuthStore(state => state.generation);
  const uploaded = useRef(new WeakMap<File, string>());
  const attempt = useRef<{ signature: string; key: string } | undefined>(undefined);
  const list = lists.find(entry => entry.id === listId);
  const item = choice?.item;
  const connections = useConnections("experience");

  async function refreshLists() {
    setBusy(true);
    setMessage("");
    try {
      const next: OwnerData = await request("experience-recommendations");
      setLists(next.lists);
      setError("");
      setMessage("Lists refreshed. Review your selection before saving.");
    } catch {
      setError("Couldn’t refresh lists. Try again.");
    } finally {
      setBusy(false);
    }
  }

  function select(title: string, item?: CatalogItem) {
    setChoice({ title, item });
    setChanging(false);
    setError("");
  }

  const [uncertain, setUncertain] = useState(false);

  async function submitAttempt(saved: { signature: string; key: string }) {
    setBusy(true);
    try {
      const result = await request("experience-recommendations", JSON.parse(saved.signature), undefined, "POST", saved.key);
      recommendExperienceResult.parse(result);
      if (useAuthStore.getState().generation === generation) onSaved();
    } catch (failure) {
      const status = (failure as {status?: number})?.status;
      const unknown = !status || status >= 500 || status === 408;
      setUncertain(unknown);
      setError(unknown
        ? "Couldn’t confirm the save. Press Save recommendation again to check the same submission."
        : "Couldn’t save. Check the selected experience, list, provider and photos.");
    } finally {
      setBusy(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !choice || changing || (listId && !list)) return;
    if (uncertain && attempt.current) return submitAttempt(attempt.current);
    const form = new FormData(event.currentTarget);
    const files = Array.from((event.currentTarget.elements.namedItem("photos") as HTMLInputElement).files ?? []);
    if (files.length > 20) return setError("Choose up to 20 photos.");
    const text = (key: string) => String(form.get(key) ?? "").trim() || undefined;
    const parsed = recommendExperienceBody.safeParse({
      ...connections.patch,
      subject: item ? { targetId: item.targetId, expectedRevision: item.revision }
        : { title: text("title"), family: text("family"), plan: readPlan(form) },
      list: list ? { listId: list.id, expectedRevision: list.revision } : { title: text("list") },
      note: text("note"), place: text("place"), sourceUrl: text("url"), provider,
      selfGuided: form.has("guided") || undefined,
    });
    if (!parsed.success) return setError("Check the title, list, optional plan details and HTTPS link.");
    setBusy(true);
    setMessage("");
    setError("");
    const current = () => useAuthStore.getState().generation === generation;
    try {
      const mediaIds: string[] = [];
      for (const file of files) {
        if (!current()) return;
        const id = uploaded.current.get(file) ?? (await explorersApiClient.createMedia(file, "recommendation", AbortSignal.timeout(60000))).id;
        uploaded.current.set(file, id);
        mediaIds.push(id);
      }
      if (!current()) return;
      const body = { ...parsed.data, ...(mediaIds.length && { mediaIds }) };
      const signature = JSON.stringify(body);
      if (attempt.current?.signature !== signature) {
        attempt.current = { signature, key: crypto.randomUUID() };
      }
      await submitAttempt(attempt.current);
    } catch {
      setError("Couldn’t confirm the save. Your draft is here. Retry or check the selected experience, list, provider and photos.");
    } finally {
      setBusy(false);
    }
  }

  return <>
    <h3 className="font-semibold">Recommend an experience</h3>
    {(!choice || changing) && <>
      <CatalogSearch intent="recommend" onCreate={title => select(title)}
        onSelect={(_, selected) => select(selected.title, selected)} />
      {choice && <button type="button" className={button} onClick={() => setChanging(false)}>Keep current experience</button>}
    </>}
    {choice && <form onSubmit={save} hidden={changing}>
        <fieldset disabled={busy || uncertain} className="space-y-3 min-w-0">
          {item && <div className="flex gap-3 items-center">
            <Artwork item={item} /><p className="capitalize">{item.family}</p>
          </div>}
          <label key={item?.targetId ?? choice.title} className="block">Selected title<input className={field} name="title" required maxLength={200}
            readOnly={!!item} defaultValue={choice.title} /></label>
          <button className={button} type="button" onClick={() => {
            setChanging(true);
          }}>Change experience</button>
          {!item && <>
            <label className="block">Family<select className={field} required name="family">
              <option value="">Choose a family</option>
              {["tours","outdoor","food","classes","wellness","visits","events","nature"].map(value =>
                <option key={value} value={value}>{value}</option>)}
            </select></label>
            <PlanFields />
          </>}
          <div className="grid gap-3 sm:grid-cols-2">
            <label>Find a list<input className={field} type="search" value={query} onChange={event => setQuery(event.target.value)} /></label>
            <label>Experiences list<select className={field} value={listId} onChange={event => setListId(event.target.value)}>
              <option value="">New private list</option>
              {listId && !list && <option disabled value={listId}>List unavailable</option>}
              {lists.filter(entry => entry.id === listId || entry.title.toLowerCase().includes(query.trim().toLowerCase()))
                .map(entry => <option key={entry.id} value={entry.id}>{entry.title}</option>)}
            </select></label>
          </div>
          {listId && !list && <p role="alert">Your list is no longer available. Choose another list to save.</p>}
          {message && <p role="status">{message}</p>}
          {!listId && <label className="block">New private list name<input className={field} required maxLength={120} name="list" /></label>}
          <h4 className="font-semibold">Your tips (optional)</h4>
          <label className="block">Note<textarea className={field} name="note" maxLength={5000} /></label>
          <label className="block">Photos<input className={field} type="file" name="photos" accept="image/jpeg,image/png,image/webp" multiple /></label>
          <label className="block">Post or reel<input className={field} name="url" type="url" placeholder="https://" maxLength={2048} /></label>
          <label className="block"><input type="checkbox" name="guided" /> Self-guided</label>
          <label className="block">Recommendation place<select className={field} name="place">
            <option value="">No place selected</option>
            {data.places.map(place => <option key={place.id} value={place.id}>{place.title}</option>)}
          </select></label>
          {connections.panel}
          <ProviderLookup onChange={setProvider} />
          {error && <p role="alert">{error}</p>}
          {!uncertain && (error || (listId && !list)) && <button className={button} type="button" onClick={refreshLists}>Refresh lists</button>}
        </fieldset>
        <button className={button + " bg-dashboard"} type="submit" disabled={busy || (!!listId && !list)}>{busy ? "Saving…" : "Save recommendation"}</button>
      </form>}
  </>;
}
