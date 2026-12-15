import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';

export function assertCleanState(state:{cookies:unknown[];origins:unknown[]}) {
  if (state.cookies.length || state.origins.length) throw Error('Leaked browser state');
}

export function descriptor() {
  const file = process.env.PHASE1_DESCRIPTOR;
  if (!file || !lstatSync(file).isFile() || process.env.PLAYWRIGHT_EXTERNAL_BASE_URL)
    throw Error('Run Phase 1 through the disposable runner');
  const input = JSON.parse(readFileSync(file,'utf8'));
  const {origin, control, secret, runId, commit, ids, stage} = input;
  const head = execFileSync('git',['rev-parse','HEAD'],{cwd:resolve(import.meta.dirname,'../../..'),encoding:'utf8',windowsHide:true}).trim();
  if (head!==commit || !/^[a-f0-9]{32}$/.test(runId) || process.env.PHASE1_RUN_ID!==runId
      || basename(file)!==runId+'.json' || !/^[a-f0-9]{64}$/.test(secret)
      || !/^http:\/\/127\.0\.0\.1:5[23]\d{3}$/.test(origin) || !/^http:\/\/127\.0\.0\.1:51\d{3}$/.test(control)
      || !Array.isArray(ids) || !ids.length || ids.some(id=>!/^(?:UAT-\d{3}|[A-Z]\d{2})$/.test(id)))
    throw Error('Invalid Phase 1 fixture identity');
  return {stage:stage as string | undefined, origin:origin as string,control:control as string,secret:secret as string,runId:runId as string,ids:ids as string[],directory:dirname(file)};
}
