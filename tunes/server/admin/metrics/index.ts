import type { AnalyticsReport, GeoReport, GrowthSeriesReport, OperationsReport, Period, ReportFilter, TodayReport } from "../../../shared/admin/metrics";
import { adminAuthority, type AdminContext } from "../context";
import { withAdminTx } from "../db";
import { AdminError, type AdminEndpoint } from "../endpoints";
import { externalProbes, jobState } from "./operations";
import { trafficReport } from "./traffic";
import { periodFor, reportFilter, retentionFor } from "./period";

type Reports = {today:TodayReport; operations:OperationsReport; geo:GeoReport; analytics:AnalyticsReport};
async function read<K extends keyof Reports>(ctx:AdminContext, name:K, period:Period, filter:ReportFilter = {}) {
  return withAdminTx(ctx, async tx => {
    const result = await tx.query<{report:Reports[K]}>(
      "SELECT ops.admin_report($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) AS report",
      [...adminAuthority(ctx).parameters, name, period.start, period.end,
        filter.layer ?? null, filter.accountType ?? filter.category ?? null, filter.source ?? null]);
    const report = result.rows[0]?.report;
    if (!report || report.version !== 1) throw new Error("Report unavailable");
    return report;
  });
}

export function today(ctx:AdminContext):Promise<TodayReport> {
  return read(ctx,"today",periodFor({},ctx.now));
}

export async function operations(ctx:AdminContext):Promise<OperationsReport> {
  const data = await read(ctx,"operations",periodFor({},ctx.now));
  const asOf = new Date(data.asOf);
  return {...data,environment:ctx.environment,...await externalProbes(asOf,ctx.environment),
    jobs:data.jobs.map(job => ({...job,health:jobState(job,asOf)}))};
}

function trafficPeriod(data:AnalyticsReport["previous"], start:string,end:string,now:Date) {
  const coverage = retentionFor(start,end,now);
  if (coverage === "outside") {
    return {...data,views:null,qr:null,clicks:null,interactions:null,daily:[],creators:[],listsRanked:[],sources:[]};
  }
  if (data.views === null || coverage === "partial") return data;
  const rows = new Map(data.daily.map(row => [row.day,row]));
  const daily = [];
  for (let day = Date.parse(start); day < Date.parse(end); day += 86_400_000) {
    const date = new Date(day).toISOString().slice(0,10);
    daily.push(rows.get(date) ?? {day:date,views:0,qr:0,clicks:0,interactions:0});
  }
  return {...data,daily};
}

export async function analytics(ctx:AdminContext, input:unknown):Promise<AnalyticsReport> {
  const filter = reportFilter(input,false);
  const period = periodFor(filter,ctx.now);
  const report = await read(ctx,"analytics",period,filter);
  const retention = retentionFor(period.start,period.end,ctx.now);
  return {...report,period,filter,retention,
    current:{...report.current,...trafficPeriod(report.current,period.start,period.end,ctx.now)},
    previous:trafficPeriod(report.previous,period.priorStart,period.priorEnd,ctx.now)};
}


export async function growthSeries(ctx:AdminContext, input:unknown):Promise<GrowthSeriesReport> {
  const filter=reportFilter(input,false);
  if (filter.range==="today" || filter.category || filter.source) throw new AdminError(400,"invalid_report_filter");
  const period=periodFor(filter,ctx.now);
  return withAdminTx(ctx, async tx => {
    const {rows:[row]}=await tx.query<{report:GrowthSeriesReport}>(
      "SELECT ops.admin_growth_series($1,$2,$3,$4,$5,$6,$7,$8::date,$9::date) AS report",
      [...adminAuthority(ctx).parameters,period.start.slice(0,10),period.end.slice(0,10)]);
    if (row?.report?.definitionVersion!==2) throw new Error("Report unavailable");
    return row.report;
  });
}

export async function geography(ctx:AdminContext, input:unknown):Promise<GeoReport> {
  const filter = reportFilter(input,true);
  const period = periodFor(filter,ctx.now);
  const data = await read(ctx,"geo",period,filter);
  const snapshot = filter.layer === "profiles" || filter.layer === "places";
  const retention = snapshot ? "within" : retentionFor(period.start,period.end,ctx.now);
  return {...data,filter,period:snapshot ? null : period,retention,
    ...(retention === "outside" ? {total:null, known:null, comparable:undefined, rows:[],sources:[]} : {})};
}

function requireNoFilters(input:unknown) {
  if (input !== undefined && (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).length)) {
    throw new AdminError(400,"invalid_report_filter");
  }
}

const reportRoutes: Omit<AdminEndpoint, "workload">[] = [
  {method:"GET",path:"/today",handler:(ctx,input) => { requireNoFilters(input); return today(ctx); }},
  {method:"GET",path:"/operations",handler:(ctx,input) => { requireNoFilters(input); return operations(ctx); }},
  {method:"GET",path:"/analytics",handler:(ctx,input) => analytics(ctx,input ?? {})},
  {method:"GET",path:"/analytics/geo",handler:(ctx,input) => geography(ctx,input ?? {})},
  {method:"POST",path:"/analytics",handler:(ctx,input) => analytics(ctx,input)},
  {method:"POST",path:"/analytics/geo",handler:(ctx,input) => geography(ctx,input)},
  {method:"POST",path:"/analytics/traffic",handler:(ctx,input) => trafficReport(ctx,input)},
  {method:"POST",path:"/analytics/accounts/:id",handler:(ctx,input,params) => trafficReport(ctx,input,params.id)},
  {method:"POST",path:"/analytics/growth-series",handler:(ctx,input) => growthSeries(ctx,input)},
];

export const metricEndpoints: AdminEndpoint[] = reportRoutes.map(route => ({ ...route, workload: "aggregate" }));
