import { z } from "zod";
import { categories, trafficModes, trafficTargets, type TrafficReport } from "../../../shared/admin/metrics";
import { adminAuthority, type AdminContext } from "../context";
import { withAdminTx } from "../db";
import { AdminError } from "../endpoints";
import { periodFor, reportFilter, retentionFor } from "./period";

export async function trafficReport(ctx: AdminContext, input: unknown, account?: string): Promise<TrafficReport> {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new AdminError(400, "invalid_report_filter");
  const { mode = "traffic", target, ...rest } = input as Record<string, unknown>;
  if (!trafficModes.some(value => value === mode) ||
      (target !== undefined && !trafficTargets.some(value => value === target))) {
    throw new AdminError(400, "invalid_report_filter");
  }
  const filter = reportFilter(rest, false);
  if (filter.category && !categories.includes(filter.category) ||
      filter.source && (mode === "qr" || mode === "geo_qr")) throw new AdminError(400, "invalid_report_filter");
  const selectedAccount = account === undefined ? null : z.uuid().safeParse(account);
  if (selectedAccount?.success === false) throw new AdminError(400, "invalid_traffic_account");
  const period = periodFor(filter, ctx.now);
  const retention = retentionFor(period.start, period.end, ctx.now);
  const report = await withAdminTx(ctx, async tx => {
    const {rows:[row]} = await tx.query<{report:TrafficReport}>(
      "SELECT ops.admin_traffic_report($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) AS report",
      [...adminAuthority(ctx).parameters, period.start, period.end, mode, target ?? null,
        filter.category ?? null, filter.source ?? null, selectedAccount?.data ?? null]);
    if (row?.report?.version !== 1) throw new Error("Report unavailable");
    return row.report;
  });
  return { ...report, period, retention, account: selectedAccount?.data ?? null,
    filter: {...filter, mode:mode as TrafficReport["filter"]["mode"], target:target as TrafficReport["filter"]["target"]} };
}
