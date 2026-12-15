// Synthetic release only. The extra SQL changes the migration journal without
// changing either catalog or granting the rehearsal any additional permissions.
import { lstatSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const marker = /^export const EXPECTED_MUSIC_MIGRATION_ID = "(\d{4}_[a-z0-9_]+)" as const;$/gm;
const composition = /^x-migration-marker: &migration-marker (\d{4}_[a-z0-9_]+)$/gm;
const probe = "_rehearsal_forward_probe";
function one(text, pattern) {
  const found = [...text.matchAll(pattern)];
  if (found.length !== 1) throw Error("Missing or ambiguous migration declaration");
  return found[0];
}

export function planForward({contract, schema, compose, migrations}) {
  const [,current] = one(contract, marker);
  const files = [...migrations].sort();
  const count = files.length;
  if (count < 1 || count >= 9999 || files.at(-1) !== current+".sql" ||
      files.some((file,i) => !/^\d{4}_[a-z0-9_]+\.sql$/.test(file) ||
        Number(file.slice(0,4)) !== i+1 || file.includes(probe)) ||
      one(compose, composition)[1] !== current) {
    throw Error("Rehearsal requires matching, contiguous migration and compose heads");
  }
  const next = String(count+1).padStart(4,"0")+probe;
  for (const name of ["EXPECTED_MUSIC_MIGRATION_CHAIN","DEPLOYABLE_MUSIC_MIGRATION_MARKERS"]) {
    const [array,body] = one(contract, new RegExp("export const "+name+" = \\[\\r?\\n([^\\]]*)\\] as const;", "g"));
    const entries = body.split(",").map(entry => entry.trim()).filter(Boolean);
    const expected = files.map(file => JSON.stringify(file.slice(0,-4)));
    if (name === "DEPLOYABLE_MUSIC_MIGRATION_MARKERS") expected[0] = "LEGACY_CONTAINMENT_MIGRATION_MARKER";
    expected[count-1] = "EXPECTED_MUSIC_MIGRATION_ID";
    if (!array.includes("EXPECTED_MUSIC_MIGRATION_ID,") || entries.length !== count || entries.some((entry,i) => entry !== expected[i])) {
      throw Error("Rehearsal migration list disagrees with "+name);
    }
    contract = contract.replace(array, () => array.replace("EXPECTED_MUSIC_MIGRATION_ID,", () =>
      '"'+current+'",\n  EXPECTED_MUSIC_MIGRATION_ID,'));
  }
  // Retain the reviewed fingerprint for both versions. Never calculate an
  // expected fingerprint by reading the database under test.
  const [entry] = one(schema, new RegExp('^  \\["'+current+'", \\[\\w+, "[a-f0-9]{64}"\\]\\],$',"gm"));
  if (schema.includes(next)) throw Error("Rehearsal version already in private schema manifest");
  return {
    current, next, count, sql:"SELECT 1;\n",
    contract:contract.replace(marker, line => line.replace(current,next)),
    schema:schema.replace(entry, () => entry+"\n"+entry.replace(current,next)),
    compose:compose.replace(composition, line => line.replace(current,next)),
  };
}

const source = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const read = file => readFileSync(file,"utf8").replaceAll("\r\n","\n");
const contractFile = "shared/music-migration-contract.ts";
const schemaFile = "deployment/admin-schema.mjs";
function inputs(root) {
  return {
    contract:read(join(root,contractFile)),
    schema:read(join(root,schemaFile)),
    compose:read(join(source,"deploy/production.compose.yml")),
    migrations:readdirSync(join(root,"migrations")).filter(name => name.endsWith(".sql")),
  };
}

function run(mode, output) {
  if (!output || !["prepare","verify"].includes(mode)) throw Error("Expected prepare or verify and rehearsal directory");
  const out = realpathSync(output);
  const archive = join(out,"v3-context");
  const plan = planForward(inputs(join(source,"tunes")));
  const sql = "migrations/"+plan.next+".sql";
  const artifacts = [[contractFile,plan.contract],[schemaFile,plan.schema],[sql,plan.sql]];
  const compose = join(archive,"production.compose.v3.yml");
  if (mode === "prepare") {
    // Write only in a disposable archive, never in the source checkout.
    const original = inputs(archive);
    const candidate = planForward(original);
    if (candidate.contract !== plan.contract || candidate.schema !== plan.schema ||
        realpathSync(archive) !== archive || archive === realpathSync(join(source,"tunes"))) {
      throw Error("Rehearsal archive differs from the checked-out migration contract");
    }
    for (const [relative,body] of artifacts) {
      const file = join(archive,relative);
      if (realpathSync(dirname(file)) !== dirname(file) ||
          (relative !== sql && (!lstatSync(file).isFile() || lstatSync(file).nlink !== 1))) {
        throw Error("Unexpected rehearsal archive path");
      }
      writeFileSync(file,body,{flag:relative===sql ? "wx" : "w"});
    }
    writeFileSync(compose,plan.compose,{flag:"wx"});
  }
  const expected = [...inputs(join(source,"tunes")).migrations,plan.next+".sql"].sort();
  if (read(compose) !== plan.compose || artifacts.some(([name,body]) => read(join(archive,name)) !== body) ||
      inputs(archive).migrations.sort().join("\n") !== expected.join("\n")) {
    throw Error("Stale rehearsal image inputs. Repeat the images stage.");
  }
  console.log(plan.current,plan.next,plan.count);
}

if (import.meta.main) run(process.argv[2],process.argv[3]);
