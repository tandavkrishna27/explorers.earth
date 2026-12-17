import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { attested } from "../../admin/metrics/operations";
import { captureReporting, reportingPlan } from "../../admin/metrics/worker";

const sha = "a".repeat(40);
const db = "postgres://ops_retention_login:example@postgres:5432/explorers";
const config = {environment:"production",database:db,approval:sha};
const env = {EXPLORERS_API_COMMIT:sha};
describe("M4 isolated worker admission", () => {
  it("disallows missing approval, stale release, URL options and web credentials", () => {
    for (const malformed of [{approval:undefined},{approval:"b".repeat(40)},{database:db+"?application_name=web"},
      {database:db.replace("ops_retention","ops_reader")},{database:db.replace("postgres:5432","remote:5432")},
      {retentionApproval:"b".repeat(40)}]) {
      expect(() => reportingPlan({...config,...malformed},env)).toThrow();
    }
    expect(() => reportingPlan(config,{})).toThrow();
    expect(() => reportingPlan({...config,environment:"test"},{...env,NODE_ENV:"production"})).toThrow();
    expect(() => reportingPlan(config,{...env,EXPLORERS_MAINTENANCE_PAUSED:"unexpected"})).toThrow();
    expect(reportingPlan(config,{...env,EXPLORERS_MAINTENANCE_PAUSED:"RESTORE_IN_PROGRESS"})).toBeNull();
  });
  it("keeps both builds and the read-only observation mount separate from the public app", () => {
    const { scripts } = JSON.parse(readFileSync("package.json","utf8"));
    for (const name of ["build","build:api"]) expect(scripts[name]).toContain("server/admin/metrics/worker.ts");
    expect(readFileSync("../deploy/production.compose.yml","utf8")).not.toMatch(/metrics-worker|reporting\.json|observations/);
    const [web,worker] = readFileSync("../deploy/admin.compose.yml","utf8").split("  metrics-worker:");
    expect(web).toContain("target: /run/explorers\n        read_only: true");
    expect(web).not.toContain("reporting.json");
    expect(worker).toContain('profiles: ["reporting"]');
    expect(worker).toContain('["node","dist/server/admin/metrics/worker.js","--once"]');
    expect(worker).not.toMatch(/ADMIN_CONFIG|admin\.json|egress|ports:/);
  });
  it("refuses untrusted observer ownership, writable paths and multiply linked files", () => {
    const dir = {uid:0,mode:0o755};
    const file = {uid:0,mode:0o644,nlink:1};
    expect(attested(dir,file)).toBe(true);
    expect(attested({...dir,uid:1000},file)).toBe(false);
    expect(attested({...dir,mode:0o775},file)).toBe(false);
    expect(attested(dir,{...file,nlink:2})).toBe(false);
    expect(attested(dir,{...file,uid:1000})).toBe(false);
    expect(attested(dir,{...file,mode:0o666})).toBe(false);
  });
  it("separates snapshot permission from explicit expiry approval", () => {
    expect(reportingPlan(config,env)).toMatchObject({retention:false});
    expect(reportingPlan({...config,retentionApproval:sha},env)).toMatchObject({retention:true});
  });
  it("retries the previous 14 closed UTC days independently of an individual day or inventory failure", async () => {
    const query=vi.fn(async (sql:string,args?:unknown[])=>{
      if (sql.includes("capture_metrics") || args?.[0]==="2026-12-30") throw new Error("fixture failure");
    });
    const pool={query} as unknown as Parameters<typeof captureReporting>[0];
    await expect(captureReporting(pool,{environment:"test",retention:true},new Date("2027-01-02T00:40:00Z")))
      .rejects.toMatchObject({errors:[expect.any(Error),expect.any(Error)]});
    const attempted=query.mock.calls.filter(([sql])=>sql.includes("capture_growth"));
    expect(attempted).toHaveLength(14);
    expect(attempted[0][1]).toEqual(["2027-01-01"]);
    expect(attempted[13][1]).toEqual(["2026-12-19"]);
    expect(query.mock.calls.some(([sql])=>sql.includes("expire_"))).toBe(false);
  });

  it("keeps an approved inventory and retention run when a subsequent daily capture fails", async () => {
    const query=vi.fn(async (sql:string,args?:unknown[])=>{
      if (sql.includes("capture_growth") && args?.[0]==="2027-01-01") throw new Error("fixture failure");
    });
    const pool={query} as unknown as Parameters<typeof captureReporting>[0];
    await expect(captureReporting(pool,{environment:"test",retention:true},new Date("2027-01-02T00:40:00Z"))).rejects.toThrow();
    expect(query.mock.calls.slice(0,6).map(([sql])=>sql)).toEqual([
      "SELECT ops.capture_metrics($1)",
      "SELECT ops.expire_admin_attempts()",
      "SELECT ops.expire_metrics()",
      "SELECT ops.expire_content_revisions($1)",
      "SELECT ops.expire_support_chat($1)",
      "SELECT ops.expire_support_account_notes($1)"
    ]);
    expect(query.mock.calls).toHaveLength(20);
  });

});
