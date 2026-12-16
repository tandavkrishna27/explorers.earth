import { randomBytes, randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { ExplorersRecommendationRepository } from "../../repositories/explorersRecommendationRepository";
import { createContentActions } from "../../admin/contentActions";
import { workspaceDatabase } from "./workspaceDatabase";

const env=workspaceDatabase();
const list=randomUUID();
const keys={environment:"test" as const,pinVersion:1,encryptionVersion:1,
  encryption:{1:randomBytes(32).toString("hex")},pins:{1:randomBytes(32).toString("hex")}};

async function receiptEvent(actionId:string) {
  const {rows:[event]}=await env().db.query<{id:string}>(
    "SELECT id FROM ops.audit_events WHERE action_id=$1 AND event_type='decision_applied'",[actionId]);
  return event.id;
}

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
    const receipt=await endpoint("commit",request) as {state:string;version:string;revisionId:string;actionId:string};
    expect(receipt).toMatchObject({state:"applied",requestKey:input.requestKey});
    expect(await endpoint("commit",request)).toEqual(receipt);
    expect(await endpoint("locate",{eventId:await receiptEvent(receipt.actionId)}))
      .toEqual({accountId:input.accountId,id:list,type:"list"});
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

  it("unpublishes, republishes and undoes without exposing a creator draft",async()=>{
    const {db,fixture}=env();
    const selected={accountId:fixture.linked,id:list,type:"list"};
    const status=async()=>await endpoint("status",selected) as {version:string;canPublish?:boolean;publication?:string};
    const guest=async()=> (await db.query("SELECT slug,publication_state FROM public.guest_collections WHERE id=$1",[list])).rows;
    const current=async()=> (await db.query("SELECT publication_state,visibility,archived_at FROM public.collections WHERE id=$1",[list])).rows[0];
    const propose=(version:string,change:object)=>({...selected,version,requestKey:randomUUID(),reason:"correction",change});
    const preview=async(input:ReturnType<typeof propose>)=>{
      const draft=await endpoint("preview",input) as {previewId:string;confirmation:string};
      return {...input,previewId:draft.previewId,confirmation:draft.confirmation};
    };
    const commit=async(input:Awaited<ReturnType<typeof preview>>)=>await endpoint("commit",input) as {version:string;revisionId:string};

    const first=await commit(await preview(propose((await status()).version,{type:"unpublish"})));
    expect(await guest()).toEqual([]);
    expect(await current()).toMatchObject({publication_state:"draft",visibility:"public",archived_at:null});
    expect(await status()).toMatchObject({version:first.version,canPublish:true});

    const republish=await preview(propose(first.version,{type:"publish"}));
    await db.query("UPDATE public.account_category_settings SET is_public=false WHERE account_id=$1 AND category='books'",[selected.accountId]);
    await expect(commit(republish)).rejects.toMatchObject({status:409});
    expect(await guest()).toEqual([]);
    expect(await current()).toMatchObject({publication_state:"draft"});
    await db.query("UPDATE public.account_category_settings SET is_public=true WHERE account_id=$1 AND category='books'",[selected.accountId]);
    const published=await commit(await preview(propose((await status()).version,{type:"publish"})));
    expect(await guest()).toEqual([{slug:"content-actions-test",publication_state:"published"}]);

    await commit(await preview(propose(published.version,{type:"undo",revisionId:published.revisionId})));
    expect(await guest()).toEqual([]);
    expect(await current()).toMatchObject({publication_state:"draft",visibility:"public",archived_at:null});

    const separate=randomUUID();
    const {rows:[creatorDraft]}=await db.query<{revision:string}>(`INSERT INTO public.collections
      (id,account_id,category,title,slug,display_order,visibility,publication_state)
      VALUES ($1,$2,'books','Creator draft','creator-only-draft',3,'private','draft') RETURNING revision::text`,[separate,selected.accountId]);
    await expect(endpoint("preview",{...propose(creatorDraft.revision,{type:"publish"}),id:separate}))
      .rejects.toMatchObject({status:404});
    expect((await db.query("SELECT 1 FROM public.guest_collections WHERE id=$1",[separate])).rowCount).toBe(0);
  });


  it("protects creator pin ordering and refuses to expose an independently modified recommendation",async()=>{
    const {db,fixture:{linked}}=env();
    const entity=randomUUID(),recommendation=randomUUID();
    const input={...await editInput(),change:{type:"unpublish"}};
    await db.query("UPDATE collections SET pin_order=0 WHERE id=$1",[list]);
    const selected={accountId:linked,id:list,type:"list"};
    expect(await endpoint("status",selected)).toMatchObject({canUnpublish:false});
    await expect(endpoint("preview",input)).rejects.toMatchObject({status:409});
    await db.query("UPDATE collections SET pin_order=NULL WHERE id=$1",[list]);
    await db.query("INSERT INTO entities(id,kind,title,origin) VALUES($1,'book','Member','manual')",[entity]);
    await db.query("INSERT INTO recommendations(id,account_id,entity_id,category,publication_state) VALUES($1,$2,$3,'books','published')",
      [recommendation,linked,entity]);
    await db.query("INSERT INTO collection_items(collection_id,recommendation_id,account_id,category,display_order) VALUES($1,$2,$3,'books',0)",
      [list,recommendation,linked]);

    const unpublished={...await editInput(),change:{type:"unpublish"}};
    const draft=await endpoint("preview",unpublished) as {previewId:string;confirmation:string};
    const receipt=await endpoint("commit",{...unpublished,previewId:draft.previewId,confirmation:draft.confirmation}) as
      {version:string;revisionId:string};
    const latest={...unpublished,version:receipt.version,requestKey:randomUUID()};
    const publish={...latest,change:{type:"publish"}};
    const undo={...latest,requestKey:randomUUID(),change:{type:"undo",revisionId:receipt.revisionId}};
    const publication=await endpoint("preview",publish) as {previewId:string;confirmation:string};
    expect(publication).toMatchObject({targetTitle:"First title",targetSlug:"content-actions-test"});
    const reversal=await endpoint("preview",undo) as {previewId:string;confirmation:string};
    await db.query("UPDATE recommendations SET revision=revision+1 WHERE id=$1",[recommendation]);
    expect(await endpoint("status",selected)).toMatchObject({canPublish:false});
    await expect(endpoint("commit",{...publish,previewId:publication.previewId,confirmation:publication.confirmation}))
      .rejects.toMatchObject({status:409});
    await expect(endpoint("commit",{...undo,previewId:reversal.previewId,confirmation:reversal.confirmation}))
      .rejects.toMatchObject({status:409});
    expect((await db.query("SELECT 1 FROM guest_collections WHERE id=$1",[list])).rowCount).toBe(0);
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

async function sharedGame() {
  const {db,guest,fixture:{linked:accountId}}=env();
  await db.query("INSERT INTO public.account_category_settings(account_id,category,is_public,display_order) VALUES($1,'games',true,1)",[accountId]);
  const repo=new ExplorersRecommendationRepository(guest);
  const entity=await repo.resolveGameEntity(accountId,{details:{title:"Shared fixture game"}},randomUUID());
  const createList=(slug:string)=>repo.createCollection(accountId,
    {category:"games",title:slug,slug,visibility:"public",publicationState:"published"},randomUUID());
  const first=await createList("first-games"),second=await createList("second-games");
  const game=await repo.createRecommendation(accountId,{category:"games",entityId:entity.id,collectionId:first.id,
    expectedCollectionRevision:first.revision,userRating:4,publicationState:"published"},randomUUID());
  const shared=await repo.writeGameMembership(accountId,second.id,game.id,{
    expectedCollectionRevision:second.revision,expectedRecommendationRevision:game.revision,
  },randomUUID(),true);
  const target={accountId,id:game.id,type:"recommendation"};
  const read=async()=>(await db.query<{user_rating:number|null;revision:string}>(
    "SELECT user_rating,revision::text FROM public.guest_recommendations WHERE id=$1",[game.id])).rows[0];
  const parents=async()=>(await db.query(
    `SELECT c.id,c.revision::text,ci.display_order FROM public.collection_items ci
       JOIN public.guest_collections c ON c.account_id=ci.account_id AND c.id=ci.collection_id
      WHERE ci.account_id=$1 AND ci.recommendation_id=$2 ORDER BY c.id`,[accountId,game.id])).rows;
  const initialVersion=String(shared.recommendation.revision);
  const propose=(change:object,currentVersion=initialVersion)=>({
    ...target,version:currentVersion,requestKey:randomUUID(),reason:"correction",change,
  });
  async function preview(input:ReturnType<typeof propose>) {
    const response=await endpoint("preview",input) as {previewId:string;confirmation:string;rating:number|null};
    return {input:{...input,previewId:response.previewId,confirmation:response.confirmation},response};
  }
  return {db,repo,second:shared.collection,target,parents,read,propose,preview};
}

describe("Founder rating on a shared manual game recommendation",()=>{
  beforeEach(async()=>{
    const {db,fixture:{linked}}=env();
    await db.query("INSERT INTO public.account_presentation(account_id) VALUES($1)",[linked]);
  });

  it("clears and restores the rating exactly once while preserving both public parents",async()=>{
    const {db,target,parents,read,propose,preview}=await sharedGame();
    const graph=await parents();
    expect(graph).toHaveLength(2);
    expect(await read()).toMatchObject({user_rating:4});
    expect(await endpoint("status",target)).toMatchObject({rating:4});
    const denied=propose({type:"archive"});
    await expect(endpoint("preview",denied)).rejects.toMatchObject({status:422});
    const draft=await preview(propose({type:"edit_rating",rating:null}));
    expect(draft.response).toMatchObject({rating:4,targetTitle:"Shared fixture game"});
    const receipt=await endpoint("commit",draft.input) as {revisionId:string;version:string;actionId:string;rating:number|null};
    expect(receipt).toMatchObject({rating:null});
    const eventId=await receiptEvent(receipt.actionId);
    expect(await endpoint("locate",{eventId,type:"recommendation"})).toEqual(target);
    await expect(endpoint("locate",{eventId})).rejects.toMatchObject({status:404});
    expect(await endpoint("commit",draft.input)).toEqual(receipt);
    expect(await read()).toMatchObject({user_rating:null,revision:receipt.version});
    expect(await parents()).toEqual(graph);
    expect((await db.query("SELECT id FROM ops.content_revisions WHERE target_id=$1",[target.id])).rows)
      .toEqual([{id:receipt.revisionId}]);
    const restore=await preview(propose({type:"undo",revisionId:receipt.revisionId},receipt.version));
    const restored=await endpoint("commit",restore.input);
    expect(restored).toMatchObject({rating:4});
    expect(await endpoint("commit",restore.input)).toEqual(restored);
    expect(await read()).toMatchObject({user_rating:4});
    expect(await parents()).toEqual(graph);
  });

  it("rejects a previously shown rating change when the creator detaches one parent",async()=>{
    const {db,repo,second,target,parents,read,propose,preview}=await sharedGame();
    const draft=await preview(propose({type:"edit_rating",rating:8}));
    await repo.writeGameMembership(target.accountId,second.id,target.id,{
      expectedCollectionRevision:second.revision,expectedRecommendationRevision:Number(draft.input.version),
    },randomUUID(),false);
    await expect(endpoint("commit",draft.input)).rejects.toMatchObject({status:409});
    expect(await parents()).toHaveLength(1);
    expect(await read()).toMatchObject({user_rating:4});
    expect((await db.query("SELECT 1 FROM ops.content_revisions WHERE target_id=$1",[target.id])).rowCount).toBe(0);
  });

  it("rejects an Undo when only the other public parent's revision has moved",async()=>{
    const {db,repo,second,target,read,propose,preview}=await sharedGame();
    const draft=await preview(propose({type:"edit_rating",rating:8}));
    const receipt=await endpoint("commit",draft.input) as {version:string;revisionId:string};
    expect(await endpoint("status",target)).toMatchObject({version:receipt.version,undo:{revisionId:receipt.revisionId}});
    const restore=await preview(propose({type:"undo",revisionId:receipt.revisionId},receipt.version));
    await repo.updateCollection(target.accountId,second.id,second.revision,{title:"Changed by the creator"},randomUUID());
    expect(await read()).toMatchObject({user_rating:8,revision:receipt.version});
    expect(await endpoint("status",target)).toMatchObject({version:receipt.version,undo:null});
    await expect(endpoint("commit",restore.input)).rejects.toMatchObject({status:409});
    expect(await read()).toMatchObject({user_rating:8,revision:receipt.version});
    expect((await db.query("SELECT 1 FROM ops.content_revisions WHERE target_id=$1",[target.id])).rowCount).toBe(1);
  });
});
