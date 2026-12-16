import {randomBytes, randomUUID} from 'node:crypto';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {isolatedDatabase, phaseDatabase} from './database';
import {loadMusicMigrations,migrateMusicDatabase} from '../../db/migrate';
import {provisionMusicRuntimeLogin,verifyMusicRuntimeLogin} from '../../db/music-runtime-role';

describe.sequential('Phase 1 access expansion',()=>{
  let db:Awaited<ReturnType<typeof phaseDatabase>>;
  const account=randomUUID(), other=randomUUID(), book=randomUUID(), list=randomUUID(), rec=randomUUID();
  const target=randomUUID(), actor='alice';
  const token=()=>randomBytes(32);
  beforeAll(async()=>{
    db=await phaseDatabase();
    const p=db.owner;
    await p.query("INSERT INTO auth_user(id,name,email) VALUES ('alice','Alice','a@example.invalid'),('bob','Bob','b@example.invalid')");
    await p.query("INSERT INTO creator_accounts(id) VALUES ($1),($2)",[account,other]);
    await p.query("INSERT INTO entities(id,kind,title,origin) VALUES ($1,'book','Remote','manual')",[book]);
    await p.query("INSERT INTO collections(id,account_id,category,title,slug,display_order) VALUES ($1,$2,'books','Reading','reading',0)",[list,account]);
    await p.query("INSERT INTO recommendations(id,account_id,category,entity_id) VALUES ($1,$2,'books',$3)",[rec,account,book]);
  },60_000);
  afterAll(async()=>{await db?.close();});

  it('one_target_per_parent and scope_is_immutable. Existing rows do not automatically appear',async()=>{
    const p=db.owner;
    expect((await p.query("SELECT * FROM content_targets")).rowCount).toBe(0);
    await expect(p.query("INSERT INTO content_targets(kind,entity_id,profile_id) VALUES ('entity',$1,$2)",[book,account])).rejects.toMatchObject({code:'23514'});
    await expect(p.query("INSERT INTO content_targets(kind,entity_id) VALUES ('profile',$1)",[book])).rejects.toMatchObject({code:'23514'});
    await p.query("INSERT INTO content_targets(kind,entity_id) VALUES ('entity',$1)",[book]);
    await p.query("INSERT INTO content_targets(kind,profile_id) VALUES ('profile',$1)",[account]);
    await p.query("INSERT INTO content_targets(id,kind,collection_id) VALUES ($1,'collection',$2)",[target,list]);
    await p.query("INSERT INTO content_targets(kind,recommendation_id) VALUES ('recommendation',$1)",[rec]);
    expect((await p.query('SELECT kind FROM content_targets ORDER BY kind')).rows.map(r=>r.kind))
      .toEqual(['collection','entity','profile','recommendation']);
    await expect(p.query("INSERT INTO content_targets(kind,collection_id) VALUES ('collection',$1)",[list])).rejects.toMatchObject({code:'23505'});
    await expect(p.query("UPDATE content_targets SET profile_id=$1 WHERE kind='profile'",[other])).rejects.toMatchObject({code:'23514'});
    await expect(p.query("UPDATE content_targets SET id=gen_random_uuid() WHERE id=$1",[target])).rejects.toMatchObject({code:'23514'});
    expect((await p.query("SELECT * FROM resource_access WHERE audience='public'")).rowCount).toBe(0);
    await expect(p.query("UPDATE resource_access SET audience='link' WHERE target_id=$1",[target])).rejects.toMatchObject({code:'23514'});
    expect((await p.query('SELECT audience FROM resource_access WHERE target_id=$1',[target])).rows).toEqual([{audience:'private'}]);
    await expect(p.query("INSERT INTO resource_access(target_id) VALUES ($1)",[target])).rejects.toMatchObject({code:'23505'});
  });

  it('one_current_grant requires exact invitation, recipient, role and target',async()=>{
    const p=db.owner;
    const link="INSERT INTO share_links(target_id,digest,key_version) VALUES ($1,$2,1)";
    await p.query(link,[target,token()]);
    await expect(p.query(link,[target,token()])).rejects.toMatchObject({code:'23505'});
    await p.query("UPDATE share_links SET revoked_at=now() WHERE target_id=$1",[target]);
    await p.query(link,[target,token()]);
    const invitation=`INSERT INTO invitations(target_id,role,address_digest,address_ciphertext,key_version,token_digest,expires_at)
      VALUES ($1,$2,$3,$4,1,$5,now()+$6::interval) RETURNING id`;
    const address=token();
    const invite=(role='viewer',expiry='335 hours')=>p.query(invitation,[target,role,address,token(),token(),expiry]);
    // Participant invitations require a real seat pool, never a profile.
    await expect(invite('participant')).rejects.toMatchObject({code:'23503'});
    await expect(invite('unknown')).rejects.toMatchObject({code:'23514'});
    await expect(invite('viewer','337 hours')).rejects.toMatchObject({code:'23514'});
    const first=(await invite()).rows[0].id;
    await expect(invite()).rejects.toMatchObject({code:'23505'});
    const grant="INSERT INTO access_grants(invitation_id,target_id,role,user_id) VALUES ($1,$2,$3,$4)";
    const accept="UPDATE invitations SET state='accepted',accepted_by=$2 WHERE id=$1";
    await expect(p.query(grant,[first,target,'viewer',actor])).rejects.toMatchObject({code:'23503'});
    await p.query(accept,[first,actor]);
    await expect(p.query(grant,[first,target,'editor',actor])).rejects.toMatchObject({code:'23503'});
    await expect(p.query(grant,[first,target,'viewer','bob'])).rejects.toMatchObject({code:'23503'});
    await p.query(grant,[first,target,'viewer',actor]);
    const second=(await invite()).rows[0].id;
    await p.query(accept,[second,actor]);
    await expect(p.query(grant,[second,target,'viewer',actor])).rejects.toMatchObject({code:'23505'});
    await p.query("UPDATE access_grants SET revoked_at=now() WHERE invitation_id=$1",[first]);
    await p.query(grant,[second,target,'viewer',actor]);
  });

  it('one_active_owner on both sides including membership-only rows',async()=>{
    const p=db.owner;
    const insert="INSERT INTO account_memberships(account_id,user_id) VALUES ($1,$2)";
    await p.query(insert,[account,actor]);
    await expect(p.query(insert,[account,'bob'])).rejects.toMatchObject({code:'23505'});
    await expect(p.query(insert,[other,actor])).rejects.toMatchObject({code:'23505'});
    await p.query("INSERT INTO initial_account_bindings(user_id,account_id) VALUES ($1,$2)",[actor,account]);
    await expect(p.query("DELETE FROM account_memberships WHERE user_id=$1",[actor])).rejects.toMatchObject({code:'23503'});
  });

  it('pins authority to a reviewed edition and reserves both claim identities',async()=>{
    const p=db.owner;
    const publication=randomUUID(), second=randomUUID();
    const edition="INSERT INTO profile_editions(account_id,revision,publication_id,status,source_ref) VALUES ($1,1,$2,$3,$4)";
    await p.query(edition,[account,publication,'draft',randomUUID()]);
    await p.query(edition,[other,second,'published',randomUUID()]);
    const authority="INSERT INTO claim_authorities(account_id,publication_id,issuer,subject_digest) VALUES ($1,$2,'instagram',$3)";
    await expect(p.query(authority,[other,publication,token()])).rejects.toMatchObject({code:'23503'});
    await expect(p.query(authority,[account,publication,token()])).rejects.toMatchObject({code:'23503'});
    await p.query("UPDATE profile_editions SET status='published' WHERE publication_id=$1",[publication]);
    const verifiedSubject=token();
    await p.query(authority,[account,publication,verifiedSubject]);
    const claim="INSERT INTO profile_claims(account_id,user_id,expected_revision,publication_id) VALUES ($1,$2,1,$3) RETURNING id";
    const id=(await p.query(claim,[account,actor,publication])).rows[0].id;
    await expect(p.query(claim,[account,'bob',publication])).rejects.toMatchObject({code:'23505'});
    await expect(p.query(claim,[other,actor,second])).rejects.toMatchObject({code:'23505'});
    await expect(p.query("UPDATE profile_claims SET state='approved' WHERE id=$1",[id])).rejects.toMatchObject({code:'23514'});
    const proof="INSERT INTO claim_proofs(claim_id,digest,purpose,expires_at) VALUES ($1,$2,'profile-claim',now()+interval '15 minutes')";
    const digest=token();
    await p.query(proof,[id,digest]);
    await expect(p.query(proof,[id,digest])).rejects.toMatchObject({code:'23505'});
    await expect(p.query("DELETE FROM profile_claims WHERE id=$1",[id])).rejects.toMatchObject({code:'23503'});
    const approve=`UPDATE profile_claims AS c SET state='approved',proof_id=p.id,consumed_at=p.consumed_at,
        issuer='instagram',subject_digest=$2 FROM claim_proofs AS p WHERE c.id=$1 AND p.digest=$3`;
    await p.query("UPDATE claim_proofs SET consumed_at=clock_timestamp() WHERE digest=$1",[digest]);
    await expect(p.query(approve,[id,token(),digest])).rejects.toMatchObject({code:'23514'});
    const otherClaim=(await p.query(claim,[other,'bob',second])).rows[0].id;
    const foreignDigest=token();
    await p.query(proof,[otherClaim,foreignDigest]);
    await p.query("UPDATE claim_proofs SET consumed_at=clock_timestamp() WHERE digest=$1",[foreignDigest]);
    await expect(p.query(approve,[id,verifiedSubject,foreignDigest])).rejects.toMatchObject({code:'23503'});
    await expect(p.query(approve,[otherClaim,verifiedSubject,foreignDigest])).rejects.toMatchObject({code:'23514'});
    expect((await p.query(approve,[id,verifiedSubject,digest])).rowCount).toBe(1);
    await p.query("DELETE FROM claim_authorities WHERE account_id=$1",[account]);
    await p.query("UPDATE profile_editions SET status='withdrawn' WHERE account_id=$1",[account]);
    expect((await p.query("SELECT state FROM profile_claims WHERE id=$1",[id])).rows[0].state).toBe('approved');
    await expect(p.query("UPDATE profile_claims SET user_id='bob' WHERE id=$1",[id])).rejects.toMatchObject({code:'23514'});
    await expect(p.query("DELETE FROM claim_proofs WHERE digest=$1",[digest])).rejects.toMatchObject({code:'23503'});
  });

  it('keeps distinct subjects, deduplicates recipients and requires a lease fence',async()=>{
    const p=db.owner;
    const action=randomUUID(), subject=randomUUID();
    const insert="INSERT INTO change_events(action_id,event_type,subject_key,revision,target_id) VALUES ($1,'change',$2,1,$3) RETURNING id";
    const id=(await p.query(insert,[action,subject,target])).rows[0].id;
    await p.query(insert,[action,randomUUID(),target]);
    await expect(p.query(insert,[action,subject,target])).rejects.toMatchObject({code:'23505'});
    await expect(p.query('UPDATE change_events SET subject_key=gen_random_uuid()')).rejects.toMatchObject({code:'23514'});
    const deliver="INSERT INTO deliveries(event_id,user_id,channel) VALUES ($1,$2,'bell') RETURNING id";
    const bell=(await p.query(deliver,[id,actor])).rows[0].id;
    await expect(p.query(deliver,[id,actor])).rejects.toMatchObject({code:'23505'});
    await p.query(deliver,[id,'bob']);
    await expect(p.query("UPDATE deliveries SET state='leased' WHERE id=$1",[bell])).rejects.toMatchObject({code:'23514'});
    await p.query("UPDATE deliveries SET state='leased',lease_id=gen_random_uuid(),lease_until=now()+interval '30 seconds' WHERE id=$1",[bell]);
    expect((await p.query("UPDATE deliveries SET state='delivered',lease_id=NULL,lease_until=NULL WHERE id=$1 AND lease_id=$2",[bell,randomUUID()])).rowCount).toBe(0);

    const invite=(await p.query(`INSERT INTO invitations(target_id,role,address_digest,address_ciphertext,key_version,token_digest,expires_at)
      VALUES ($1,'editor',$2,$3,1,$4,now()+interval '1 day') RETURNING id`,[target,token(),token(),token()])).rows[0].id;
    const email="INSERT INTO deliveries(event_id,invite_id,invite_generation,channel) VALUES ($1,$2,$3,'email')";
    await expect(p.query(email,[id,invite,null])).rejects.toMatchObject({code:'23514'});
    await p.query(email,[id,invite,1]);
    await expect(p.query(email,[id,invite,1])).rejects.toMatchObject({code:'23505'});
    await p.query("UPDATE invitations SET generation=2,token_digest=$2 WHERE id=$1",[invite,token()]);
    await p.query(email,[id,invite,2]);
    await p.query("DELETE FROM content_targets WHERE id=$1",[target]);
    expect((await p.query("SELECT subject_key,target_id FROM change_events WHERE id=$1",[id])).rows)
      .toEqual([{subject_key:subject,target_id:null}]);
    expect((await p.query("SELECT channel FROM deliveries WHERE event_id=$1",[id])).rows)
      .toEqual([{channel:'bell'},{channel:'bell'}]);
    for(const table of ['share_links','invitations','access_grants','resource_access']){
      expect((await p.query("SELECT 1 FROM "+table+" WHERE target_id=$1",[target])).rowCount).toBe(0);
    }
  });

  it('keeps staged storage inaccessible even after repeated provisioning',async()=>{
    await provisionMusicRuntimeLogin(db.owner,db.login);
    await verifyMusicRuntimeLogin(db.owner,db.runtime,db.login);
    for (const table of ['content_targets','resource_access','share_links','invitations','access_grants','change_events','deliveries',
      'profile_editions','claim_authorities','profile_claims','claim_proofs','binding_history']) {
      await expect(db.runtime.query('SELECT * FROM '+table+' LIMIT 0')).rejects.toMatchObject({code:'42501'});
      await expect(db.runtime.query('INSERT INTO '+table+' DEFAULT VALUES')).rejects.toMatchObject({code:'42501'});
    }
  },30_000);

  it('halts on ambiguous membership without dropping old data and restarts after explicit correction',async()=>{
    const {owner,close}=await isolatedDatabase();
    try {
      const chain=loadMusicMigrations().filter(m=>m.id<'0073');
      await migrateMusicDatabase(owner,{migrations:chain,testOnlyExpectedIds:chain.map(m=>m.id)});
      await owner.query("INSERT INTO auth_user(id,name,email) VALUES ('old','Owner','old@example.invalid')");
      await owner.query("INSERT INTO account_memberships(account_id,user_id) VALUES ($1,'old'),($2,'old')",
        (await owner.query("INSERT INTO creator_accounts(id) VALUES (gen_random_uuid()),(gen_random_uuid()) RETURNING id")).rows.map(row=>row.id));
      await expect(migrateMusicDatabase(owner)).rejects.toMatchObject({code:'23505'});
      expect((await owner.query("SELECT count(*) FROM account_memberships")).rows[0].count).toBe('2');
      await owner.query("DELETE FROM account_memberships WHERE account_id=(SELECT min(account_id::text)::uuid FROM account_memberships)");
      await expect(migrateMusicDatabase(owner)).rejects.toMatchObject({code:'23514'});
      await owner.query("INSERT INTO initial_account_bindings(user_id,account_id) SELECT user_id,account_id FROM account_memberships");
      await migrateMusicDatabase(owner);
      expect((await owner.query("SELECT count(*) FROM account_memberships")).rows[0].count).toBe('1');
    } finally { await close(); }
  },60_000);
});
