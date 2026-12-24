import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import pg from 'pg';
import { readSecureMusicSecretFile } from '../server/config/secure-music-secret-file';
import { migrateMusicDatabase } from '../server/db/migrate';
import { provisionMusicRuntimeLogin } from '../server/db/music-runtime-role';
import { applyTaxonomyCatalogImport } from '../server/services/taxonomyCatalogImport';
import { loadReviewedCuratedTaxonomy } from './curated-taxonomy-reviewed-import';
import { parseBrowserSuite } from './lifecycle-browser-guards';
import { cleanupFixtureMusicTokenSecret, prepareFixtureMusicTokenSecret } from './music-fixture-secret';
import { startOwnedUatDatabase, stopOwnedUatDatabase } from './music-uat-database';
import { assertDiscovery, assertEnvironment, assertInventory, expectedInventory, parseSelection, readReport, selectCases, title, tripSignInCase } from './phase1-browser-guards';
import { startObserver } from './phase1-observer';
import { checkout, sourceState, childEnvironment, confineSockets, frontend, isolated, port, root, runNode } from './phase1-process';

async function run(args:string[]) {
  parseBrowserSuite(args.slice(0,2));
  assertEnvironment(process.env);
  const selection=parseSelection(args.slice(2));
  const cases=selectCases(selection);
  const expected=expectedInventory(cases);
  const commit=checkout();
  const source=sourceState();
  const runId=randomBytes(16).toString('hex');
  const ids=cases.map(row=>row.id);
  console.log(JSON.stringify({commit,source,runId,ids,required:expected.length}));
  const evidence=join(root,'.artifacts','phase1');
  mkdirSync(evidence,{recursive:true});
  const receipt:Record<string,unknown>={commit,source,runId,expected,started:new Date().toISOString(),passed:false};
  const outcome={commandPassed:false,cleaned:false};
  try {
    await isolated(async (dispose,signal)=>{
      const directory=mkdtempSync(join(tmpdir(),'phase1-browser-'));
      dispose('private directory',()=>rmSync(directory,{recursive:true}));
      const passwordFile=prepareFixtureMusicTokenSecret(root);
      dispose('database password',()=>cleanupFixtureMusicTokenSecret(root,passwordFile));
      const password=await readSecureMusicSecretFile(passwordFile,{mode:'fixture'});
      const database='music_uat_'+runId;
      const pgPort=await port();
      const authority=await startOwnedUatDatabase({runId,database,commit,port:pgPort,passwordFile});
      receipt.imageId=authority.imageId;
      const migratorUrl=new URL('postgresql://music_migrator@127.0.0.1:'+pgPort+'/'+database);
      migratorUrl.password=password;
      const admin=new pg.Pool({connectionString:new URL('/postgres',migratorUrl).href,max:1});
      dispose('maintenance pool',()=>admin.end());
      dispose('attested database',()=>stopOwnedUatDatabase(authority,{dropDatabase:async owned=>{
        if (owned.database!==database) throw Error('Changed database');
        await admin.query('DROP DATABASE '+database);
      }}));
      const runtimeUrl=new URL(migratorUrl);
      runtimeUrl.username='phase1_runtime';
      runtimeUrl.password=randomBytes(32).toString('base64url');
      const template=new pg.Pool({connectionString:migratorUrl.href,max:4});
      try {
        await migrateMusicDatabase(template);
        for (const category of ['apps','products'] as const) {
          await applyTaxonomyCatalogImport(template,loadReviewedCuratedTaxonomy(category).input,'phase1-fixture');
        }
        await provisionMusicRuntimeLogin(template,{loginRole:runtimeUrl.username,password:runtimeUrl.password},
          {ownershipComment:'phase1:'+runId+':'+commit});
      } finally { await template.end(); }
      signal.throwIfAborted();
      const apiPort=await port(54000,56000);
      const webPort=await port(52000,54000);
      const controlPort=await port(51000,52000);
      const origin='http://127.0.0.1:'+webPort;
      const secret=randomBytes(32).toString('hex');
      dispose('server egress',confineSockets([pgPort,apiPort,webPort]));
      const {control,verify}=await startObserver({runId,secret,directory,origin,apiPort,controlPort,
        admin,template:database,migratorUrl,runtimeUrl,expected},dispose);
      const descriptor=join(directory,runId+'.json');
      writeFileSync(descriptor,JSON.stringify({runId,commit,origin,control,secret,ids,stage:'stage' in selection ? selection.stage : undefined}),{mode:0o600,flag:'wx'});
      const child=childEnvironment(process.env);
      const playwright=['node_modules/@playwright/test/cli.js','test','--config=e2e/phase1/playwright.config.ts'];
      const browser={...child,PHASE1_DESCRIPTOR:descriptor,PHASE1_RUN_ID:runId};
      const report=join(directory,'report.json');
      const listed=await runNode([...playwright,'--list'],frontend,browser,signal);
      if (listed!==0) throw Error('Phase 1 discovery failed');
      const discovered=readReport(JSON.parse(readFileSync(report,'utf8')),expected,true);
      rmSync(report);
      assertDiscovery(expected,discovered);

      const tripSignIn=expected.some(tripSignInCase);
      const vite=spawn(process.execPath,['node_modules/vite/bin/vite.js','--config','e2e/phase1/vite.config.ts'],{
        cwd:frontend,windowsHide:true,stdio:'inherit',env:{...child,NODE_ENV:'development',
          VITE_PHASE1_SAVED:ids.some(id=>["R06","R07","R08","G03","G07","X01","X18","X22","T05"].includes(id))?"true":"false",
          VITE_PHASE1_CONNECTIONS:ids.some(id=>["R04","R05","R07"].includes(id))?"true":"false",
          VITE_PHASE1_EXPLORE:ids.some(id=>["X01","X02","X03","X04","X05","X06","X07","X08","X09","X11","X12","X14","X16","X17","X18","X19","X20","X21","X22","X23","X25","X26","X27","D01","D03","D05"].includes(id))?"true":"false",
          VITE_PHASE1_TRIPS:tripSignIn||ids.some(id=>["T05","T06","T07","T08","T09"].includes(id))?"true":"false",
          VITE_PHASE1_GUIDE_STANDALONE_EXPENSES:ids.some(id=>["T04","T06"].includes(id))?"true":"false",
          VITE_PHASE1_GUIDE_WRITER:["T01","T02","T03","T04","T05","T06","T07","T08","T09"].some(id=>ids.includes(id))?"true":"false",
          VITE_PHASE1_TIMELINE:tripSignIn||["E07","T06","T08","T09","X08","X16","X17","X21","X22","X23"].some(id=>ids.includes(id))?"true":"false",
          VITE_PHASE1_HOST:ids.some(id=>["E03","E04","E05","E06","E07","T06","T09","X08","X16","X17","X21","X22","X23"].includes(id))?"true":"false",
          VITE_PHASE1_RECOMMEND:ids.some(id=>["E01","E02","E03","E04","E05","E06","E07"].includes(id))?"true":"false",
          VITE_PHASE1_CATALOG_PREVIEW:ids.some(id=>["E03","E06"].includes(id))?"true":"false",
          VITE_PHASE1_CATALOG:ids.some(id=>["E01","E02","E03","E04","E05","E06","E07"].includes(id))?"true":"false",
          PHASE1_SHARE_PAGES:ids.some(id=>['G01','G02','G03','G05','A03','A04','A05','A06','A07','A08','A09','T08','T09'].includes(id))?'1':'0',
          PROFILE_E2E_LOCAL_AUTHORITY:'owned-disposable-pg15',PROFILE_E2E_WEB_PORT:String(webPort),PROFILE_E2E_API_PORT:String(apiPort)}
      });
      dispose('Vite',async ()=>{
        if (vite.exitCode!==null || vite.signalCode!==null) return;
        const stopped=once(vite,'close',{signal:AbortSignal.timeout(8000)});
        vite.kill();
        await stopped;
      });
      for (let attempt=0; ;attempt++) {
        signal.throwIfAborted();
        if (vite.exitCode!==null || attempt>120) throw Error('Frontend failed to start');
        try { if ((await fetch(origin,{redirect:'error',signal:AbortSignal.timeout(1000)})).ok) break; } catch { /* wait for bind */ }
        await delay(250);
      }
      checkout(commit);
      const code=await runNode(playwright,frontend,browser,signal);
      const completed=readReport(JSON.parse(readFileSync(report,'utf8')),expected,false);
      receipt.results=completed;
      console.log(JSON.stringify({runId,results:completed.map(row=>[title(row),row.project,row.status,row.retry])}));
      verify();
      checkout(commit);
      if (sourceState() !== source || (process.env.GITHUB_ACTIONS && source !== 'committed')) throw Error('Unstable qualification checkout');
      assertInventory(expected,discovered,completed);
      if (code!==0) throw Error('Browser process failed');
    },outcome);
    receipt.passed=true;
  } finally {
    writeFileSync(join(evidence,runId+'.json'),JSON.stringify({...receipt,...outcome,ended:new Date().toISOString()},null,2),{flag:'wx'});
  }
  console.log(JSON.stringify({commit,source,runId,passed:expected.length,cleaned:true}));
}

run(process.argv.slice(2)).catch(error=>{console.error('Phase 1:',error.message);process.exitCode=1;});
