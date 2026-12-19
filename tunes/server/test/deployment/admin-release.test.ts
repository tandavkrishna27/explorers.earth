import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, mkdtempSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const root = resolve(import.meta.dirname,"..","..","..","..");
const script = resolve(root,"deploy/host/admin-runtime.sh").replaceAll("\\","/");
let base:string;
beforeEach(() => { base = mkdtempSync(join(tmpdir(),"admin-release-")); });
afterEach(() => rmSync(base,{recursive:true,force:true}));

function check(body:string) {
  return spawnSync("bash",["-c",`set -Eeuo pipefail
    source "${script}"
    OPT="${base.replaceAll("\\","/")}"
    staging="$OPT"
    fail() { echo "$*" >&2; exit 1; }
    COMMIT=aaaa
    ADMIN_APPROVAL=aaaa
    ADMIN_ROUTE=unreserved
    ${body}
  `],{encoding:"utf8"});
}


const adminConfigInput = {
  NODE_ENV: "production",
  SUPER_ADMIN_GOOGLE_CLIENT_ID: "synthetic-admin-client",
  SUPER_ADMIN_GOOGLE_CLIENT_SECRET: "synthetic-admin-secret",
  GOOGLE_CLIENT_ID: "synthetic-public-client",
  SUPER_ADMIN_RUNTIME_CONFIG: JSON.stringify({
    reader: "postgresql://ops_reader_login:synthetic-read@postgres:5432/fixture",
    command: "postgresql://ops_command_login:synthetic-command@postgres:5432/fixture",
    keys: {
      environment: "production", pinVersion: 1, encryptionVersion: 1,
      pins: { "1": "ab".repeat(32) }, encryption: { "1": "cd".repeat(32) },
    },
    capabilities: ["records", "audit"],
  }),
};

function renderAdminConfig(values: Record<string, string> = {}) {
  return spawnSync(process.execPath, ["--import", "tsx", "scripts/render-super-admin-config.ts"], {
    cwd: join(root, "tunes"),
    env: { ...process.env, ...adminConfigInput, ...values },
    encoding: "utf8",
  });
}

describe("F6 independent private rollout",() => {

  it("renders the dedicated Google client with the operator runtime configuration", () => {
    const rendered = renderAdminConfig();
    expect(rendered.status).toBe(0);
    expect(rendered.stderr).toBe("");
    expect(JSON.parse(rendered.stdout)).toMatchObject({
      origin: "https://explorers.earth",
      clientId: "synthetic-admin-client",
      creatorClientId: "synthetic-public-client",
      capabilities: ["records", "audit"],
    });
    expect(adminConfigInput.SUPER_ADMIN_RUNTIME_CONFIG).not.toContain("synthetic-admin-secret");
  });

  it("rejects missing configuration, shared clients and OAuth fields in the private bundle without printing secrets", () => {
    for (const values of [
      { SUPER_ADMIN_RUNTIME_CONFIG: "" },
      { SUPER_ADMIN_GOOGLE_CLIENT_SECRET: "" },
      { SUPER_ADMIN_GOOGLE_CLIENT_ID: "synthetic-public-client" },
      { SUPER_ADMIN_RUNTIME_CONFIG: JSON.stringify({ clientSecret: "untrusted-synthetic-value" }) },
    ]) {
      const rendered = renderAdminConfig(values);
      expect(rendered.status).toBe(1);
      expect(rendered.stdout).toBe("");
      expect(rendered.stderr.trim()).toBe("Super Admin configuration is missing or invalid. Check its protected environment entries.");
    }
  });

  it("rejects private config installation outside an approved inactive reservation", () => {
    expect(check("admin_prepare_config").stderr).toContain("requires approved reservation");
    expect(check("ADMIN_ROUTE=reserved; ADMIN_APPROVAL=bbbb; admin_prepare_config").stderr).toContain("requires approved reservation");
    expect(check('ADMIN_ROUTE=reserved; touch "$OPT/admin-enabled"; admin_prepare_config').stderr).toContain("requires approved reservation");
    expect(existsSync(join(base, "secrets"))).toBe(false);
  });

  it("includes the approved Poppins license with the fonts and rejects substitutions or other text",()=>{
    const assets=join(base,"assets");
    mkdirSync(assets);
    writeFileSync(join(base,"index.html"),'<div id="admin"></div><script src="/super-admin/assets/index-abcdefgh.js"></script>');
    writeFileSync(join(assets,"index-abcdefgh.js"),"export {};");
    writeFileSync(join(assets,"Poppins-500-abcdefgh.woff2"),"fixture");
    const validate=()=>spawnSync(process.execPath,[resolve(root,"deploy/host/admin-release.mjs"),"check",base]).status;
    const license=readFileSync(join(root,"explorers-earth/src/admin/fonts/OFL.txt"));
    const path=join(assets,"Poppins-OFL.txt");
    expect(validate()).not.toBe(0);
    writeFileSync(path,license);
    expect(validate()).toBe(0);
    writeFileSync(path,"not the license");
    expect(validate()).not.toBe(0);
    writeFileSync(path,license);
    writeFileSync(join(assets,"other.txt"),license);
    expect(validate()).not.toBe(0);
  });
  it("accepts a public site without private settings and rejects fallback after reservation",() => {
    writeFileSync(join(base,"explorers.conf"),"location / { }\n");
    expect(check("admin_check_route; admin_transition").status).toBe(0);
    writeFileSync(join(base,"admin-reserved"),"");
    expect(check("admin_check_route").status).not.toBe(0);
  });
  it("requires a matching approval and no private upstream for reservation",() => {
    const locations = 'location = /super-admin {\nlocation ^~ /api/explorers/v1/admin/ {\n';
    writeFileSync(join(base,"explorers.conf"),locations);
    expect(check("ADMIN_ROUTE=reserved; admin_check_route").status).toBe(0);
    expect(check("ADMIN_ROUTE=reserved; ADMIN_APPROVAL=bbbb; admin_check_route").status).not.toBe(0);
    writeFileSync(join(base,"explorers.conf"),locations+"proxy_pass http://127.0.0.1:5001;\n");
    expect(check("ADMIN_ROUTE=reserved; admin_check_route").status).not.toBe(0);
    expect(check("ADMIN_ROUTE=enabled; admin_check_route").status).not.toBe(0);
  });
  it("reserves only when the live account and hold inventory is clear", () => {
    const fixture = `
      ADMIN_ROUTE=reserved
      docker() {
        case "$1" in
          ps) printf '%s\\n' "$containers" ;;
          exec) cat > "$OPT/reservation.sql"; printf '%s\\n' "$queryOutput"; return "$queryStatus" ;;
          *) return 2 ;;
        esac
      }
      containers=0123456789ab; queryOutput=t; queryStatus=0
    `;
    const result = check(fixture + "admin_check_first_reservation");
    expect(result.status, result.stderr).toBe(0);
    const sql = readFileSync(join(base, "reservation.sql"), "utf8");
    expect(sql).toContain("REPEATABLE READ READ ONLY");
    expect(sql).toContain("SET LOCAL row_security = off");
    expect(sql).toContain("public.creator_accounts WHERE handle_key = 'super-admin'");
    expect(sql).toContain("held_until > now()");
    expect(sql).toContain("ROLLBACK;");
    for (const setup of ["queryOutput=f", "queryOutput=", "queryStatus=1", "containers=", "containers=$'0123456789ab\\n0123456789ac'"]) {
      expect(check(fixture + setup + "; admin_check_first_reservation").status).not.toBe(0);
    }
    expect(check(fixture + 'touch "$OPT/admin-reserved"; queryStatus=1; admin_check_first_reservation').status).toBe(0);
  });
  it("stops the listener and blocks re-enablement until revocation is verified",() => {
    writeFileSync(join(base,"admin.compose.yml"),"");
    const helpers = `
      docker() { case "$1" in ps) echo 123;; stop) touch "$OPT/stopped";; *) return 1;; esac; }
      check_admin_config() { return 0; }
      admin_compose() {
        [[ -f "$OPT/stopped" && "$*" == 'run --rm --no-deps super-admin node dist/server/admin/main.js --revoke-all' ]] || return 2
        return "$result"
      }
    `;
    expect(check(helpers+"result=1; admin_disable").status).not.toBe(0);
    expect(existsSync(join(base,"stopped"))).toBe(true);
    expect(existsSync(join(base,"admin-revoke-required"))).toBe(true);
    expect(check(helpers+"result=0; admin_disable").status).toBe(0);
    expect(existsSync(join(base,"admin-revoke-required"))).toBe(false);
  });
});
