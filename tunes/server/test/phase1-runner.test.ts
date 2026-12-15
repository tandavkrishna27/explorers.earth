import { startC10StandalonePostgres, stopC10StandalonePostgres } from '../../scripts/music-qualification-postgres';
import { describe, expect, it } from 'vitest';
import { Socket } from 'node:net';
import { IncomingMessage, ServerResponse } from 'node:http';
import { responseTracker } from '../../scripts/phase1-process';
import { resolve } from 'node:path';
import { assertEnvironment, assertInventory, parseSelection, readReport, selectCases, expectedInventory } from '../../scripts/phase1-browser-guards';
import { assertSqlCompletion, selectSqlFiles, sqlEnvironment } from '../../scripts/phase1-sql-fixture';
import { assertCleanState } from '../../../explorers-earth/e2e/phase1/descriptor';
import { checkout, sourceState, cleanup, confineSockets, isolated } from '../../scripts/phase1-process';

describe('Phase 1 mandatory inventory', () => {
  it('matches both scenario ledgers, keeps quoted fields and covers exactly the original findings', () => {
    expect(selectCases({ all: true })).toHaveLength(106);
    const rows = selectCases({ stage: 'M0' });
    expect(rows).toHaveLength(16);
    expect(rows[0].prerequisite).toContain('App, Product and Person');
    expect(expectedInventory(rows)).toHaveLength(19);
    expect(expectedInventory(selectCases({id:'UAT-008'}))).toHaveLength(3);
    expect(expectedInventory(selectCases({id:'UAT-017'}))).toHaveLength(2);
    expect(()=>expectedInventory(selectCases({all:true}))).toThrow();
    expect(parseSelection(['--case', 'UAT-001'])).toEqual({ id: 'UAT-001' });
    expect(() => selectCases({ id: 'BAD' })).toThrow();
  });
  it('requires G01 for M1 with all eight historical categories, the second Apps list and access controls', () => {
    const stage = expectedInventory(selectCases({stage:'M1'}));
    expect(stage).toEqual(expectedInventory(selectCases({id:'G01'})));
    const pairs = ['movies','books','games','apps','products','people','places','guides'];
    expect(stage.map(row=>row.variant).sort()).toEqual([
      ...pairs.map(category=>category+' current and previous slugs'),
      'second apps list and unknown slug', 'held handle', 'private list and previous slug', 'protected routes',
    ].sort());
    expect(stage.every(row=>row.fixture==='guest-other-owner')).toBe(true);
  });
  it('requires the A03 owner, guest and unrelated login on the enabled policy fixture', () => {
    expect(expectedInventory(selectCases({id:'A03'}))).toEqual([{
      id:'A03',stage:'M2',project:'chromium',spec:'journeys-privacy.spec.ts',
      variant:'list access review and revocation',fixture:'guest-other-owner',
    }]);
  });
  it('requires separate unbound logins and complete identity journeys without claiming all of M2', () => {
    const profiles = expectedInventory(selectCases({id:'A01'}));
    const publishing = expectedInventory(selectCases({id:'A02'}));
    expect(profiles.map(row=>row.variant)).toEqual([
      'profile return, visitor menu and sign out',
      'dashboard return and cancelled sign-in',
      'owner history and account change after logout',
    ]);
    expect(publishing.map(row=>row.variant)).toEqual(['Personal','Creator','Business'].map(type=>type+' publication and type changes'));
    for (const row of [...profiles,...publishing]) {
      expect(row).toMatchObject({stage:'M2',project:'chromium',spec:'journeys-auth.spec.ts',fixture:'guest-viewer-other-owner'});
    }
    for (const id of ['G02','G05']) {
      expect(expectedInventory(selectCases({id}))).toContainEqual(expect.objectContaining({
        id,stage:'M2',project:'chromium',fixture:'guest-other-owner',
      }));
    }
    expect(()=>expectedInventory(selectCases({stage:'M2'}))).toThrow(/missing required variant.*G06.*G09/);
  });
  it.each([[], ['--stage', 'M4', '--all'], ['--case', 'UAT-011'], ['--all', '--ack'], ['--stage', '']].map(args => ({ args })))('fails closed for $args', ({ args }) => {
    expect(() => parseSelection(args)).toThrow();
  });
  it.each(['DATABASE_URL', 'DATABASE_URL_TEST', 'DOCKER_HOST', 'DOCKER_CONTEXT', 'GATE_PROD', 'PLAYWRIGHT_EXTERNAL_BASE_URL', 'PHASE1_DESCRIPTOR', 'MUSIC_C6_POSTGRES_TEST', 'VITE_API_URL', 'EXPLORERS_PHASE1_WRITES'])('refuses ambient %s', key => {
    expect(() => assertEnvironment({ [key]: 'unexpected' })).toThrow();
  });
  it('rejects prior browser cookies and local state', () => {
    assertCleanState({cookies:[], origins:[]});
    expect(()=>assertCleanState({cookies:[{}], origins:[]})).toThrow();
    expect(()=>assertCleanState({cookies:[], origins:[{}]})).toThrow();
  });
  it('blocks connections to unowned ports and fails teardown if one was attempted', () => {
    const restore=confineSockets([58123]);
    try { expect(()=>new Socket().connect(1,'127.0.0.1')).toThrow(/blocked/); }
    finally { expect(restore).toThrow(/egress/); }
  });
  it.each([
    { commandPassed:true, cleaned:true }, { commandPassed:false, cleaned:true },
    { commandPassed:true, cleaned:false }, { commandPassed:false, cleaned:false },
  ])('records commandPassed=$commandPassed independently of cleaned=$cleaned', async expected => {
    const receipt = { commandPassed:false, cleaned:false };
    const result = isolated(async dispose => {
      dispose('owned database', async () => { if (!expected.cleaned) throw Error('still present'); });
      if (!expected.commandPassed) throw Error('assertion failed');
    }, receipt);
    if (expected.commandPassed && expected.cleaned) await result;
    else if (expected.commandPassed) await expect(result).rejects.toThrow(/owned database/);
    else if (expected.cleaned) await expect(result).rejects.toThrow(/assertion failed/);
    else await expect(result).rejects.toBeInstanceOf(AggregateError);
    expect(receipt).toEqual(expected);
  });
  const row = {id:'UAT-008', stage:'M0', project:'chromium', variant:'saved', spec:'regression-notes.spec.ts', fixture:'owner'};
  const result = { ...row, status:'passed', retry:0 };
  it('rejects missing, repeated, renamed, retried, skipped and foreign tests', () => {
    assertInventory([row], [row], [result]);
    expect(() => assertInventory([], [], [])).toThrow();
    expect(() => assertInventory([row], [], [result])).toThrow();
    expect(() => assertInventory([row], [row], [])).toThrow();
    expect(() => assertInventory([row], [row, row], [result])).toThrow();
    for (const change of [{variant:'saved again'}, {project:'other'}, {spec:'other'}, {status:'skipped'}, {retry:1}, {status:'failed'}]) {
      expect(() => assertInventory([row], [row], [{...result, ...change}])).toThrow();
    }
    expect(() => readReport({ suites: [], errors:[{}] }, [row], false)).toThrow();
  });
  it('keeps only redacted route observations and requires all three G01 viewers', () => {
    const held = expectedInventory(selectCases({id:'G01'})).find(row=>row.variant==='held handle')!;
    const routes = ['guest','other','owner'].map(role=>role+' held 404 308 new-handle');
    const report = (observations: string[])=>({
      errors:[], suites:[{specs:[{title:'[G01] held handle',file:held.spec,tests:[{
        projectName:held.project, expectedStatus:'passed', results:[{status:'passed',retry:0,
          annotations:[{type:'private',description:'ignored'},...observations.map(description=>({type:'route',description}))],
        }],
      }]}]}],
    });
    const read = (observations:string[])=>readReport(report(observations),[held],false);
    expect(read(routes)).toEqual([{...held,status:'passed',retry:0,routes}]);
    expect(()=>read(routes.slice(1))).toThrow();
    expect(()=>read([routes[0],routes[0],routes[2]])).toThrow();
    expect(()=>read([...routes,'guest /unknown 404 404 same'])).toThrow();
  });
  it('drains all in-flight responses, including an aborted navigation, before closing the case database', async () => {
    const pending=responseTracker();
    const response=()=>new ServerResponse(new IncomingMessage(new Socket()));
    const first=response(), second=response();
    pending.observe(first);
    pending.observe(second);
    let done=false;
    const drain=pending.drain().then(()=>{ done=true; });
    first.emit('finish');
    first.emit('close');
    await new Promise<void>(resolve=>setImmediate(resolve));
    expect(done).toBe(false);
    second.emit('close');
    await drain;
    expect(done).toBe(true);
    expect(pending.failed()).toBe(false);
    const failed=response();
    pending.observe(failed);
    failed.statusCode=503;
    failed.emit('finish');
    await pending.drain();
    expect(pending.failed()).toBe(true);
  });

  it('checks the current checkout and surfaces teardown failures after attempting every action', async () => {
    expect(() => checkout('a'.repeat(40))).toThrow();
    expect(sourceState('')).toBe('committed');
    for (const entry of [' M app.ts', 'A  test.ts', '?? new.ts']) expect(sourceState(entry)).toBe('working-copy');
    const attempted: string[] = [];
    await expect(cleanup([['first', () => { throw Error('cleanup failed'); }], ['second', () => attempted.push('second')]])).rejects.toThrow(/first/);
    expect(attempted).toEqual(['second']);
  });
});

describe('Phase 1 scoped SQL', () => {
  const file = 'server/test/migrations/music-migration.integration.test.ts';
  it('expands only existing collected integration suites', () => {
    expect(selectSqlFiles([file])).toEqual([file]);
    expect(selectSqlFiles(['server/test/migrations/'])).toContain(file);
    for (const args of [[], [file,file], ['--all'], ['server/test/../test/file.integration.test.ts'],
      ['server/test/absent.integration.test.ts'], ['server/test/'], ['server/test/migrations/app-enrichment-retention.integration.test.ts']]) {
      expect(() => selectSqlFiles(args)).toThrow();
    }
  });
  it('scopes C6 to the explorers child and forbids inherited target overrides', () => {
    const authority = { commit:'a'.repeat(40), port:57234, containerId:'b'.repeat(64), imageId:'sha256:'+'c'.repeat(64), contextHost:'unix:///var/run/docker.sock', owned:true as const };
    expect(sqlEnvironment({}, authority, 'secret', [file]).MUSIC_C6_POSTGRES_TEST).toBeUndefined();
    expect(sqlEnvironment({}, authority, 'secret', ['server/test/explorers/guides.integration.test.ts'])).toMatchObject({ MUSIC_C6_POSTGRES_TEST:'1', MUSIC_C5_POSTGRES_TEST:'1' });
    expect(() => sqlEnvironment({ DOCKER_HOST:'tcp://other' }, authority, 'secret', [file])).toThrow();
  });
  it('rejects missing suites and skipped C5/C6 assertions even on a green exit', () => {
    const report = (status:string) => ({ success:true, testResults:[{name:resolve(file),status:'passed',assertionResults:[{status}]}] });
    assertSqlCompletion([file], report('passed'));
    expect(() => assertSqlCompletion([file], {success:true,testResults:[]})).toThrow();
    for (const status of ['skipped','failed','pending','todo']) expect(() => assertSqlCompletion([file], report(status))).toThrow();
  });
});

describe('Phase 1 disposable PostgreSQL storage', () => {
  const commit='a'.repeat(40), containerId='b'.repeat(64), imageId='sha256:'+'c'.repeat(64);
  const contextHost='unix:///var/run/docker.sock', data='/var/lib/postgresql/data';
  const input={commit,port:58000,passwordFile:'/fixture/secret',disposableStorage:true as const};
  function fixture() {
    const mutations:string[][]=[];
    const inspect={
      Id:containerId,Name:'/music-c10-qualification-'+commit.slice(0,7)+'-pg15',Image:imageId,
      Config:{Image:'postgres:15-alpine',Labels:{
        'com.explorers.music.c10-qualification':'true','com.explorers.music.owner':'task10','com.explorers.music.commit':commit,
      }},
      State:{Running:true,Health:{Status:'healthy'}},
      HostConfig:{PortBindings:{'5432/tcp':[{HostIp:'127.0.0.1',HostPort:'58000'}]},
        AutoRemove:true,Tmpfs:{[data]:'rw,noexec,nosuid,size=2147483648'}},
      Mounts:[{Type:'bind',Destination:'/run/secrets/music-c10-postgres-password'}],
    };
    const docker={
      dockerRead:(args:string[])=>{
        if (args[0]==='context') return args[1]==='show' ? 'default' : JSON.stringify(contextHost);
        if (args.includes('image')) return imageId;
        if (args.includes('inspect') && args.includes(containerId)) return JSON.stringify(inspect);
        throw Error('Unexpected Docker read');
      },
      dockerOptionalRead:()=>undefined,
      dockerRun:(args:string[])=>{ mutations.push(args);return containerId; },
      healthyInspect:async()=>inspect,
    };
    return {mutations,inspect,docker};
  }

  it('places data in tmpfs and removes anonymous volumes only with the owned container',async()=>{
    const {mutations,docker}=fixture();
    const authority=await startC10StandalonePostgres(input,docker);
    expect(mutations[0]).toContain('--rm');
    expect(mutations[0].join(' ')).toContain('--tmpfs '+data+':rw,noexec,nosuid,size=2147483648');
    await stopC10StandalonePostgres(authority,docker);
    expect(mutations.slice(1)).toEqual([['--host',contextHost,'rm','--force','--volumes',containerId]]);
  });

  it('removes only the newly created container and its anonymous volumes on failed startup',async()=>{
    const {mutations,docker,inspect}=fixture();
    inspect.HostConfig.AutoRemove=false;
    await expect(startC10StandalonePostgres(input,docker)).rejects.toThrow(/storage/);
    expect(mutations.slice(1)).toEqual([['--host',contextHost,'rm','--force','--volumes',containerId]]);
  });

  it('never removes a container with changed storage or a different Docker endpoint',async()=>{
    const {mutations,docker,inspect}=fixture();
    const authority=await startC10StandalonePostgres(input,docker);
    await expect(stopC10StandalonePostgres({...authority,contextHost:'unix:///run/user/123/docker.sock'},docker)).rejects.toThrow();
    inspect.Mounts.push({Type:'volume',Destination:data});
    await expect(stopC10StandalonePostgres(authority,docker)).rejects.toThrow(/storage/);
    expect(mutations).toHaveLength(1);
  });
});
