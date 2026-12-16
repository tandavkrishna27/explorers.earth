import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { createExplorersAuth, resolveExplorersAuthConfig } from "../auth/betterAuth";
import { ensureInitialAccount } from "../auth/initialAccount";
import { phaseDatabase } from "./phase1/database";

it("keeps one private save, with only deliberately selected tips and exact dish paths", async () => {
  const db = await phaseDatabase();
  try {
    const {owner,runtime} = db;
    const {readSaved,saveTarget,removeSaved}=await import("../application/phase1/saved");
    const auth = createExplorersAuth(runtime, resolveExplorersAuthConfig({
      EXPLORERS_PUBLIC_ORIGIN:"http://127.0.0.1:51474", EXPLORERS_AUTH_SECRET:"test-only-secret-".repeat(3),
      GOOGLE_CLIENT_ID:"fixture", GOOGLE_CLIENT_SECRET:"fixture",
    }));
    await owner.query("UPDATE phase1_policy_state SET mode='mirror'");
    async function login(handle:string) {
      const userId=randomUUID();
      await owner.query("INSERT INTO auth_user(id,name,email) VALUES ($1,$2,$3)",[userId,handle,userId+"@example.invalid"]);
      await owner.query("INSERT INTO auth_account(id,account_id,provider_id,user_id,updated_at) VALUES ($1,$2,'google',$2,now())",[randomUUID(),userId]);
      const {accountId}=await ensureInitialAccount(owner,userId);
      const session=await (await auth.$context).internalAdapter.createSession(userId,false);
      await owner.query("UPDATE creator_accounts SET handle=$2,display_name=$2,onboarding_status='complete',public_profile=true WHERE id=$1",[accountId,handle]);
      await owner.query("UPDATE account_category_settings SET is_public=true WHERE category IN ('places','books','guides') AND account_id=$1",[accountId]);
      return {userId,accountId,sessionId:session.id,sessionVersion:1};
    }
    const viewer=await login("alex"), maya=await login("maya"), jules=await login("jules");
    await owner.query("UPDATE phase1_policy_state SET mode='enforce'");
    await owner.query("UPDATE phase1_subject_state SET mode='mirror'");
    await owner.query("UPDATE phase1_subject_state SET mode='enforce'");
    async function list(title:string,category="places",author=maya) {
      return (await owner.query(`INSERT INTO collections(account_id,category,title,slug,display_order,visibility,publication_state)
        VALUES ($1,$2,$3,$3,0,'public','published') RETURNING id`,[author.accountId,category,title])).rows[0].id;
    }
    async function tip(entity:string,path:string,category="places",author=maya) {
      const id=(await owner.query(`INSERT INTO recommendations(account_id,category,entity_id,publication_state)
        VALUES ($1,$2,$3,'published') RETURNING id`,[author.accountId,category,entity])).rows[0].id;
      await owner.query("INSERT INTO collection_items VALUES ($1,$2,$3,$4,0)",[path,id,author.accountId,category]);
      return id;
    }
    const entity=async(kind:string)=>(await owner.query("INSERT INTO entities(kind,title,origin) VALUES ($1,'Example','manual') RETURNING id",[kind])).rows[0].id;
    const a=await list("alpha"), b=await list("beta"), place=await entity("place"), cafe=await tip(place,a);
    await owner.query("INSERT INTO collection_items VALUES ($1,$2,$3,'places',0)",[b,cafe,maya.accountId]);
    const {rows:[soup,cake]}=await owner.query(`INSERT INTO place_menu_items(source_id,recommendation_id,label)
      SELECT id,$1,label FROM content_targets CROSS JOIN unnest(ARRAY['Soup','Cake']) label WHERE recommendation_id=$1 RETURNING id`,[cafe]);
    const client=await runtime.connect();
    try {
      const read=()=>readSaved(client,viewer);
      const save=(id:string,input:Parameters<typeof saveTarget>[2],key:string=randomUUID())=>saveTarget(viewer,id,input,runtime,key);
      const path={kind:"recommendation",collectionId:a} as const;
      const key=randomUUID();
      const receipt=await save(cafe,{...path,dishId:soup.id,note:"personal"},key);
      await save(cafe,{...path,dishId:cake.id});
      expect(await save(cafe,{...path,dishId:soup.id,note:"personal"},key)).toEqual(receipt);
      expect(await read()).toMatchObject([{note:"personal",sources:[{author:"maya",dishes:expect.arrayContaining([{id:soup.id,label:"Soup"},{id:cake.id,label:"Cake"}])}]}]);
      expect(await readSaved(client,maya)).toEqual([]);
      await expect(saveTarget(maya,receipt.savedId,{kind:"saved",note:"overwrite"},runtime,randomUUID())).rejects.toMatchObject({code:"NOT_FOUND"});
      await expect(save(cafe,{...path,dishId:randomUUID()})).rejects.toMatchObject({code:"NOT_FOUND"});
      await owner.query("DELETE FROM collection_items WHERE collection_id=$1",[a]);
      await owner.query("INSERT INTO collection_items VALUES ($1,$2,$3,'places',0)",[a,cafe,maya.accountId]);
      expect(await read()).toMatchObject([{title:null,note:"personal",unavailable:true,sources:[]}]);
      expect((await owner.query("SELECT FROM saved_dishes")).rowCount).toBe(0);
      await save(cafe,{kind:"recommendation",dishId:soup.id});
      await save(cafe,{...path,dishId:cake.id});
      await save(cafe,{...path,dishId:soup.id});
      await removeSaved(viewer,receipt.savedId,{recommendationId:cafe},runtime,randomUUID());
      expect((await read())[0].sources).toMatchObject([{collectionId:a,dishes:expect.arrayContaining([{id:cake.id,label:"Cake"}])}]);
      await save(cafe,{kind:"recommendation",dishId:soup.id});
      await owner.query("DELETE FROM collection_items WHERE collection_id=$1",[a]);
      expect(await read()).toMatchObject([{sources:[{recommendationId:cafe,dishes:[{id:soup.id,label:"Soup"}]}]}]);
      await save(receipt.savedId,{kind:"saved",note:"edited"});
      await expect(removeSaved(viewer,receipt.savedId,{},runtime,randomUUID())).rejects.toMatchObject({code:"INVALID_INPUT"});
      expect((await read())[0].note).toBe("edited");
      await removeSaved(viewer,receipt.savedId,{confirm:true},runtime,randomUUID());
      const book=await entity("book"), first=await list("first","books"), second=await list("second","books",jules);
      const one=await tip(book,first,"books"), two=await tip(book,second,"books",jules);
      const {savedId}=await save(book,{kind:"entity"});
      expect(await save(one,{kind:"entity"})).toEqual({savedId});
      expect(await read()).toMatchObject([{savedId,category:"books",sources:[]}]);
      await save(one,{kind:"recommendation",collectionId:first});
      await save(two,{kind:"recommendation",collectionId:second});
      await save(two,{kind:"recommendation",collectionId:second});
      expect((await read())[0].sources).toHaveLength(2);
      await removeSaved(viewer,savedId,{recommendationId:one,collectionId:first},runtime,randomUUID());
      expect(await read()).toMatchObject([{savedId,sources:[{author:"jules"}]}]);
      await save(first,{kind:"collection",note:"mine"});
      const guide=await list("trip","guides");
      await save(guide,{kind:"collection"});
      expect(await read()).toHaveLength(3);
      expect((await read()).find(item=>item.collectionId===first)?.url).toBe("/maya/books/first");
      expect((await read()).find(item=>item.savedId===savedId)?.url).toBe("/jules/books/second");
      await owner.query("UPDATE collections SET visibility='private' WHERE id=$1",[second]);
      expect((await read()).find(item=>item.savedId===savedId)).toMatchObject({title:"Example",sources:[],unavailable:true});
      await expect(save(two,{kind:"entity"})).rejects.toMatchObject({code:"NOT_FOUND"});
      await owner.query("UPDATE collections SET visibility='private' WHERE id=$1",[first]);
      expect(await read()).toEqual(expect.arrayContaining([
        expect.objectContaining({savedId,title:null,sources:[],unavailable:true}),
        expect.objectContaining({title:null,note:"mine",unavailable:true}),
      ]));
      const activity=await entity("experience");
      await owner.query(`INSERT INTO experience_entity_details
        (entity_id,family,form,reusable,approved_at,source_ref,summary)
        VALUES ($1,'outdoor','shared',true,now(),'review/test','Reviewed')`,[activity]);
      await save(activity,{kind:"entity",note:"weekend"});
      expect((await read())[0]).toMatchObject({category:"experiences",title:"Example",sources:[]});
      await owner.query("UPDATE experience_entity_details SET approved_at=NULL WHERE entity_id=$1",[activity]);
      expect((await read())[0]).toMatchObject({note:"weekend",title:null,unavailable:true});
    } finally {client.release();}
  } finally {await db.close();}
},60000);
