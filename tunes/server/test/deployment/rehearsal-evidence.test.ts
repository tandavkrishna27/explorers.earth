import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const script = readFileSync(resolve(import.meta.dirname,"../../../../deploy/rehearsal/rehearse.sh"),"utf8").replaceAll("\r\n","\n");

// Load only the two pure checks, without invoking a host, any container or a release stage.
function check(call: string) {
  const helpers = ["require_journal","require_refusal"].map(name => {
    const start = script.indexOf("\n"+name+"() {");
    if (start < 0) throw new Error("Missing rehearsal assertion "+name);
    return script.slice(start,script.indexOf("\n}",start)+2);
  });
  const result = spawnSync("bash", ["-c",["set -euo pipefail",...helpers, call].join("\n")],{encoding:"utf8"});
  if (result.error) throw result.error;
  return result.status;
}

describe("Q1 forward rehearsal evidence", () => {
  it("requires exactly one new migration and the intended head",()=>{
    expect(check('journal(){ echo "79 migrations, head 0079_probe"; }; require_journal 79 0079_probe')).toBe(0);
    expect(check('journal(){ echo "80 migrations, head 0079_probe"; }; require_journal 79 0079_probe')).toBe(1);
    expect(check('journal(){ echo "79 migrations, head 0078_old"; }; require_journal 79 0079_probe')).toBe(1);
  });
  it("does not count success or an unrelated error as rollback protection",()=>{
    expect(check('run(){ echo "gate failed: unknown future migration in journal" >&2; return 1; }; require_refusal "unknown future migration in journal" run')).toBe(0);
    expect(check('run(){ echo "refusing an older image"; }; require_refusal "refusing an older image" run')).toBe(1);
    expect(check('run(){ echo "connection unavailable" >&2; return 1; }; require_refusal "refusing an older image" run')).toBe(1);
  });
  it("checks both refusal paths and verifies the retained journal after each",()=>{
    expect(script).not.toContain("0058_rehearsal_forward_probe");
    expect(script).toContain('forward-probe.mjs" prepare');
    expect(script).toContain('forward-probe.mjs" verify');
    expect(script.match(/require_journal "\$after" "\$next"/g)).toHaveLength(3);
    expect(script).toContain("refusing an older image");
    const forward = script.slice(script.indexOf("stage_forward() {"));
    expect(forward).toContain("{{.Config.Image}}");
    expect(forward).toContain("com.docker.compose.project=explorers-canonical");
    expect(forward).toContain('$IMAGE_NAME@$(digest_of "$COMMIT_V3")');
    expect(script).toContain("unknown future migration in journal");
    expect(script).toContain('EXPLORERS_ADMIN_ROUTE=unreserved EXPLORERS_ADMIN_APPROVAL_SHA=""');
  });
});
