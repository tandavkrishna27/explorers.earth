import { useTranslation } from "react-i18next";
import type { OfferingDraft } from "../../../../tunes/shared/phase1/hosting";
import { useEffect, useState } from "react";
import { z } from "zod";
import { request } from "../Phase1/shareEntry";
import { button, field, Results } from "./CatalogSearch";
import { durationUnits } from "./PlanFields";

type Draft = Partial<OfferingDraft>;
export type HostFields = {
  draft: Draft;
  edit: (changes: Draft) => void;
  upload: (file: File, attach: (id: string) => void) => void;

};

export function Photo({ label, id, upload, attach, preview }: Pick<HostFields, "upload"> & {
  label: string; id?: string; preview?: boolean; attach: (id?: string) => void;
}) {
  const { t } = useTranslation();
  return <div className="space-y-2 min-w-0">
    {id && <>
      {preview && <img key={id} className="rounded-lg w-24" alt=""
        src={"/api/explorers/v1/media/" + encodeURIComponent(id) + "/content"}
        onError={event => { event.currentTarget.hidden = true; }} />}
      <button type="button" className={button} onClick={() => attach()}>{preview ? t("hosting.removeStepPhoto", "Remove step photo") : t("hosting.removeCover", "Remove cover")}</button>
    </>}
    <label className="block">{label}<input className="block max-w-full" type="file" accept="image/jpeg,image/png,image/webp"
      onChange={event => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (file) upload(file, attach);
      }} /></label>
  </div>;
}

function replace<T>(rows: T[], index: number, changes: Partial<T>) {
  return rows.map((row, i) => i === index ? { ...row, ...changes } : row);
}

export function Locations({ draft: { locations = [], steps = [] }, edit }: Pick<HostFields, "draft" | "edit">) {
  const { t } = useTranslation();
  const [places, setPlaces] = useState<{ id: string; title: string }[]>([]);
  useEffect(() => {
    let active = true;
    request("experience-recommendations").then(data => { if (active) setPlaces(data.places); }).catch(() => {});
    return () => { active = false; };
  }, []);
  return <div className="space-y-3">
    <h4 className="font-semibold">{t("hosting.publicLocations", "Public locations")}</h4>
    <p>{t("hosting.publicHelp", "Keep private pickup details and meeting links out of the public plan.")}</p>
    {locations.map(({ id, kind, name, placeId, address, latitude, longitude }, i) => {
      const update = (changes: Partial<typeof locations[number]>) => edit({ locations: replace(locations, i, changes) });
      return <fieldset key={id} className="grid gap-2 sm:grid-cols-2">
        <legend>{t("hosting.locationNumber", "Location {{number}}", { number: i + 1 })}</legend>
        <label>{t("hosting.type", "Type")}<select className={field} value={kind} onChange={e => update({ kind: e.target.value as typeof kind })}>
          <option value="venue">{t("hosting.venue", "Venue")}</option><option value="area">{t("hosting.area", "Area")}</option><option value="stop">{t("hosting.stop", "Stop")}</option>
        </select></label>
        {places.length > 0 && <label>{t("hosting.fromMyPlaces", "From my places")}<select className={field} value={placeId ?? ""} onChange={e => {
          const place = places.find(row => row.id === e.target.value);
          update({ placeId: place?.id, name: place?.title ?? name });
        }}>
          <option value="">{t("hosting.manualEntry", "Manual entry")}</option>
          {places.map(place => <option key={place.id} value={place.id}>{place.title}</option>)}
        </select></label>}
        <label>{t("hosting.locationName", "Location name")}<input className={field} value={name} onChange={e => update({ name: e.target.value, placeId: undefined })} /></label>
        <label>{t("hosting.latitude", "Latitude")}<input type="number" step="any" min={-90} max={90} className={field} value={latitude ?? ""}
          onChange={e => update({ latitude: e.target.value ? Number(e.target.value) : undefined })} /></label>
        <label>{t("hosting.longitude", "Longitude")}<input type="number" step="any" min={-180} max={180} className={field} value={longitude ?? ""}
          onChange={e => update({ longitude: e.target.value ? Number(e.target.value) : undefined })} /></label>
        <label>{t("hosting.publicAddress", "Public address")}<input className={field} value={address ?? ""} onChange={e => update({ address: e.target.value || undefined })} /></label>
        <button type="button" className={button} onClick={() => edit({
          locations: locations.filter(row => row.id !== id),
          steps: steps.map(step => step.locationId === id ? { ...step, locationId: undefined } : step),
        })}>{t("hosting.removeLocation", "Remove location")}</button>
      </fieldset>;
    })}
    <button type="button" className={button} onClick={() => edit({
      locations: [...locations, { id: crypto.randomUUID(), kind: locations.length ? "stop" : "venue", name: "" }],
    })}>{t("hosting.addLocation", "Add location")}</button>
  </div>;
}

const packingMatches = z.object({ items: z.array(z.object({
  targetId: z.uuid(), collectionId: z.uuid().nullish(), kind: z.string(), title: z.string(),
  author: z.string().nullish(), collectionTitle: z.string().nullish(),
})) }).transform(({ items }) => ({
  items: items.filter(row => row.kind === "collection" || row.kind === "product"), nextCursor: null,
}));

function PackingLink({ linked, choose }: { linked?: string; choose: (targetId?: string, collectionId?: string) => void }) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  if (linked) return <button type="button" className={button} onClick={() => choose()}>{t("hosting.removePackingLink", "Remove packing link")}</button>;
  const path = "connections/search?q=" + encodeURIComponent(query.trim());
  return <div className="space-y-2">
    <label>{t("hosting.findAProductOrList", "Find a product or list")}<input type="search" className={field} maxLength={100} value={query}
      onChange={e => setQuery(e.target.value)} /></label>
    {query.trim() && <Results key={path} path={path} parse={packingMatches.parse} row={item =>
      <button className={button} key={item.targetId + (item.collectionId ?? "")} type="button" onClick={() => { choose(item.targetId, item.collectionId ?? undefined); setQuery(""); }}>
        {[item.title, item.author, item.collectionTitle].filter(Boolean).join(" · ")}
      </button>} />}
  </div>;
}
export const practical = {
  languages: "Languages", skill: "Skill level", fitness: "Fitness", intensity: "Intensity", preparation: "Preparation", age: "Age requirements",
  accessibility: "Accessibility", equipment: "Equipment", inclusions: "Included", exclusions: "Excluded", safety: "Safety",
} as const;

export function HostPlan({ draft, edit, upload }: HostFields) {
  const { t } = useTranslation();
  const { locations = [], steps = [], packing = [], durationUnit, durationQty, extraMinutes } = draft;
  return <>
    <div className="grid sm:grid-cols-3 gap-3">
      <label>{t("hosting.duration", "Duration")}<select className={field} value={draft.flexible ? "flexible" : durationUnit ?? ""}
        onChange={e => edit({
          flexible: e.target.value === "flexible" || undefined,
          durationUnit: durationUnits.find(unit => unit === e.target.value),
          durationQty: durationUnits.some(unit => unit === e.target.value) ? durationQty : undefined,
          extraMinutes: e.target.value === "hour" ? extraMinutes : undefined,
        })}>
        <option value="">{t("hosting.unknown", "Unknown")}</option><option value="flexible">{t("hosting.flexible", "Flexible")}</option>
        {durationUnits.map(unit => <option key={unit} value={unit}>{t("hosting.units." + unit, unit + "s")}</option>)}
      </select></label>
      {durationUnit && <label>{t("hosting.amount", "Amount")}<input className={field} type="number" min={1} value={durationQty ?? ""}
        onChange={e => edit({ durationQty: e.target.value ? Number(e.target.value) : undefined })} /></label>}
      {durationUnit === "hour" && <label>{t("hosting.extraMinutes", "Extra minutes")}<input className={field} type="number" min={0} max={59} value={extraMinutes ?? ""}
        onChange={e => edit({ extraMinutes: e.target.value ? Number(e.target.value) : undefined })} /></label>}
    </div>
    <h4 className="font-semibold">{t("hosting.whatYoullDo", "What you’ll do")}</h4>
    {steps.map((step, i) => {
      const update = (changes: Partial<typeof step>) => edit({ steps: replace(steps, i, changes) });
      function move(to: number) {
        const next = [...steps];
        next.splice(i, 1);
        next.splice(to, 0, step);
        edit({ steps: next });
      }
      return <fieldset key={step.id} className="space-y-2 rounded-xl border border-current/30 p-3">
        <legend>{t("hosting.stepNumber", "Step {{number}}", { number: i + 1 })}</legend>
        <label className="block">{t("hosting.stepTitle", "Step title")}<input className={field} value={step.title} onChange={e => update({ title: e.target.value })} /></label>
        <label className="block">{t("hosting.description", "Description")}<textarea className={field} value={step.description ?? ""}
          onChange={e => update({ description: e.target.value || undefined })} /></label>
        <div className="grid gap-2 sm:grid-cols-3">
          <label>{t("hosting.day", "Day")}<input className={field} type="number" min={1} value={step.day ?? ""}
            onChange={e => update({ day: e.target.value ? Number(e.target.value) : undefined })} /></label>
          <label>{t("hosting.minutes", "Minutes")}<input className={field} type="number" min={1} value={step.minutes ?? ""}
            onChange={e => update({ minutes: e.target.value ? Number(e.target.value) : undefined })} /></label>
          <label>{t("hosting.stop", "Stop")}<select className={field} value={step.locationId ?? ""} onChange={e => update({ locationId: e.target.value || undefined })}>
            <option value="">{t("hosting.noStop", "No stop")}</option>{locations.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
          </select></label>
        </div>
        <Photo label={t("hosting.stepPhoto", "Step photo")} id={step.mediaId} upload={upload} preview attach={mediaId => update({ mediaId })} />
        <div className="flex flex-wrap gap-2">
          <button type="button" className={button} disabled={!i} onClick={() => move(i - 1)}>{t("hosting.moveUp", "Move up")}</button>
          <button type="button" className={button} disabled={i === steps.length - 1} onClick={() => move(i + 1)}>{t("hosting.moveDown", "Move down")}</button>
          <button type="button" className={button} onClick={() => edit({ steps: steps.filter(row => row.id !== step.id) })}>{t("hosting.removeStep", "Remove step")}</button>
        </div>
      </fieldset>;
    })}
    <button type="button" className={button} onClick={() => edit({ steps: [...steps, { id: crypto.randomUUID(), title: "" }] })}>{t("hosting.addStep", "Add step")}</button>
    <h4 className="font-semibold">{t("hosting.thingsToKnow", "Things to know")}</h4>
    <div className="grid gap-3 sm:grid-cols-2">
      {Object.entries(practical).map(([key, label]) => <label key={key}>{t("hosting.practical." + key, label)}<input className={field}
        value={draft[key as keyof typeof practical] ?? ""} onChange={e => edit({ [key]: e.target.value || undefined })} /></label>)}
    </div>
    {packing.map((row, i) => <fieldset key={i} className="grid gap-2 sm:grid-cols-2">
      <legend>{t("hosting.packingItemNumber", "Packing item {{number}}", { number: i + 1 })}</legend>
      <label>{t("hosting.item", "Item")}<input className={field} value={row.label}
        onChange={e => edit({ packing: replace(packing, i, { label: e.target.value }) })} /></label>
      <PackingLink linked={row.targetId} choose={(targetId, collectionId) => edit({ packing: replace(packing, i, { targetId, collectionId }) })} />
      <button type="button" className={button} onClick={() => edit({ packing: packing.filter((_, index) => i !== index) })}>{t("hosting.removeItem", "Remove item")}</button>
    </fieldset>)}
    <button type="button" className={button} onClick={() => edit({ packing: [...packing, { label: "" }] })}>{t("hosting.addPackingItem", "Add packing item")}</button>
  </>;
}
