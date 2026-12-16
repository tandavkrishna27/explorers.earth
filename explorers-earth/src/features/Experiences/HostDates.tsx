import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { OfferingDraft } from "../../../../tunes/shared/phase1/hosting";
import type { LocalTime, RunInput, RunView } from "../../../../tunes/shared/phase1/runs";
import {timelineEnabled} from "../Participation/timelineNavigation";
import { ParticipationPanel } from "../Participation/ParticipationPanel";
import { request } from "../Phase1/shareEntry";
import { button, field } from "./CatalogSearch";

const day = 86400000;
const midnight = (date: string) => Date.parse(date + "T00:00:00Z");

function shift(date: string, days: number) {
  const base = midnight(date);
  if (!Number.isFinite(base) || new Date(base).toISOString().slice(0, 10) !== date || !Number.isInteger(days)) return "";
  const result = new Date(base + days * day);
  return result.getUTCFullYear() > 0 && result.getUTCFullYear() <= 9999 ? result.toISOString().slice(0, 10) : "";
}

export function endDate(start: string, days: number) {
  return days > 0 ? shift(start, days - 1) : "";
}

type Props = {
  initialRunId?: string | null;
  offeringId: string;
  locations: NonNullable<OfferingDraft["locations"]>;
  onDirty: (dirty: boolean) => void;
  onBusy: (busy: boolean) => void;
};
type Period = Pick<RunInput, "start" | "end" | "venueId" | "logistics">;
const local = ({ date, time, zone, offset }: LocalTime) => ({ date, time, zone, offset });
const keyOf = ({ date, time, zone }: LocalTime) => new URLSearchParams({ date, time, zone }).toString();
const stamp = (value: LocalTime) => value.date + " " + value.time + " " + value.zone + " UTC" + value.offset;
export function viewerTime(point: LocalTime, zone?: string) {
  try {
    const viewer = zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!viewer || viewer === point.zone || !point.offset) return;
    const value = new Date(point.date + "T" + point.time + point.offset);
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: viewer, year: "numeric", month: "2-digit", day: "2-digit",
      hourCycle: "h23", hour: "2-digit", minute: "2-digit",
    }).formatToParts(value);
    const map = Object.fromEntries(parts.map(part => [part.type, part.value]));
    return map.year + "-" + map.month + "-" + map.day + " " + map.hour + ":" + map.minute;
  } catch {
    return undefined;
  }
}

function ViewerRange({ period }: { period: Period }) {
  const { t } = useTranslation();
  const [, refresh] = useState(0);
  useEffect(() => {
    const update = () => refresh(version => version + 1);
    window.addEventListener("pageshow", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.removeEventListener("pageshow", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);
  const start = viewerTime(period.start), end = viewerTime(period.end);
  if (!start && !end) return null;
  return <span className="block text-sm">{t("hosting.yourTime", "Your time")} · {start ?? stamp(period.start)} – {end ?? stamp(period.end)}</span>;
}

const empty = { date: "", time: "", zone: "" };
const supported = (Intl as typeof Intl & { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf;
const zones = ["UTC", ...(supported?.("timeZone") ?? [])];

export function HostDates(props: Props) {
  const { t } = useTranslation();
  const [items, setItems] = useState<RunView[]>();
  const [failed, setFailed] = useState(false);
  const [version, setVersion] = useState(0);
  const [edit, setEdit] = useState<{ original?: RunView; multiple: boolean }>();
  const [saved, setSaved] = useState(false);
  const pendingRun = useRef(props.initialRunId);
  const path = "offerings/" + props.offeringId + "/runs";

  useEffect(() => {
    let active = true;
    request(path).then(({ items }: { items: RunView[] }) => {
      if (!active) return;
      setItems(items);
      const original = items.find(item => item.runId === pendingRun.current);
      pendingRun.current = undefined;
      if (original) setEdit({ original, multiple: original.start.date !== original.end.date });
    })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [version, path]);

  function reload() {
    setFailed(false);
    setItems(undefined);
    setVersion(value => value + 1);
  }

  if (edit) {
    const original=edit.original;
    const managed=original?.mode==="drop_in" ? original.sessions : original ? [original] : [];
    return <>
      <DatesForm {...props} {...edit} path={path} finish={success => {
        props.onDirty(false);
        setEdit(undefined);
        setSaved(success);
        if (success) reload();
      }} />
      {timelineEnabled() && managed.filter(date=>date.targetId).map(date=><div key={date.targetId}
        className="mt-4 grid gap-2 border-t border-dashboard pt-4">
        {"title" in date && <h3 className="font-semibold">{date.title}</h3>}
        <ParticipationPanel targetId={date.targetId!} />
      </div>)}
    </>;
  }
  return <div className="space-y-3">
    {saved && <p role="status">{t("hosting.datesSaved", "Dates saved")}</p>}
    {failed ? <p role="alert">{t("hosting.dateLoad", "Couldn’t open dates.")} <button className={button} onClick={reload}>{t("hosting.refresh", "Refresh")}</button></p>
      : !items ? <p>{t("hosting.loadingDates", "Loading dates…")}</p> : <>
        {!items.length && <p>{t("hosting.later", "Dates later · You can leave this draft unscheduled.")}</p>}
        {items.map(original => <button key={original.runId} className={button + " block"}
          onClick={() => setEdit({ original, multiple: original.start.date !== original.end.date })}>
          {stamp(original.start)} – {stamp(original.end)}<ViewerRange period={original} />
        </button>)}
        <div className="flex flex-wrap gap-2">
          <button className={button} onClick={() => setEdit({ multiple: false })}>{t("hosting.single", "Single day")}</button>
          <button className={button} onClick={() => setEdit({ multiple: true })}>{t("hosting.multiple", "Multiple days")}</button>
        </div>
      </>}
  </div>;
}

function initialRun(original?: RunView): RunInput {
  if (!original) return { mode: "cohort", start: empty, end: empty, sessions: [] };
  const { mode, start, end, venueId, instructorId, recurrence, logistics, sessions } = original;
  return {
    mode, start: local(start), end: local(end), venueId, instructorId, recurrence, logistics,
    sessions: sessions.map(s => ({
      id: s.id, title: s.title, start: local(s.start), end: local(s.end),
      venueId: s.venueId, instructorId: s.instructorId, logistics: s.logistics,
    })),
  };
}

function DatesForm({ original, multiple, path, locations, onDirty, onBusy, finish }: Props & {
  original?: RunView; multiple: boolean; path: string; finish: (saved: boolean) => void;
}) {
  const { t } = useTranslation();
  const list = useId();
  const [run, setRun] = useState(() => initialRun(original));
  const [days, setDays] = useState(original ? (midnight(run.end.date) - midnight(run.start.date)) / day + 1 : multiple ? 2 : 1);
  const [multi, setMulti] = useState(multiple);
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState<string>();
  const [error, setError] = useState("");
  const [review, setReview] = useState<RunInput>();
  const [commitment,setCommitment]=useState<{token:string;confirmed:number;requested:number;pendingInvitations:number;conflicts:string[]}>();
  const changePath=original?.targetId&&timelineEnabled()?"targets/"+original.targetId:undefined;
  const [options, setOptions] = useState<Record<string, string[]>>({});
  const periods = [run, ...run.sessions];
  const complete = periods.every(p => p.start.date && p.end.date && p.start.time && p.end.time && p.start.zone && p.end.zone)
    && run.sessions.every(s => s.title.trim()) && (run.mode === "cohort" || run.sessions.length > 0);

  function update(values: Partial<RunInput>) {
    setRun({ ...run, ...values });
    onDirty(true);
    setReview(undefined);
    setCommitment(undefined);
    setError("");
  }

  function calendar(date: string, count: number) {
    const delta = (midnight(date) - midnight(run.start.date)) / day;
    const move = (point: LocalTime) => ({ ...point, date: shift(point.date, delta), offset: undefined });
    setDays(count);
    update({
      start: date === run.start.date ? run.start : { ...run.start, date, offset: undefined },
      end: { ...run.end, date: endDate(date, count), offset: undefined },
      sessions: delta && Number.isFinite(delta)
        ? run.sessions.map(s => ({ ...s, start: move(s.start), end: move(s.end) })) : run.sessions,
    });
  }

  async function preview() {
    setBusy(true);
    onBusy(true);
    setError("");
    try {
      const keys = [...new Set(periods.flatMap(p => [keyOf(p.start), keyOf(p.end)]))];
      const choices: Record<string, string[]> = {};
      const points = keys.map(key => Object.fromEntries(new URLSearchParams(key)));
      const { offsets } = await request("schedule/offsets", { points });
      keys.forEach((key, i) => { choices[key] = offsets[i]; });
      setOptions(choices);
      let valid = true;
      function resolve(point: LocalTime) {
        const offsets = choices[keyOf(point)];
        const offset = point.offset ?? (offsets.length === 1 ? offsets[0] : undefined);
        if (!offset || !offsets.includes(offset)) valid = false;
        return { ...point, offset };
      }
      function resolved<T extends Period>(p: T) {
        return { ...p, start: resolve(p.start), end: resolve(p.end) };
      }
      const next = { ...resolved(run), sessions: run.sessions.map(resolved) };
      if (valid) {
        if(changePath&&original&&original.mode===next.mode){
          const change={action:"move",schedule:{...next,expectedRevision:original.revision}};
          setCommitment(await request(changePath+"/change-preview",{change}));
        }
        setReview(next);
      }
      else setError(t("hosting.checkOffset", "Check the highlighted times and review again."));
    } catch {
      setError(t("hosting.checkZone", "Couldn’t verify these dates. Check the times and time zones and try again."));
    } finally {
      setBusy(false);
      onBusy(false);
    }
  }

  async function save() {
    if (!review) return;
    const key = retry ?? crypto.randomUUID();
    setBusy(true);
    onBusy(true);
    setError("");
    try {
      if(changePath&&original&&commitment) {
        const change={action:"move",schedule:{...review,expectedRevision:original.revision}};
        await request(changePath+"/change",{change,token:commitment.token},undefined,"POST",key);
      }
      else if (original) await request("runs/" + original.runId, { ...review, expectedRevision: original.revision }, undefined, "PATCH", key);
      else await request(path, review, undefined, "POST", key);
      finish(true);
    } catch (failure) {
      const status = (failure as { status?: number }).status;
      if (!status || status >= 500 || status === 408) {
        setRetry(key);
        setError(t("hosting.retryDates", "Couldn’t confirm the save. Press Save dates again to check the same submission."));
      } else {
        setRetry(undefined);
        setReview(undefined);
        setError(status === 409 ? t("hosting.dateConflict", "This schedule changed. Reopen Dates to review the latest version.")
          : t("hosting.dateInvalid", "Couldn’t save. Check your access, date range, outline days, locations and session times."));
      }
    } finally {
      setBusy(false);
      onBusy(false);
    }
  }

  function period(p: Period, change: (values: Partial<Period>) => void, session: boolean) {
    function point(part: "start" | "end") {
      const value = p[part];
      const choices = options[keyOf(value)];
      const start = part === "start";
      const edit = (values: Partial<LocalTime>) => change({ [part]: { ...value, offset: undefined, ...values } });
      return <div className="space-y-2">
        {start || session ? <label className="block">{start ? t("hosting.startDate", "Start date") : t("hosting.endDate", "End date")}
          <input className={field} type="date" value={value.date}
            onChange={e => session ? edit({ date: e.target.value }) : calendar(e.target.value, days)} />
        </label> : <p>{t("hosting.endDate", "End date")} · {value.date || "—"}</p>}
        <label className="block">{start ? t("hosting.startTime", "Start time") : t("hosting.endTime", "End time")}
          <input className={field} type="time" value={value.time} onChange={e => edit({ time: e.target.value })} />
        </label>
        {choices?.length === 0 ? <p role="alert">{t("hosting.gap", "This time doesn’t exist in this zone. Choose another time.")}</p> :
          choices && (choices.length > 1 || (value.offset && !choices.includes(value.offset))) &&
          <label className="block">{start ? t("hosting.startOffset", "Start offset") : t("hosting.endOffset", "End offset")}
            <select className={field} value={value.offset ?? ""} onChange={e => edit({ offset: e.target.value || undefined })}>
              <option value="">{t("hosting.chooseOffset", "Choose a UTC offset")}</option>
              {choices.map(offset => <option key={offset} value={offset}>UTC{offset}</option>)}
            </select>
          </label>}
      </div>;
    }
    return <>
      <div className="grid gap-3 sm:grid-cols-2">{point("start")}{point("end")}</div>
      <label className="block">{t("hosting.zone", "Time zone")}
        <input className={field} list={list} placeholder="Asia/Makassar" value={p.start.zone} onChange={e => {
          const zone = e.target.value;
          change({ start: { ...p.start, zone, offset: undefined }, end: { ...p.end, zone, offset: undefined } });
        }} />
      </label>
      {p.start.zone !== p.end.zone && <p>{t("hosting.endZone", "End time zone")} · {p.end.zone}</p>}
      {!!locations.length && <label className="block">{session ? t("hosting.sessionLocation", "Session location") : t("hosting.dateLocation", "Location for this date")}
        <select className={field} value={p.venueId ?? ""} onChange={e => change({ venueId: e.target.value || null })}>
          <option value="">{t("hosting.noOverride", "No change")}</option>
          {locations.map(place => <option key={place.id} value={place.id}>{place.name}</option>)}
        </select>
      </label>}
      <fieldset className="space-y-2 rounded-lg border border-current/20 p-3">
        <legend>{t("hosting.private", "Private · Host and confirmed participants only")}</legend>
        {(["meeting", "pickup", "joining"] as const).map(key => <label key={key} className="block">
          {{ meeting: t("hosting.meeting", "Meeting instructions"), pickup: t("hosting.pickup", "Pickup instructions"),
            joining: t("hosting.joining", "Joining instructions") }[key]}
          <textarea className={field} rows={2} autoComplete="off" spellCheck={false} maxLength={2000} value={p.logistics?.[key] ?? ""}
            onChange={e => {
              const logistics = { ...p.logistics, [key]: e.target.value || null };
              change({ logistics: Object.values(logistics).some(Boolean) ? logistics : null });
            }} />
        </label>)}
      </fieldset>
    </>;
  }

  function summary(p: Period, old?: Period) {
    return <div className="break-words">
      {old && <p>{t("hosting.previous", "Previous")} · {stamp(old.start)} – {stamp(old.end)}</p>}
      <p className="font-medium">{stamp(p.start)} – {stamp(p.end)}</p>
      <ViewerRange period={p} />
      {p.venueId && <p>{locations.find(place => place.id === p.venueId)?.name}</p>}
    </div>;
  }

  return <div className="space-y-3">
    {review ? <>
      <h3 className="font-semibold">{t("hosting.review", "Review dates")}</h3>
      {summary(review, original)}
      {commitment&&(commitment.confirmed>0||commitment.requested>0||commitment.pendingInvitations>0)&&
        <p>{t("hosting.changeImpact","Confirmed {{confirmed}} · Requests {{requested}} · Invitations {{pendingInvitations}}",commitment)}</p>}
      {!!commitment?.conflicts.length&&<p role="alert">{t("hosting.changeBlocked","These dates cannot be updated.")}</p>}
      {review.sessions.map(s => <div key={s.id}><h4>{s.title}</h4>{summary(s, original?.sessions.find(prev => prev.id === s.id))}</div>)}
    </> : <fieldset className="space-y-3" disabled={busy}>
      <datalist id={list}>{zones.map(zone => <option key={zone} value={zone} />)}</datalist>
      <label className="block">{t("hosting.range", "Date range")}
        <select className={field} value={multi ? "multi" : "single"} onChange={e => {
          const next = e.target.value === "multi";
          setMulti(next);
          calendar(run.start.date, next ? 2 : 1);
        }}>
          <option value="single">{t("hosting.single", "Single day")}</option>
          <option value="multi">{t("hosting.multiple", "Multiple days")}</option>
        </select>
      </label>
      {multi && <label className="block">{t("hosting.days", "Number of days")}
        <input className={field} type="number" min={2} max={10000} value={days || ""}
          onChange={e => calendar(run.start.date, Number(e.target.value))} />
      </label>}
      {!!run.sessions.length && <p>{t("hosting.shift", "Changing the start date moves the sessions by the same number of days. Review before saving.")}</p>}
      {period(run, update, false)}
      <label className="block">{t("hosting.attendance", "Attendance")}
        <select className={field} value={run.mode} onChange={e => update({ mode: e.target.value as RunInput["mode"] })}>
          <option value="cohort">{t("hosting.cohort", "One enrollment for the whole course")}</option>
          <option value="drop_in">{t("hosting.dropIn", "Drop-ins · Join each session separately")}</option>
        </select>
      </label>
      <label className="block">{t("hosting.recurrence", "Repeat description (doesn’t create sessions)")}
        <input className={field} maxLength={500} value={run.recurrence ?? ""} onChange={e => update({ recurrence: e.target.value || null })} />
      </label>
      {run.sessions.map((s, i) => {
        const change = (values: Partial<typeof s>) => update({ sessions: run.sessions.map(row => row.id === s.id ? { ...s, ...values } : row) });
        return <fieldset key={s.id} className="space-y-3 rounded-xl border border-current/20 p-3">
          <legend>{t("hosting.session", "Session {{number}}", { number: i + 1 })}</legend>
          <label className="block">{t("hosting.sessionTitle", "Session title")}
            <input className={field} maxLength={200} value={s.title} onChange={e => change({ title: e.target.value })} />
          </label>
          {period(s, change, true)}
          {!original?.sessions.some(row => row.id === s.id) && <button className={button}
            onClick={() => update({ sessions: run.sessions.filter(row => row.id !== s.id) })}>{t("hosting.removeSession", "Remove session")}</button>}
        </fieldset>;
      })}
      <button className={button} disabled={!run.start.date || !run.start.zone || run.sessions.length >= 100}
        onClick={() => {
          const point = { ...empty, date: run.start.date, zone: run.start.zone };
          update({ sessions: [...run.sessions, { id: crypto.randomUUID(), title: "", start: point, end: point }] });
        }}>{t("hosting.addSession", "Add session")}</button>
    </fieldset>}
    {error && <p role="alert">{error}</p>}
    <div className="flex flex-wrap gap-2">
      {review ? <>
        <button className={button} disabled={busy||!!commitment?.conflicts.length} onClick={save}>{t("hosting.saveDates", "Save dates")}</button>
        <button className={button} disabled={busy || !!retry} onClick={() => setReview(undefined)}>{t("hosting.changeDates", "Change dates")}</button>
      </> : <button className={button} disabled={busy || !complete || (multi && days < 2)} onClick={preview}>{t("hosting.review", "Review dates")}</button>}
      <button className={button} disabled={busy} onClick={() => finish(false)}>{t("hosting.cancelDates", "Cancel")}</button>
    </div>
  </div>;
}
