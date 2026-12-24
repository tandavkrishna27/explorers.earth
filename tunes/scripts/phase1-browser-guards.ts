import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { assertBrowserEnvironment } from './lifecycle-browser-guards';
import { frontend, root } from './phase1-process';

type Selection = { id: string } | { stage: string } | { all: true };
export type Case = { id:string; stage:string; priority:string; suite:string; prerequisite:string; human_uat:string; status:string };
export type Entry = { id:string; stage:string; spec:string; variant:string; project:string; fixture:string };
type Result = Entry & { status:string; retry:number; routes?:string[] };
export const tripSignInCase = (entry:Entry) =>
  entry.id==='A01' && entry.variant==='cancel and retry sign-in for the same public Trip';

export function assertEnvironment(env: NodeJS.ProcessEnv) {
  const upper = Object.fromEntries(Object.entries(env).map(([k,v]) => [k.toUpperCase(),v]));
  assertBrowserEnvironment(upper);
  if (Object.keys(upper).some(key => /^(?:(?:EXPLORERS_)?PHASE1_|MUSIC_UAT_DATABASE_|MUSIC_C\d+_.*POSTGRES_TEST|VITE_|PROFILE_E2E_|PW_TEST_|PLAYWRIGHT_(?!BROWSERS_PATH$)|PG(?:HOST|PORT|DATABASE|USER|PASSWORD|SERVICE)|(?:EXPLORERS_)?(?:BASE_URL|PUBLIC_ORIGIN)|GOOGLE_.*(?:KEY|SECRET)|TMDB_|STRAPI_|NODE_OPTIONS)/.test(key) && upper[key]))
    throw Error('Ambient test authority is forbidden');
}

function coverage() {
  const read = (name: string) => readFileSync(join(root, 'docs', name),'utf8').replace(/\r\n/g,'\n');
  const [header,...lines] = read('superpowers/plans/phase-1-coverage.csv').trim().split('\n');
  if (header !== 'id,stage,priority,suite,prerequisite,human_uat,status') throw Error('Invalid Phase 1 columns');
  const rows = lines.map(line => {
    const fields:string[] = [];
    const field = /(?:"((?:[^"]|"")*)"|([^",]*))(?:,|$)/y;
    while (field.lastIndex < line.length) {
      const part = field.exec(line);
      if (!part) throw Error('Invalid quoted CSV field');
      fields.push((part[1] ?? part[2]).replaceAll('""','"'));
    }
    const [id,stage,priority,suite,prerequisite,human_uat,status] = fields;
    if (fields.length!==7 || fields.some(value=>!value) || !/^M[0-7]$/.test(stage) || !/^P[0-2]$/.test(priority)) throw Error('Invalid coverage row');
    return {id,stage,priority,suite,prerequisite,human_uat,status};
  });
  const ids = rows.map(row => row.id);
  const md = read('product/phase-1-journey-acceptance.md');
  const html = read('product/phase-1-acceptance.html');
  const manual = JSON.parse(html.slice(html.lastIndexOf('})({')+3,html.lastIndexOf(')</script>'))).rows;
  const expected = Array.from(md.matchAll(/^\| (UAT-\d{3}|[A-Z]\d{2}) \|/gm), match => match[1]);
  if (ids.length!==106 || new Set(ids).size!==106 || rows.filter(row=>row.stage==='M0').length!==16
    || rows.some(row=>(row.stage==='M0')!==row.id.startsWith('UAT-'))
    || [expected,manual.map((r:{id:string})=>r.id)].some(list => list.sort().join()!==ids.sort().join()))
    throw Error('Phase 1 scenario ledgers disagree');
  return rows;
}

export function selectCases(filter: Selection): Case[] {
  const selected = coverage().filter(row => 'stage' in filter ? row.stage===filter.stage : 'id' in filter ? row.id===filter.id : filter.all===true);
  if (!selected.length) throw Error('Unknown or empty selection');
  return selected;
}
export function parseSelection(args:string[]): Selection {
  const filter = args.length===1 && args[0]==='--all' ? {all:true as const}
    : args.length===2 && args[0]==='--stage' ? {stage:args[1]}
    : args.length===2 && args[0]==='--case' ? {id:args[1]} : undefined;
  if (!filter) throw Error('Provide exactly one --stage, --case or --all selector');
  selectCases(filter);
  return filter;
}

export const title = (row: Entry) => '[' + row.id + '] ' + row.variant;
const key = (row:Entry) => JSON.stringify([row.spec,row.project,title(row),row.stage,row.fixture]);

export function expectedInventory(selected: Case[]): Entry[] {
  const entries:Entry[] = JSON.parse(readFileSync(join(frontend,'e2e/phase1/inventory.json'),'utf8'));
  const ledger = coverage();
  for (const row of entries) {
    const item = ledger.find(item=>item.id===row.id);
    const fixture = ['A01','A02','A07','A08','A09'].includes(row.id) ? 'guest-viewer-other-owner' : ['G01','G02','G05','A03','A04','A05','A06'].includes(row.id) ? 'guest-other-owner' : 'owner';
    if (!item || item.stage!==row.stage || item.suite!=='explorers-earth/e2e/phase1/'+row.spec || !row.variant.trim()
        || row.fixture!==fixture
        || !['chromium','webkit-touch','firefox','webkit','chromium-touch'].includes(row.project))
      throw Error('Unknown inventory identity: ' + title(row));
  }
  if (new Set(entries.map(key)).size!==entries.length) throw Error('Duplicate inventory variant');
  const registered = new Set(entries.map(row=>row.id));
  const missing = selected.filter(item=>!registered.has(item.id)).map(item=>item.id);
  if (missing.length) throw Error('Phase 1 missing required variants for '+missing.join(', '));
  return entries.filter(row=>selected.some(item=>item.id===row.id));
}

export function assertDiscovery(expected:Entry[], discovered:Entry[]) {
  const keys = new Set(expected.map(key));
  if (!keys.size || keys.size!==expected.length ||
      discovered.length!==keys.size || new Set(discovered.map(key)).size!==keys.size || discovered.some(row=>!keys.has(key(row))))
    throw Error('Incomplete or unexpected Phase 1 inventory');
}

export function assertInventory(expected:Entry[], discovered:Entry[], completed:Result[]) {
  assertDiscovery(expected,discovered);
  assertDiscovery(expected,completed);
  if (completed.some(row=>row.status!=='passed' || row.retry!==0))
    throw Error('Incomplete Phase 1 inventory or failed variant');
}

type Attempt = {status:string;retry:number;annotations?:{type:string;description?:string}[]};
type Suite = { suites?:Suite[]; specs:{title:string;file:string;tests:{projectName:string;expectedStatus:string;results:Attempt[]}[]}[] };

// Never copy arbitrary annotations or URLs from the private Playwright report.
// Each observation is viewer, synthetic route class, HTML status, API status and final location.
function routeOutcomes(row:Entry, attempt:Attempt) {
  const kinds = row.variant==='held handle' ? ['held']
    : row.variant==='protected routes' ? ['home','profile','recommendations','analytics','settings','editor']
    : row.variant==='second apps list and unknown slug' ? ['current','unknown'] : ['current','previous'];
  const remaining = new Set(['guest','other','owner'].flatMap(role=>kinds.map(kind=>role+' '+kind)));
  const routes:string[] = [];
  for (const item of attempt.annotations ?? []) {
    if (item.type!=='route') continue;
    const match = /^([a-z]+ [a-z]+) (?:200|404) (?:200|308|401|404) (?:same|login|new-handle)$/.exec(item.description ?? '');
    if (!match || !remaining.delete(match[1])) throw Error('Invalid G01 observation');
    routes.push(match[0]);
  }
  if (attempt.status==='passed' && remaining.size) throw Error('Missing G01 viewer or route');
  return routes;
}
export function readReport(report:{suites:Suite[];errors:unknown[]}, expected:Entry[], discovery:boolean): Result[] {
  if (report.errors.length) throw Error('Playwright reported errors');
  const records:Result[] = [];
  function collect(suite:Suite) {
    for (const spec of suite.specs) for (const test of spec.tests) {
      const row = expected.find(r=>title(r)===spec.title && r.spec===spec.file && r.project===test.projectName);
      if (!row || test.expectedStatus!=='passed' || (!discovery && test.results.length!==1))
        throw Error('Unexpected, skipped or retried test: '+spec.file+' '+spec.title);
      records.push({...row,status:discovery?'listed':test.results[0].status,retry:discovery?0:test.results[0].retry,
        ...(!discovery && row.id==='G01' ? {routes:routeOutcomes(row,test.results[0])} : {})});
    }
    suite.suites?.forEach(collect);
  }
  report.suites.forEach(collect);
  return records;
}
