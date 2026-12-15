import {randomUUID} from "node:crypto";
import {beforeEach,describe,expect,it} from "vitest";
import {workspaceDatabase} from "./workspaceDatabase";
import {createSeedIdentity} from "../../application/seedIdentity";

const request=(handle:string,username="river-club")=>({
  requestKey:randomUUID(), runId:randomUUID(), externalKey:"instagram:"+handle, expectedRevision:0,
  payload:{accountType:"creator" as const,name:"Travel Ana",username,
    sources:[{field:"name",url:"https://www.instagram.com/"+handle+"/"}]},
});
const identity=(handle:string)=>({platform:"instagram" as const,handle,url:"https://instagram.com/"+handle});
describe("SEED2 social draft identity",()=>{
  const state=workspaceDatabase();
  beforeEach(async()=>{await state().db.query("TRUNCATE ops.seed_clients CASCADE");});
  async function setup(){
    const {db,fixture}=state();
    const ctx={clientId:randomUUID(),environment:"test" as const,scopes:["seed:write"]};
    await db.query("INSERT INTO ops.seed_clients(id,environment,write_enabled) VALUES($1,'test',true)",[ctx.clientId]);
    return {db,ctx,fixture,...createSeedIdentity(db)};
  }
  it("chooses the first free URL, skips live holds and preserves receipts across edits",async()=>{
    const {db,ctx,fixture,prepareDraft}=await setup();
    await db.query("INSERT INTO public.account_handle_holds(handle_key,account_id,held_until) VALUES('river-club-2',$1,now()+interval '1 day')",[fixture.linked]);
    const source=identity("travel.ana"), first=request(source.handle);
    const saved=await prepareDraft(ctx,source,first);
    expect(saved).toMatchObject({username:"river-club-3",revision:1});
    const next={...request(source.handle,"another"),expectedRevision:1};
    expect(await prepareDraft(ctx,source,next)).toEqual({...saved,revision:2});
    expect(await prepareDraft(ctx,source,first)).toEqual(saved);
    await expect(prepareDraft(ctx,source,{...first,payload:{...first.payload,username:"another"}})).rejects.toMatchObject({code:"conflict"});
    expect((await db.query("SELECT payload->>'username' AS username FROM ops.seed_editions WHERE draft_id=$1",[saved.draftId])).rows)
      .toEqual([{username:saved.username},{username:saved.username}]);
    await db.query("UPDATE ops.seed_clients SET revoked_at=now() WHERE id=$1",[ctx.clientId]);
    await expect(prepareDraft(ctx,source,first)).rejects.toMatchObject({code:"forbidden"});
  });
  it("gives concurrent unrelated drafts unique names and prevents a duplicate under a new key",async()=>{
    const a=await setup(),b=await setup();
    const results=await Promise.all([a.prepareDraft(a.ctx,identity("a.travel"),request("a.travel")),
      b.prepareDraft(b.ctx,identity("b.travel"),request("b.travel"))]);
    expect(results.map(r=>r.username).sort()).toEqual(["river-club-2","river-club-3"]);
    await expect(b.prepareDraft(b.ctx,identity("a.travel"),request("a.travel","unused"))).rejects.toMatchObject({code:"existing"});
    await expect(a.prepareDraft(a.ctx,identity("other"),{...request("a.travel"),expectedRevision:1})).rejects.toMatchObject({code:"review"});
  });
  it("checks raw account handles and every People URL key before allocating",async()=>{
    const {db,ctx,fixture,prepareDraft}=await setup();
    await db.query(`INSERT INTO public.account_presentation(account_id,social_links) VALUES($1,$2)
      ON CONFLICT(account_id) DO UPDATE SET social_links=excluded.social_links`,
      [fixture.linked,JSON.stringify([{platform:"instagram",url:"@travel.ana",visible:true}])]);
    const first=request("travel.ana");
    await expect(prepareDraft(ctx,identity("travel.ana"),first)).rejects.toMatchObject({code:"existing"});
    await expect(prepareDraft(ctx,identity("travel.ana"),first)).rejects.toMatchObject({code:"existing"});
    const person=randomUUID();
    await db.query("INSERT INTO public.entities(id,kind,title,origin) VALUES($1,'person','Demo','manual')",[person]);
    await db.query(`INSERT INTO public.person_entity_details(entity_id,social_urls,suppressed_at)
      VALUES($1,$2,now())`,[person,JSON.stringify({primary:"https://www.instagram.com/removed/",other:"https://www.tiktok.com/@sam"})]);
    await expect(prepareDraft(ctx,identity("removed"),request("removed"))).rejects.toMatchObject({code:"blocked"});
    await expect(prepareDraft(ctx,{platform:"tiktok",handle:"sam",url:"https://tiktok.com/@sam"},request("sam")))
      .rejects.toMatchObject({code:"blocked"});
    expect((await db.query("SELECT FROM ops.seed_drafts WHERE client_id=$1",[ctx.clientId])).rowCount).toBe(0);
    expect((await db.query("SELECT FROM ops.seed_match_conflicts WHERE client_id=$1",[ctx.clientId])).rowCount).toBe(3);
  });
  it("blocks a social match to an existing account without treating the display name as proof",async()=>{
    const {db,ctx,fixture,prepareDraft}=await setup();
    await db.query(`INSERT INTO public.account_presentation(account_id,social_links) VALUES($1,$2)
      ON CONFLICT(account_id) DO UPDATE SET social_links=excluded.social_links`,
      [fixture.linked,JSON.stringify([{platform:"instagram",url:"https://instagram.com/real.creator/?ref=test",visible:true}])]);
    await expect(prepareDraft(ctx,identity("real.creator"),request("real.creator","unused"))).rejects.toMatchObject({code:"existing"});
    expect((await db.query("SELECT FROM ops.seed_drafts WHERE client_id=$1",[ctx.clientId])).rowCount).toBe(0);
  });
});
