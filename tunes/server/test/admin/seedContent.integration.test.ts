import {randomUUID} from "node:crypto";
import {beforeEach,describe,expect,it} from "vitest";
import {workspaceDatabase} from "./workspaceDatabase";
import {createSeedIdentity} from "../../application/seedIdentity";
import {createSeedContent} from "../../application/seedContent";
import {editionFixture} from "./seedContentFixture";
import type {SeedContent} from "../../../shared/admin/seeding";

describe("SEED3 private content editions",()=>{
  const state=workspaceDatabase();
  const ctx={clientId:randomUUID(),environment:"test" as const,scopes:["seed:write"]};
  const source={platform:"instagram" as const,handle:"river.demo",url:"https://instagram.com/river.demo/"};
  const make=(expectedRevision=0)=>({requestKey:randomUUID(),runId:randomUUID(),externalKey:"river",expectedRevision,
    payload:{accountType:"creator" as const,name:"River Demo",sources:[{field:"name",url:source.url}]}});
  beforeEach(async()=>{
    const {db}=state();
    await db.query("TRUNCATE ops.seed_clients CASCADE");
    await db.query("INSERT INTO ops.seed_clients(id,environment,write_enabled) VALUES($1,'test',true)",[ctx.clientId]);
  });
  it("persists all eight categories, carries them through profile edits and scopes reads by client",async()=>{
    const {db,guest,command}=state();
    const {prepareDraft}=createSeedIdentity(db);
    const {validateEdition}=createSeedContent(db,ctx);
    const snapshot=async()=>(await db.query(`SELECT (SELECT count(*) FROM public.collections) AS lists,
      (SELECT count(*) FROM public.recommendations) AS items, (SELECT count(*) FROM public.entities) AS entities,
      (SELECT count(*) FROM public.creator_accounts) AS accounts,(SELECT count(*) FROM public.auth_user) AS users`)).rows;
    const before=await snapshot();
    const first={...make(),content:editionFixture() as SeedContent};
    const receipt=await prepareDraft(ctx,source,first);
    const ref={draftId:receipt.draftId,revision:1};
    expect(await validateEdition(ref)).toEqual({valid:true,errors:[]});
    expect(await prepareDraft(ctx,source,first)).toEqual(receipt);
    await expect(prepareDraft(ctx,source,{...first,content:{lists:[],guides:[]}})).rejects.toMatchObject({code:"conflict"});
    await prepareDraft(ctx,source,make(1));
    await prepareDraft(ctx,source,{...make(2),content:{lists:[],guides:[]}});
    const {rows}=await db.query("SELECT document FROM ops.seed_content WHERE draft_id=$1 ORDER BY revision",[ref.draftId]);
    expect(rows).toHaveLength(3);
    expect(rows[0].document.lists.map((l:{category:string})=>l.category)).toEqual(["places","movies","books","games","apps","products","people"]);
    expect(rows[0].document.guides).toEqual(first.content.guides);
    expect(rows[1]).toEqual(rows[0]);
    expect(rows[2].document).toEqual({lists:[],guides:[]});
    expect(await snapshot()).toEqual(before);
    const other={...ctx,clientId:randomUUID()};
    await db.query("INSERT INTO ops.seed_clients(id,environment,write_enabled) VALUES($1,'test',true)",[other.clientId]);
    await expect(createSeedContent(db,other).validateEdition(ref)).rejects.toMatchObject({code:"forbidden"});
    await db.query("UPDATE ops.seed_clients SET revoked_at=now() WHERE id=$1",[ctx.clientId]);
    await expect(validateEdition(ref)).rejects.toMatchObject({code:"forbidden"});
    for(const pool of [guest,command]) await expect(pool.query("SELECT FROM ops.seed_content")).rejects.toMatchObject({code:"42501"});
  });
  it("rejects broken local references and rolls back the draft if storing content fails",async()=>{
    const {db}=state();
    const {prepareDraft}=createSeedIdentity(db);
    const invalid=editionFixture();
    invalid.lists.shift();
    await expect(prepareDraft(ctx,source,{...make(),content:invalid as SeedContent})).rejects.toMatchObject({code:"invalid_input"});
    await db.query("ALTER TABLE ops.seed_content ADD CONSTRAINT simulate_failure CHECK (false)");
    try{
      await expect(prepareDraft(ctx,source,{...make(),content:editionFixture() as SeedContent})).rejects.toMatchObject({code:"unavailable"});
      for(const table of ["seed_drafts","seed_receipts","seed_identities","seed_editions","seed_content"])
        expect((await db.query("SELECT FROM ops."+table)).rowCount).toBe(0);
    } finally { await db.query("ALTER TABLE ops.seed_content DROP CONSTRAINT simulate_failure"); }
    const saved=await prepareDraft(ctx,source,make());
    expect(await createSeedContent(db,ctx).validateEdition({draftId:saved.draftId,revision:1})).toMatchObject({valid:true});
  });
});
