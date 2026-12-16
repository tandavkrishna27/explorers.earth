import { useTranslation } from "react-i18next";
import { useEffect, useState } from "react";
import type { CatalogItem } from "../../../../tunes/shared/phase1/catalog";
import {
  offeringDraft, offeringReceipt, type OfferingDraft, type OfferingReceipt, type OfferingView,
} from "../../../../tunes/shared/phase1/hosting";
import { explorersApiClient } from "../../lib/explorersApiClient";
import { request } from "../Phase1/shareEntry";
import { Artwork, button, CatalogSearch, familyCodes, field } from "./CatalogSearch";
import { HostDates } from "./HostDates";
import { HostPlan, Locations, Photo, practical, type HostFields } from "./HostPlan";

type Entry = { title: string; family: string; targetId: string };
type Directory = { items: (Entry & OfferingReceipt)[]; managed?: Entry[] };

export function HostEditor({ hostId, runId }: { hostId?: string | null; runId?: string | null } = {}) {
  const { t } = useTranslation();
  const [directory, setDirectory] = useState<Directory>();
  const [start, setStart] = useState(false);
  const [editing, setEditing] = useState<{ draft: Partial<OfferingDraft>; view?: OfferingView; artwork?: string }>();
  const [reload, setReload] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    request("offerings").then(result => { if (active) setDirectory(result); })
      .catch(() => { if (active) setError("loadFailed"); });
    return () => { active = false; };
  }, [reload]);

  useEffect(() => {
    if (!hostId || !/^[a-fd-]{36}$/i.test(hostId)) return;
    let active = true;
    setBusy(true);
    request("offerings/" + hostId).then((view: OfferingView) => {
      if (active) setEditing({ draft: view.draft, view, artwork: view.artwork });
    }).catch(() => { if (active) setError("openFailed"); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [hostId]);

  function refresh() {
    setError("");
    setDirectory(undefined);
    setReload(count => count + 1);
  }

  async function open(id: string) {
    setBusy(true);
    setError("");
    try {
      const view: OfferingView = await request("offerings/" + id);
      setEditing({ draft: view.draft, view, artwork: view.artwork });
    } catch {
      setError(t("hosting.openFailed", "Couldn’t open this draft. Refresh to check your access."));
    } finally {
      setBusy(false);
    }
  }

  function choose(item: CatalogItem) {
    const { title, family, targetId, revision, defaults = {} } = item;
    const { summary, delivery, formatLabel, durationQty, durationUnit, extraMinutes, flexible, season } = defaults;
    const facts = defaults.practical;
    const allowed = facts && typeof facts === "object" ? Object.fromEntries(
      Object.entries(facts).filter(([key, value]) => Object.keys(practical).includes(key) && typeof value === "string" && value.trim()),
    ) : {};
    const draft = offeringDraft.safeParse({
      ...allowed,
      title, family, base: { targetId, expectedRevision: revision },
      summary, delivery, formatLabel, durationQty, durationUnit, extraMinutes, flexible, season,
    });
    if (!draft.success) return setError(t("hosting.defaultsFailed", "These defaults are unavailable. Try another activity or start blank."));
    setEditing({ draft: draft.data, artwork: item.fallbackArtwork ?? item.artwork });
  }

  return <section aria-label={t("hosting.hostedByMe", "Hosted by me")} className="mb-6 rounded-2xl border border-current/20 p-4 space-y-4 text-sm">
    <h2 className="text-lg font-semibold">{t("hosting.hostedByMe", "Hosted by me")}</h2>
    {editing ? <Editor {...editing} initialRunId={runId} close={() => { setEditing(undefined); setStart(false); refresh(); }} /> : <>
      {error && <p role="alert">{error === "loadFailed" ? t("hosting.loadFailed", "Couldn’t load hosted experiences.") : error === "openFailed" ? t("hosting.openFailed", "Couldn’t open this draft. Refresh to check your access.") : error} <button className={button} onClick={refresh}>{t("hosting.refresh", "Refresh")}</button></p>}
      <fieldset disabled={busy} className="space-y-3">
        {directory?.items.map(item => <button key={item.offeringId} className={button + " block break-words"}
          onClick={() => open(item.offeringId)}>{t("hosting.editTitle", "Edit {{title}}", { title: item.title })}</button>)}
        {directory?.managed?.map(item => <button key={item.targetId} className={button + " block break-words"}
          onClick={() => setEditing({ draft: { managedTargetId: item.targetId, title: item.title,
            family: familyCodes.find(code => code === item.family) } })}>{t("hosting.manageTitle", "Manage {{title}}", { title: item.title })}</button>)}
        {start ? <>
          <p>{t("hosting.startHelp", "Choose a shared activity or create your own private draft.")}</p>
          <button className={button} onClick={() => setEditing({ draft: {} })}>{t("hosting.startBlank", "Start blank")}</button>
          <CatalogSearch intent="host" onCreate={title => setEditing({ draft: { title } })} onSelect={(_, item) => choose(item)} />
        </> : <button className={button} onClick={() => setStart(true)}>{t("hosting.host", "Host")}</button>}
      </fieldset>
    </>}
  </section>;
}

function Editor({ draft: initial, view, artwork, initialRunId, close }: {
  draft: Partial<OfferingDraft>; view?: OfferingView; artwork?: string; initialRunId?: string | null; close: () => void;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(initial);
  const [receipt, setReceipt] = useState<OfferingReceipt | undefined>(view);
  const [dateDirty, setDateDirty] = useState(false);
  const [dateBusy, setDateBusy] = useState(false);
  const [tab, setTab] = useState(initialRunId ? "Dates" : "Details");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [retry, setRetry] = useState<string>();
  const [dirty, setDirty] = useState(!view);
  const { title = "", family = "", coverId } = draft;
  const targetId = receipt?.targetId;

  function edit(changes: Partial<OfferingDraft>) {
    setDraft({ ...draft, ...changes });
    setSaved(false);
    setError("");
    setDirty(true);
  }

  const upload: HostFields["upload"] = async (file, attach) => {
    setBusy(true);
    try {
      attach((await explorersApiClient.createMedia(file, "recommendation", AbortSignal.timeout(60000))).id);
    } catch {
      setError(t("hosting.uploadFailed", "Couldn’t upload this image. Try a JPEG, PNG or WebP up to 5 MB."));
    } finally {
      setBusy(false);
    }
  };

  async function save() {
    const parsed = offeringDraft.safeParse(draft);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return setError(t("hosting.invalidField", "Check {{field}}. {{reason}}", { field: issue.path.join(" › ") || t("hosting.tabs.plan", "Plan"), reason: issue.message }));
    }
    const key = retry ?? crypto.randomUUID();
    setBusy(true);
    setError("");
    try {
      const next = offeringReceipt.parse(await request(receipt ? "offerings/" + receipt.offeringId : "offerings",
        parsed.data, undefined, receipt ? "PATCH" : "POST", key));
      setReceipt(next);
      setDraft({ ...parsed.data, expectedRevision: next.revision });
      setSaved(true);
      setDirty(false);
      setRetry(undefined);
    } catch (failure) {
      const status = (failure as { status?: number }).status;
      if (!status || status >= 500 || status === 408) {
        setRetry(key);
        setError(t("hosting.unconfirmed", "Couldn’t confirm the save. Press Save draft again to check the same submission."));
      } else {
        setRetry(undefined);
        setError(status === 409 ? t("hosting.conflict", "This draft or activity changed. Review your edits before reopening the latest version.")
          : t("hosting.saveFailed", "Couldn’t save. Check your access, locations, packing links and photos."));
      }
    } finally {
      setBusy(false);
    }
  }

  return <>
    <fieldset disabled={busy || !!retry} className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {["Details", "Plan", "Dates", "Access", "Preview"].map((name, i) =>
          <button key={name} className={button} disabled={i > 2 || dateBusy} aria-pressed={tab === name} onClick={() => {
            if (name === tab || (dateDirty && !window.confirm(t("hosting.discardDates", "Discard unsaved date changes?")))) return;
            setDateDirty(false);
            setTab(name);
          }}>{t("hosting.tabs." + name.toLowerCase(), name)}</button>)}
      </div>
      <p>{t("hosting.privateDraft", "Private draft · Access and publishing are unavailable.")}</p>
      {tab === "Details" ? <>
        {view?.organizer && <p>{t("hosting.organizer", "Organizer · {{name}}", { name: view.organizer })}</p>}
        <Artwork owned key={[family, coverId, targetId].join("/")} item={{
          title, family, revision: receipt?.revision ?? 1, targetId: targetId ?? "",
          artwork: coverId ? "media/" + coverId : undefined,
          fallbackArtwork: artwork, familyArtwork: artwork === "experience/generic" ? undefined : "experience/" + family,
        }} />
        <Photo label={t("hosting.cover", "Cover")} id={coverId} upload={upload} attach={coverId => edit({ coverId })} />
        <label className="block">{t("hosting.title", "Title")}<input className={field} maxLength={200} value={title} onChange={e => edit({ title: e.target.value })} /></label>
        <label className="block">{t("hosting.family", "Family")}<select className={field} value={family} disabled={!!draft.base || !!draft.managedTargetId}
          onChange={e => edit({ family: familyCodes.find(code => code === e.target.value) })}>
          <option value="">{t("hosting.chooseAFamily", "Choose a family")}</option>{familyCodes.map(code => <option key={code} value={code}>{t("hosting.families." + code, code)}</option>)}
        </select></label>
        <label className="block">{t("hosting.summary", "Summary")}<textarea className={field} value={draft.summary ?? ""}
          onChange={e => edit({ summary: e.target.value || undefined })} /></label>
        <div className="grid gap-2 sm:grid-cols-3">
          <label>{t("hosting.format", "Format")}<input className={field} value={draft.formatLabel ?? ""} onChange={e => edit({ formatLabel: e.target.value || undefined })} /></label>
          <label>{t("hosting.season", "Season")}<input className={field} value={draft.season ?? ""} onChange={e => edit({ season: e.target.value || undefined })} /></label>
          <label>{t("hosting.delivery", "Delivery")}<select className={field} value={draft.delivery ?? ""}
            onChange={e => edit({ delivery: (e.target.value || undefined) as OfferingDraft["delivery"],
              ...(!e.target.value || e.target.value === "in_person" ? { onlineMethod: undefined } : {}) })}>
            <option value="">{t("hosting.unknown", "Unknown")}</option><option value="in_person">{t("hosting.inPerson", "In person")}</option>
            <option value="online">{t("hosting.online", "Online")}</option><option value="hybrid">{t("hosting.hybrid", "Hybrid")}</option>
          </select></label>
        </div>
        {(draft.delivery === "online" || draft.delivery === "hybrid") && <label className="block">{t("hosting.onlineMethod", "Online method")}
          <input className={field} placeholder={t("hosting.methodHint", "Platform only, no private links")} value={draft.onlineMethod ?? ""}
            onChange={e => edit({ onlineMethod: e.target.value || undefined })} /></label>}
        <Locations draft={draft} edit={edit} />
      </> : tab === "Plan" ? <HostPlan draft={draft} edit={edit} upload={upload} /> :
        dirty || !receipt ? <p>{t("hosting.saveFirst", "Save your draft before adding dates.")}</p> :
          <HostDates initialRunId={initialRunId} offeringId={receipt.offeringId} locations={draft.locations ?? []} onDirty={setDateDirty} onBusy={setDateBusy} />}
    </fieldset>
    {error && <p role="alert">{error}</p>}
    {saved && tab !== "Dates" && <p role="status">{t("hosting.draftSaved", "Draft saved")}</p>}
    <div className="flex flex-wrap gap-2">
      <button className={button} disabled={busy || !title.trim() || !family || !dirty} onClick={save}>{t("hosting.saveDraft", "Save draft")}</button>
      <button className={button} disabled={busy || dateBusy} onClick={() => {
        if (!(dirty || dateDirty) || window.confirm(t("hosting.discard", "Discard unsaved changes and return to Hosted by me?"))) close();
      }}>{t("hosting.backToHostedExperiences", "Back to hosted experiences")}</button>
    </div>
  </>;
}
