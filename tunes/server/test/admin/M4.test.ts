import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { attested } from "../../admin/metrics/operations";
import { reportingPlan } from "../../admin/metrics/worker";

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
});
