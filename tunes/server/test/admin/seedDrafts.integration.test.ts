import {randomUUID} from "node:crypto";
import {describe,expect,it} from "vitest";
import {createSeedDrafts} from "../../application/seedDrafts";
import {workspaceDatabase} from "./workspaceDatabase";

const request = () => ({
  requestKey:randomUUID(), runId:randomUUID(), externalKey:"instagram:river",
  expectedRevision:0, payload:{accountType:"creator" as const, name:"River",
    sources:[{field:"name",url:"https://example.org/river"}]},
});
const sql="SELECT ops.save_seed_draft($1::uuid,$2::jsonb) AS result";

describe("SEED1 private draft boundary",()=>{
  const state=workspaceDatabase();
  async function setup(){
    const {db}=state();
    const id=randomUUID();
    await db.query("INSERT INTO ops.seed_clients(id,environment,write_enabled) VALUES($1,'test',true)",[id]);
    const save=async (input:unknown,client=id)=>(await db.query(sql,[client,input])).rows[0].result;
    return {id,db,save};
  }
  it("keeps prior receipts and sources while a later daily run advances the draft",async()=>{
    const {db,save,id}=await setup();
    const snapshot=async()=>(await db.query(`SELECT
      (SELECT count(*) FROM public.auth_user) AS users,
      (SELECT count(*) FROM public.account_memberships) AS memberships,
      (SELECT count(*) FROM public.creator_accounts) AS accounts,
      (SELECT count(*) FROM public.guest_creator_accounts) AS guests,
      (SELECT count(*) FROM public.collections) AS lists,
      (SELECT count(*) FROM public.recommendations) AS items`)).rows;
    const before=await snapshot();
    const first=request();
    const service=createSeedDrafts(db);
    const ctx={clientId:id,environment:"test" as const,scopes:["seed:write"]};
    const original=await service.saveDraft(ctx,first);
    expect(original).toEqual({draftId:expect.any(String),revision:1});
    const next={...request(),expectedRevision:1};
    next.payload.name="Updated";
    expect(await save(next)).toEqual({...original,revision:2});
    expect(await save(first)).toEqual(original);
    expect(await save({...first,runId:randomUUID()})).toEqual({error:"conflict"});
    expect(await save({...first,payload:next.payload})).toEqual({error:"conflict"});
    expect(await save(request())).toEqual({error:"stale_record"});
    for(const table of ["seed_runs","seed_editions","seed_sources","seed_receipts"]){
      expect((await db.query("SELECT count(*)::int n FROM ops."+table+" WHERE client_id=$1",[id])).rows[0].n).toBe(2);
    }
    expect(await snapshot()).toEqual(before);
    await expect(db.query("UPDATE ops.seed_editions SET payload='{}' WHERE client_id=$1",[id])).rejects.toThrow();
  });
  it("serializes competing edits and concurrent retries",async()=>{
    const {save}=await setup();
    const first=request();
    const [a,b]=await Promise.all([save(first),save(first)]);
    expect(a).toEqual(b);
    const changes=await Promise.all([save({...request(),expectedRevision:1}),save({...request(),expectedRevision:1})]);
    expect(changes).toEqual(expect.arrayContaining([{...a,revision:2},{error:"stale_record"}]));
  });
  it("scopes client keys, rejects disabled clients and locks submitted and frozen editions",async()=>{
    const {save,id,db}=await setup();
    const other=await setup();
    const first=request();
    expect(await save(first,randomUUID())).toEqual({error:"forbidden"});
    const current=await save(first);
    expect((await other.save(first)).draftId).not.toBe(current.draftId);
    for(const status of ["submitted","approved","published","withdrawn","frozen"]){
      await db.query("UPDATE ops.seed_drafts SET status=$2 WHERE id=$1",[current.draftId,status]);
      expect(await save({...request(),expectedRevision:1})).toEqual({error:"conflict"});
    }
    await db.query("UPDATE ops.seed_clients SET write_enabled=false WHERE id=$1",[id]);
    expect(await save(first)).toEqual({error:"forbidden"});
    await db.query("UPDATE ops.seed_clients SET write_enabled=true,revoked_at=now() WHERE id=$1",[id]);
    expect(await save(first)).toEqual({error:"forbidden"});
  });
  it("rejects malformed payloads and never persists an incomplete run",async()=>{
    const {db,id,save}=await setup();
    const r=request();
    for(const bad of [null,{}, {...r,approved:true},{...r,expectedRevision:-1},{...r,payload:null},
      {...r,payload:{...r.payload,sources:[]}}, {...r,payload:{...r.payload,managerId:id}},
      {...r,payload:{...r.payload,sources:[{field:"name",url:"javascript:alert(1)"}]}}]){
      expect(await save(bad)).toEqual({error:"invalid_input"});
    }
    expect((await db.query("SELECT FROM ops.seed_runs WHERE client_id=$1",[id])).rowCount).toBe(0);
  });
  it("rolls back a new run and revision if its receipt cannot be stored", async()=>{
    const {db,id,save}=await setup();
    const first=request();
    const original=await save(first);
    const next={...request(),expectedRevision:1};
    await db.query(`CREATE FUNCTION ops.fail_seed_receipt() RETURNS trigger LANGUAGE plpgsql
      SET search_path = pg_catalog, pg_temp AS $receipt$
      BEGIN RAISE EXCEPTION 'receipt unavailable'; END $receipt$;
      CREATE TRIGGER fail_seed_receipt BEFORE INSERT ON ops.seed_receipts
      FOR EACH ROW EXECUTE FUNCTION ops.fail_seed_receipt()`);
    try {
      await expect(save(next)).rejects.toThrow("receipt unavailable");
      expect((await db.query("SELECT FROM ops.seed_runs WHERE client_id=$1",[id])).rowCount).toBe(1);
      expect((await db.query("SELECT revision FROM ops.seed_drafts WHERE id=$1",[original.draftId])).rows)
        .toEqual([{revision:1}]);
    } finally {
      await db.query("DROP TRIGGER fail_seed_receipt ON ops.seed_receipts; DROP FUNCTION ops.fail_seed_receipt()");
    }
    expect(await save(next)).toEqual({...original,revision:2});
  });
  it("denies all deployed roles direct reads, writes and command execution",async()=>{
    const {guest,reader,command,db}=state();
    for(const pool of [guest,reader,command]){
      await expect(pool.query(sql,[randomUUID(),request()])).rejects.toMatchObject({code:"42501"});
      await expect(pool.query("SELECT * FROM ops.seed_editions")).rejects.toMatchObject({code:"42501"});
      await expect(pool.query("DELETE FROM ops.seed_drafts")).rejects.toMatchObject({code:"42501"});
    }
    expect((await db.query(`SELECT FROM pg_roles r CROSS JOIN pg_tables t
      WHERE r.rolname IN ('ops_reader','ops_command','ops_support','ops_retention')
      AND t.schemaname='ops' AND t.tablename LIKE 'seed_%'
      AND (has_table_privilege(r.oid, 'ops.'||t.tablename,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
        OR has_function_privilege(r.oid,'ops.save_seed_draft(uuid,jsonb)','EXECUTE'))`)).rowCount).toBe(0);
  });
});
