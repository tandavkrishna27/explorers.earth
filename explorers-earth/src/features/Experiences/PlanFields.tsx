import { useState } from "react";
import { field } from "./CatalogSearch";

export function readPlan(form: FormData) {
  const text = (key: string) => String(form.get(key) ?? "").trim();
  const lines = (key: string) => text(key).split("\n").map(line => line.trim()).filter(Boolean);
  const plan = {
    ...(text("summary") && { summary: text("summary") }),
    ...(text("delivery") && { delivery: text("delivery") }),
    ...(text("formatLabel") && { formatLabel: text("formatLabel") }),
    ...(text("season") && { season: text("season") }),
    ...(form.has("flexible") && { flexible: true }),
    ...(text("duration") && { durationQty: Number(text("duration")), durationUnit: text("unit") }),
    ...(text("minutes") && { extraMinutes: Number(text("minutes")) }),
    ...(text("steps") && { steps: lines("steps") }),
    ...(text("packing") && { packing: lines("packing") }),
  };
  return Object.keys(plan).length ? plan : undefined;
}

export const durationUnits = ["minute", "hour", "day", "week"] as const;

export function PlanFields() {
  const [unit, setUnit] = useState("hour");
  return <details className="space-y-3">
    <summary className="cursor-pointer">Plan details (optional)</summary>
    <label className="block">Summary<textarea className={field} name="summary" maxLength={3000} /></label>
    <div className="grid sm:grid-cols-3 gap-3">
      <label>Delivery<select className={field} name="delivery">
        <option value="">Choose if known</option><option value="in_person">In person</option>
        <option value="online">Online</option><option value="hybrid">Hybrid</option>
      </select></label>
      <label>Format<input className={field} name="formatLabel" maxLength={120} /></label>
      <label>Season<input className={field} name="season" maxLength={200} /></label>
      <label>Duration<input className={field} name="duration" type="number" min="1" max="10000" /></label>
      <label>Duration unit<select name="unit" className={field} value={unit} onChange={e => setUnit(e.target.value)}>
        {durationUnits.map(value => <option key={value} value={value}>{value}s</option>)}
      </select></label>
      {unit === "hour" && <label>Extra minutes<input className={field} name="minutes" type="number" min="0" max="59" /></label>}
    </div>
    <label className="block"><input name="flexible" type="checkbox" /> Flexible duration</label>
    <p>Enter up to 50 lines per field, 200 characters per line.</p>
    <label className="block">Steps<textarea className={field} name="steps" /></label>
    <label className="block">Packing list<textarea className={field} name="packing" /></label>
  </details>;
}
