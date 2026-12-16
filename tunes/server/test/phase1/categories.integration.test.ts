import {randomUUID} from "node:crypto";
import {it, expect} from "vitest";
import {phaseDatabase} from "./database";
import {ensureInitialAccount} from "../../auth/initialAccount";
import {backfillCategories} from "../../application/phase1/categories";

it("resumes category upgrades and protects hidden drafts through lifecycle changes", async()=>{
  const db=await phaseDatabase();
  try {
    const ids:string[]=[];
    for (let i=0;i<3;i++) {
      const user=randomUUID();
      await db.owner.query("INSERT INTO auth_user(id,name,email) VALUES ($1,'Owner',$2)",[user,user+"@example.invalid"]);
      const {accountId}=await ensureInitialAccount(db.owner,user);
      ids.push(accountId);
    }
    const id=ids[0];
    const settings=async()=> (await db.owner.query("SELECT * FROM account_category_settings ORDER BY account_id,category")).rows;
    const original=await settings();
    expect(original).toHaveLength(27);
    await db.owner.query("DELETE FROM account_category_settings WHERE category='experiences'");
    const first=await backfillCategories(db.owner,null,2);
    expect(first.inserted).toBe(2);
    expect(first.next).toBeTruthy();
    expect(await backfillCategories(db.owner,first.next,2)).toEqual({inserted:1,next:null});
    expect(await backfillCategories(db.owner,null)).toEqual({inserted:0,next:null});
    expect(await settings()).toEqual(original);
    await db.owner.query("DELETE FROM account_category_settings WHERE account_id=$1",[id]);
    expect(await backfillCategories(db.owner,null)).toEqual({inserted:9,next:null});
    expect(await settings()).toEqual(original);
    const query=(sql:string)=>db.runtime.query(sql,[id]);
    await expect(query("UPDATE account_category_settings SET is_public=true WHERE account_id=$1 AND category='experiences'")).rejects.toMatchObject({code:"23514"});
    await expect(query("UPDATE account_category_settings SET pinned_order=0 WHERE account_id=$1 AND category='experiences'")).rejects.toMatchObject({code:"23514"});
    const list=(await query("INSERT INTO collections(account_id,category,slug,title,display_order) VALUES($1,'experiences','walks','Walks',0) RETURNING id")).rows[0].id;
    const entity=(await db.runtime.query("INSERT INTO entities(kind,title,origin) VALUES ('experience','Trail','manual') RETURNING id")).rows[0].id;
    const rec=(await db.runtime.query("INSERT INTO recommendations(account_id,entity_id,category) VALUES($1,$2,'experiences') RETURNING id",[id,entity])).rows[0].id;
    await db.runtime.query("INSERT INTO collection_items(collection_id,recommendation_id,account_id,category,display_order) VALUES($1,$2,$3,'experiences',0)",[list,rec,id]);
    await expect(db.runtime.query("INSERT INTO recommendations(account_id,entity_id,category) VALUES($1,$2,'books')",[id,entity])).rejects.toMatchObject({code:"23514"});
    await expect(query("UPDATE collections SET visibility='public',publication_state='published' WHERE account_id=$1")).rejects.toMatchObject({code:"23514"});
    const revision=async()=>Number((await query("SELECT revision FROM account_category_content_state WHERE account_id=$1 AND category='experiences'")).rows[0].revision);
    const before=await revision();
    for(const status of ["suspended","active"]) await db.owner.query("UPDATE creator_accounts SET status=$2,suspended_at=CASE WHEN $2='suspended' THEN now() END WHERE id=$1",[id,status]);
    expect(await revision()).toBe(before+2);
  } finally { await db.close(); }
},60000);
