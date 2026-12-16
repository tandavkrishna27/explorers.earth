import {randomUUID} from "node:crypto";
import {readFileSync} from "node:fs";
import {describe,expect,it} from "vitest";
import {workspaceDatabase} from "./workspaceDatabase";

describe("H5/H6 legacy lifecycle inventory",()=>{
  const state=workspaceDatabase();
  const inspect=async()=>{
    const sql=readFileSync(new URL("../../../deployment/account-lifecycle-inventory.sql",import.meta.url),"utf8");
    const client=await state().db.connect();
    try{
      await client.query("BEGIN READ ONLY");
      const {rows}=await client.query(sql);
      expect(rows).toHaveLength(1);
      return rows[0];
    }finally{await client.query("ROLLBACK");client.release();}
  };
  it("distinguishes a pending owner request from interrupted cleanup without changing its deadline or login",async()=>{
    const {db,fixture:{linked,creator}}=state();
    expect(await inspect()).toMatchObject({pending:0,running:0,blocked_logins:0});
    await db.query("UPDATE creator_accounts SET status='pending_deletion',deletion_requested_at=now()-interval '1 hour' WHERE id=$1",[linked]);
    await db.query("INSERT INTO user_security_state(user_id,blocked_at) VALUES($1,now()) ON CONFLICT(user_id) DO UPDATE SET blocked_at=now()",[creator]);
    const {rows:[receipt]}=await db.query(`INSERT INTO application_command_receipts
      (account_id,operation,idempotency_key_hash,request_hash,response)
      VALUES($1,'delete',$2,$2,'{}') RETURNING id`,[linked,Buffer.alloc(32,5)]);
    const {rows:[feedback]}=await db.query("INSERT INTO deletion_feedback(account_id,user_id,reason) VALUES($1,$2,'private reason') RETURNING id",[linked,creator]);
    await db.query(`INSERT INTO account_lifecycle_operations(account_id,requested_by_user_id,kind,expected_revision,feedback_id,receipt_id)
      VALUES($1,$2,'delete',1,$3,$4)`,[linked,creator,feedback.id,receipt.id]);
    const report=await inspect();
    expect(report).toMatchObject({pending:1,running:0,within_grace:1,due:0,blocked_logins:1,owner_login_exposed:1,
      missing_owner_proof:0,orphaned_pending:0,deleted_media:0,prior_music_release:0});
    for(const value of [creator,linked,"private reason","@"])expect(JSON.stringify(report)).not.toContain(value);
    await db.query("UPDATE account_lifecycle_operations SET state='running' WHERE account_id=$1",[linked]);
    await db.query("UPDATE creator_accounts SET deletion_requested_at=now()-interval '721 hours' WHERE id=$1",[linked]);
    await db.query("INSERT INTO media_assets(account_id,purpose,status,mime_type,byte_size,deleted_at) VALUES($1,'feed','deleted','image/png',5,now())",[linked]);
    expect(await inspect()).toMatchObject({running:1,due:1,within_grace:0,deleted_media:1,blocked_logins:1});
    expect((await db.query("SELECT email FROM auth_user WHERE id=$1",[creator])).rows[0].email).toBe("river-club@example.invalid");
  });
  it("reports unmatched pending accounts and unrelated security blocks without attributing them to an owner",async()=>{
    const {db,fixture:{unclaimed,creator}}=state();
    await db.query("UPDATE creator_accounts SET status='pending_deletion',deletion_requested_at=now() WHERE id=$1",[unclaimed]);
    await db.query("INSERT INTO user_security_state(user_id,blocked_at) VALUES($1,now()) ON CONFLICT(user_id) DO UPDATE SET blocked_at=now()",[creator]);
    expect(await inspect()).toMatchObject({orphaned_pending:1,pending:0,blocked_logins:1,owner_login_exposed:0});
  });
  it("separates shared logins with a live sibling from historical assignments",async()=>{
    const {db,fixture:{linked,creator}}=state();
    const sibling=randomUUID();
    await db.query("INSERT INTO public.creator_accounts(id) VALUES ($1)",[sibling]);
    await db.query("INSERT INTO public.account_memberships(account_id,user_id) VALUES ($1,$2)",[sibling,creator]);
    await db.query("UPDATE public.creator_accounts SET status='pending_deletion',deletion_requested_at=now() WHERE id=$1",[linked]);
    const {rows:[receipt]}=await db.query<{id:string}>(`INSERT INTO public.application_command_receipts
      (account_id,operation,idempotency_key_hash,request_hash,response)
      VALUES($1,'delete',$2,$2,'{}') RETURNING id`,[linked,Buffer.alloc(32,6)]);
    const {rows:[feedback]}=await db.query<{id:string}>(
      "INSERT INTO public.deletion_feedback(account_id,user_id,reason) VALUES($1,$2,'fixture') RETURNING id",[linked,creator]);
    await db.query(`INSERT INTO public.account_lifecycle_operations(account_id,requested_by_user_id,kind,expected_revision,feedback_id,receipt_id)
      VALUES($1,$2,'delete',1,$3,$4)`,[linked,creator,feedback.id,receipt.id]);
    expect(await inspect()).toMatchObject({shared_login:1,shared_active_login:1,blocked_shared_active_login:0});
    const {rows:[{blocked_at}]}=await db.query(`INSERT INTO public.user_security_state(user_id,blocked_at)
      VALUES($1,now()) ON CONFLICT(user_id) DO UPDATE SET blocked_at=now() RETURNING blocked_at`,[creator]);
    const report=await inspect();
    expect(report).toMatchObject({shared_login:1,shared_active_login:1,blocked_shared_active_login:1});
    expect(JSON.stringify(report)).not.toContain(sibling);
    expect(JSON.stringify(report)).not.toContain(creator);
    await db.query("UPDATE public.creator_accounts SET status='suspended',suspended_at=now() WHERE id=$1",[sibling]);
    expect(await inspect()).toMatchObject({shared_login:1,shared_active_login:0,blocked_shared_active_login:0});
    expect((await db.query("SELECT blocked_at FROM public.user_security_state WHERE user_id=$1",[creator])).rows)
      .toEqual([{blocked_at}]);
  });

});
