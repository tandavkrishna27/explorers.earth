import { accountTypes, categories, layers, ranges, sources, type Period, type ReportFilter } from "../../../shared/admin/metrics";
import { AdminError } from "../endpoints";

const day = 86_400_000;
function invalid(): never { throw new AdminError(400, "invalid_report_filter"); }
function utcDate(value: unknown): number {
  if (typeof value !== "string" || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) invalid();
  const date = new Date(value + "T00:00:00Z");
  if (!Number.isFinite(date.valueOf()) || date.toISOString().slice(0,10) !== value) invalid();
  return date.valueOf();
}

export function periodFor(input: ReportFilter, now: Date): Period {
  const midnight = utcDate(now.toISOString().slice(0,10));
  const range = input.range ?? "7";
  if (!ranges.includes(range)) invalid();
  const today = range === "today";
  const start = range === "custom" ? utcDate(input.from) : today ? midnight : midnight - Number(range) * day;
  const end = range === "custom" ? utcDate(input.through) + day : today ? now.valueOf() : midnight;
  if (!today && (start >= end || end > midnight || end-start > 90 * day)) invalid();
  const shift = today ? day : end-start;
  const iso = (n:number) => new Date(n).toISOString();
  return {start:iso(start), end:iso(end), priorStart:iso(start-shift), priorEnd:iso(end-shift)};
}

export function reportFilter(input: unknown, geo: boolean): ReportFilter {
  if (typeof input !== "object" || !input || Array.isArray(input)) invalid();
  const allowed = geo ? ["layer","accountType","category","source","range","from","through"]
    : ["category","source","range","from","through"];
  for (const [key,value] of Object.entries(input)) {
    if (!allowed.includes(key) || typeof value !== "string") invalid();
  }
  const f = {...input} as ReportFilter;
  if (f.layer !== undefined && !layers.includes(f.layer) || f.range !== undefined && !ranges.includes(f.range)
    || f.source !== undefined && !sources.includes(f.source) || f.category !== undefined && !categories.includes(f.category)
    || f.accountType !== undefined && !accountTypes.includes(f.accountType)) invalid();
  if (geo) f.layer ??= "views";
  if (f.layer === "profiles") return f.accountType ? {layer:"profiles",accountType:f.accountType} : {layer:"profiles"};
  if (f.layer === "places") return {layer:"places"};
  if (f.accountType || (f.range !== "custom" && (f.from !== undefined || f.through !== undefined))) invalid();
  if (f.layer === "qr") delete f.source;
  return f;
}

export function retentionFor(start:string, end:string, now:Date) {
  const cutoff = now.valueOf() - 366 * day;
  return Date.parse(end) <= cutoff ? "outside" : Date.parse(start) < cutoff ? "partial" : "within";
}
