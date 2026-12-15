import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// P2 Task 5: deploy/assemble-release.sh turns a platform vite build into the
// release layout deploy/nginx/explorers.conf serves. A synthetic dist stands in
// for the build; the renderer and its contract are the real ones.
const repositoryRoot = resolve(import.meta.dirname, "..", "..", "..", "..");
const script = resolve(repositoryRoot, "deploy/assemble-release.sh");

const PUBLIC = {
  version: 1, environment: "production", origin: "https://explorers.example",
  apiPath: "/api", socketPath: "/socket.io", mapsBrowserKey: "SyntheticBrowserKey_0000",
};

let work: string;
let dist: string;

function assemble(config: unknown, release = join(work, "releases", "abc123"), env: Record<string,string> = {}) {
  const input = join(work, `public-${Math.random().toString(36).slice(2)}.json`);
  writeFileSync(input, JSON.stringify(config));
  execFileSync("sh", [script, input, dist, release], { stdio: "pipe", env: { ...process.env, EXPLORERS_ADMIN_ROUTE:"", EXPLORERS_ADMIN_APPROVAL_SHA:"", ...env } });
  return release;
}

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), "release-assembly-"));
  dist = join(work, "dist");
  mkdirSync(join(dist, "assets"), { recursive: true });
  // What vite leaves behind: its own shell, and public/'s robots.txt and sitemap.xml.
  writeFileSync(join(dist, "index.html"), "<html><head><title>vite</title></head><body></body></html>");
  writeFileSync(join(dist, "robots.txt"), "from public/\n");
  writeFileSync(join(dist, "sitemap.xml"), "from public/\n");
  writeFileSync(join(dist, "assets", "app-abc.js"), "console.log(1)");
});

afterEach(() => rmSync(work, { recursive: true, force: true }));

describe("release assembly", () => {
  it("merges the rendered runtime files into dist and keeps headers.conf outside it", () => {
    // Break caught: rendering straight into dist fails on the wx flag after writing
    // only runtime-config.json, leaving no headers.conf and an nginx that will not start.
    const release = assemble(PUBLIC);
    expect(JSON.parse(readFileSync(join(release, "dist", "runtime-config.json"), "utf8"))).toEqual(PUBLIC);
    const shell = readFileSync(join(release, "dist", "index.html"), "utf8");
    expect(shell).toContain('<link rel="canonical" href="https://explorers.example/" />');
    expect(readFileSync(join(release, "dist", "robots.txt"), "utf8")).toContain("Sitemap: https://explorers.example/sitemap.xml");
    expect(readFileSync(join(release, "dist", "sitemap.xml"), "utf8")).toContain("<loc>https://explorers.example/</loc>");
    expect(readFileSync(join(release, "dist", "assets", "app-abc.js"), "utf8")).toBe("console.log(1)");
    expect(existsSync(join(release, "dist", "headers.conf"))).toBe(false);
    const headers = readFileSync(join(release, "runtime", "headers.conf"), "utf8");
    expect(headers).toContain("Content-Security-Policy");
    expect(headers).toContain("https://maps.googleapis.com");
  });

  it("writes the two shell halves nginx SSI wraps around the share page, outside dist", () => {
    // Break caught: location @share includes /__explorers_shell/{head,tail}.html; a
    // release without them answers every HTML route with an SSI error and no shell.
    const release = assemble(PUBLIC);
    const head = readFileSync(join(release, "runtime", "shell", "head.html"), "utf8");
    const tail = readFileSync(join(release, "runtime", "shell", "tail.html"), "utf8");
    expect(head.startsWith("<html><head>")).toBe(true);
    expect(tail).toBe("</head><body></body></html>");
    // The share page supplies <title> and the canonical link; the shell must not duplicate them.
    expect(head).not.toContain("<title>");
    expect(head).not.toContain("canonical");
    expect(head).toContain('<meta name="robots" content="index,follow" />');
    expect(existsSync(join(release, "dist", "shell-head.html"))).toBe(false);
    expect(existsSync(join(release, "dist", "shell"))).toBe(false);
  });

  it("leaves the maps origins out of the CSP when no browser key is configured", () => {
    const { mapsBrowserKey: _omitted, ...withoutKey } = PUBLIC;
    const release = assemble(withoutKey);
    expect(readFileSync(join(release, "runtime", "headers.conf"), "utf8")).not.toContain("maps.googleapis.com");
  });

  it("refuses a config the SPA would reject, and writes no release", () => {
    const release = join(work, "releases", "bad");
    expect(() => assemble({ ...PUBLIC, origin: "http://explorers.example" }, release)).toThrow();
    expect(existsSync(release)).toBe(false);
  });

  it("never overwrites an existing release", () => {
    const release = assemble(PUBLIC);
    expect(() => assemble(PUBLIC, release)).toThrow();
  });
});
describe("F6 separate shell release authority", () => {
  const commit = "a".repeat(40);
  function adminBuild() {
    const directory = join(dist,"super-admin");
    mkdirSync(join(directory,"assets"), {recursive:true});
    writeFileSync(join(directory,"index.html"), '<div id="admin"></div><script type="module" src="/super-admin/assets/index-abcd1234.js"></script>');
    writeFileSync(join(directory,"assets","index-abcd1234.js"),"console.log(2)");
    return directory;
  }
  const settings = {EXPLORERS_ADMIN_APPROVAL_SHA:commit,EXPLORERS_ADMIN_ROUTE:"enabled"};
  it("keeps the private build outside default and reserved public artifacts", () => {
    adminBuild();
    expect(existsSync(join(assemble(PUBLIC),"dist","super-admin"))).toBe(false);
    const approved = assemble(PUBLIC,join(work,commit),{...settings,EXPLORERS_ADMIN_ROUTE:"reserved"});
    expect(existsSync(join(approved,"dist","super-admin"))).toBe(false);
  });
  it("requires matching approval and a complete private entry before including assets", () => {
    const target = join(work,commit);
    expect(() => assemble(PUBLIC,target,settings)).toThrow();
    const directory = adminBuild();
    expect(() => assemble(PUBLIC,target,{...settings,EXPLORERS_ADMIN_APPROVAL_SHA:"b".repeat(40)})).toThrow();
    const output = assemble(PUBLIC,target,settings);
    expect(readFileSync(join(output,"dist","super-admin","index.html"),"utf8")).toBe(readFileSync(join(directory,"index.html"),"utf8"));
  });
  it("refuses extra private files or a mode outside the rollout states", () => {
    const dir = adminBuild();
    writeFileSync(join(dir,"secrets.json"),"{}");
    expect(() => assemble(PUBLIC,join(work,commit),settings)).toThrow();
    expect(() => assemble(PUBLIC,join(work,"bad"),{EXPLORERS_ADMIN_ROUTE:"true"})).toThrow();
  });
});
