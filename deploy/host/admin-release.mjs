// The admin bundle can share a build directory with the platform SPA, but
// including it in an immutable release needs an exact, separately approved SHA.
import { createHash } from "node:crypto";
import { basename, join } from "node:path";
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";

function requireCheck(ok, reason) {
  if (!ok) throw Error(reason);
}
function modeFor(commit, route, approval) {
  requireCheck(["unreserved","reserved","enabled"].includes(route), "invalid route state");
  if (route !== "unreserved") {
    requireCheck(/^[a-f0-9]{40}$/.test(commit) && approval === commit, "missing or mismatched route approval");
  }
}
function manifest(root) {
  const files = [];
  const fontLicense = "assets/Poppins-OFL.txt";
  // Check the distribution notice against the reviewed repository copy.
  // The manifest itself still fingerprints the exact bytes in this release.
  const licenseDigest = "68af95dd1fcc7dadb993d9c43140694cfb4a3400c05a57d0e2668c81cf5cbac9";
  function visit(path) {
    const full = join(root,path);
    const stat = lstatSync(full);
    if (stat.isDirectory()) {
      requireCheck(!path || path === "assets", "unexpected static directory");
      for (const name of readdirSync(full).sort()) visit(path ? path + "/" + name : name);
      return;
    }
    requireCheck(stat.isFile() && stat.size > 0 && stat.nlink === 1, "invalid static file");
    if (path === fontLicense) {
      const text = readFileSync(full, "utf8").replaceAll("\r\n", "\n");
      requireCheck(createHash("sha256").update(text).digest("hex") === licenseDigest, "invalid font notice");
    }
    requireCheck(path === "index.html" || path === fontLicense ||
      /^assets\/[A-Za-z0-9_-]+-[A-Za-z0-9_-]{8,}\.(?:js|css|woff2)$/.test(path) ||
      /^assets\/countries-110m-[A-Za-z0-9_-]{8,}\.json$/.test(path), "unexpected private artifact");
    files.push({path,sha256:createHash("sha256").update(readFileSync(full)).digest("hex")});
  }
  visit("");
  if (files.some(file => file.path.startsWith("assets/Poppins-") && file.path.endsWith(".woff2")))
    requireCheck(files.some(file => file.path === fontLicense), "missing font notice");
  const html = readFileSync(join(root,"index.html"),"utf8");
  requireCheck(html.includes('id="admin"') && html.includes('src="/super-admin/assets/'), "private entry missing");
  for (const [,url] of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
    requireCheck(files.some(file => "/super-admin/" + file.path === url), "unresolved private asset");
  }
  return JSON.stringify(files) + "\n";
}

function verify(dist, release, route) {
  const directory = join(dist,"super-admin");
  const proof = join(release,"runtime","admin-manifest.json");
  if (route === "enabled") {
    requireCheck(lstatSync(proof).isFile() && manifest(directory) === readFileSync(proof,"utf8"), "private bundle changed");
  } else {
    requireCheck(!lstatSync(directory,{throwIfNoEntry:false}) && !existsSync(proof), "private assets in public release");
  }
}

try {
  const [operation,release,dist,mode,expected,approval] = process.argv.slice(2);
  if (operation === "check") {
    manifest(release);
  } else if (operation === "assemble") {
    const route = process.env.EXPLORERS_ADMIN_ROUTE || "unreserved";
    modeFor(basename(release),route,process.env.EXPLORERS_ADMIN_APPROVAL_SHA);
    const files = route === "enabled" ? manifest(join(dist,"super-admin")) : null;
    mkdirSync(join(release,"runtime"),{recursive:true});
    cpSync(dist,join(release,"dist"),{recursive:true,filter:source =>
      route === "enabled" || source !== join(dist,"super-admin")});
    if (files) writeFileSync(join(release,"runtime","admin-manifest.json"),files,{flag:"wx"});
    verify(join(release,"dist"),release,route);
  } else if (operation === "verify") {
    modeFor(expected,mode,approval);
    verify(dist,release,mode);
  } else throw Error("unknown operation");
} catch {
  console.error("Private release validation failed. Check route approval, build order and private bundle contents.");
  process.exitCode = 1;
}
