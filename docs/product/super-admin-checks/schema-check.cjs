// Usage: node schema-check.cjs [path/to/super-admin-v1-schema.dbml]
// Local DBML export and in-memory PostgreSQL probes. No application writes.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID: uuid, randomBytes } = require('node:crypto');
const assert = require('node:assert/strict');
const digest = () => randomBytes(32);
const { exporter } = require('@dbml/core');
const { PGlite } = require('@electric-sql/pglite');
const filename = process.argv[2] || path.join(__dirname,'../super-admin-v1-schema.dbml');
const data = fs.readFileSync(filename, 'utf8');
const v1 = require('./launch-model.cjs')(data);

async function test(name, schema, expectedTables, installed = false) {
  const ddl = installed ? schema : exporter.export(schema, 'postgres');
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
    const columns = await db.query("SELECT table_name || '.' || column_name AS field FROM information_schema.columns WHERE table_schema='ops'");
    const fields = new Set(columns.rows.map(row => row.field));
    const required = [
      'admin_sessions.generation', 'auth_attempts.session_generation', 'auth_attempts.inspection_account_id',
      'auth_attempts.inspection_purpose_digest', 'actions.grant_version', 'actions.session_id',
      'actions.session_generation', 'actions.digest_version', 'actions.preview_ciphertext',
      'actions.selected_hold_version', 'tickets.preservation_ref', 'tickets.preservation_review_at',
      'tickets.preservation_released_at', 'ticket_contacts.acknowledged_sequence',
      'ticket_messages.requester_sequence', 'ticket_messages.opening_intent_digest',
      'ticket_events.actor_scope_digest', 'ticket_events.request_key', 'ticket_events.payload_digest',
      'visibility_holds.version', 'audit_events.hold_id', 'audit_events.hold_version',
      'account_history.source_namespace', 'account_history.recovery_outcome',
      'account_lifecycle_reviews.prior_operation_ref',
    ];
    assert.deepEqual(required.filter(key => !fields.has(key)), [], 'Missing launch bindings');
    const projection = (await db.query(`
      SELECT table_name AS relation, 'column' AS kind, column_name AS field,
        concat(data_type, ':', is_nullable, ':', column_default) AS definition
      FROM information_schema.columns WHERE table_schema='ops'
      UNION ALL
      SELECT conrelid::regclass::text, 'constraint', '', pg_get_constraintdef(oid)
      FROM pg_constraint WHERE connamespace='ops'::regnamespace
      UNION ALL
      SELECT tablename, 'index', '', indexdef FROM pg_indexes WHERE schemaname='ops'
      ORDER BY 1,2,3,4`)).rows;
    if (installed) {
      const {rows} = await db.query(`
        SELECT p.proname FROM pg_proc p, LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl
        WHERE p.pronamespace='ops'::regnamespace AND acl.grantee=0`);
      assert.deepEqual(rows,[],'Private routines must revoke PUBLIC execution');
      assert.equal((await db.query('SELECT count(*) AS n FROM ops.admin_grants')).rows[0].n,0);
    }
    await exercise(db,installed);
    return projection;
  } finally {
    await db.close();
  }
}

async function exercise(db,installed) {
  const grant = uuid();
  let account = uuid();
  await db.query("INSERT INTO ops.admin_grants(id,environment,google_issuer,google_subject_digest,verified_email_digest,verified_email_ciphertext,pin_key_version,verified_at,provision_ref) VALUES ($1,'test','g',$2,$3,'a',1,now(),gen_random_uuid())", [grant,digest(),digest()]);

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

  async function denied(sql,params) {
    await assert.rejects(db.query(sql,params),e => ['23503','23505','23514'].includes(e.code));
    passed++;
  }

  const freshSession = () => ({
    id:uuid(), grant_id:grant, grant_version:1, generation:1, token_digest:digest(),
    started_at:now, last_activity_at:now, verified_at:now, idle_expires_at:later,
    expires_at:{sql:"now()+interval '8 hours'"}
  });
  const session = freshSession();
  await put('admin_sessions',session,true,true);
  const base = action_type => ({
    id: uuid(), actor_grant_id: grant, request_key: uuid(), request_digest: digest(),
    grant_version:1, session_id:session.id, session_generation:1, digest_version:1,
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
  // The installed schema requires a reservation before dispatch. A simulated
  // successful action challenge consumes its own attempt and rotates the token.
  async function run(d, ok = true, fixture = false) {
    if (!installed || !['applied','pending'].includes(d.receipt_state)) return put('actions',d,ok,fixture);
    await db.exec('BEGIN');
    try {
      const intent = {...d,receipt_state:'previewed',verified_at:null,reauth_ref:null,authority_receipt_ref:null,
        requested_at:null,completed_at:null,preview_ciphertext:Buffer.from('synthetic')};
      if (d.reauth_ref) {
        intent.session_id = uuid();
        await put('admin_sessions',{...freshSession(),id:intent.session_id},true,true);
      }
      await put('actions',intent,true,true);
      if (d.reauth_ref) {
        await put('auth_attempts',{
          id:d.reauth_ref,grant_id:grant,grant_version:1,session_id:intent.session_id,session_generation:1,
          purpose:'reauthenticate',action_id:d.id,bound_action_type:d.action_type,bound_target_id:d.target_id,
          bound_preview_id:d.preview_id,state_digest:digest(),nonce_digest:digest(),browser_binding_digest:digest(),
          verifier_ciphertext:Buffer.from('synthetic'),expires_at:{sql:"now()+interval '4 minutes'"}
        },true,true);
        await db.query("UPDATE ops.auth_attempts SET consumed_at=now(),verifier_ciphertext=NULL WHERE id=$1",[d.reauth_ref]);
        await db.exec('SET CONSTRAINTS ALL DEFERRED');
        await db.query("UPDATE ops.admin_sessions SET generation=2,token_digest=$1 WHERE id=$2",[digest(),intent.session_id]);
        await db.query("UPDATE ops.actions SET session_generation=2,verified_at=now(),reauth_ref=$1 WHERE id=$2",[d.reauth_ref,d.id]);
        await db.query('DELETE FROM ops.auth_attempts WHERE id=$1',[d.reauth_ref]);
        await db.exec('SET CONSTRAINTS ALL IMMEDIATE');
      }
      await db.query(`UPDATE ops.actions SET receipt_state=$1,requested_at=now(),
        verified_at=CASE WHEN $2 THEN now()-interval '5 minutes' ELSE
          (SELECT verified_at FROM ops.admin_sessions WHERE id=session_id) END,
        completed_at=CASE WHEN $1='pending' THEN NULL ELSE now() END,
        preview_ciphertext=CASE WHEN $1='pending' THEN preview_ciphertext ELSE NULL END,
        authority_receipt_ref=$3 WHERE id=$4`,[d.receipt_state,d.verified_at===old,d.authority_receipt_ref,d.id]);
      if (!ok) throw Error('Unexpected decision acceptance: '+d.action_type);
      await db.exec('COMMIT');
    } catch (error) {
      await db.exec('ROLLBACK');
      if (ok || !['23503','23505','23514'].includes(error.code)) throw error;
    }
    if (!fixture) passed++;
  }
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
    await run(t,true,true); // Supporting decision for this transition.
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
  const hist = {source_event_ref: uuid(), source_namespace:'identity', actor: 'system', account_scope_ref: digest(),
    event_type: 'claim_completed', next_member_ref: digest(), occurred_at: now,
    erase_after: {sql: "now() + interval '90 days'"}};
  await put('account_history', {...hist,next_member_ref:null}, false);
  await put('account_history', {...hist,user_scope_ref:digest()}, false);
  await put('account_history', hist);
  await put('account_history', hist, false);
  group('independentClaims');

  const founder = {
    id:uuid(), environment:'test', google_issuer:'testIssuer', google_subject_digest:digest(),
    verified_email_digest:digest(), verified_email_ciphertext:Buffer.from('ciphertext'),
    pin_key_version:1, verified_at:now, provision_ref:uuid()
  };
  await put('admin_grants',founder,false);
  await put('admin_grants',{...founder,environment:'isolated-fixture'});
  await put('admin_sessions',freshSession());
  await put('admin_sessions',{...freshSession(),expires_at:{sql:"now()+interval '9 hours'"}},false);
  await put('admin_sessions',{...freshSession(),idle_expires_at:{sql:"now()+interval '16 minutes'"}},false);
  const previewLink = {...link(),receipt_state:'previewed',completed_at:null,verified_at:null,requested_at:null,
    authority_receipt_ref:null,preview_ciphertext:Buffer.from('synthetic')};
  await put('actions',previewLink,true,true);
  const attempt = () => ({
    grant_id:grant,grant_version:1,session_id:session.id,session_generation:1,purpose:'reauthenticate',
    action_id:previewLink.id,bound_action_type:'connect',bound_target_id:previewLink.target_id,
    bound_preview_id:previewLink.preview_id,state_digest:digest(),nonce_digest:digest(),
    browser_binding_digest:digest(),verifier_ciphertext:Buffer.from('encrypted'),
    expires_at:{sql:"now()+interval '4 minutes'"}
  });
  await put('auth_attempts',attempt());
  const other = {...freshSession(), grant_id:founder.id};
  await put('admin_sessions',other);
  await put('auth_attempts',{...attempt(),session_id:other.id},false);
  for (const patch of [{grant_version:2},{session_id:uuid()},{bound_target_id:uuid()},{expires_at:later}])
    await put('auth_attempts',{...attempt(),...patch},false);
  group('founderSessions');

  const inspection = () => ({
    ...attempt(), purpose:'inspection', inspection_account_id:account, inspection_purpose_digest:digest(),
    action_id:null, bound_action_type:null, bound_target_id:null, bound_preview_id:null,
  });
  const signIn = () => ({
    ...inspection(), purpose:'sign_in', session_id:null, session_generation:null,
    inspection_account_id:null, inspection_purpose_digest:null,
  });
  await put('auth_attempts', signIn());
  await put('auth_attempts', inspection());
  for (const patch of [{session_generation:null}, {session_generation:2}, {inspection_account_id:null},
    {inspection_purpose_digest:null}, {inspection_purpose_digest:Buffer.alloc(0)}, {purpose:'reauthenticate'},
    {action_id:orig.id}, {purpose:'sign_in'}, {consumed_at:later,verifier_ciphertext:null}])
    await put('auth_attempts', {...inspection(),...patch}, false);
  await put('auth_attempts', {...attempt(),inspection_account_id:account}, false);
  await put('auth_attempts', {...signIn(),session_generation:1}, false);
  await put('auth_attempts', {...signIn(),inspection_purpose_digest:digest()}, false);
  const otherSession = freshSession();
  await put('admin_sessions',otherSession);
  await put('auth_attempts', {...attempt(),session_id:otherSession.id}, false);
  const encrypted = Buffer.from('synthetic ciphertext');
  const preview = () => ({
    ...base('edit_profile'), requested_at:null, verified_at:null, completed_at:null,
    authority_receipt_ref:null, receipt_state:'previewed', preview_ciphertext:encrypted,
  });
  const frozen = preview();
  await run(frozen);
  for (const patch of [{digest_version:0}, {request_digest:Buffer.alloc(0)}, {preview_ciphertext:null},
    {preview_ciphertext:Buffer.alloc(0)}, {receipt_state:'expired'}, {session_generation:0},
    {request_key:frozen.request_key,request_digest:digest()}]) await run({...preview(),...patch},false);
  const pending = {...link(), receipt_state:'pending',completed_at:null,preview_ciphertext:encrypted};
  await run(pending);
  await run({...pending,id:uuid(),request_key:uuid(),preview_id:uuid(),proof_ref:uuid(),proposed_user_id:'other'},false);
  group('intent');

  const supportId = uuid();
  await put('tickets',{...ticket,id:supportId});
  await put('tickets',{...ticket,preservation_ref:uuid()},false);
  await put('tickets',{...ticket,preservation_released_at:now},false);
  const opening = {ticket_id:supportId, source:'contact', sender:'requester', audience:'requester',
    requester_sequence:1, opening_intent_digest:digest(), body_ciphertext:encrypted, dedupe_digest:digest(),
    payload_digest:digest(), received_at:now};
  await put('ticket_messages',opening);
  const secondId = uuid();
  await put('tickets',{...ticket,id:secondId});
  await put('ticket_messages',{...opening,ticket_id:secondId,dedupe_digest:digest()},false);
  const reply = {...opening,opening_intent_digest:null,sender:'founder',sender_grant_id:grant,dedupe_digest:digest()};
  await put('ticket_messages',reply,false);
  await put('ticket_messages',{...reply,requester_sequence:2,audience:'internal'},false);
  await put('ticket_messages',{...reply,requester_sequence:null,audience:'internal'});
  await put('ticket_messages',{...reply,requester_sequence:2,dedupe_digest:digest()});
  const contact = {ticket_id:supportId,auth_user_id:'synthetic',acknowledged_sequence:2};
  await put('ticket_contacts',{...contact,acknowledged_sequence:3},false);
  await put('ticket_contacts',contact);
  const event = {ticket_id:supportId,ticket_version:1,actor:'founder',actor_grant_id:grant,
    actor_scope_digest:digest(),request_key:uuid(),payload_digest:digest(),event_type:'triage',resulting_status:'new'};
  await put('ticket_events',event);
  await put('ticket_events',{...event,ticket_id:secondId,payload_digest:digest()},false);
  await put('ticket_events',{...event,ticket_id:secondId,request_key:uuid(),payload_digest:Buffer.alloc(0)},false);
  group('support');

  const recovery = {...hist,source_event_ref:uuid(),event_type:'recovery',next_member_ref:null,
    recovery_outcome:'failed',user_scope_ref:digest(),source_namespace:'identity'};
  await put('account_history',recovery);
  await put('account_history',{...recovery,source_namespace:'lifecycle',recovery_outcome:'succeeded'});
  for (const patch of [{event_type:'sign_in'}, {recovery_outcome:null}, {user_scope_ref:null},
      {account_scope_ref:null}, {source_namespace:''}, {recovery_outcome:'unverified'}])
    await put('account_history',{...recovery,source_event_ref:uuid(),...patch},false);
  group('recovery');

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
  const release = {...base('restore'),target_type:'list',target_id:list,subject_uuid:list,selected_hold_id:first,selected_hold_version:1};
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
  const renewal = {id:uuid(),environment:'test',actor:'founder',actor_grant_id:grant,request_id:uuid(),
    event_type:'hold_reviewed',outcome_code:'renewed',reason_code:'review',hold_id:another.id,
    hold_version:1,review_due_at:{sql:"now()+interval '7 days'"},request_key:uuid(),payload_digest:digest()};
  await put('audit_events',{...renewal,hold_version:null},false);
  await put('audit_events',{...renewal,event_type:'decision_applied',action_id:orig.id},false);
  await put('audit_events',{...renewal,hold_id:uuid()},false);
  await put('audit_events',renewal);
  await put('audit_events',{...renewal,id:uuid(),payload_digest:digest()},false);
  const renewed = installed ? await db.query('SELECT id FROM ops.visibility_holds WHERE id=$1 AND version=2 AND review_event_id=$2',[another.id,renewal.id]) : await db.query(`UPDATE ops.visibility_holds SET version=2,review_event_id=$1,reviewed_version=1,
    review_due_at=(SELECT review_due_at FROM ops.audit_events WHERE id=$1) WHERE id=$2 RETURNING id`, [renewal.id,another.id]);
  assert.equal(renewed.rows.length,1);
  await denied("UPDATE ops.visibility_holds SET review_event_id=$1,reviewed_version=1 WHERE id=$2", [renewal.id,first]);
  const stale = {...release,id:uuid(),preview_id:uuid(),request_key:uuid(),selected_hold_id:another.id};
  await run(stale);
  await denied("UPDATE ops.visibility_holds SET released_at=now(),released_by_action_id=$1 WHERE id=$2",[stale.id,another.id]);
  group('reviews');

  const deactivation = {...base('deactivate_account'),reauth_ref:uuid()};
  const schedule = {...base('schedule_account_deletion'),reauth_ref:uuid()};
  const cancellation = {...base('cancel_account_deletion'),reauth_ref:uuid()};
  for (const decision of [deactivation,schedule,cancellation]) await run(decision);
  const lifecycle = decision => ({id:uuid(),account_id:account,action_id:decision.id,
    transition:decision.action_type,authority_receipt_ref:decision.authority_receipt_ref,operation_ref:uuid()});
  const predecessor = row => ({prior_id:row.id,prior_transition:row.transition,prior_at:row.occurred_at,
    prior_operation_ref:row.operation_ref});
  const off = {...lifecycle(deactivation),occurred_at:'2026-01-01T00:00:00Z'};
  await put('account_lifecycle_reviews',off);
  const scheduled = {...lifecycle(schedule),...predecessor(off),occurred_at:'2026-01-02T00:00:00Z',
    eligible_at:'2026-02-01T00:00:00Z'};
  await put('account_lifecycle_reviews',scheduled);
  const cancel = {...lifecycle(cancellation),...predecessor(scheduled),occurred_at:'2026-01-03T00:00:00Z'};
  await put('account_lifecycle_reviews',cancel,false);
  await put('account_lifecycle_reviews',{...cancel,prior_operation_ref:null},false);
  await put('account_lifecycle_reviews',{...cancel,operation_ref:scheduled.operation_ref});
  group('lifecycle');
  const audit = {environment:'test',actor:'founder',actor_grant_id:grant,action_id:orig.id,
    request_id:uuid(),event_type:'decision_applied',outcome_code:'applied'};
  await put('audit_events',{...audit,actor_grant_id:null},false);
  await put('audit_events',{...audit,action_id:null},false);
  await put('audit_events',audit);
  await put('audit_events',{...audit,request_id:uuid()},false);
  await run({...base('approve_outreach'),target_type:'person'},false);
  group('auditAndOutreach');
  if (installed) {
    // SQL guards must keep durable receipts beyond session and challenge expiry.
    await put('actions',base('edit_profile'),false);
    await run({...preview(),session_id:uuid()},false);
    await put('admin_sessions',{...freshSession(),grant_version:2},false);
    await put('auth_attempts',{...signIn(),grant_version:2},false);
    const expired = {...signIn(),id:uuid(),created_at:{sql:"now()-interval '6 minutes'"},expires_at:{sql:"now()-interval '1 minute'"}};
    await put('auth_attempts',expired);
    await denied("UPDATE ops.auth_attempts SET consumed_at=created_at,verifier_ciphertext=NULL WHERE id=$1",[expired.id]);
    await db.query("DELETE FROM ops.auth_attempts WHERE id=$1",[expired.id]);
    await denied("UPDATE ops.admin_sessions SET generation=2 WHERE id=$1",[session.id]);
    await run({...preview(),grant_version:2},false);
    await run({...preview(),session_generation:2},false);
    await denied("UPDATE ops.actions SET request_digest=$1 WHERE id=$2",[digest(),frozen.id]);
    await denied("UPDATE ops.actions SET preview_ciphertext='changed' WHERE id=$1",[frozen.id]);
    await denied("UPDATE ops.actions SET expected_target_version='other' WHERE id=$1",[frozen.id]);
    await denied("UPDATE ops.actions SET target_id=$1::uuid::text,subject_uuid=$1::uuid WHERE id=$2",[uuid(),frozen.id]);
    const otherAccount = uuid();
    await run({...link('disconnect','connected','a',null),subject_uuid:otherAccount,target_id:otherAccount,
      receipt_state:'pending',preview_ciphertext:encrypted,completed_at:null},false);
    const inspect = {...inspection(),id:uuid()};
    await put('auth_attempts',inspect);
    await db.query('UPDATE ops.auth_attempts SET consumed_at=now(),verifier_ciphertext=NULL WHERE id=$1',[inspect.id]);
    await denied('UPDATE ops.auth_attempts SET consumed_at=now() WHERE id=$1',[inspect.id]);
    await denied('UPDATE ops.actions SET reauth_ref=$1,verified_at=now() WHERE id=$2',[inspect.id,frozen.id]);
    await put('audit_events',{...renewal,id:uuid(),hold_id:first,request_key:uuid()},false);
    await put('audit_events',{...renewal,id:uuid(),hold_version:3,request_key:uuid()},false);
    await denied("UPDATE ops.visibility_holds SET review_due_at=now()+interval '1 day' WHERE id=$1",[first]);
    await denied("UPDATE ops.visibility_holds SET review_due_at=now()+interval '1 day' WHERE id=$1",[another.id]);
    await put('ticket_messages',{...reply,dedupe_digest:digest(),requester_sequence:4},false);
    await put('ticket_messages',{...reply,dedupe_digest:digest(),requester_sequence:1,ticket_id:secondId},false);
    await denied("UPDATE ops.ticket_contacts SET auth_user_id='transferred' WHERE ticket_id=$1",[supportId]);
    await db.query("UPDATE ops.tickets SET primary_ticket_id=$1 WHERE id=$2",[supportId,secondId]);
    await denied("UPDATE ops.tickets SET primary_ticket_id=$1 WHERE id=$2",[secondId,supportId]);
    await denied("UPDATE ops.ticket_contacts SET acknowledged_sequence=1 WHERE ticket_id=$1",[supportId]);
    const preserve = {...event,ticket_version:2,request_key:uuid(),event_type:'preservation_started',
      preservation_ref:uuid(),review_due_at:'2099-01-01T00:00:00Z'};
    const protect = `UPDATE ops.tickets SET preservation_ref=$3,preservation_actor_grant_id=$1,version=2,
      preservation_started_at=now(),preservation_review_at=$4 WHERE id=$2`;
    const args = [grant,supportId,preserve.preservation_ref,preserve.review_due_at];
    await denied(protect,args);
    await put('ticket_events',preserve);
    await db.query(protect,args);
    await denied('DELETE FROM ops.ticket_contacts WHERE ticket_id=$1',[supportId]);
    await denied('UPDATE ops.ticket_messages SET body_ciphertext=NULL,redacted_at=now() WHERE ticket_id=$1',[supportId]);
    await denied('UPDATE ops.tickets SET preservation_ref=NULL,preservation_actor_grant_id=NULL,preservation_started_at=NULL,preservation_review_at=NULL WHERE id=$1',[supportId]);
    const releaseHold = "UPDATE ops.tickets SET version=3,preservation_released_at=now(),preservation_released_by=$1 WHERE id=$2";
    await denied(releaseHold,[grant,supportId]);
    await put('ticket_events',{...preserve,ticket_version:3,request_key:uuid(),event_type:'preservation_released'});
    await db.query(releaseHold,[grant,supportId]);
    await db.query('DELETE FROM ops.ticket_contacts WHERE ticket_id=$1',[supportId]);
    await put('auth_attempts',attempt());
    await denied("UPDATE ops.admin_sessions SET generation=2, token_digest=$1 WHERE id=$2",[digest(),session.id]);
    await db.query('DELETE FROM ops.auth_attempts WHERE session_id=$1',[session.id]);
    await db.query('UPDATE ops.admin_sessions SET generation=2,token_digest=$1 WHERE id=$2',[digest(),session.id]);
    await denied("UPDATE ops.actions SET receipt_state='pending',verified_at=(SELECT verified_at FROM ops.admin_sessions WHERE id=session_id),requested_at=now() WHERE id=$1",[frozen.id]);
    await db.query('DELETE FROM ops.admin_sessions WHERE id=$1',[session.id]);
    await db.query("UPDATE ops.actions SET receipt_state='expired',completed_at=now(),preview_ciphertext=NULL WHERE id=$1",[frozen.id]);
    assert.equal((await db.query("SELECT count(*) AS n FROM ops.actions WHERE id=$1 AND receipt_state='applied'",[orig.id])).rows[0].n,1);
    await denied("UPDATE ops.actions SET receipt_state='expired',completed_at=now(),preview_ciphertext=NULL WHERE id=$1",[pending.id]);
    await denied("UPDATE ops.actions SET receipt_state='applied',completed_at=now() WHERE id=$1",[pending.id]);
    const reconciled = await db.query("UPDATE ops.actions SET receipt_state='applied',completed_at=now(),preview_ciphertext=NULL WHERE id=$1 RETURNING id",[pending.id]);
    assert.equal(reconciled.rows.length,1);
    await denied("UPDATE ops.actions SET receipt_state='rejected' WHERE id=$1",[pending.id]);
    await run({...preview(),session_id:otherSession.id});
    await db.query('UPDATE ops.admin_grants SET revoked_at=now(),version=version+1 WHERE id=$1',[grant]);
    await run({...preview(),session_id:otherSession.id},false);
    await put('auth_attempts',{...signIn(),grant_version:2},false);
    await db.query('UPDATE ops.admin_sessions SET revoked_at=now() WHERE grant_id=$1',[grant]);
    group('transactionalGuards');
  }
  console.log('Passed', {bindingCases, provenanceCases, ticketCases, ...checks, total: passed});
}

(async () => {
  await test('Full', data, 22);
  const design = await test('V1', v1, 18);
  const ddl = ['0072_super_admin_foundation','0073_super_admin_operations','0074_super_admin_metrics']
    .map(name => fs.readFileSync(path.join(__dirname,'../../../tunes/migrations',name+'.sql'),'utf8')).join('\n');
  const installed = await test('Migrations', ddl, 18, true);
  assert.deepEqual(installed,design,'Review launch model and migration catalog differences');
})().catch(e => {
  console.error(e.message, e.detail || '', e.diags?.slice(0,1) || '', e.stack?.split('\n').slice(-5).join('\n'));
  process.exitCode = 1;
});
