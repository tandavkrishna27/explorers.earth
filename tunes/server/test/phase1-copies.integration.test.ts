import { ExplorersRecommendationRepository } from "../repositories/explorersRecommendationRepository";
import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { createExplorersAuth, resolveExplorersAuthConfig } from "../auth/betterAuth";
import { ensureInitialAccount } from "../auth/initialAccount";
import { copyList, readCopies, updateCopy } from "../application/phase1/copies";
import { phaseDatabase } from "./phase1/database";

it("copies only permitted positions, retaining local edits without granting credit or recovering a lost path", async () => {
  const db = await phaseDatabase();
  const {owner, runtime} = db;
  try {
    const auth = createExplorersAuth(runtime, resolveExplorersAuthConfig({
      EXPLORERS_PUBLIC_ORIGIN:"http://127.0.0.1:51474", EXPLORERS_AUTH_SECRET:"test-only-secret-".repeat(3),
      GOOGLE_CLIENT_ID:"fixture", GOOGLE_CLIENT_SECRET:"fixture",
    }));
    async function login() {
      const userId = randomUUID();
      await owner.query("INSERT INTO auth_user(id,name,email) VALUES ($1,'Viewer',$2)",[userId,userId+"@example.invalid"]);
      await owner.query("INSERT INTO auth_account(id,account_id,provider_id,user_id,updated_at) VALUES ($1,$2,'google',$2,now())",[randomUUID(),userId]);
      const {accountId} = await ensureInitialAccount(owner,userId);
      const session = await (await auth.$context).internalAdapter.createSession(userId,false);
      return {accountId, actor:{userId,sessionId:session.id,sessionVersion:1}};
    }
    await owner.query("UPDATE phase1_policy_state SET mode='mirror'");
    const maya=await login(), alex=await login();
    await owner.query("UPDATE phase1_policy_state SET mode='enforce'");
    await owner.query("UPDATE phase1_subject_state SET mode='mirror'");
    await owner.query("UPDATE phase1_subject_state SET mode='enforce'");
    await owner.query("UPDATE creator_accounts SET handle='maya',display_name='Maya',onboarding_status='complete',public_profile=true WHERE id=$1",[maya.accountId]);
    await owner.query("UPDATE account_category_settings SET is_public=true WHERE category='places' AND account_id=$1",[maya.accountId]);
    const list=async (slug:string)=>(await owner.query(`INSERT INTO collections(account_id,category,title,description,slug,display_order,visibility,publication_state)
      VALUES ($1,'places','Original','Protected text',$2,0,'public','published') RETURNING id`,[maya.accountId,slug])).rows[0].id;
    const source=await list("original"), sibling=await list("sibling");
    async function tip(title:string,position:number) {
      const entity=(await owner.query("INSERT INTO entities(kind,title,origin) VALUES ('place',$1,'manual') RETURNING id",[title])).rows[0].id;
      const id=(await owner.query("INSERT INTO recommendations(account_id,category,entity_id,publication_state) VALUES ($1,'places',$2,$3) RETURNING id",
        [maya.accountId,entity,position===1?"draft":"published"])).rows[0].id;
      await owner.query("INSERT INTO collection_items VALUES ($1,$2,$3,'places',$4)",[source,id,maya.accountId,position]);
      return id;
    }
    const cafe=await tip("Cafe",0);
    await tip("Secret",1);
    const park=await tip("Park",2);
    await owner.query("INSERT INTO collection_items VALUES ($1,$2,$3,'places',0)",[sibling,park,maya.accountId]);
    const revision=Number((await owner.query("SELECT revision FROM collections WHERE id=$1",[source])).rows[0].revision);
    await expect(copyList(alex.actor,source,revision+1,runtime,randomUUID())).rejects.toMatchObject({code:"CONFLICT"});
    const key=randomUUID();
    const copy=()=>copyList(alex.actor,source,revision,runtime,key);
    const {draftId}=await copy();
    expect(await copy()).toEqual({draftId});
    expect((await owner.query("SELECT FROM recommendations WHERE account_id=$1",[alex.accountId])).rowCount).toBe(0);
    expect((await owner.query("SELECT visibility,publication_state,description,title FROM collections WHERE id=$1",[draftId])).rows[0])
      .toMatchObject({visibility:"private",publication_state:"draft",description:null,title:expect.not.stringContaining("Original")});
    const client=await runtime.connect();
    try {
      const read=async ()=>(await readCopies(client,alex.actor))[0];
      const draft=await read();
      expect(draft).toMatchObject({draftId,author:"Maya",entries:[{title:"Cafe",position:0},{title:"Park",position:1}]});
      expect(await readCopies(client,maya.actor)).toEqual([]);
      const [a,b]=draft.entries;
      const note={revision:draft.revision,entryId:b.id,note:"My reminder"};
      await expect(updateCopy(maya.actor,draftId,note,runtime,randomUUID())).rejects.toMatchObject({code:"NOT_FOUND"});
      await updateCopy(alex.actor,draftId,note,runtime,randomUUID());
      await expect(updateCopy(alex.actor,draftId,note,runtime,randomUUID())).rejects.toMatchObject({code:"CONFLICT"});
      await updateCopy(alex.actor,draftId,{revision:(await read()).revision,order:[b.id,a.id]},runtime,randomUUID());
      expect((await read()).entries.map(e=>e.title)).toEqual(["Park","Cafe"]);
      await owner.query("DELETE FROM collection_items WHERE collection_id=$1 AND recommendation_id=$2",[source,park]);
      await owner.query("INSERT INTO collection_items VALUES ($1,$2,$3,'places',2)",[source,park,maya.accountId]);
      await expect(runtime.query("UPDATE copied_entries SET source_required=false WHERE id=$1",[b.id])).rejects.toMatchObject({code:"23514"});
      expect((await read()).entries).toMatchObject([{title:null,localNote:"My reminder"},{title:"Cafe"}]);
      await owner.query("UPDATE recommendations SET publication_state='draft' WHERE id=$1",[cafe]);
      expect((await read()).entries[1].title).toBeNull();
      await owner.query("UPDATE collections SET visibility='private' WHERE id=$1",[source]);
      await expect(copy()).rejects.toMatchObject({code:"NOT_FOUND"});
      expect(await read()).toMatchObject({author:null,entries:[{title:null,localNote:"My reminder"},{title:null}]});
      await updateCopy(alex.actor,draftId,{revision:(await read()).revision,order:[a.id,b.id]},runtime,randomUUID());
      await updateCopy(alex.actor,draftId,{revision:(await read()).revision,entryId:a.id,remove:true},runtime,randomUUID());
      expect((await read()).entries).toMatchObject([{position:0,localNote:"My reminder"}]);
      const repo=new ExplorersRecommendationRepository(runtime);
      const entityId=(await owner.query("SELECT entity_id FROM recommendations WHERE id=$1",[cafe])).rows[0].entity_id;
      const {id:local}=await repo.createRecommendation(alex.accountId,{
        category:"places",entityId,collectionId:draftId,expectedCollectionRevision:(await read()).revision,
      },randomUUID());
      await expect(owner.query("UPDATE collection_items SET display_order=0 WHERE collection_id=$1",[draftId]))
        .rejects.toMatchObject({code:"23505"});
      await repo.reorderCollection(alex.accountId,draftId,(await read()).revision,[local],randomUUID());
      expect((await read()).entries).toMatchObject([{localNote:"My reminder"},{title:"Cafe",local:true}]);
      const mixed=(await read()).revision;
      await expect(updateCopy(alex.actor,draftId,{revision:mixed,order:[local]},runtime,randomUUID()))
        .rejects.toMatchObject({code:"CONFLICT"});
      await updateCopy(alex.actor,draftId,{revision:mixed,order:[local,b.id]},runtime,randomUUID());
      await owner.query("DELETE FROM collections WHERE id=$1",[source]);
      expect(await read()).toMatchObject({author:null,entries:[
        {position:0,title:"Cafe",local:true},{position:1,title:null,localNote:"My reminder"}]});
      await owner.query("DELETE FROM collections WHERE id=$1",[draftId]);
      expect(await readCopies(client,alex.actor)).toEqual([]);
      expect((await owner.query("SELECT FROM copied_entries WHERE collection_id=$1",[draftId])).rowCount).toBe(0);
    } finally { client.release(); }
  } finally { await db.close(); }
},60000);
