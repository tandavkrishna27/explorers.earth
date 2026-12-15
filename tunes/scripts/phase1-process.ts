import { execFileSync, spawn } from 'node:child_process';
import { createServer, Socket } from 'node:net';
import type { ServerResponse } from 'node:http';
import { randomInt } from 'node:crypto';
import { resolve } from 'node:path';
import { assertOwnedCleanup } from './lifecycle-browser-guards';

export const root = resolve(import.meta.dirname, '../..');
export const tunes = resolve(root, 'tunes');
export const frontend = resolve(root, 'explorers-earth');

export function checkout(expected?: string) {
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', windowsHide: true }).trim();
  if (!/^[a-f0-9]{40}$/.test(commit) || (expected !== undefined && commit !== expected)) throw Error('Checkout SHA changed');
  return commit;
}

// Local iterations can precede a commit. Never present their results as validation of HEAD.
// Only three documentation files are runtime inputs. Unrelated local design drafts are excluded.
export function sourceState(status = execFileSync('git', [
  'status', '--porcelain=v1', '--untracked-files=all', '--', '.', ':(exclude)docs',
], {cwd:root, encoding:'utf8', windowsHide:true}) + execFileSync('git', [
  'status', '--porcelain=v1', '--untracked-files=all', '--',
  'docs/superpowers/plans/phase-1-coverage.csv', 'docs/product/phase-1-journey-acceptance.md',
  'docs/product/phase-1-acceptance.html',
], {cwd:root, encoding:'utf8', windowsHide:true})) {
  return status.trim() ? 'working-copy' : 'committed';
}

// Browser navigation can cancel a request without delivering a terminal Playwright
// event. Wait for the actual HTTP responses before ending this variant's pools.
export function responseTracker() {
  const pending=new Set<Promise<void>>();
  let failed=false;
  return {
    observe(response:ServerResponse) {
      const {promise,resolve}=Promise.withResolvers<void>();
      const done=()=>{
        response.off('finish',done);
        response.off('close',done);
        if (response.statusCode >= 500) failed=true;
        pending.delete(promise);
        resolve();
      };
      pending.add(promise);
      response.once('finish',done);
      response.once('close',done);
    },
    async drain() {
      if (!pending.size) return;
      let timer:ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([Promise.all(pending),new Promise<never>((_,reject)=>{
          timer=setTimeout(()=>reject(Error('Unfinished Phase 1 API responses')),10_000);
        })]);
      } finally { clearTimeout(timer); }
    },
    failed:()=>failed,
  };
}

export type Disposal = [label: string, action: () => unknown];
export async function cleanup(actions: Disposal[]) {
  const failures: string[] = [];
  for (const [label, action] of actions) {
    try { await action(); } catch { failures.push(label); }
  }
  assertOwnedCleanup(failures);
}

export async function isolated(
  run: (dispose: (label: string, action: () => unknown) => void, signal: AbortSignal) => Promise<void>,
  outcome = { commandPassed:false, cleaned:false },
) {
  const actions: Disposal[] = [];
  const cancellation = new AbortController();
  const cancel = () => cancellation.abort();
  process.on('SIGINT', cancel);
  process.on('SIGTERM', cancel);
  const failures: unknown[] = [];
  try {
    await run((label, action) => actions.unshift([label, action]), cancellation.signal);
    cancellation.signal.throwIfAborted();
    outcome.commandPassed = true;
  } catch (error) {
    failures.push(error);
  } finally {
    try {
      await cleanup(actions);
      outcome.cleaned = true;
    } catch (error) {
      failures.push(error);
    } finally {
      process.off('SIGINT', cancel);
      process.off('SIGTERM', cancel);
    }
  }
  if (failures.length > 1) throw new AggregateError(failures, 'Phase 1 command and owned cleanup both failed');
  if (failures.length) throw failures[0];
  cancellation.signal.throwIfAborted();
}

export async function port(min = 56000, max = 61000) {
  for (let i = 0; i < 100; i++) {
    const candidate = randomInt(min, max);
    const free = await new Promise<boolean>(done => {
      const server = createServer();
      server.once('error', () => done(false));
      server.listen(candidate, '127.0.0.1', () => server.close(() => done(true)));
    });
    if (free) return candidate;
  }
  throw Error('No free loopback port');
}

// Never forward credentials from the invoking shell to the frontend or test worker.
export function childEnvironment(environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const allowed = /^(?:path|pathext|home|userprofile|homedrive|homepath|systemroot|comspec|windir|temp|tmp|tmpdir|localappdata|appdata|lang|ci|playwright_browsers_path|xdg_runtime_dir)$/i;
  return { ...Object.fromEntries(Object.entries(environment).filter(([key]) => allowed.test(key))), NODE_ENV:'test' };
}

export async function runNode(args: string[], cwd: string, env: NodeJS.ProcessEnv, signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<number | null>((done, reject) => {
    const child = spawn(process.execPath, args, { cwd, env, stdio:'inherit', windowsHide:true });
    const kill = () => child.kill();
    signal.addEventListener('abort', kill, { once:true });
    child.once('error', reject);
    child.once('close', code => {
      signal.removeEventListener('abort', kill);
      done(code);
    });
  });
}

// In the dedicated runner process the canonical API may only connect to this
// run's PostgreSQL, onboarding API and frontend ports. This catches native HTTP,
// fetch and SDK connections before their host can be resolved or contacted.
export function confineSockets(ports:number[]) {
  const original=Socket.prototype.connect;
  let blocked=false;
  Socket.prototype.connect=new Proxy(original,{
    apply(target,socket,args) {
      const first=Array.isArray(args[0]) ? args[0][0] : args[0];
      const host=typeof first==='object' ? first.host : args[1];
      const port=typeof first==='object' ? first.port : first;
      if (host!=='127.0.0.1' || !ports.includes(Number(port))) {
        blocked=true;
        throw Error('External connection blocked by Phase 1 fixture');
      }
      return Reflect.apply(target,socket,args);
    }
  });
  return ()=>{
    Socket.prototype.connect=original;
    if (blocked) throw Error('Unapproved server egress');
  };
}
