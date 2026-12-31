import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { spawn, spawnSync, execFileSync, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { createCanonicalApp, createCanonicalPlacesFixtureApp } from '../server/auth/canonicalApp';
import { resolveExplorersAuthConfig } from '../server/auth/betterAuth';
import { issueRecoveryProof } from '../server/auth/recoveryProof';
import { ensureInitialAccount } from '../server/auth/initialAccount';
import { migrateMusicDatabase } from '../server/db/migrate';
import { MUSIC_UAT_DATABASE_ACK, startOwnedUatDatabase, stopOwnedUatDatabase,
  type OwnedUatDatabaseAuthority } from './music-uat-database';
import { prepareFixtureMusicTokenSecret, cleanupFixtureMusicTokenSecret } from './music-fixture-secret';
import { readSecureMusicSecretFile } from '../server/config/secure-music-secret-file';
import { provisionMusicRuntimeLogin } from '../server/db/music-runtime-role';
import { emptyPlaceDetails, emptyPlaceContext } from '../shared/explorersPlaceContract';
import { insertPlaceDetails, writePlaceCollectionDetails, writePlaceContext } from '../server/repositories/placeCatalogRepository';
import { LocalObjectStorage } from '../server/services/objectStorage';
import { startPlacesControl, assertPlacesStorageDirectory } from './places-browser-support';
import { startLifecycleControl } from './lifecycle-browser-support';
import { parseBrowserSuite, assertBrowserEnvironment, assertLifecycleResults, assertOwnedCleanup } from './lifecycle-browser-guards';
import { extractProtectedReceiptArguments, createProtectedReceipt } from './protected-browser-receipt';
import { createAppsBrowserFixture, createAppsEnrichmentBrowserFixture, extractAppsFixtureDiagnostic } from './apps-browser-fixture';
import { createGuidesBrowserFixture, formatGuidesFixtureFailure } from './guides-browser-fixture';
import { createPublicParityBrowserFixture, formatPublicParityFixtureFailure } from './public-parity-browser-fixture';
import { installOutboundMonitor, selfTestOutboundMonitor, type OutboundMonitor } from './no-strapi-outbound-monitor';

const receiptArguments = extractProtectedReceiptArguments(process.argv.slice(2));
const suite = parseBrowserSuite(receiptArguments.args);
assertBrowserEnvironment(process.env);
if (suite === 'apps' || suite === 'apps-enrichment') {
  try { await (suite === 'apps-enrichment' ? createAppsEnrichmentBrowserFixture() : createAppsBrowserFixture()).run(); }
  catch (error) {
    process.exitCode = 1;
    const diagnostic = extractAppsFixtureDiagnostic(error);
    const vite=diagnostic?.vite,native=diagnostic?.nativeUnknownOrigin,pending=diagnostic?.requestDrainPending,request=pending?.evidence??diagnostic?.requestDrain,artifactCounts=diagnostic?.artifactBrowserCounts;
    process.stderr.write(diagnostic ? `Apps owned fixture failed: stage=${diagnostic.stage}; category=${diagnostic.category}${diagnostic.enrichmentReset?`; enrichmentResetState=${diagnostic.enrichmentReset.state}; enrichmentResetStage=${diagnostic.enrichmentReset.stage}; enrichmentResetCaseIndex=${diagnostic.enrichmentReset.caseIndex}; enrichmentResetProject=${diagnostic.enrichmentReset.project}; enrichmentResetRepeat=${diagnostic.enrichmentReset.repeat}; enrichmentResetEpoch=${diagnostic.enrichmentReset.epoch}${diagnostic.enrichmentReset.nativePhase?`; enrichmentResetNativePhase=${diagnostic.enrichmentReset.nativePhase}`:''}${diagnostic.enrichmentReset.sourceProofMs===undefined?'':`; enrichmentResetSourceProofMs=${diagnostic.enrichmentReset.sourceProofMs}`}${diagnostic.enrichmentReset.nativeStatus===undefined?'':`; enrichmentResetNativeStatus=${diagnostic.enrichmentReset.nativeStatus}`}${diagnostic.enrichmentReset.nativeDeadlineExpired===true?'; enrichmentResetNativeDeadlineExpired=true':''}`:''}${diagnostic.enrichmentRefresh?`; enrichmentRefreshStage=${diagnostic.enrichmentRefresh.stage}; enrichmentRefreshCaseIndex=${diagnostic.enrichmentRefresh.caseIndex}; enrichmentRefreshProject=${diagnostic.enrichmentRefresh.project}; enrichmentRefreshRepeat=${diagnostic.enrichmentRefresh.repeat}; enrichmentRefreshEpoch=${diagnostic.enrichmentRefresh.epoch}`:''}${diagnostic.preflightStep?`; preflightStep=${diagnostic.preflightStep}`:''}${diagnostic.databaseAcquisition?`; databaseAcquisitionStage=${diagnostic.databaseAcquisition.stage}`:''}${vite?`; viteOrigin=${vite.origin}; viteChildCode=${vite.childCode}; viteChildSignal=${vite.childSignal}; viteStdioClosed=${vite.stdioClosed}; viteAdvertised=${vite.advertised}; viteHttpReady=${vite.httpReady}; viteProbeOutcome=${vite.probeOutcome}; viteStderr=${vite.stderr}; viteStderrBytes=${vite.stderrBytes}; viteStderrOverflow=${vite.stderrOverflow}`:''}${diagnostic.cleanupStep ? `; cleanupStep=${diagnostic.cleanupStep}` : ''}${diagnostic.control ? `; controlOperation=${diagnostic.control.operation}; controlPhase=${diagnostic.control.phase}; controlBoundary=${diagnostic.control.boundary}; controlCategory=${diagnostic.control.category}${diagnostic.control.budgetMs===undefined?'':`; controlBudgetMs=${diagnostic.control.budgetMs}`}` : ''}${native?`; nativeUnknownOrigin=${native.origin}; nativeUnknownStage=${native.stage}${native.cleanupStep?`; nativeUnknownStep=${native.cleanupStep}`:''}${native.budgetMs===undefined?'':`; nativeUnknownBudgetMs=${native.budgetMs}`}`:''}${diagnostic.requestDrainBoundary?`; requestDrainBoundary=${diagnostic.requestDrainBoundary}`:''}${pending?`; requestDrainPhase=${pending.phase}; requestDrainHandlers=${pending.handlers}`:''}${request?`; requestDrainStatus=${request.status}; requestDrainSealed=${request.sealed}; requestDrainRequests=${request.requests}; requestDrainFrames=${request.frames}; requestDrainUnknown=${request.unknown}; requestDrainUncertain=${request.uncertain}${request.reason?`; requestDrainReason=${request.reason}`:''}${request.provedReadTransportCancellations===undefined?'':`; requestDrainReadCancellations=${request.provedReadTransportCancellations}`}${request.censusCode===undefined?'':`; requestDrainCensus=${request.censusCode}`}`:''}${artifactCounts?`; artifactBrowserCounts=${artifactCounts.attempts}/${artifactCounts.failed}/${artifactCounts.timedOut}/${artifactCounts.interrupted}; artifactBrowserStatuses=1/${artifactCounts.statuses}${artifactCounts.phases?`; artifactBrowserPhases=1/${artifactCounts.phases}`:''}`:''}\n` : 'Apps owned fixture failed\n');
  }
} else if (suite === 'guides') {
  try { await createGuidesBrowserFixture().run(); }
  catch (error) {
    process.exitCode = 1;
    process.stderr.write(formatGuidesFixtureFailure(error));
  }
} else if (suite === 'public-parity' || suite === 'people') {
  try { await createPublicParityBrowserFixture().run(); }
  catch (error) {
    process.exitCode = 1;
    process.stderr.write(formatPublicParityFixtureFailure(error));
  }
} else {
const root = resolve(import.meta.dirname, '../..');
const frontend = resolve(root, 'explorers-earth');
const protectedReceipt = await createProtectedReceipt(root, suite, receiptArguments);
const runId = randomBytes(16).toString('hex');
const database = `music_uat_${runId}`;
const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', windowsHide: true }).trim();
const disposable = mkdtempSync(join(tmpdir(), 'explorers-profile-e2e-'));
const passwordFile = prepareFixtureMusicTokenSecret(root);
let authority: OwnedUatDatabaseAuthority | undefined;
let db: pg.Pool | undefined;
let runtime: pg.Pool | undefined;
let lifecycleControl: Awaited<ReturnType<typeof startLifecycleControl>> | undefined;
let placesControl: Awaited<ReturnType<typeof startPlacesControl>> | undefined;
const placesSuite = suite === 'places' || suite === 'place-links';
const storageDirectory = resolve(disposable, 'owned-media');
// The no-Strapi lane uploads a profile picture (P6-4), so it owns media storage too; the whole
// private fixture directory, storage included, is removed on cleanup.
const storage = placesSuite || suite === 'no-strapi' ? new LocalObjectStorage(storageDirectory) : undefined;
let lifecycleReceipt: Record<string, unknown> | undefined;
const artifacts = suite === 'lifecycle' && !protectedReceipt ? mkdtempSync(join(tmpdir(), 'explorers-lifecycle-artifacts-')) : undefined;
let apiServer: ReturnType<ReturnType<typeof createCanonicalApp>['app']['listen']> | undefined;
let vite: ChildProcess | undefined;
let browser: ChildProcess | undefined;
let interrupted = false;
let placesPhase: 'startup'|'discovery'|'execution'|'cleanup' = 'startup';
// The no-Strapi lane's server-side monitor. Detection only: the poisoned STRAPI_* env makes
// every surviving Strapi reader call a host that never resolves, and this records the attempt.
let outbound: OutboundMonitor | undefined;
let noStrapiServerViolation: string | undefined;

async function freePort(min = 55000, max = 60999): Promise<number> {
  for (let i = 0; i < 150; i++) {
    const port = min + randomBytes(2).readUInt16BE(0) % (max - min + 1);
    if (port === 51642) continue;
    const free = await new Promise<boolean>((done) => {
      const server = createServer();
      server.once('error', () => done(false));
      server.listen(port, '127.0.0.1', () => server.close(() => done(true)));
    });
    if (free) return port;
  }
  throw new Error('No local fixture port available');
}
async function waitFor(url: string): Promise<void> {
  for (let i = 0; i < 120; i++) {
    try { if ((await fetch(url)).ok) return; } catch { /* startup */ }
    await new Promise((done) => setTimeout(done, 250));
  }
  throw new Error('Local fixture server did not start');
}
function stopChild(child: ChildProcess | undefined): void {
  if (!child || child.exitCode !== null) return;
  child.kill();
}
async function stopLifecycleChild(child: ChildProcess | undefined): Promise<void> {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>((done, reject) => {
    const timer = setTimeout(() => reject(new Error('Owned child did not exit')), 5000);
    child.once('exit', () => { clearTimeout(timer); done(); });
    child.kill();
  });
}
async function dropOwnedDatabase(owned: OwnedUatDatabaseAuthority, password: string): Promise<void> {
  const url = new URL('postgresql://127.0.0.1/postgres');
  url.username = 'music_migrator'; url.password = password; url.port = String(owned.port);
  const admin = new pg.Pool({ connectionString: url.toString(), max: 1 });
  try { await admin.query(`DROP DATABASE ${owned.database}`); }
  finally { await admin.end(); }
}
async function main(): Promise<number> {
  const password = await readSecureMusicSecretFile(passwordFile, { mode: 'fixture' });
  const pgPort = await freePort(56000, 60999);
  const apiPort = await freePort(54000, 55999);
  const webPort = await freePort(52000, 53999);
  authority = await startOwnedUatDatabase({ runId, database, commit, port: pgPort, passwordFile });
  const dbUrl = new URL('postgresql://127.0.0.1');
  dbUrl.username = 'music_migrator'; dbUrl.password = password;
  dbUrl.port = String(pgPort); dbUrl.pathname = database;
  db = new pg.Pool({ connectionString: dbUrl.toString(), max: 4 });
  await migrateMusicDatabase(db);
  const origin = `http://127.0.0.1:${webPort}`;
  const config = resolveExplorersAuthConfig({ EXPLORERS_PUBLIC_ORIGIN: origin,
    EXPLORERS_AUTH_SECRET: randomBytes(32).toString('hex'),
    GOOGLE_CLIENT_ID: 'profile-fixture-google', GOOGLE_CLIENT_SECRET: 'profile-fixture-secret' });
  if (suite === 'lifecycle') {
    const runtimePassword = randomBytes(32).toString('hex');
    await provisionMusicRuntimeLogin(db, { loginRole: 'lifecycle_runtime', password: runtimePassword },
      { ownershipComment: `owned-lifecycle:${runId}:${commit}` });
    const runtimeUrl = new URL(dbUrl); runtimeUrl.username = 'lifecycle_runtime'; runtimeUrl.password = runtimePassword;
    runtime = new pg.Pool({ connectionString: runtimeUrl.toString(), max: 5 });
  }
  const composed = suite === 'places'
    ? createCanonicalPlacesFixtureApp(runtime ?? db, config, {mediaStorage:storage!})
    : createCanonicalApp(runtime ?? db, config, storage ? {mediaStorage:storage} : {});
  if (suite === 'lifecycle') lifecycleControl = await startLifecycleControl(db, composed, config, await freePort(51000, 51999));
  apiServer = await new Promise((done) => {
    const server = composed.app.listen(apiPort, '127.0.0.1', () => done(server));
  });
  const personas: Record<string, { userId: string; cookie: string; handle: string }> = {};
  for (const name of ['ownerA', 'ownerB', 'ownerC']) {
    const userId = `profile-e2e-${randomUUID()}`;
    await db.query('INSERT INTO auth_user(id,name,email) VALUES ($1,$2,$3)', [userId, name, `${userId}@example.invalid`]);
    await db.query("INSERT INTO auth_account(id,account_id,provider_id,user_id,updated_at) VALUES ($1,$2,'google',$3,now())",
      [randomUUID(), `google-${userId}`, userId]);
    const context = await composed.auth.$context;
    const session = await context.internalAdapter.createSession(userId, false);
    const signature = createHmac('sha256', config.secret).update(session.token).digest('base64');
    const cookie = `${context.authCookies.sessionToken.name}=${session.token}.${signature}`;
    personas[name] = { userId, cookie, handle: `profile${name.toLowerCase()}${runId.slice(0, 4)}` };
  }
  let ownerAccountId: string | undefined;
  let noStrapiPlaces: { listId: string; recommendationId: string; slug: string } | undefined;
  if (suite === 'no-strapi') {
    // Onboard ownerA, so owner and public routes have a complete account with a handle; ownerB
    // stays un-onboarded for the /onboarding case. creator_accounts_complete_valid requires
    // display_name and account_type once onboarding is complete, as profile.spec.ts sets them.
    const owner = personas.ownerA;
    const selected = await ensureInitialAccount(db, owner.userId);
    ownerAccountId = selected.accountId;
    const account = await db.query<{ revision: string }>('SELECT revision::text FROM creator_accounts WHERE id=$1', [selected.accountId]);
    const onboarded = await fetch(`http://127.0.0.1:${apiPort}/api/explorers/v1/account`, {
      method: 'PATCH',
      headers: { Cookie: owner.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ expectedRevision: Number(account.rows[0].revision), handle: owner.handle,
        displayName: 'No-Strapi Fixture', accountType: 'Personal', onboardingStatus: 'complete', publicProfile: true }),
    });
    if (onboarded.status !== 200) throw new Error(`No-Strapi owner onboarding failed: HTTP ${onboarded.status}`);
    // Public category pages sit behind TabVisibilityGuard defaultVisible={false}, and ensureInitialAccount
    // writes category settings without an explicit visibility. Make every category public, or the public
    // cases render a hidden-category redirect instead of the page under test.
    const me = await (await fetch(`http://127.0.0.1:${apiPort}/api/explorers/v1/me`, { headers: { Cookie: owner.cookie } })).json() as
      { account: { revision: number; categories: { category: string; isPublic: boolean; displayOrder: number; pinnedOrder: number | null }[] } };
    const visible = await fetch(`http://127.0.0.1:${apiPort}/api/explorers/v1/account`, {
      method: 'PATCH',
      headers: { Cookie: owner.cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ expectedRevision: me.account.revision, categories: me.account.categories.map((c) => ({ ...c, isPublic: true })) }),
    });
    if (visible.status !== 200) throw new Error(`No-Strapi category visibility failed: HTTP ${visible.status}`);

    // This guard uses controlled Places data. Onboarding sample memberships can still appear in
    // the active snapshot after the sample recommendations have been filtered out.
    await db.query("DELETE FROM collections WHERE account_id=$1 AND category='places' AND is_sample", [selected.accountId]);
    await db.query("DELETE FROM recommendations WHERE account_id=$1 AND category='places' AND is_sample", [selected.accountId]);

    // Exercise successful owner edit and public detail reads against the owned database.
    const listId = randomUUID();
    const recommendationId = randomUUID();
    const entityId = randomUUID();
    const slug = 'no-strapi-fixture-places';
    await db.query("INSERT INTO collections(id, account_id, category, title, slug, display_order, visibility, publication_state) VALUES ($1, $2, 'places', 'No-Strapi Fixture Places', $3, 0, 'public', 'published')", [listId, selected.accountId, slug]);
    await writePlaceCollectionDetails(db, listId, selected.accountId, { locationEntityId: null, locationSnapshot: null, instagramMediaUrl: null });
    await db.query("INSERT INTO entities(id, kind, title, origin) VALUES ($1, 'place', 'No-Strapi Fixture Place', 'manual')", [entityId]);
    await insertPlaceDetails(db, entityId, { ...emptyPlaceDetails(), latitude: 0, longitude: 0 });
    await db.query("INSERT INTO recommendations(id, account_id, category, entity_id, publication_state) VALUES ($1, $2, 'places', $3, 'published')", [recommendationId, selected.accountId, entityId]);
    await writePlaceContext(db, recommendationId, selected.accountId, emptyPlaceContext());
    await db.query("INSERT INTO collection_items(collection_id, recommendation_id, account_id, category, display_order) VALUES ($1, $2, $3, 'places', 0)", [listId, recommendationId, selected.accountId]);
    noStrapiPlaces = { listId, recommendationId, slug };
  }
  if (placesSuite) placesControl = await startPlacesControl({pool:db,composed,config,runId,commit,personas,storage:storage!,storageDirectory,port:await freePort(51000,51999),apiOrigin:`http://127.0.0.1:${apiPort}`,lane:suite as 'places'|'place-links'});
  let recoveryProof: string | undefined;
  if (suite === 'auth') {
    const recovery = personas.ownerB;
    const selected = await ensureInitialAccount(db, recovery.userId);
    // Establish a real lifecycle operation: a raw suspended row is deliberately
    // classified as an orphaned transition requiring manual review.
    const account = await db.query<{ revision: string }>('SELECT revision::text FROM creator_accounts WHERE id=$1', [selected.accountId]);
    const deactivated = await fetch(`http://127.0.0.1:${apiPort}/api/explorers/v1/account/deactivation`, {
      method: 'POST', headers: { Cookie: recovery.cookie, Origin: origin,
        'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() },
      body: JSON.stringify({ expectedRevision: Number(account.rows[0].revision) }),
    });
    const deactivation = await deactivated.json() as { lifecycle?: { status?: string; operationId?: string } };
    if (deactivated.status !== 200 || deactivation.lifecycle?.status !== 'suspended' || !deactivation.lifecycle.operationId)
      throw new Error('Owned auth recovery fixture deactivation failed');
    const context = await composed.auth.$context;
    const temporary = await context.internalAdapter.createSession(recovery.userId, false);
    recoveryProof = (await issueRecoveryProof(db, { userId: recovery.userId,
      subject: `google-${recovery.userId}`, sessionId: temporary.id })).token;
  }
  const fixturePath = join(disposable, 'sessions.json');
  writeFileSync(fixturePath, JSON.stringify({ origin, personas, recoveryProof, lifecycleControl, noStrapiPlaces, ...(placesSuite ? {version:1,runId,commit,apiOrigin:`http://127.0.0.1:${apiPort}`,placesControl} : {}) }), { mode: 0o600 });
  vite = spawn(process.execPath, [resolve(frontend, 'node_modules/vite/bin/vite.js'),
    '--config', suite === 'no-strapi' ? 'e2e/replatform/no-strapi.vite.config.ts' : 'e2e/replatform/profile.vite.config.ts'], {
    cwd: frontend, windowsHide: true, stdio: 'inherit', env: { ...process.env,
      PROFILE_E2E_LOCAL_AUTHORITY: 'owned-disposable-pg15', PROFILE_E2E_WEB_PORT: String(webPort),
      PROFILE_E2E_API_PORT: String(apiPort), ...(placesSuite ? { PROFILE_E2E_SUITE: suite } : {}) },
  });
  await waitFor(origin);
  if (suite === 'no-strapi') {
    // Drive the read that historically reached Strapi. No browser case can: the SPA sends it only
    // with an auth-store token, which canonical never issues. Without this probe the server monitor
    // would watch a run in which nothing could ever call Strapi.
    const today = new Date().toISOString().slice(0, 10);
    const read = await fetch(`http://127.0.0.1:${apiPort}/api/explorers/analytics/events?` + new URLSearchParams({
      accountId: ownerAccountId!, fromDate: today, toDate: today, timeZone: 'UTC' }), { headers: { Cookie: personas.ownerA.cookie, Origin: origin } });
    // After P5-1 the canonical read is served from analytics_events: 200. Anything else means the probe did not run the read.
    if (read.status !== 200) throw new Error(`No-Strapi analytics probe: HTTP ${read.status}`);
  }
  const lifecycleConfig = ['--config', 'e2e/replatform/lifecycle.playwright.config.ts', '--project=lifecycle-chromium', '--retries=0'];
  const lifecycleEnv = { ...process.env, LIFECYCLE_E2E_FIXTURE_PATH: fixturePath, PLAYWRIGHT_EXTERNAL_BASE_URL: origin };
  let discovered: string[] = [];
  let browserArgs = placesSuite ? ['--config', `e2e/replatform/${suite}.playwright.config.ts`, '--retries=0'] : suite === 'lifecycle' ? lifecycleConfig : [`e2e/replatform/${suite}.spec.ts`, '--project=chromium-pr-safe', '--retries=0'];
  const browserEnv = { ...process.env,
    [suite === 'places' ? 'PLACES_E2E_FIXTURE_PATH' : suite === 'place-links' ? 'PLACE_LINKS_E2E_FIXTURE_PATH' : suite === 'lifecycle' ? 'LIFECYCLE_E2E_FIXTURE_PATH' : suite === 'auth' ? 'AUTH_E2E_FIXTURE_PATH' : 'PROFILE_E2E_FIXTURE_PATH']: fixturePath,
    PLAYWRIGHT_EXTERNAL_BASE_URL: origin };
  if (protectedReceipt) browserArgs = protectedReceipt.arguments(browserArgs, disposable);
  if (placesSuite) placesPhase = 'discovery';
  if (protectedReceipt) protectedReceipt.discovery(frontend, [...browserArgs, '--workers=1', '--forbid-only'], browserEnv, disposable);
  if (suite === 'lifecycle' && !protectedReceipt) {
    const listPath = join(artifacts!, 'discovery.json');
    const result = spawnSync(process.execPath, [resolve(frontend, 'node_modules/@playwright/test/cli.js'), 'test', ...lifecycleConfig, '--list', '--reporter=json'],
      { cwd: frontend, windowsHide: true, encoding: 'utf8', env: { ...lifecycleEnv, PLAYWRIGHT_JSON_OUTPUT_NAME: listPath } });
    if (result.status !== 0) throw new Error('Lifecycle discovery failed');
    const collect = (report: any): any[] => [...(report.specs ?? []), ...(report.suites ?? []).flatMap(collect)];
    discovered = collect(JSON.parse(readFileSync(listPath, 'utf8'))).map(spec => spec.title);
    // Reject omissions/additions before executing any lifecycle case.
    assertLifecycleResults(discovered, discovered.map(title => ({ title, status: 'passed', retry: 0 })));
  }
  if (placesSuite) placesPhase = 'execution';
  browser = spawn(process.execPath, [resolve(frontend, 'node_modules/@playwright/test/cli.js'),
    'test', ...browserArgs, ...(protectedReceipt ? ['--workers=1', '--forbid-only', '--reporter=json,line'] : suite === 'lifecycle' ? ['--reporter=json,line'] : [])], {
    cwd: frontend, windowsHide: true, stdio: 'inherit', env: { ...process.env,
      [suite === 'places' ? 'PLACES_E2E_FIXTURE_PATH' : suite === 'place-links' ? 'PLACE_LINKS_E2E_FIXTURE_PATH' : suite === 'lifecycle' ? 'LIFECYCLE_E2E_FIXTURE_PATH' : suite === 'auth' ? 'AUTH_E2E_FIXTURE_PATH' : 'PROFILE_E2E_FIXTURE_PATH']: fixturePath,
      ...(protectedReceipt ? protectedReceipt.executionEnvironment({}, disposable) : suite === 'lifecycle' ? { PLAYWRIGHT_JSON_OUTPUT_NAME: join(artifacts!, 'execution.json') } : {}),
      PLAYWRIGHT_EXTERNAL_BASE_URL: origin },
  });
  const exitCode = await new Promise<number>((done) => browser!.once('exit', (code) => done(code ?? 1)));
  if (protectedReceipt) protectedReceipt.execution(exitCode, browser.signalCode, disposable);
  if (suite === 'lifecycle' && !protectedReceipt) {
    if (exitCode !== 0) throw new Error('Lifecycle browser child failed');
    const collect = (report: any): any[] => [...(report.specs ?? []), ...(report.suites ?? []).flatMap(collect)];
    const results = collect(JSON.parse(readFileSync(join(artifacts!, 'execution.json'), 'utf8'))).flatMap(spec => spec.tests.flatMap((test: any) => test.results.map((result: any) => ({ title: spec.title, status: result.status, retry: result.retry }))));
    assertLifecycleResults(discovered, results);
    const paths = ['tunes/scripts/profile-browser-fixture.ts', 'tunes/scripts/lifecycle-browser-support.ts', 'tunes/scripts/lifecycle-browser-guards.ts', 'tunes/server/auth/recoveryCallback.ts', 'tunes/package.json', 'explorers-earth/e2e/replatform/lifecycle.spec.ts', 'explorers-earth/e2e/replatform/lifecycle.playwright.config.ts'];
    lifecycleReceipt = { version: 'canonical-lifecycle-browser/v1', sourceCommit: commit, runId, sourceHashes: Object.fromEntries(paths.map(path => [path, createHash('sha256').update(readFileSync(join(root, path))).digest('hex')])), discovered, results, provider: 'simulated validateAuthorizationCode/getUserInfo only', runtime: 'separate protected lifecycle_runtime', postgres: { database, containerId: authority.containerId, imageId: authority.imageId }, cleanup: 'pending' };
  }
  return exitCode;
}
function reportOutbound(): string | undefined {
  if (!outbound) return undefined;
  const strapi = outbound.strapi();
  outbound.dispose();
  process.stdout.write(`${JSON.stringify({ noStrapiServer: { observed: outbound.seen.length, strapi: strapi.length, requests: strapi } })}\n`);
  return strapi.length ? `NO_STRAPI_SERVER_VIOLATION ${JSON.stringify(strapi)}` : undefined;
}
/** The no-Strapi lane installs, self-tests and poisons before the canonical app is composed, and reports on every exit path. */
async function run(): Promise<number> {
  if (suite !== 'no-strapi') return main();
  try {
    outbound = installOutboundMonitor();
    await selfTestOutboundMonitor(outbound);
    Object.assign(process.env, {
      STRAPI_URL: 'https://strapi.poison.invalid',
      STRAPI_FIXTURE_URL: 'https://strapi.poison.invalid',
      STRAPI_ACCESS_TOKEN: 'no-strapi-poison',
      STRAPI_ANALYTICS_ACCESS_TOKEN: 'no-strapi-poison',
      STRAPI_JWT_SECRET: 'no-strapi-poison',
    });
    return await main();
  } finally {
    noStrapiServerViolation = reportOutbound();
  }
}
const signal = () => { interrupted = true; stopChild(browser); stopChild(vite); };
process.once('SIGINT', signal);
process.once('SIGTERM', signal);
process.on('message', (message: unknown) => {
  const input = message as { type?: string; capability?: string };
  if (protectedReceipt && input.type === 'replatform-cancel' && input.capability === protectedReceipt.capability) signal();
});
try {
  process.exitCode = await run();
} catch (error) {
  process.stderr.write(`Profile E2E fixture failed: ${error instanceof Error ? error.message.replaceAll(disposable, '<fixture>') : 'unknown'}\n`);
  process.exitCode = 1;
} finally {
  const failures: string[] = [];
  const cleanup = async (label: string, action: () => unknown) => { try { await action(); } catch { failures.push(label); } };
  await cleanup('browser child', () => suite === 'lifecycle' || protectedReceipt ? stopLifecycleChild(browser) : stopChild(browser));
  await cleanup('Vite child', () => suite === 'lifecycle' || protectedReceipt ? stopLifecycleChild(vite) : stopChild(vite));
  await cleanup('API server', () => new Promise<void>((done, reject) => apiServer?.close(error => error ? reject(error) : done()) ?? done()));
  await cleanup('private lifecycle control', () => lifecycleControl?.close());
  await cleanup('private Places control', () => placesControl?.close());
  await cleanup('private Places storage', () => {
    if (!placesSuite) return;
    const path = relative(disposable, storageDirectory);
    if (!path || path.startsWith('..') || isAbsolute(path)) throw new Error('Owned storage cleanup escaped private fixture');
    assertPlacesStorageDirectory(storageDirectory);
    rmSync(storageDirectory, {recursive:true,force:true});
  });
  await cleanup('runtime pool', () => runtime?.end());
  await cleanup('seed pool', () => db?.end());
  await cleanup('attested owned database/container', async () => {
    if (authority) {
      const password = await readSecureMusicSecretFile(passwordFile, { mode: 'fixture' });
      await stopOwnedUatDatabase(authority, { dropDatabase: (owned) => dropOwnedDatabase(owned, password) });
    }
  });
  await cleanup('fixture secret', () => cleanupFixtureMusicTokenSecret(root, passwordFile));
  await cleanup('private fixture directory', () => rmSync(disposable, { recursive: true, force: true }));
  if (placesSuite && process.exitCode === 0) placesPhase = 'cleanup';
  if (protectedReceipt && authority) await cleanup('protected receipt qualification', () => protectedReceipt.finish(authority!, failures, interrupted));
  if (placesSuite && protectedReceipt && (process.exitCode !== 0 || failures.length || interrupted)) {
    const labels: Record<string,string> = {'browser child':'browser','Vite child':'vite','API server':'service-children','private lifecycle control':'control','private Places control':'control','private Places storage':'private-directory','runtime pool':'runtime-pool','seed pool':'migrator-pool','attested owned database/container':'owned-database','fixture secret':'private-directory','private fixture directory':'private-directory','protected receipt qualification':'receipt'};
    await cleanup('protected failure receipt', () => protectedReceipt.failure(placesPhase, [...new Set(failures.map(label => labels[label] ?? 'receipt'))], interrupted));
  }
  try { assertOwnedCleanup(failures); } catch (error) { process.exitCode = 1; process.stderr.write(`${(error as Error).message}\n`); }
  if (lifecycleReceipt && artifacts) { lifecycleReceipt.cleanup = failures.length ? { failed: failures } : 'owned database dropped; attested container removed; pools/control/children closed; secret removed'; writeFileSync(join(artifacts, 'receipt.json'), JSON.stringify(lifecycleReceipt, null, 2)); process.stdout.write(`Lifecycle receipt: ${join(artifacts, 'receipt.json')}\n`); }
  // A probe error and a server violation must both survive: the catch above printed the first.
  if (noStrapiServerViolation) { process.exitCode = 1; process.stderr.write(`${noStrapiServerViolation}\n`); }
  if (interrupted) process.exitCode = 130;
  if (process.connected) process.disconnect();
}
}
