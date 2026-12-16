import { HostEditor } from "./HostEditor";
import { SaveAction } from "../Saved/SaveAction";
import { useEffect, useState } from "react";
import useAuthStore from "../../store/store";
import { request } from "../Phase1/shareEntry";
import { button } from "./CatalogSearch";
import { Recommend, type OwnerData } from "./Recommend";

function Workspace() {
  const [data, setData] = useState<OwnerData>();
  const [saved, setSaved] = useState(false);
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let active = true;
    request("experience-recommendations").then(result => {
      if (active) setData(result);
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [reload]);

  function refresh() {
    setFailed(false);
    setData(undefined);
    setReload(value => value + 1);
  }

  return <section aria-label="Experiences" className="mb-6 rounded-2xl border border-current/20 p-4 space-y-4 text-sm">
    <h2 className="text-lg font-semibold">Recommended by me</h2>
    {saved && <p role="status">Recommendation saved</p>}
    {failed ? <p role="alert">Couldn’t load recommendations. <button className={button} type="button" onClick={refresh}>Retry</button></p>
      : !data ? <p>Loading experiences…</p> : <>
        {data.items.length > 0 && <ul className="divide-y max-h-64 overflow-auto">
          {data.items.map(item => <li key={item.listId + item.recommendationId} className="py-2 break-words">
            <strong>{item.title}</strong> · {data.lists.find(list => list.id === item.listId)?.title}
            <SaveAction kind="recommendation" id={item.recommendationId} collectionId={item.listId} />
            {item.selfGuided && <p>Self-guided</p>}
            {item.placeTitle && <p>Recommendation place · {item.placeTitle}</p>}
            {(item.suggestedProvider || item.providerSuggestion) &&
              <p>Suggested provider · {item.suggestedProvider || item.providerSuggestion}</p>}
            {item.sourceUrl?.toLowerCase().startsWith("https://") && <a className="underline" href={item.sourceUrl} rel="noreferrer" target="_blank">Post or reel</a>}
            {item.note && <p className="whitespace-pre-wrap">{item.note}</p>}
          </li>)}
        </ul>}
        {saved ? <button className={button} type="button" onClick={() => setSaved(false)}>Recommend another experience</button>
          : <Recommend data={data} onSaved={() => { setSaved(true); refresh(); }} />}
      </>}
  </section>;
}

export function ExperiencesPage({ hostId, runId }: { hostId?: string | null; runId?: string | null } = {}) {
  const generation = useAuthStore(state => state.generation);
  return <>
    <Workspace key={generation} />
    {import.meta.env.VITE_PHASE1_HOST === "true" && <HostEditor key={JSON.stringify([generation, hostId, runId])} hostId={hostId} runId={runId} />}
  </>;
}
