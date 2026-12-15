// Usage: node schema-check.cjs [path/to/super-admin-v1-schema.dbml]
// Local DBML export and in-memory PostgreSQL probes. No application writes.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID: uuid } = require('node:crypto');
const { exporter } = require('@dbml/core');
const { PGlite } = require('@electric-sql/pglite');
const filename = process.argv[2] || path.join(__dirname,'../super-admin-v1-schema.dbml');
const data = fs.readFileSync(filename, 'utf8');
const v1 = data
  .replace(/\/\/ These contact records[\s\S]*?(?=\/\/ Private measurement)/, '')
  .replace(/^Ref: .*ops\.(?:outreach_recipients|invites|recommendation_mentions|delivery_attempts).*$/gm, '');

async function test(name, schema, expectedTables) {
  const ddl = exporter.export(schema, 'postgres');
  const stats = {
    tables: (ddl.match(/CREATE TABLE/g) || []).length,
    refs: (ddl.match(/FOREIGN KEY/g) || []).length,
    checks: (ddl.match(/CHECK/g) || []).length,
    indexes: (ddl.match(/CREATE (?:UNIQUE )?INDEX/g) || []).length,
  };
  console.log(name, stats);
  if (stats.tables !== expectedTables) throw Error('Check the deferred-table boundaries');
  const db = await PGlite.create();
  try {
    await db.exec(ddl);
    await exercise(db);
  } finally {
    await db.close();
  }
}

async function exercise(db) {
  const grant = uuid();
  let account = uuid();
  await db.query("INSERT INTO ops.admin_grants(id,environment,google_issuer,google_subject_digest,verified_email_digest,verified_email_ciphertext,pin_key_version,verified_at,provision_ref) VALUES ($1,'test','g','g','e','a',1,now(),gen_random_uuid())", [grant]);

  let passed = 0;
  const now = {sql: 'now()'};
  const later = {sql: "now()+interval '10 minutes'"};
  const old = {sql: "now()-interval '5 minutes'"};

  async function put(table, row, ok = true, fixture = false) {
    const params = [];
    const values = Object.values(row).map(v => v?.sql || '$' + params.push(v));
    const sql = 'INSERT INTO ops.' + table + '(' + Object.keys(row).join(',') + ') VALUES(' + values.join(',') + ')';
    try {
      await db.query(sql, params);
      if (!ok) throw Error('Unexpected acceptance ' + JSON.stringify(row));
    } catch (e) {
      if (ok || !['23503','23505','23514'].includes(e.code)) throw e;
    }
    if (!fixture) passed++;
  }

  const base = action_type => ({
    id: uuid(), actor_grant_id: grant, request_key: uuid(), request_digest: Buffer.from('a'),
    action_type, reason_code: 'test', preview_id: uuid(), preview_expires_at: later,
    target_type: 'account', target_id: account, subject_uuid: account,
    expected_target_version: 'r1', verified_at: now, requested_at: now,
    completed_at: now, receipt_state: 'applied', authority_receipt_ref: uuid(),
  });
  const link = (action = 'connect', prior = 'assignable', from = null, to = 'a') => ({
    ...base(action), expected_binding_version: 'r1', prior_binding_state: prior,
    proposed_binding_state: to ? 'connected' : 'disconnected',
    prior_user_id: from, proposed_user_id: to,
    proof_ref: to ? uuid() : null, proof_expires_at: to ? later : null,
  });
  const run = (d, ok) => put('actions', d, ok);
  const orig = link();
  await run(orig);
  await run(link('disconnect', 'connected', 'a', null));
  await run(link('reconnect', 'disconnected', 'a', 'a'));
  for (const prior of ['connected','disconnected']) {
    await run(link('replace_login', prior, 'a', 'b'));
  }
  for (const change of [
    {prior_user_id:'a'}, {proposed_user_id:null}, {proposed_user_id:'  '},
    {proof_ref:orig.proof_ref}, {proof_ref:null, proof_expires_at:null},
    {proof_expires_at:now}, {verified_at:old}, {expected_binding_version:''},
    {prior_binding_state:null}, {subject_uuid:null},
    {authority_receipt_ref:orig.authority_receipt_ref}, {authority_receipt_ref:null},
  ]) await run({...link(), ...change}, false);
  await run(link('reconnect','disconnected','a','b'), false);
  await run(link('replace_login','connected','a','a'), false);
  await run(link('disconnect','connected','a','a'), false);
  const bindingCases = passed;

  let prev = null, transitions = 0, preparingClaim = false;
  const src = uuid();
  async function step(action, ok = true, publicationId = action === 'publish_unclaimed' ? uuid() : null) {
    const t = {...base(action), reauth_ref: uuid(), expected_target_version: prev?.profile_revision || 'r0'};
    await put('actions',t,true,true); // Supporting decision for this transition.
    const d = {
      id: uuid(), account_id: account, event_type: action, action_id: t.id,
      authority_receipt_ref: t.authority_receipt_ref, source_kind: 'public_source',
      source_ref: src, purpose_code: 'test', publication_id: publicationId,
      reviewed_source_ref: action === 'publish_unclaimed' ? src : null,
      profile_revision: 'r' + (++transitions),
      occurred_at: '2020-01-01T01:00:' + String(transitions).padStart(2,'0') + 'Z',
      prior_id: prev?.id || null, prior_event_type: prev?.event_type || null,
      prior_revision: prev?.profile_revision || null, prior_at: prev?.occurred_at || null,
    };
    await put('profile_provenance', d, ok, preparingClaim);
    if (ok) prev = d;
    return d;
  }

  await step('create_draft');
  await step('unpublish_unclaimed', false);
  await step('review_unclaimed');
  await step('publish_unclaimed', false, null);
  const pub = await step('publish_unclaimed');
  const ticket = {
    source: 'contact', type: 'account_access', received_at: now, first_review_due_at: later,
    profile_request_kind: 'claim', submitted_account_id: account, submitted_publication_id: pub.publication_id,
  };
  await put('tickets', ticket);
  for (const change of [
    {submitted_account_id:uuid()}, {submitted_publication_id:uuid()},
    {submitted_account_id:null}, {source:'manual'},
  ]) await put('tickets', {...ticket, ...change}, false);

  await step('review_unclaimed', false);
  await step('unpublish_unclaimed');
  await step('publish_unclaimed', false);
  await step('review_unclaimed');
  await step('publish_unclaimed', false, pub.publication_id);
  await step('publish_unclaimed');
  await step('correct_unclaimed');
  await step('publish_unclaimed', false);
  await step('review_unclaimed');
  await step('publish_unclaimed');
  await step('remove_unclaimed');
  await step('review_unclaimed', false);
  const provenanceCases = transitions;
  const ticketCases = passed - bindingCases - provenanceCases;
  // Exclude fixture transitions used to reach the independent claim path.
  preparingClaim = true;
  const checks = {};
  let last = passed;
  function group(name) {
    checks[name] = passed - last;
    last = passed;
  }

  // Completing an independent claim must not require an admin action or ticket.
  account = uuid();
  prev = null;
  await step('create_draft');
  const outcome = () => ({
    id: uuid(), account_id: account, event_type: 'claim_completed', claim_ref: uuid(),
    authority_receipt_ref: uuid(), source_kind: 'claim', source_ref: uuid(), purpose_code: 'ownership',
    profile_revision: 'claimed', occurred_at: now, prior_id: prev.id, prior_event_type: prev.event_type,
    prior_revision: prev.profile_revision, prior_at: prev.occurred_at
  });
  await put('profile_provenance', outcome(), false);
  await step('review_unclaimed');
  await step('publish_unclaimed');
  const withdrawn = outcome();
  await step('unpublish_unclaimed');
  await put('profile_provenance', outcome(), false);
  await put('profile_provenance', withdrawn, false);
  await step('review_unclaimed');
  await step('publish_unclaimed');
  const claim = outcome();
  for (const patch of [
    {prior_revision: 'old'}, {account_id: uuid()}, {claim_ref: null}, {authority_receipt_ref: ''},
    {action_id: orig.id}, {source_kind: 'referral'}
  ]) await put('profile_provenance', {...claim, ...patch}, false);
  await put('profile_provenance', claim);
  await put('profile_provenance', outcome(), false);
  const hist = {source_event_ref: uuid(), actor: 'system', account_scope_ref: Buffer.from('scope'),
    event_type: 'claim_completed', next_member_ref: Buffer.from('claimant'), occurred_at: now,
    erase_after: {sql: "now() + interval '90 days'"}};
  await put('account_history', {...hist,next_member_ref:null}, false);
  await put('account_history', {...hist,user_scope_ref:Buffer.from('wrong')}, false);
  await put('account_history', hist);
  await put('account_history', hist, false);
  group('independentClaims');

  const founder = {
    id:uuid(), environment:'test', google_issuer:'testIssuer', google_subject_digest:Buffer.from('subject'),
    verified_email_digest:Buffer.from('email'), verified_email_ciphertext:Buffer.from('ciphertext'),
    pin_key_version:1, verified_at:now, provision_ref:uuid()
  };
  await put('admin_grants',founder,false);
  await put('admin_grants',{...founder,environment:'isolated-fixture'});
  const freshSession = () => ({
    id:uuid(), grant_id:grant, grant_version:1, token_digest:Buffer.from(uuid()),
    started_at:now, last_activity_at:now, verified_at:now, idle_expires_at:later,
    expires_at:{sql:"now()+interval '8 hours'"}
  });
  const session = freshSession();
  await put('admin_sessions',session);
  await put('admin_sessions',{...freshSession(),expires_at:{sql:"now()+interval '9 hours'"}},false);
  await put('admin_sessions',{...freshSession(),idle_expires_at:{sql:"now()+interval '16 minutes'"}},false);
  const attempt = () => ({
    grant_id:grant,grant_version:1,session_id:session.id,purpose:'reauthenticate',
    action_id:orig.id,bound_action_type:'connect',bound_target_id:orig.target_id,
    bound_preview_id:orig.preview_id,state_digest:Buffer.from(uuid()),nonce_digest:Buffer.from(uuid()),
    browser_binding_digest:Buffer.from('browser'),verifier_ciphertext:Buffer.from('encrypted'),
    expires_at:{sql:"now()+interval '4 minutes'"}
  });
  await put('auth_attempts',attempt());
  const other = {...freshSession(), grant_id:founder.id};
  await put('admin_sessions',other);
  await put('auth_attempts',{...attempt(),session_id:other.id},false);
  for (const patch of [{grant_version:2},{session_id:uuid()},{bound_target_id:uuid()},{expires_at:later}])
    await put('auth_attempts',{...attempt(),...patch},false);
  group('founderSessions');

  const verify = base('verify');
  await run(verify);
  const decision = {account_id:account,verified_by_action_id:verify.id,verified_at:now,evidence_ref:uuid()};
  await put('account_verifications',{...decision,evidence_ref:null},false);
  await put('account_verifications',{...decision,account_id:uuid()},false);
  await put('account_verifications',{...decision,revoked_at:now},false);
  await put('account_verifications',{...decision,invalidation_event_ref:uuid()},false);
  await put('account_verifications',decision);
  const invalidation = uuid();
  const erased = await db.query(`UPDATE ops.account_verifications
    SET evidence_ref=NULL, evidence_erased_at=now(), invalidation_event_ref=$1, revoked_at=now()
    WHERE account_id=$2 RETURNING id`, [invalidation,account]);
  if (erased.rows.length !== 1) throw Error('Expected one invalidated decision');
  const reverify = base('verify');
  await run(reverify);
  await put('account_verifications',{...decision,verified_by_action_id:reverify.id,evidence_ref:uuid()});
  group('verification');

  const list = uuid(), first = uuid();
  const hide = {...base('hide'),target_type:'list',target_id:list,subject_uuid:list};
  await run(hide);
  const hold = {id:first,target_id:list,target_type:'list',owner_account_id:account,
    imposed_by_action_id:hide.id,reason_code:'review',owner_notice_code:'hidden',review_due_at:later};
  await put('visibility_holds',{...hold,target_type:'guide'},false);
  await put('visibility_holds',{...hold,target_id:uuid()},false);
  await put('visibility_holds',{...hold,imposed_by_action_id:verify.id},false);
  await put('visibility_holds',hold);
  const again = {...base('hide'),target_type:'list',target_id:list,subject_uuid:list};
  const release = {...base('restore'),target_type:'list',target_id:list,subject_uuid:list,selected_hold_id:first};
  await run(again);
  await run(release);
  const another = {...hold,id:uuid(),imposed_by_action_id:again.id};
  await put('visibility_holds',{...another,released_at:now,released_by_action_id:release.id},false);
  await put('visibility_holds',another);
  const open = await db.query(`UPDATE ops.visibility_holds SET released_at=now(),released_by_action_id=$1
      WHERE id=$2 RETURNING id`, [release.id,first]);
  const effective = await db.query("SELECT id FROM ops.visibility_holds WHERE target_id=$1 AND released_at IS NULL", [list]);
  if (open.rows.length !== 1 || effective.rows.length !== 1 || effective.rows[0].id !== another.id)
    throw Error('Restore must preserve the other active hold');
  group('moderation');
  const audit = {environment:'test',actor:'founder',actor_grant_id:grant,action_id:orig.id,
    request_id:uuid(),event_type:'decision_applied',outcome_code:'applied'};
  await put('audit_events',{...audit,actor_grant_id:null},false);
  await put('audit_events',{...audit,action_id:null},false);
  await put('audit_events',audit);
  await put('audit_events',{...audit,request_id:uuid()},false);
  await run({...base('approve_outreach'),target_type:'person',approved_recipient_id:uuid(),signed_approval_ref:uuid()},false);
  group('auditAndOutreach');
  console.log('Passed', {bindingCases, provenanceCases, ticketCases, ...checks, total: passed});
}

(async () => {
  await test('Full', data, 22);
  await test('V1', v1, 18);
})().catch(e => {
  console.error(e.message, e.detail || '', e.diags?.slice(0,1) || '');
  process.exitCode = 1;
});
