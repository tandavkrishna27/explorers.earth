import { randomBytes, randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { AuthKeys } from "../../admin/auth/keys";
import { captureRevision, readRetainedContentRevision, sealContentRevision, storeCapturedRevision } from "../../admin/contentHistory";
import { MediaRepository } from "../../repositories/mediaRepository";
import { workspaceDatabase } from "./workspaceDatabase";

const env = workspaceDatabase();
const keys: AuthKeys = {
  environment: "test", encryptionVersion: 1, pinVersion: 1,
  encryption: { 1: randomBytes(32).toString("hex") },
  pins: { 1: randomBytes(32).toString("hex") },
};

async function reserveAction(tx:import("pg").PoolClient,action:string,item:string,version:string) {
  const {fixture} = env();
  await tx.query(`INSERT INTO ops.actions
    (id,actor_grant_id,grant_version,session_id,session_generation,request_key,digest_version,request_digest,
     preview_ciphertext,action_type,reason_code,preview_id,preview_expires_at,target_type,target_id,subject_uuid,expected_target_version)
    VALUES($1,$2,1,$3,1,gen_random_uuid(),1,sha256('fixture'),'fixture','hide','fixture',gen_random_uuid(),
      now()+interval '5 minutes','list',$4::uuid::text,$4,$5)`, [action,fixture.founder.grantId,fixture.founder.sessionId,item,version]);
}

async function seedRevision(accountId: string, ageDays: number) {
  const { db } = env();
  const item = randomUUID();
  const id = randomUUID(), action = randomUUID(), media = randomUUID();
  const tx = await db.connect();
  try {
    await tx.query("BEGIN");
    await tx.query("INSERT INTO public.collections(id,account_id,category,title,slug,display_order) VALUES($1,$2,'books','Private snapshot',$3,0)",
      [item,accountId,'list-' + item]);
    await reserveAction(tx,action,item,"1");
    await tx.query(`INSERT INTO public.media_assets(id,account_id,purpose,status,mime_type,byte_size,ready_at,content_sha256)
      VALUES($1,$2,'collection','ready','image/png',10,now(),sha256('fixture'))`, [media,accountId]);
    await tx.query("UPDATE public.media_assets SET created_at=now()-interval '2 days' WHERE id=$1",[media]);
    await tx.query(`INSERT INTO public.media_objects(media_id,variant,storage_environment,object_key,mime_type,byte_size,content_sha256)
      VALUES ($1,'original','local','local/' || $1::uuid::text,'image/png',10,sha256('fixture'))`,[media]);
    const target = { accountId, type: "list", id: item } as const;
    const snapshot = await captureRevision(tx,target);
    const { rows: [clock] } = await tx.query<{ captured: Date }>(
      "SELECT clock_timestamp()-$1*interval '24 hours' AS captured",[ageDays]);
    const { encrypted, expiresAt } = sealContentRevision(keys,id,snapshot,clock.captured);
    await tx.query(`INSERT INTO ops.content_revisions
      (id,account_id,action_id,target_type,target_id,target_version,before_ciphertext,captured_at,expires_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [id,accountId,action,target.type,item,snapshot.revision,encrypted,clock.captured,expiresAt]);
    await tx.query("INSERT INTO ops.content_revision_media(revision_id,account_id,media_id) VALUES($1,$2,$3)",[id,accountId,media]);
    await tx.query("COMMIT");
    return {id,media,target};
  } finally {
    await tx.query("ROLLBACK");
    tx.release();
  }
}

describe("Encrypted content revision storage", () => {
  it("stores media derived from the captured graph and rolls back with the command", async () => {
    const {db,fixture}=env();
    const original=await seedRevision(fixture.linked,0);
    const {target,media}=original;
    const tx=await db.connect();
    try {
      await tx.query("BEGIN");
      await tx.query("DELETE FROM ops.content_revisions WHERE id=$1",[original.id]);
      await tx.query("INSERT INTO public.collection_media(collection_id,account_id,slot,media_id) VALUES($1,$2,'cover',$3)",
        [target.id,target.accountId,media]);
      const snapshot=await captureRevision(tx,target);
      const action=randomUUID();
      await reserveAction(tx,action,target.id,snapshot.revision);
      await expect(storeCapturedRevision(tx,keys,action,snapshot)).rejects.toMatchObject({status:409});
      await tx.query(`UPDATE ops.actions SET receipt_state='pending',requested_at=clock_timestamp(),verified_at=$2
        WHERE id=$1`, [action,fixture.founder.verifiedAt]);
      await expect(storeCapturedRevision(tx,keys,action,{...snapshot,revision:"999"})).rejects.toMatchObject({status:409});
      await tx.query("SAVEPOINT changed_target");
      await tx.query("UPDATE public.collections SET revision=revision+1 WHERE id=$1",[target.id]);
      await expect(storeCapturedRevision(tx,keys,action,snapshot)).rejects.toMatchObject({code:"revision_target_changed"});
      await tx.query("ROLLBACK TO SAVEPOINT changed_target");
      const saved=await storeCapturedRevision(tx,keys,action,snapshot);
      expect((await tx.query("SELECT media_id FROM ops.content_revision_media WHERE revision_id=$1",[saved.id])).rows)
        .toEqual([{media_id:media}]);
      await tx.query("UPDATE public.collections SET archived_at=now() WHERE id=$1",[target.id]);
      await tx.query("ROLLBACK");
      expect((await db.query("SELECT 1 FROM ops.content_revisions WHERE id=$1",[saved.id])).rowCount).toBe(0);
      expect((await db.query("SELECT archived_at FROM public.collections WHERE id=$1",[target.id])).rows)
        .toEqual([{archived_at:null}]);
    } finally {
      await tx.query("ROLLBACK");
      tx.release();
    }
  });
  it("blocks public reads and normal media cleanup while a revision is eligible", async () => {
    const {db,fixture,guest,command,reader} = env();
    const record = await seedRevision(fixture.linked,0);
    const {rows:[row]} = await db.query<{before_ciphertext: Buffer}>(
      "SELECT before_ciphertext FROM ops.content_revisions WHERE id=$1",[record.id]);
    expect(row.before_ciphertext.includes(Buffer.from("Private snapshot"))).toBe(false);
    expect(readRetainedContentRevision(keys,record.id,row.before_ciphertext,record.target,new Date())).toMatchObject({target:record.target});
    for (const connection of [guest,command,reader]) {
      await expect(connection.query("SELECT before_ciphertext FROM ops.content_revisions")).rejects.toMatchObject({code:"42501"});
    }
    const media = new MediaRepository(guest);
    await expect(media.abandoned(fixture.linked,"local")).resolves.toEqual([]);
    await expect(media.accountsNeedingCleanup("local")).resolves.toEqual([]);
    await expect(media.markDelete(record.media,fixture.linked)).resolves.toBeUndefined();
    expect((await db.query("SELECT status FROM public.media_assets WHERE id=$1",[record.media])).rows)
      .toEqual([{status:"ready"}]);
    const pending = randomUUID();
    await db.query(`INSERT INTO public.media_assets(id,account_id,purpose,status,mime_type,byte_size,ready_at,delete_requested_at,content_sha256)
      VALUES($1,$2,'collection','pending_delete','image/png',10,now(),now(),sha256('pending'))`,[pending,fixture.linked]);
    await expect(db.query("INSERT INTO ops.content_revision_media(revision_id,account_id,media_id) VALUES($1,$2,$3)",
      [record.id,fixture.linked,pending])).rejects.toMatchObject({code:"23514"});
    await expect(db.query("UPDATE ops.content_revisions SET expires_at=expires_at+interval '1 day' WHERE id=$1",
      [record.id])).rejects.toMatchObject({code:"23514"});
  });

  it("erases expired revisions in bounded batches and tombstone history immediately", async () => {
    const {db,fixture,guest} = env();
    const expired = await seedRevision(fixture.linked,31);
    const active = await seedRevision(fixture.disconnected,0);
    const media = new MediaRepository(guest);
    await expect(media.markDelete(expired.media,fixture.linked)).resolves.toMatchObject({id:expired.media,status:"pending_delete"});
    const tx = await db.connect();
    try {
      await tx.query("BEGIN");
      await tx.query("SET LOCAL ROLE ops_retention");
      expect((await tx.query("SELECT ops.expire_content_revisions(1) AS count")).rows).toEqual([{count:1}]);
      await tx.query("COMMIT");
    } finally {
      await tx.query("ROLLBACK");
      tx.release();
    }
    const present = async (id:string) =>
      (await db.query("SELECT 1 FROM ops.content_revisions WHERE id=$1",[id])).rowCount;
    expect(await present(expired.id)).toBe(0);
    expect(await present(active.id)).toBe(1);
    expect((await db.query("SELECT 1 FROM ops.content_revision_media WHERE revision_id=$1",[expired.id])).rowCount).toBe(0);
    await db.query(`UPDATE public.creator_accounts SET status='deleted',deleted_at=clock_timestamp(),
      handle=NULL,display_name=NULL,account_type=NULL,onboarding_status='incomplete',public_profile=false
      WHERE id=$1`,[fixture.disconnected]);
    expect(await present(active.id)).toBe(0);
    expect((await db.query("SELECT 1 FROM ops.content_revision_media WHERE revision_id=$1",[active.id])).rowCount).toBe(0);
  });
});
