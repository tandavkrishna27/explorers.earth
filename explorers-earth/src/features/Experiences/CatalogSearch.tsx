import { useTranslation } from "react-i18next";
import { useEffect, useState, type ReactNode } from "react";
import {
  catalogPage, providerPage, providerSuggestion,
  type CatalogItem, type CatalogQuery, type CatalogSelection, type ProviderItem, type ProviderSuggestion,
} from "../../../../tunes/shared/phase1/catalog";
import { isCanonicalMediaPath } from "../../lib/canonicalMedia";
import useAuthStore from "../../store/store";
import { request } from "../Phase1/shareEntry";

export const button = "min-h-11 rounded-xl border border-current/30 px-4 py-2 text-sm font-medium aria-pressed:bg-dashboard aria-pressed:underline disabled:opacity-50";
export const field = "block w-full rounded-xl bg-transparent border border-current/30 px-3 py-2 min-h-11";
type Intent = CatalogQuery["intent"];

// Static SVG exports of docs/product/ux/experience-art.js, including its family fallbacks.
const covers = new Map([
  ["hampta-pass", "outdoor"], ["campuhan-ridge", "outdoor"], ["canggu-surf", "outdoor"],
  ["ubud-pottery", "classes"], ["ubud-yoga", "wellness"], ["academy-yoga-25", "wellness"],
]);
export const familyCodes = ["tours", "outdoor", "food", "classes", "wellness", "visits", "events", "nature"] as const;
const families = new Set<string>(familyCodes);

export function Artwork({ item: { artwork, fallbackArtwork, familyArtwork, family, targetId }, owned = false }: { item: CatalogItem; owned?: boolean }) {
  const [index, setIndex] = useState(0);
  const sources = [];
  const media = "/api/explorers/v1/" + artwork + "/content";
  if (isCanonicalMediaPath(media)) sources.push(["media", owned ? media : media + "?targetId=" + encodeURIComponent(targetId)]);
  const cover = fallbackArtwork ?? artwork;
  if (cover && covers.get(cover) === family) {
    sources.push(["catalog", "/experience-art/" + cover + ".svg"]);
  }
  if (families.has(family) && (familyArtwork === "experience/"+family || cover === "experience/"+family)) sources.push(["family", "/experience-art/" + family + ".svg"]);
  sources.push(["generic", "/experience-art/generic.svg"]);
  if (!sources[index]) return null;
  return <img className="w-24 rounded-lg" alt="" data-cover-source={sources[index][0]}
    src={sources[index][1]} onError={() => setIndex(index + 1)} />;
}

type LookupProps<T> = {
  path: string;
  parse: (data: unknown) => { items: T[]; nextCursor: string | null };
  row: (item: T) => ReactNode;
};

export function Results<T>({ path, parse, row }: LookupProps<T>) {
  const { t } = useTranslation();
  const [items, setItems] = useState<T[]>([]);
  const [cursor, setCursor] = useState<string>();
  const [next, setNext] = useState<string | null>(null);
  const [status, setStatus] = useState<"loading" | "error" | "ready">("loading");
  useEffect(() => {
    if (status !== "loading") return;
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const page = parse(await request(path + (cursor ? "&cursor=" + encodeURIComponent(cursor) : "")));
        if (!active) return;
        setItems(prior => [...prior, ...page.items]);
        setNext(page.nextCursor);
        setStatus("ready");
      } catch {
        if (active) setStatus("error");
      }
    }, cursor ? 0 : 250);
    return () => { active = false; clearTimeout(timer); };
  }, [path, parse, cursor, status]);
  return <>
    {items.map(row)}
    {status === "loading" && <p role="status">{t("hosting.searching", "Searching…")}</p>}
    {status === "error" && <p role="alert">{t("hosting.searchFailed", "Search unavailable.")} <button type="button" className={button}
      onClick={() => setStatus("loading")}>{t("hosting.retry", "Retry")}</button></p>}
    {status === "ready" && !items.length && <p role="status">{t("hosting.none", "No matches found.")}</p>}
    {status === "ready" && next && <button type="button" className={button}
      onClick={() => { setCursor(next); setStatus("loading"); }}>{t("hosting.more", "Show more")}</button>}
  </>;
}

type SearchProps = {
  intent: Intent;
  onSelect: (selection: CatalogSelection, item: CatalogItem) => void;
  onCreate: (title: string) => void;
};

export function CatalogSearch({ intent, onSelect, onCreate }: SearchProps) {
  const { t } = useTranslation();
  const [title, setTitle] = useState("");
  const path = "experience-catalog?" + new URLSearchParams({ intent, q: title.trim() });
  return <>
    <label className="block">{t("hosting.experienceTitle", "Experience title")}
      <input type="search" className={field} maxLength={120} value={title}
        onChange={event => setTitle(event.target.value)} />
    </label>
    {title.trim() && <Results<CatalogItem> key={path} path={path} parse={catalogPage.parse}
      row={item => <button key={item.targetId} className={button + " flex w-full items-center gap-3 text-left"}
        type="button" aria-label={item.title}
        onClick={() => onSelect({ targetId: item.targetId, expectedRevision: item.revision }, item)}>
        <Artwork item={item} />{item.title} <small>{item.family}</small>
      </button>} />}
    <button type="button" className={button} disabled={!title.trim()} onClick={() => onCreate(title)}>{t("hosting.createNew", "Create new")}</button>
  </>;
}

export function ProviderLookup({ onChange }: { onChange?: (choice?: ProviderSuggestion | { profileId: string }) => void }) {
  const [name, setName] = useState("");
  const [profile, setProfile] = useState<ProviderItem>();
  const [kind, setKind] = useState("manual");
  const [value, setValue] = useState("");
  const [suggested, setSuggested] = useState(false);
  const path = "experience-catalog/providers?" + new URLSearchParams({ q: name.trim() });
  if (profile || suggested) return <div className="space-x-2">
    <output aria-label="Selected provider">{profile ? profile.name + " @" + profile.handle : "Suggested only · " + value}</output>
    <button type="button" className={button} onClick={() => { setProfile(undefined); setSuggested(false); onChange?.(); }}>Clear provider</button>
  </div>;
  const valid = providerSuggestion.safeParse({ kind, value }).success;
  return <>
    <label className="block">Provider name
      <input className={field} type="search" maxLength={120} value={name} placeholder="Optional · name, handle or place"
        onChange={event => setName(event.target.value)} />
    </label>
    {name.trim() && <Results<ProviderItem> key={path} path={path} parse={providerPage.parse}
      row={item => <button type="button" className={button + " block"} key={item.profileId}
        onClick={() => { setProfile(item); onChange?.({ profileId: item.profileId }); }}>{item.name} @{item.handle} {item.venue}</button>} />}
    <details className="space-y-2">
      <summary className="cursor-pointer">Suggest a missing provider</summary>
      <select className={field} aria-label="Suggestion source" value={kind} onChange={event => setKind(event.target.value)}>
        <option value="manual">Name</option><option value="social">Social handle</option>
        <option value="site">Website</option><option value="maps">Maps link</option>
      </select>
      <input className={field} aria-label="Provider suggestion" maxLength={500} value={value}
        placeholder={kind === "site" || kind === "maps" ? "https://" : "Name or handle"}
        onChange={event => setValue(event.target.value)} />
      <button type="button" className={button} disabled={!valid} onClick={() => { setSuggested(true); onChange?.(providerSuggestion.parse({ kind, value })); }}>Use suggestion</button>
    </details>
  </>;
}

function Preview({ intent }: { intent: Intent }) {
  const [choice, setChoice] = useState<{ title: string; item?: CatalogItem }>();
  if (!choice) return <CatalogSearch intent={intent}
    onSelect={(_, item) => setChoice({ title: item.title, item })}
    onCreate={title => setChoice({ title })} />;
  const defaults=choice.item?.defaults;
  const unit=defaults?.durationUnit;
  const qty=defaults?.durationQty;
  return <>
    {choice.item && <Artwork item={choice.item} />}
    {choice.item && <p className="capitalize">{choice.item.family}</p>}
    {typeof defaults?.summary==="string" && <p>{defaults.summary}</p>}
    {typeof qty==="number" && typeof unit==="string" && <p>Typical duration · {qty} {unit}{qty===1?"":"s"}
      {unit==="hour" && typeof defaults?.extraMinutes==="number" && defaults.extraMinutes>0 && " "+defaults.extraMinutes+" min"}
    </p>}
    <label className="block">Selected title<input className={field} readOnly value={choice.title} /></label>
    <button type="button" className={button} onClick={() => setChoice(undefined)}>Change experience</button>
    {intent === "recommend" && <ProviderLookup />}
  </>;
}

export function CatalogPreview() {
  const generation = useAuthStore(state => state.generation);
  const [intent, setIntent] = useState<Intent>("recommend");
  return <section aria-label="Experience catalog" className="mb-6 rounded-2xl border border-current/20 p-4 space-y-3 text-sm">
    <h2 className="text-lg font-semibold">Experience catalog</h2>
    <p>Preview only. Nothing is saved or published.</p>
    <div className="flex gap-2">
      <button type="button" className={button} aria-pressed={intent === "recommend"} onClick={() => setIntent("recommend")}>Recommend</button>
      <button type="button" className={button} aria-pressed={intent === "host"} onClick={() => setIntent("host")}>Host</button>
    </div>
    {intent === "host" && <p>Search shared activities approved for reuse. Your originals stay in Hosted by me.</p>}
    <Preview key={generation + intent} intent={intent} />
  </section>;
}
