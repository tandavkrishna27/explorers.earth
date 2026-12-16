import {randomUUID} from 'node:crypto';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {isolatedDatabase, phaseDatabase} from './database';
import {createMigrationDefinition, loadMusicMigrations, migrateMusicDatabase} from '../../db/migrate';
import {checkMusicDatabaseReadiness} from '../../db/readiness';
import {provisionMusicRuntimeLogin, verifyMusicRuntimeLogin} from '../../db/music-runtime-role';

describe.sequential('M1 command receipts',()=>{
  let db:Awaited<ReturnType<typeof phaseDatabase>>;
  beforeAll(async()=>{db=await phaseDatabase();},60_000);
  afterAll(async()=>{await db?.close();});
  const insert = `INSERT INTO command_receipts(user_id,operation,scope_id,request_id,action_id,payload_digest)
    VALUES ('actor','guide.edit',$1,$2,$3,decode(repeat('ab',32),'hex'))`;
  const complete = 'SELECT public.complete_phase1_command($1::uuid,$2::uuid,$3::bigint)';

  it('keeps pool and roster writes behind authenticated commands',async()=>{
    for(const table of ['participation_targets','participations']){
      await db.runtime.query('SELECT * FROM '+table+' WHERE false');
      await expect(db.runtime.query('INSERT INTO '+table+' DEFAULT VALUES')).rejects.toMatchObject({code:'42501'});
      await expect(db.runtime.query('UPDATE '+table+' SET revision=revision+1 WHERE false')).rejects.toMatchObject({code:'42501'});
      await expect(db.runtime.query('DELETE FROM '+table+' WHERE false')).rejects.toMatchObject({code:'42501'});
    }
    await expect(db.runtime.query(
      "SELECT phase1_write_participation($1,'actor','confirmed','no-session',NULL)",[randomUUID()]
    )).rejects.toMatchObject({code:'42501'});
  });

  it('receipt_survives_upgrade and failed migration resumes from the last committed file',async()=>{
    const {owner,close}=await isolatedDatabase();
    try {
      const prior=loadMusicMigrations().filter(m=>m.id<'0072');
      await migrateMusicDatabase(owner,{migrations:prior,testOnlyExpectedIds:prior.map(m=>m.id)});
      await owner.query("INSERT INTO auth_user(id,name,email) VALUES ('actor','Owner','actor@example.invalid')");
      const stale=await checkMusicDatabaseReadiness(owner);
      const failed=[...prior,createMigrationDefinition('0072_test_failure','CREATE TABLE partial_state(n int); SELECT 1/0')];
      await expect(migrateMusicDatabase(owner,{migrations:failed,testOnlyExpectedIds:failed.map(m=>m.id)})).rejects.toMatchObject({code:'22012'});
      expect((await owner.query("SELECT to_regclass('partial_state') AS partial")).rows[0].partial).toBeNull();
      const withCommands=loadMusicMigrations().filter(m=>m.id<'0073');
      await migrateMusicDatabase(owner,{migrations:withCommands,testOnlyExpectedIds:withCommands.map(m=>m.id)});
      const action=randomUUID(), result=randomUUID();
      const tx=await owner.connect();
      try {
        await tx.query('BEGIN');
        await tx.query(insert,[randomUUID(),randomUUID(),action]);
        await tx.query(complete,[action,result,4]);
        await tx.query('COMMIT');
      } finally { tx.release(); }
      await migrateMusicDatabase(owner);
      expect((await owner.query('SELECT action_id,result_ref,revision FROM command_receipts')).rows)
        .toEqual([{action_id:action,result_ref:result,revision:'4'}]);
      const fresh=await checkMusicDatabaseReadiness(db.owner);
      const upgraded=await checkMusicDatabaseReadiness(owner);
      expect([fresh.ready,upgraded.ready,stale.ready]).toEqual([true,true,false]);
      await owner.query('ALTER TABLE command_receipts ADD COLUMN unexpected text');
      expect((await checkMusicDatabaseReadiness(owner)).ready).toBe(false);
      await owner.query('ALTER TABLE command_receipts DROP COLUMN unexpected');
      expect((await checkMusicDatabaseReadiness(owner)).ready).toBe(true);
      await owner.query("UPDATE music_schema_migrations SET checksum=repeat('a',64) WHERE id='0072_phase1_commands'");
      expect((await checkMusicDatabaseReadiness(owner)).ready).toBe(false);
      await owner.query("DELETE FROM music_schema_migrations WHERE id='0072_phase1_commands'");
      expect((await checkMusicDatabaseReadiness(owner)).ready).toBe(false);
    } finally { await close(); }
  },60_000);

  it('second_provision_keeps_grants and completion is single-use',async()=>{
    const {owner,runtime,login}=db;
    await owner.query("INSERT INTO auth_user(id,name,email) VALUES ('actor','Owner','actor@example.invalid')");
    for (const cycle of [1,2]) {
      if (cycle===2) await provisionMusicRuntimeLogin(owner,login);
      await verifyMusicRuntimeLogin(owner,runtime,login);
      await expect(runtime.query("SELECT * FROM profile_claims")).rejects.toMatchObject({code:'42501'});
      expect((await runtime.query("SELECT public.phase1_claim_state('actor','no-session') AS state")).rows[0]).toEqual({state:null});
      const missing=randomUUID();
      expect((await runtime.query(`SELECT public.phase1_public('profile',$1) AS compatible,
        public.phase1_policy('profile',$1,NULL,NULL,NULL) AS policy,
        public.phase1_change_access($1,'actor','no-session',1,'public',false) AS changed`,[missing])).rows)
        .toEqual([{compatible:true,policy:null,changed:null}]);
      await expect(runtime.query("SELECT public.phase1_mirror('profile',$1)",[missing])).rejects.toMatchObject({code:'42501'});
      await expect(runtime.query("UPDATE phase1_policy_state SET mode='enforce'")).rejects.toMatchObject({code:'42501'});
      for (const table of ['phase1_policy_exceptions','phase1_policy_progress','phase1_policy_state']) {
        await expect(runtime.query('SELECT * FROM '+table)).rejects.toMatchObject({code:'42501'});
        await expect(runtime.query('INSERT INTO '+table+' DEFAULT VALUES')).rejects.toMatchObject({code:'42501'});
      }
      expect((await owner.query("SELECT mode FROM phase1_policy_state")).rows).toEqual([{mode:'off'}]);
      const action=randomUUID(), result=randomUUID();
      await runtime.query(insert,[randomUUID(),randomUUID(),action]);
      await expect(runtime.query("DELETE FROM command_receipts")).rejects.toMatchObject({code:'42501'});
      await expect(runtime.query("UPDATE command_receipts SET operation='other'")).rejects.toMatchObject({code:'42501'});
      await expect(runtime.query("SELECT public.retire_phase1_commands(5)")).rejects.toMatchObject({code:'42501'});
      await expect(runtime.query(complete,[action,result,-1])).rejects.toThrow();
      await expect(runtime.query(complete,[action,result,1])).rejects.toMatchObject({code:'23514'});
      const tx=await runtime.connect();
      const reserved=randomUUID();
      try {
        await tx.query('BEGIN');
        await tx.query(insert,[randomUUID(),randomUUID(),reserved]);
        await tx.query('SAVEPOINT invalid_revision');
        await expect(tx.query(complete,[reserved,result,-1])).rejects.toMatchObject({code:'23514'});
        await tx.query('ROLLBACK TO invalid_revision');
        await tx.query(complete,[reserved,result,1]);
        await tx.query('SAVEPOINT duplicate_completion');
        await expect(tx.query(complete,[reserved,randomUUID(),2])).rejects.toMatchObject({code:'23514'});
        await tx.query('ROLLBACK TO duplicate_completion');
        await tx.query('COMMIT');
      } finally { tx.release(); }
      await expect(runtime.query(complete,[reserved,randomUUID(),2])).rejects.toThrow();
      expect((await runtime.query('SELECT status,result_ref,revision FROM command_receipts WHERE action_id=$1',[reserved])).rows)
        .toEqual([{status:'complete',result_ref:result,revision:'1'}]);
      await expect(runtime.query(`INSERT INTO command_receipts SELECT user_id,operation,scope_id,gen_random_uuid(),
        gen_random_uuid(),payload_digest,result_ref,revision,expires_at,status FROM command_receipts WHERE status='complete' LIMIT 1`)).rejects.toMatchObject({code:'23514'});
      await owner.query("UPDATE command_receipts SET expires_at=now()-interval '1 second' WHERE action_id=$1",[reserved]);
      expect((await owner.query("SELECT retire_phase1_commands(1) AS n")).rows[0].n).toBe(1);
      expect((await runtime.query("SELECT status,result_ref,revision FROM command_receipts WHERE action_id=$1",[reserved])).rows)
        .toEqual([{status:'retired',result_ref:null,revision:null}]);
    }
  },45_000);

  // An unrelated capability can hold its own ACL without changing the runtime login graph.
  it.each([
    'SELECT ON TABLE public.connected_items',
    'SELECT ON TABLE public.place_menu_items',
    'EXECUTE ON FUNCTION public.phase1_check_connection()',
    'SELECT ON TABLE public.command_receipts',
    'SELECT ON TABLE public.invitations',
    'SELECT ON TABLE public.phase1_delivery_state',
    'SELECT ON TABLE public.deliveries',
    'EXECUTE ON FUNCTION public.phase1_dispatch(text,jsonb)',
    'EXECUTE ON FUNCTION public.phase1_share(text,text,text,uuid,jsonb)',
    'EXECUTE ON FUNCTION public.phase1_enqueue(uuid,uuid,uuid,bigint,text,jsonb)',
    'EXECUTE ON FUNCTION public.phase1_bell(text,text,uuid,integer,uuid)',
    'SELECT ON TABLE public.phase1_policy_state',
    'SELECT ON TABLE public.phase1_subject_quarantine',
    'SELECT ON TABLE public.live_endorsements',
    'SELECT ON TABLE public.experience_offerings',
    'SELECT ON TABLE public.experience_runs',
    'SELECT ON TABLE public.participation_targets',
    'SELECT ON TABLE public.participations',
    'EXECUTE ON FUNCTION public.phase1_lock_pool(uuid)',
    'EXECUTE ON FUNCTION public.phase1_lock_participation(uuid,text)',
    'EXECUTE ON FUNCTION public.phase1_lock_seat_context(uuid)',
    'EXECUTE ON FUNCTION public.phase1_seat_facts(uuid)',
    'EXECUTE ON FUNCTION public.phase1_timeline(text,text,text,bytea,uuid,timestamptz,integer,timestamptz,uuid,integer)',
    'EXECUTE ON FUNCTION public.phase1_write_participation(uuid,text,text,text,uuid)',
    'EXECUTE ON FUNCTION public.phase1_participant_invite_valid(uuid,text,uuid,integer)',
    'EXECUTE ON FUNCTION public.phase1_participant_share(text,text,text,uuid,jsonb)',
    'EXECUTE ON FUNCTION public.phase1_purge_attendance()',
    'EXECUTE ON FUNCTION public.phase1_sync_pool()',
    'EXECUTE ON FUNCTION public.phase1_guard_pool()',
    'EXECUTE ON FUNCTION public.phase1_count_seat()',
    'SELECT ON TABLE public.experience_sessions',
    'SELECT ON TABLE public.restricted_logistics',
    'EXECUTE ON FUNCTION public.phase1_date_identity()',
    'EXECUTE ON FUNCTION public.phase1_outline_day()',
    'EXECUTE ON FUNCTION public.phase1_run_bounds()',
    'EXECUTE ON FUNCTION public.phase1_save_run(text,uuid,uuid,uuid,bigint,jsonb)',
    'SELECT ON TABLE public.public_credits',
    'EXECUTE ON FUNCTION public.phase1_save_offering(text,uuid,uuid,uuid,bigint,bigint,jsonb)',
    ...['saved','saved_sources','saved_source_paths','saved_dishes','copied_entries','copy_sources'].map(name=>'SELECT ON TABLE public.'+name),
    'EXECUTE ON FUNCTION public.phase1_sync_subject(uuid)',
    'EXECUTE ON FUNCTION public.phase1_create_experience(uuid,uuid,text,jsonb)',
    'EXECUTE ON FUNCTION public.phase1_recommend_context(uuid,uuid,uuid,jsonb,text,boolean)',
    'EXECUTE ON FUNCTION public.complete_phase1_command(uuid,uuid,bigint)',
    'EXECUTE ON FUNCTION public.phase1_claim(text,text,text,uuid,jsonb)',
    'EXECUTE ON FUNCTION public.phase1_release_publisher(uuid,uuid)',
    'EXECUTE ON FUNCTION public.phase1_retire_publisher(uuid,text,uuid)',
    'EXECUTE ON FUNCTION public.phase1_claim_state(text,text)',
    'EXECUTE ON FUNCTION public.phase1_change_access(uuid,text,text,bigint,text,boolean)',
    'EXECUTE ON FUNCTION public.phase1_legacy_edit(text,uuid)',
    'EXECUTE ON FUNCTION public.phase1_policy(text,uuid,text,text,bytea)',
    'EXECUTE ON FUNCTION public.phase1_public(text,uuid)',
    'EXECUTE ON FUNCTION public.phase1_mirror(text,uuid)',
    'EXECUTE ON FUNCTION public.retire_phase1_commands(integer)',
    'EXECUTE ON FUNCTION public.phase1_default_policy()',
  ])('rejects a stray grantee after reprovision for %s',async permission=>{
    const {owner,runtime,login}=db;
    await owner.query(`GRANT ${permission} TO app_enrichment_worker`);
    try {
      await provisionMusicRuntimeLogin(owner,login);
      await expect(verifyMusicRuntimeLogin(owner,runtime,login)).rejects.toThrow(/privilege grant source/);
    } finally {
      await owner.query(`REVOKE ${permission} FROM app_enrichment_worker`);
    }
    await verifyMusicRuntimeLogin(owner,runtime,login);
  },30_000);

  it('requires the enrichment owner to hold only non-delegable public access',async()=>{
    const {owner,runtime,login}=db;
    const permission='EXECUTE ON FUNCTION public.phase1_public(text,uuid)';
    try {
      await owner.query(`REVOKE ${permission} FROM app_enrichment_worker_owner`);
      await expect(verifyMusicRuntimeLogin(owner,runtime,login)).rejects.toThrow(/privilege grant source/);
      await owner.query(`GRANT ${permission} TO app_enrichment_worker_owner WITH GRANT OPTION`);
      await expect(verifyMusicRuntimeLogin(owner,runtime,login)).rejects.toThrow(/privilege grant source/);
    } finally {
      await owner.query(`REVOKE GRANT OPTION FOR ${permission} FROM app_enrichment_worker_owner`);
      await owner.query(`GRANT ${permission} TO app_enrichment_worker_owner`);
    }
    await verifyMusicRuntimeLogin(owner,runtime,login);
  });

  it.each([
    ['command_receipts','command_receipts_pending'],
    ['creator_accounts','phase1_mirror_parent'],
    ['phase1_subject_state','phase1_guard_cutover'],
    ['recommendations','phase1_guard_parent'],
    ['recommendation_subjects','phase1_guard_subject'],
    ['live_endorsements','phase1_live_guard'],
    ['collection_items','phase1_sync_member'],
    ['experience_offerings','phase1_offering_identity'],
    ['experience_runs','phase1_date_identity'],
    ['experience_runs','phase1_run_bounds'],
    ['account_lifecycle_operations','phase1_purge_attendance'],
    ['experience_offerings','phase1_purge_attendance'],
    ['experience_runs','phase1_sync_pool'],
    ['experience_sessions','phase1_sync_pool'],
    ['participation_targets','phase1_guard_pool'],
    ['participations','phase1_count_seat'],
    ['experience_sessions','phase1_date_identity'],
    ['experience_steps','phase1_outline_day'],
    ['collection_items','order_copy_member'],
    ['saved','phase1_detach_saved'],
    ['copied_entries','guard_copy_entry'],
    ['copy_sources','guard_copy_source'],
    ['collections','phase1_mirror_parent'],
    ['entities','phase1_mirror_parent'],
    ['recommendations','phase1_mirror_parent'],
    ['collection_items','phase1_mirror_membership'],
    ['collection_list_links','phase1_mirror_membership'],
    ['collection_media','phase1_mirror_membership'],
    ['guide_collection_details','phase1_mirror_membership'],
    ['guide_sections','phase1_mirror_membership'],
    ['place_collection_details','phase1_mirror_membership'],
  ])('rejects a disabled guard on %s even without a change in grants',async(table,trigger)=>{
    await db.owner.query(`ALTER TABLE ${table} DISABLE TRIGGER ${trigger}`);
    try {
      await expect(verifyMusicRuntimeLogin(db.owner,db.runtime,db.login)).rejects.toThrow(/trigger/);
    } finally {
      await db.owner.query(`ALTER TABLE ${table} ENABLE TRIGGER ${trigger}`);
    }
  });
});
