import { randomBytes, randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { PublicContentService } from "../../application/publicContent";
import { publicDestination } from "../../admin/records/inputs";
import { SharePageService } from "../../routes/explorersSharePageRoutes";
import { PostgresPublicProfileGateway } from "../../publicProfile/postgresPublicProfileGateway";
import { discardGamePublicResult } from "../../publicProfile/publicGamesProjection";
import { holdFixtures } from "./holdFixtures";
import { createContentActions } from "../../admin/contentActions";
import { ExplorersRecommendationRepository } from "../../repositories/explorersRecommendationRepository";
import { workspaceDatabase } from "./workspaceDatabase";

const env=workspaceDatabase();
const keys={environment:"test" as const,pinVersion:1,encryptionVersion:1,
  encryption:{1:randomBytes(32).toString("hex")},pins:{1:randomBytes(32).toString("hex")}};

type Preview={previewId:string;confirmation:string};
type Receipt={id:string;version:string;revisionId:string;actionId:string};

function endpoint(name:string,input:unknown) {
  const instance=env();
  const route=createContentActions(instance.command,keys).find(route=>route.path==="/content/history/"+name);
  if (!route) throw Error("Content action route missing");
  return route.handler(instance.ctx(),input,{});
}

async function proposal(category:"books" | "guides" | "places" | "games"="books",slug="founder-private-draft") {
  const {db,fixture:{linked}}=env();
  const {rows:[owner]}=await db.query<{version:string;handle:string}>(
    "SELECT revision::text AS version,handle FROM creator_accounts WHERE id=$1",[linked]);
  return {
    accountId:linked,id:randomUUID(),type:category==="guides"?"guide":"list",version:owner.version,
    requestKey:randomUUID(),reason:"support",
    change:{type:"create",category,title:"Private founder draft",slug,description:"Owner-facing description"},
  };
}

async function confirm<T extends object>(input:T) {
  const preview=await endpoint("preview",input) as Preview;
  return {...input,previewId:preview.previewId,confirmation:preview.confirmation};
}

async function create(input:Awaited<ReturnType<typeof proposal>>) {
  return await endpoint("commit",await confirm(input)) as Receipt;
}

function undo(input:Awaited<ReturnType<typeof proposal>>,receipt:Receipt) {
  return {accountId:input.accountId,id:input.id,type:input.type,version:receipt.version,requestKey:randomUUID(),
    reason:"correction",change:{type:"undo_create",revisionId:receipt.revisionId}};
}

describe("Private drafts through the restricted founder command login",()=>{
  it.each(["books","places","guides"] as const)("creates a normal private %s draft and archives it exactly once",async category=>{
    const {db,command}=env();
    const input=await proposal(category);
    const frozen=await confirm(input);
    const {rows:[owner]}=await db.query<{handle:string}>("SELECT handle FROM creator_accounts WHERE id=$1",[input.accountId]);
    expect(frozen.confirmation).toBe(owner.handle);
    await expect(endpoint("commit",{...frozen,confirmation:"other"})).rejects.toMatchObject({status:422});
    expect((await db.query("SELECT FROM collections WHERE id=$1",[input.id])).rowCount).toBe(0);
    const applied=await endpoint("commit",frozen) as Receipt;
    expect(applied).toMatchObject({id:input.id,state:"applied",publication:"draft",archived:false,version:"1"});
    expect(await endpoint("commit",frozen)).toEqual(applied);
    await expect(endpoint("commit",{...frozen,change:{...input.change,title:"Changed after preview"}}))
      .rejects.toMatchObject({status:409});

    expect((await db.query("SELECT category,visibility,publication_state FROM collections WHERE id=$1",[input.id])).rows)
      .toEqual([{category,visibility:"private",publication_state:"draft"}]);
    expect((await db.query("SELECT FROM guest_collections WHERE id=$1",[input.id])).rowCount).toBe(0);
    if (category==="guides") {
      expect((await db.query("SELECT multi_city FROM guide_collection_details WHERE collection_id=$1",[input.id])).rows)
        .toEqual([{multi_city:false}]);
    }
    if (category==="places") {
      expect((await db.query("SELECT location_snapshot FROM place_collection_details WHERE collection_id=$1",[input.id])).rows)
        .toEqual([{location_snapshot:{}}]);
    }
    await expect(command.query("SELECT * FROM ops.content_revisions")).rejects.toMatchObject({code:"42501"});
    await expect(command.query("INSERT INTO public.collections(account_id,category,title,slug) VALUES($1,'books','Bypass','bypass')",[input.accountId]))
      .rejects.toMatchObject({code:"42501"});
    const {rows:[event]}=await db.query<{id:string}>("SELECT id FROM ops.audit_events WHERE action_id=$1",[applied.actionId]);
    expect(await endpoint("locate",{eventId:event.id}))
      .toEqual({id:input.id,accountId:input.accountId,type:input.type});
    expect(await endpoint("status",{id:input.id,accountId:input.accountId,type:input.type}))
      .toMatchObject({undo:{revisionId:applied.revisionId,creation:true}});
    const otherAccount=env().fixture.unclaimed;
    await expect(endpoint("status",{id:input.id,accountId:otherAccount,type:input.type})).rejects.toMatchObject({status:404});

    const reversal=undo(input,applied);
    const confirmed=await confirm(reversal);
    const archived=await endpoint("commit",confirmed);
    expect(archived).toMatchObject({id:input.id,archived:true,publication:"draft"});
    expect(await endpoint("commit",confirmed)).toEqual(archived);
    await expect(endpoint("preview",{...reversal,requestKey:randomUUID()})).rejects.toMatchObject({status:409});
    expect((await db.query("SELECT count(*)::int AS count FROM ops.audit_events WHERE event_type='decision_applied' AND target_ref=$1",[input.id]))
      .rows[0].count).toBe(2);
    expect((await db.query("SELECT FROM guest_collections WHERE id=$1",[input.id])).rowCount).toBe(0);
  });

  it("rechecks the creator slug scope on commit and reserves redirected slugs",async()=>{
    const {db}=env();
    const repository=new ExplorersRecommendationRepository(db);
    const input=await proposal();
    const frozen=await confirm(input);
    const existing=await repository.createCollection(input.accountId,{
      category:"books",slug:input.change.slug,title:"Creator draft",
    },randomUUID());
    await expect(endpoint("commit",frozen)).rejects.toMatchObject({status:409});
    await repository.updateCollection(input.accountId,existing.id,existing.revision,{slug:"renamed-by-creator"},randomUUID());
    await expect(endpoint("preview",{...input,requestKey:randomUUID()})).rejects.toMatchObject({status:409});
    const guide=await proposal("guides",input.change.slug);
    expect(await create(guide)).toMatchObject({id:guide.id,version:"1"});
  });

  it("rejects stale owner revisions and mismatched category, type or reserved map route",async()=>{
    const {db}=env();
    const input=await proposal();
    const frozen=await confirm(input);
    await db.query("UPDATE creator_accounts SET revision=revision+1 WHERE id=$1",[input.accountId]);
    await expect(endpoint("commit",frozen)).rejects.toMatchObject({status:409});
    const updated=await proposal();
    await expect(endpoint("preview",{...updated,type:"guide"})).rejects.toMatchObject({status:422});
    await expect(endpoint("preview",await proposal("places","map"))).rejects.toMatchObject({status:422});
  });

  it("leaves the draft and both ends of a creator attachment intact when Undo conflicts",async()=>{
    const {db}=env();
    const input=await proposal("guides");
    const applied=await create(input);
    const frozenUndo=await confirm(undo(input,applied));
    const parent=await new ExplorersRecommendationRepository(db).createCollection(input.accountId,
      {category:"books",title:"Creator list",slug:"creator-list"},randomUUID());
    await db.query(`INSERT INTO collection_list_links(account_id,host_collection_id,host_category,linked_collection_id,linked_category,display_order)
      VALUES($1,$2,'books',$3,'guides',0)`,[input.accountId,parent.id,input.id]);
    await expect(endpoint("commit",frozenUndo)).rejects.toMatchObject({status:409});
    expect((await db.query("SELECT archived_at FROM collections WHERE id IN ($1,$2)",[input.id,parent.id])).rows)
      .toEqual([{archived_at:null},{archived_at:null}]);
    expect((await db.query("SELECT FROM collection_list_links WHERE host_collection_id=$1 AND linked_collection_id=$2",[parent.id,input.id])).rowCount)
      .toBe(1);
  });

  it("rejects Undo after a creator edit or lifecycle revision",async()=>{
    const {db}=env();
    const first=await proposal();
    const applied=await create(first);
    const frozenUndo=await confirm(undo(first,applied));
    const repository=new ExplorersRecommendationRepository(db);
    await repository.updateCollection(first.accountId,first.id,Number(applied.version),{title:"Owner's title"},randomUUID());
    await expect(endpoint("commit",frozenUndo)).rejects.toMatchObject({status:409});
    const second=await proposal("guides");
    const secondApplied=await create(second);
    const secondUndo=await confirm(undo(second,secondApplied));
    await db.query("UPDATE creator_accounts SET revision=revision+1 WHERE id=$1",[second.accountId]);
    await expect(endpoint("commit",secondUndo)).rejects.toMatchObject({status:409});
  });
});

describe("Populated test-founder drafts",()=>{
  it.each(["games","guides"] as const)("publishes, withdraws and restores a %s draft on the same guest URL",async category=>{
    const {db,guest,fixture:{linked:accountId,unclaimed}}=env();
    await db.query("INSERT INTO public.account_presentation(account_id) VALUES($1)",[accountId]);
    await db.query("INSERT INTO public.account_category_settings(account_id,category,is_public,display_order) VALUES($1,$2,true,0)",[accountId,category]);
    const input=await proposal(category,"founder-populated-draft");
    const {id,type}=input;
    const target={id,accountId,type};
    const created=await create(input);
    let entry:object={type:"populate",entry:"section",title:"Opening itinerary",description:"Begin at the station."};
    let gameId:string|undefined;
    if(category==="games") {
      const entityId=randomUUID(),sourceId=randomUUID(),foreignId=randomUUID();
      gameId=randomUUID();
      await db.query("INSERT INTO public.entities(id,kind,title,origin) VALUES($1,'game','Already published game','manual')",[entityId]);
      await db.query("INSERT INTO public.collections(id,account_id,category,title,slug,display_order,visibility,publication_state) VALUES($1,$2,'games','Original list','source-games',1,'public','published')",
        [sourceId,accountId]);
      await db.query("INSERT INTO public.recommendations(id,account_id,entity_id,category,publication_state) VALUES($1,$2,$3,'games','published'),($4,$5,$3,'games','published')",
        [gameId,accountId,entityId,foreignId,unclaimed]);
      await db.query("INSERT INTO public.collection_items(collection_id,recommendation_id,account_id,category,display_order) VALUES($1,$2,$3,'games',0)",
        [sourceId,gameId,accountId]);
      entry={type:"populate",entry:"game",recommendationId:gameId,recommendationVersion:"1"};
      await expect(endpoint("preview",{...target,version:created.version,requestKey:randomUUID(),reason:"support",
        change:{...entry,recommendationId:foreignId}})).rejects.toMatchObject({status:409});
      expect(await endpoint("status",target)).toMatchObject({draftEntry:"game",availableGames:[{id:gameId,version:"1",title:"Already published game"}]});
    }
    const action=(version:string,change:object)=>({...target,version,requestKey:randomUUID(),reason:"support",change});
    async function verifyGuest(visible:boolean) {
      const username="river-club";
      const path="/"+username+"/"+category+"/"+input.change.slug;
      const origin="https://guest.example";
      const share=new SharePageService(guest,origin);
      const publicContent=new PublicContentService(guest,"guest-read-secret");
      const projection=new PostgresPublicProfileGateway(guest,"guest-read-secret");
      expect((await share.page(path)).status).toBe(visible ? 200 : 404);
      expect(!!await publicContent.getCollectionById(id)).toBe(visible);
      const directory=await projection.resolveCategory(username,category,10);
      const detail=await projection.resolveDetail(username,category,input.change.slug,10);
      if(category==="games") {
        discardGamePublicResult(directory);
        discardGamePublicResult(detail);
      }
      expect(JSON.stringify(directory).includes(input.change.slug)).toBe(visible);
      expect(!!detail).toBe(visible);
      if(visible) {
        const urls=publicDestination(origin,path);
        expect(urls.url).toBe(origin+path);
        expect(new URL(urls.qrUrl!).searchParams.get("utm_source")).toBe("qr_code_scan");
        expect((await share.page(new URL(urls.qrUrl!).pathname+new URL(urls.qrUrl!).search)).status).toBe(200);
        expect(JSON.stringify(detail)).toContain(category==="games" ? "Already published game" : "Opening itinerary");
      }
      if(category==="games") {
        const results=publicContent.searchRecommendations({scope:"public",category,collectionId:id,creatorHandle:username});
        if(visible) expect((await results).items.map(result=>result.id)).toEqual([gameId]);
        else await expect(results).rejects.toMatchObject({status:404});
      }
    }
    await verifyGuest(false);
    await expect(endpoint("preview",action(created.version,{type:"publish"}))).rejects.toMatchObject({status:409});
    const populatedInput=await confirm(action(created.version,entry));
    const populated=await endpoint("commit",populatedInput) as Receipt;
    expect(populated).toMatchObject({publication:"draft",version:"2"});
    expect(await endpoint("commit",populatedInput)).toEqual(populated);
    await verifyGuest(false);
    expect((await db.query("SELECT visibility FROM public.collections WHERE id=$1",[id])).rows).toEqual([{visibility:"private"}]);
    expect(await endpoint("status",target)).toMatchObject({canPublish:true,version:populated.version});
    for(const receipt of [created,populated]) {
      const {rows:[event]}=await db.query<{id:string}>("SELECT id FROM ops.audit_events WHERE action_id=$1",[receipt.actionId]);
      expect(await endpoint("locate",{eventId:event.id})).toEqual(target);
    }
    const publish=await confirm(action(populated.version,{type:"publish"}));
    const release=await holdFixtures(env).hide(type as "list"|"guide",id);
    await expect(endpoint("commit",publish)).rejects.toMatchObject({status:409});
    await verifyGuest(false);
    await release();
    const published=await endpoint("commit",publish) as Receipt;
    await verifyGuest(true);

    const undoPublish=await confirm(action(published.version,{type:"undo",revisionId:published.revisionId}));
    const withdrawn=await endpoint("commit",await confirm(action(published.version,{type:"unpublish"}))) as Receipt;
    await expect(endpoint("commit",undoPublish)).rejects.toMatchObject({status:409});
    await verifyGuest(false);
    const undo=await confirm(action(withdrawn.version,{type:"undo",revisionId:withdrawn.revisionId}));
    const restored=await endpoint("commit",undo) as Receipt;
    expect(await endpoint("commit",undo)).toEqual(restored);
    await verifyGuest(true);
    const {rows:[event]}=await db.query<{id:string}>("SELECT id FROM ops.audit_events WHERE action_id=$1",[restored.actionId]);
    expect(await endpoint("locate",{eventId:event.id})).toEqual(target);
    expect((await db.query("SELECT FROM ops.creator_publication_origins WHERE account_id=$1 AND target_id=$2",[accountId,id])).rowCount).toBe(0);
    expect((await db.query("SELECT milestone FROM ops.creator_milestones WHERE account_id=$1 AND milestone IN ('first_publication','first_original_save')",[accountId])).rows).toEqual([]);
  });

  it("rejects a publish preview after the creator changes only a guide section",async()=>{
    const {db,fixture:{linked:accountId}}=env();
    await db.query("INSERT INTO public.account_presentation(account_id) VALUES($1)",[accountId]);
    await db.query("INSERT INTO public.account_category_settings(account_id,category,is_public,display_order) VALUES($1,'guides',true,0)",[accountId]);
    const input=await proposal("guides","founder-guide-change");
    const created=await create(input);
    const {id,type}=input;
    const action=(version:string,change:object)=>({id,type,accountId,version,change,requestKey:randomUUID(),reason:"support"});
    const populated=await endpoint("commit",await confirm(action(created.version,{
      type:"populate",entry:"section",title:"Original section",description:null,
    }))) as Receipt;
    const publication=await confirm(action(populated.version,{type:"publish"}));
    await db.query("UPDATE public.guide_sections SET title='Changed by the creator' WHERE collection_id=$1",[id]);
    await expect(endpoint("commit",publication)).rejects.toMatchObject({status:409});
    expect(await endpoint("status",{id,type,accountId})).toMatchObject({canPublish:false,version:populated.version});
    expect((await db.query("SELECT s.title,c.visibility,c.publication_state FROM public.guide_sections s JOIN public.collections c ON c.id=s.collection_id WHERE c.id=$1",[id])).rows)
      .toEqual([{title:"Changed by the creator",visibility:"private",publication_state:"draft"}]);
  });

  it("restores private visibility when Undo reverses the first publication",async()=>{
    const {db}=env();
    const accountId=env().fixture.linked;
    await db.query("INSERT INTO public.account_presentation(account_id) VALUES($1)",[accountId]);
    await db.query("INSERT INTO public.account_category_settings(account_id,category,is_public,display_order) VALUES($1,'guides',true,0)",[accountId]);
    const created=await create(await proposal("guides","first-publication-undo"));
    const target={id:created.id,accountId,type:"guide"};
    const action=async(version:string,change:object)=>await endpoint("commit",await confirm({
      ...target,version,change,requestKey:randomUUID(),reason:"support",
    })) as Receipt;
    const populated=await action(created.version,{type:"populate",entry:"section",title:"Keep this section",description:null});
    const published=await action(populated.version,{type:"publish"});
    await action(published.version,{type:"undo",revisionId:published.revisionId});
    expect((await db.query("SELECT visibility,publication_state FROM public.collections WHERE id=$1",[target.id])).rows)
      .toEqual([{visibility:"private",publication_state:"draft"}]);
    expect((await db.query("SELECT title FROM public.guide_sections WHERE collection_id=$1",[target.id])).rows)
      .toEqual([{title:"Keep this section"}]);
  });
});
