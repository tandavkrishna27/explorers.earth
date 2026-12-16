import { randomBytes, randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { createContentActions } from "../../admin/contentActions";
import { workspaceDatabase } from "./workspaceDatabase";

const env=workspaceDatabase();
const list=randomUUID();
const keys={environment:"test" as const,pinVersion:1,encryptionVersion:1,
  encryption:{1:randomBytes(32).toString("hex")},pins:{1:randomBytes(32).toString("hex")}};

function endpoint(name:string,input:unknown) {
  const instance=env();
  const route=createContentActions(instance.command,keys).find(route=>route.path==="/content/history/"+name);
  if(!route) throw new Error("Missing content action endpoint");
  return route.handler(instance.ctx(),input,{});
}

async function editInput() {
  const accountId=env().fixture.linked;
  const {rows:[row]}=await env().db.query<{version:string}>("SELECT revision::text AS version FROM collections WHERE id=$1",[list]);
  return { accountId,id:list,type:"list",version:row.version,requestKey:randomUUID(),
    reason:"correction",change:{type:"edit",title:"Founder correction",description:null} };
}

describe("Founder content actions through the restricted command login",()=>{
  beforeEach(async()=>{
    const {db,fixture:{linked}}=env();
    await db.query("INSERT INTO public.account_presentation(account_id) VALUES($1)",[linked]);
    await db.query("INSERT INTO public.account_category_settings(account_id,category,is_public,display_order) VALUES($1,'books',true,0)",[linked]);
    await db.query(`INSERT INTO public.collections(id,account_id,category,title,slug,display_order,visibility,publication_state)
      VALUES($1,$2,'books','First title','content-actions-test',0,'public','published')`,[list,linked]);
  });

  it("commits once, restores once and retains only encrypted history",async()=>{
    const input=await editInput();
    const draft=await endpoint("preview",input) as {previewId:string;confirmation:string};
    const request={...input,previewId:draft.previewId,confirmation:draft.confirmation};
    const receipt=await endpoint("commit",request) as {state:string;version:string;revisionId:string};
    expect(receipt).toMatchObject({state:"applied",requestKey:input.requestKey});
    expect(await endpoint("commit",request)).toEqual(receipt);
    const {rows:[history]}=await env().db.query<{before_ciphertext:Buffer}>(
      "SELECT before_ciphertext FROM ops.content_revisions WHERE id=$1",[receipt.revisionId]);
    expect(history.before_ciphertext.includes(Buffer.from("First title"))).toBe(false);
    const undo={...input,version:receipt.version,requestKey:randomUUID(),change:{type:"undo",revisionId:receipt.revisionId}};
    const restore=await endpoint("preview",undo) as {previewId:string;confirmation:string};
    expect(await endpoint("commit",{...undo,previewId:restore.previewId,confirmation:restore.confirmation})).toMatchObject({state:"applied"});
    expect((await env().db.query("SELECT title FROM collections WHERE id=$1",[list])).rows).toEqual([{title:"First title"}]);
    await expect(endpoint("preview",{...undo,requestKey:randomUUID()})).rejects.toMatchObject({status:409});
  });

  it("archives and restores a guide without changing its publication state",async()=>{
    const {db,fixture}=env();
    const accountId=fixture.linked,id=randomUUID();
    await db.query("INSERT INTO public.account_category_settings(account_id,category,is_public,display_order) VALUES($1,'guides',true,1)",[accountId]);
    await db.query(`INSERT INTO public.collections(id,account_id,category,title,slug,display_order,visibility,publication_state)
      VALUES($1,$2,'guides','Guide to test','guide-to-test',0,'public','published')`,[id,accountId]);
    await db.query("INSERT INTO public.guide_collection_details(collection_id,account_id) VALUES($1,$2)",[id,accountId]);
    const {rows:[guide]}=await db.query<{version:string}>("SELECT revision::text AS version FROM collections WHERE id=$1",[id]);
    const target={id,accountId,type:"guide"};
    async function apply(input:object) {
      const draft=await endpoint("preview",input) as {previewId:string;confirmation:string};
      return await endpoint("commit",{...input,previewId:draft.previewId,confirmation:draft.confirmation}) as
        {version:string;archived:boolean;revisionId:string};
    }
    const archived=await apply({...target,version:guide.version,requestKey:randomUUID(),reason:"correction",change:{type:"archive"}});
    expect(archived.archived).toBe(true);
    expect((await db.query("SELECT 1 FROM public.guest_collections WHERE id=$1",[id])).rowCount).toBe(0);
    const undone=await apply({...target,version:archived.version,requestKey:randomUUID(),reason:"correction",
      change:{type:"undo",revisionId:archived.revisionId}});
    expect(undone.archived).toBe(false);
    expect((await db.query("SELECT title,publication_state FROM public.guest_collections WHERE id=$1",[id])).rows)
      .toEqual([{title:"Guide to test",publication_state:"published"}]);
  });

  it("denies cross-account and stale or changed inputs without a history row",async()=>{
    const input=await editInput();
    await expect(endpoint("preview",{...input,accountId:env().fixture.disconnected})).rejects.toMatchObject({status:404});
    const draft=await endpoint("preview",input) as {previewId:string;confirmation:string};
    const request={...input,previewId:draft.previewId,confirmation:draft.confirmation};
    await expect(endpoint("commit",{...request,change:{...input.change,title:"Changed payload"}}))
      .rejects.toMatchObject({status:409});
    await env().db.query("UPDATE collections SET title='Creator version',revision=revision+1 WHERE id=$1",[list]);
    await expect(endpoint("commit",request)).rejects.toMatchObject({status:409});
    expect((await env().db.query("SELECT title FROM collections WHERE id=$1",[list])).rows).toEqual([{title:"Creator version"}]);
    expect((await env().db.query("SELECT id FROM ops.content_revisions WHERE target_id=$1",[list])).rowCount).toBe(0);
  });
});
