import { constants, type Stats } from "node:fs";
import { open, lstat } from "node:fs/promises";
import { probes, type HealthState, type JobRun, type Probe } from "../../../shared/admin/metrics";

export function jobState(run: JobRun | undefined, now: Date): HealthState {
  if (!run) return "Unknown";
  const start = Date.parse(run.startedAt);
  const last = Date.parse(run.finishedAt ?? run.startedAt);
  if (!(start <= last && last <= now.valueOf())) return "Unknown";
  if (run.state === "paused") return "Paused";
  if (run.state === "failed") return "Critical";
  const cadence = run.key === "reporting" ? 86_400_000 : 0;
  if (now.valueOf() - last > cadence + 300_000 || run.state === "partial" || run.failed || run.skipped) return "Warning";
  if (run.state === "running" || !run.finishedAt) return "Unknown";
  return "Healthy";
}

export function readProbe(value: unknown, now: Date, includeStale = false): Probe | null {
  if (!value || typeof value !== "object") return null;
  const {version,name,at,ok,durationMs} = value as Record<string,unknown>;
  const key = probes.find(item => item === name);
  if (version !== 1 || !key || typeof at !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(at)
    || typeof ok !== "boolean" || typeof durationMs !== "number" || !Number.isFinite(durationMs) || durationMs < 0) return null;
  const age = now.valueOf() - Date.parse(at);
  if (!(age >= 0 && (includeStale || age <= 300_000)) || new Date(at).toISOString().slice(0,19) !== at.slice(0,19)) return null;
  return {name:key, at, state:age > 300_000 ? "Unknown" : ok ? "Healthy" : "Critical", durationMs};
}

type Owner = Pick<Stats,"uid"|"mode">;
export function attested(directory:Owner, file:Owner & Pick<Stats,"nlink">) {
  return directory.uid === 0 && file.uid === 0 && file.nlink === 1
    && (directory.mode & 0o022) === 0 && (file.mode & 0o022) === 0;
}

// Fixed operator-owned read-only mount. A missing probe never becomes a pass.
// Bound the read even if another process replaces the snapshot during polling.
export async function externalProbes(now: Date, environment: string): Promise<{probes:Probe[]; probeSource:"available"|"missing"|"unavailable"}> {
  const unavailable = {probes:[], probeSource:"unavailable" as const};
  try {
    const directory = await lstat("/run/explorers");
    if (!directory.isDirectory()) return unavailable;
    const file = await open("/run/explorers/observations.json", constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const buffer = Buffer.alloc(32_769);
      const stat = await file.stat();
      if (!stat.isFile() || !attested(directory,stat) || stat.size >= buffer.length) return unavailable;
      const {bytesRead} = await file.read(buffer);
      if (bytesRead !== stat.size) return unavailable;
      const report = JSON.parse(buffer.toString("utf8",0,bytesRead));
      if (report.environment !== environment || !Array.isArray(report.probes)) return unavailable;
      const rows = new Map<string,Probe>();
      for (const entry of report.probes) {
        const probe = readProbe(entry,now,true);
        if (probe && (!rows.has(probe.name) || Date.parse(rows.get(probe.name)!.at) < Date.parse(probe.at))) {
          rows.set(probe.name,probe);
        }
      }
      return {probes:Array.from(rows.values()), probeSource:"available"};
    } finally { await file.close(); }
  } catch (error) {
    return (error as NodeJS.ErrnoException)?.code === "ENOENT"
      ? {probes:[], probeSource:"missing"} : unavailable;
  }
}
