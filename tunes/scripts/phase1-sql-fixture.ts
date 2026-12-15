import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { imageTestEnvironment } from './music-image-ci-tests';
import { attestC10StandalonePostgresAuthority, startC10StandalonePostgres, stopC10StandalonePostgres,
  type OwnedC10StandalonePostgresAuthority } from './music-qualification-postgres';
import { assertEnvironment } from './phase1-browser-guards';
import { checkout, sourceState, childEnvironment, isolated, port, runNode, tunes } from './phase1-process';

// The integration configuration intentionally leaves these to their dedicated harnesses.
const inert = new Set(['server/test/explorers-app-enrichment-local-qualification.integration.test.ts',
  'server/test/taxonomy-real-catalog.integration.test.ts','server/test/migrations/app-enrichment-retention.integration.test.ts']);

export function selectSqlFiles(args:string[]) {
  const files = new Set<string>();
  const add = (file:string) => {
    if (!/^server\/test\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*\.integration\.test\.ts$/.test(file)
        || inert.has(file) || files.has(file)) throw Error('Invalid, duplicate or guarded SQL test path');
    const path = resolve(tunes,file);
    if (realpathSync(path)!==path || !statSync(path).isFile()) throw Error('Invalid SQL test file');
    files.add(file);
  };
  for (const arg of args) {
    if (!['server/test/phase1/','server/test/explorers/','server/test/migrations/'].includes(arg)) {
      add(arg);
      continue;
    }
    const names = readdirSync(resolve(tunes,arg),{recursive:true,encoding:'utf8'})
      .map(name=>arg+name.replaceAll('\\','/')).filter(name=>name.endsWith('.integration.test.ts')&&!inert.has(name));
    if (!names.length) throw Error('Empty directory selection');
    names.sort().forEach(add);
  }
  if (!files.size) throw Error('At least one integration file required');
  return [...files];
}

export function sqlEnvironment(env:NodeJS.ProcessEnv, authority:OwnedC10StandalonePostgresAuthority, password:string, files:string[]) {
  assertEnvironment(env);
  const child = imageTestEnvironment(childEnvironment(env),authority,password);
  if (files.some(file=>file.startsWith('server/test/explorers/') || /\/music-(?:domain-repository|socket-handshake)\./.test(file)))
    child.MUSIC_C6_POSTGRES_TEST='1';
  return child;
}

type Report = {success:boolean;testResults:{name:string;status:string;assertionResults:{status:string}[]}[]};
export function assertSqlCompletion(files:string[], report:Report) {
  const remaining = new Set(files.map(file=>resolve(tunes,file)));
  if (!remaining.size || !report.success) throw Error('Failed or empty SQL run');
  for (const suite of report.testResults) {
    if (!remaining.delete(resolve(suite.name)) || suite.status!=='passed' || !suite.assertionResults.length ||
        suite.assertionResults.some(test=>test.status!=='passed')) throw Error('Missing, unexpected or skipped SQL assertions');
  }
  if (remaining.size) throw Error('Missing requested SQL suites');
}

async function run(args:string[]) {
  assertEnvironment(process.env);
  const files=selectSqlFiles(args);
  const commit=checkout();
  const source=sourceState();
  await isolated(async (dispose,signal) => {
    const directory=mkdtempSync(join(tmpdir(),'phase1-sql-'));
    dispose('temporary files',()=>rmSync(directory,{recursive:true}));
    const passwordFile=join(directory,'password');
    const password=randomBytes(32).toString('hex');
    writeFileSync(passwordFile,password,{mode:0o600,flag:'wx'});
    const authority=await startC10StandalonePostgres({commit,port:await port(),passwordFile,disposableStorage:true});
    dispose('PostgreSQL removal', async () => {
      await stopC10StandalonePostgres(authority);
      const ids=execFileSync('docker',['--host',authority.contextHost,'ps','--all','--no-trunc','--format','{{.ID}}'],{encoding:'utf8',windowsHide:true});
      if (ids.split(/\s+/).includes(authority.containerId)) throw Error('Owned container still present');
    });
    const env=sqlEnvironment(process.env,authority,password,files);
    const check=attestC10StandalonePostgresAuthority(env,checkout(commit),{expectedHost:authority.contextHost,disposableStorage:true});
    if (!check || check.imageId!==authority.imageId || check.containerId!==authority.containerId) throw Error('Changed SQL authority');
    const report=join(directory,'results.json');
    const code=await runNode(['node_modules/vitest/vitest.mjs','run','--config','vitest.integration.config.ts',
      '--no-file-parallelism','--maxWorkers=1','--reporter=default','--reporter=json','--outputFile.json='+report,
      ...files.map(file=>resolve(tunes,file))],tunes,env,signal);
    checkout(commit);
    if (sourceState() !== source || (process.env.GITHUB_ACTIONS && source !== 'committed')) throw Error('Unstable qualification checkout');
    if (code!==0) throw Error('Integration process failed');
    assertSqlCompletion(files,JSON.parse(readFileSync(report,'utf8')));
  });
  console.log(JSON.stringify({commit, source, files, passed:true, cleaned:true}));
}
if (process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  run(process.argv.slice(2)).catch(error=>{ console.error(error.message); process.exitCode=1; });
}
