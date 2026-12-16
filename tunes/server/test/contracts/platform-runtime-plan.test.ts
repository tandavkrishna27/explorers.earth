import {test} from 'vitest';
import {readFileSync} from 'node:fs';
import {assertRestartQualification} from '../../../../scripts/platform-runtime-smoke-contract.mjs';
import assert from 'node:assert/strict';
import {buildLocalRuntimePlan, planHostedRuntime, validateApiEnvironment} from '../../../../scripts/platform-runtime-plan.ts';
const digest='sha256:'+ 'a'.repeat(64);
const fixture=()=>({authority:'synthetic-local-only' as const,origin:'https://qa.platform.invalid',project:'platform-rehearsal',apiImage: 'ghcr.io/tandavkrishna27/explorers-api@'+digest,webImage:'ghcr.io/tandavkrishna27/explorers-web@'+digest,commit:'b'.repeat(40),database:'platform_qa',runtimeRole:'platform_login',migratorRole:'platform_owner',files:{runtimePassword:'/owned/runtime',migratorPassword:'/owned/migrator',apiEnvironment:'/owned/api.env',publicConfig:'/owned/public.json',runtimeSource:'/owned/runtime-source',webTemplate:'/owned/index.html',tls:'/owned/tls',routing:'/owned/routing.yml'},attestationKey:'synthetic-only-not-a-release-key-123456789'});
test('hosted planning cannot manufacture authority',()=>assert.throws(()=>planHostedRuntime({},{}),/./));
test('canonical graph isolates authority and orders migration',()=>{const p=buildLocalRuntimePlan(fixture());assert.equal(p.releaseQualified,false); assert.equal(p.compose.services.api.environment.EXPLORERS_API_MODE,'canonical');assert.equal(p.compose.services.api.depends_on.migrate.condition,'service_completed_successfully');assert.equal(p.compose.services.api.ports,undefined);assert.equal(p.compose.services.postgres.ports,undefined);assert.ok(!JSON.stringify(p.compose.services.api).includes('/owned/migrator'));assert.equal(p.compose.services.web.volumes[0],'runtime-web:/runtime-web:ro');});
test('the generated local graph and restart smoke require the same candidate journal', () => {
  const plan = buildLocalRuntimePlan(fixture());
  const reference = readFileSync(new URL('../../../../deploy/platform.compose.yml', import.meta.url), 'utf8');
  assert.deepEqual(plan.compose, JSON.parse(reference.slice(reference.indexOf('{'))));
  const currentId = plan.compose.services.migrate.environment.MUSIC_MIGRATION_MARKER;
  assert.equal(currentId, '0098_phase1_trip_recommendations');
  assert.equal(plan.schemaVersion, 98);
  const session = {status: 200, headers: {'cache-control': 'no-store', 'content-type': 'application/json'}, body: 'null'};
  const schema = {ready: true, currentId, currentChecksum: 'a'.repeat(64), schemaChecksum: 'b'.repeat(64)};
  assertRestartQualification({healthy: true, session, schema, roleCount: 1}, schema);
  for (const stale of ['0038_explorers_movie_media', '0071_explorers_samples', '0072_phase1_commands', '0073_phase1_access', '0074_phase1_viewer', '0075_phase1_policy', '0076_phase1_delivery', '0077_phase1_sharing', '0078_phase1_claims']) {
    const historical = {...schema, currentId: stale};
    assert.throws(() => assertRestartQualification({healthy: true, session, schema: historical, roleCount: 1}, historical), /CANONICAL_SCHEMA_VERSION_INVALID/);
  }
});
for(const [key,value] of Object.entries({authority:'release',origin:'https://explorers.earth',apiImage:'api:latest',webImage:'web:latest',commit:'main',runtimeRole:'postgres',migratorRole:'platform_login',project:'../prod'}))test('reject unsafe '+key,()=>assert.throws(()=>buildLocalRuntimePlan({...fixture(),[key]:value} as any)));
test('credentials cannot alias',()=>{const f=fixture();f.files.runtimePassword=f.files.migratorPassword;assert.throws(()=>buildLocalRuntimePlan(f));});
test('missing protected paths fail closed',()=>{const f=fixture();f.files.apiEnvironment='';assert.throws(()=>buildLocalRuntimePlan(f));});
test('proxy routes exact api and socket boundaries without external fallback',()=>{const p=buildLocalRuntimePlan(fixture());const r=p.routing.http.routers;assert.match(r.api.rule,/PathPrefix\(`\/api\/`\)/);assert.match(r.api.rule,/Path\(`\/api`\)/);assert.equal(p.routing.http.services.api.loadBalancer.servers[0].url,'http://api:5000');assert.equal(p.compose.services.proxy.volumes.some((v:string)=>v.includes('docker.sock')),false);assert.equal(p.capabilities.musicSocket,'not-delivered');});
test('nginx retains its finite initialization capabilities and gates proxy health',()=>{const p=buildLocalRuntimePlan(fixture());assert.deepEqual(p.compose.services.web.cap_add,['CHOWN','SETUID','SETGID','NET_BIND_SERVICE']);assert.equal(p.compose.services.proxy.depends_on.web.condition,'service_healthy');assert.ok(p.compose.services.web.healthcheck);});
const apiEnv={EXPLORERS_AUTH_SECRET:'a'.repeat(32),GOOGLE_CLIENT_ID:'synthetic',GOOGLE_CLIENT_SECRET:'synthetic',EXPLORERS_MEDIA_S3_BUCKET:'synthetic-qa-bucket',EXPLORERS_MEDIA_S3_REGION:'us-east-1',AWS_ACCESS_KEY_ID:'synthetic',AWS_SECRET_ACCESS_KEY:'synthetic'};
test('API-only approved injection requires exact allowlist',()=>{assert.doesNotThrow(()=>validateApiEnvironment(apiEnv));});
for(const key of ['DATABASE_URL','NODE_OPTIONS','EXPLORERS_MEDIA_LOCAL_ROOT','EXPLORERS_MEDIA_ENVIRONMENT','STRAPI_URL','EXPLORERS_PUBLIC_ORIGIN'])test('reject environment authority override '+key,()=>assert.throws(()=>validateApiEnvironment({...apiEnv,[key]:'forbidden'})));
test('missing provider reference never resolves by ambient fallback',()=>assert.throws(()=>validateApiEnvironment({...apiEnv,GOOGLE_CLIENT_SECRET:''})));
