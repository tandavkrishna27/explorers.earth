import {applyConnections,readConnections,unlinkConnection} from "../application/phase1/connections";

import {searchTips} from "../routes/phase1Connections";
import {insertListLink} from "../repositories/listLinkRepository";
import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { createExplorersAuth, resolveExplorersAuthConfig } from "../auth/betterAuth";
import { ensureInitialAccount } from "../auth/initialAccount";

import { phaseDatabase } from "./phase1/database";

it("filters one-hop tips by their original membership and keeps independent neutral references", async () => {
  const db = await phaseDatabase();
  try {
    const {owner,runtime} = db;
    const auth = createExplorersAuth(runtime, resolveExplorersAuthConfig({
      EXPLORERS_PUBLIC_ORIGIN:"http://127.0.0.1:51474", EXPLORERS_AUTH_SECRET:"test-only-secret-".repeat(3),
      GOOGLE_CLIENT_ID:"fixture", GOOGLE_CLIENT_SECRET:"fixture",
    }));
    await owner.query("UPDATE phase1_policy_state SET mode='mirror'");
    const userId = randomUUID();
    await owner.query("INSERT INTO auth_user(id,name,email) VALUES ($1,'Viewer',$2)",[userId,userId+"@example.invalid"]);
    await owner.query("INSERT INTO auth_account(id,account_id,provider_id,user_id,updated_at) VALUES ($1,$2,'google',$2,now())",[randomUUID(),userId]);
    const {accountId} = await ensureInitialAccount(owner,userId);
    const session = await (await auth.$context).internalAdapter.createSession(userId,false);
    const actor = {userId,sessionId:session.id,sessionVersion:1};
    await owner.query("UPDATE phase1_policy_state SET mode='enforce'");
    await owner.query("UPDATE phase1_subject_state SET mode='mirror'");
    await owner.query("UPDATE phase1_subject_state SET mode='enforce'");
    const viewer={...actor,accountId};
    const list=async (title:string)=>(await owner.query(`INSERT INTO collections(account_id,category,title,slug,display_order)
      VALUES ($1,'places',$2,$2,0) RETURNING id`,[accountId,title])).rows[0].id;
    const a=await list("alpha"), b=await list("beta");
    async function place(title:string,position:number) {
      const entity=(await owner.query("INSERT INTO entities(kind,title,origin) VALUES ('place',$1,'manual') RETURNING id",[title])).rows[0].id;
      const id=(await owner.query("INSERT INTO recommendations(account_id,category,entity_id) VALUES ($1,'places',$2) RETURNING id",[accountId,entity])).rows[0].id;
      await owner.query("INSERT INTO collection_items VALUES ($1,$2,$3,'places',$4)",[a,id,accountId,position]);
      return id;
    }
    const cafe=await place("Cafe",0), park=await place("Park",1);
    await owner.query("INSERT INTO collection_items VALUES ($1,$2,$3,'places',0)",[b,park,accountId]);
    const target=async(id:string)=>(await owner.query("SELECT id FROM content_targets WHERE recommendation_id=$1 OR collection_id=$1",[id])).rows[0].id;
    const [src,dest,left,right]=await Promise.all([cafe,park,a,b].map(target));
    const tx=await runtime.connect();
    try {
      const read=(id:string)=>readConnections(tx,id,viewer);
      const [tip,book]=await applyConnections(tx,viewer,src,{links:[
        {targetId:dest,collectionId:a},{create:{kind:"book",title:"Guide"}},{targetId:right}],
        dishes:[{label:"Soup"},{label:"Cake"}]});
      expect(tip).toMatchObject({authorId:accountId,collectionId:a,title:"Park"});
      expect(book).toMatchObject({authorId:null,title:"Guide"});
      expect((await read(src)).dishes).toHaveLength(2);
      expect((await read(dest)).reverse).toHaveLength(1);
      await applyConnections(tx,viewer,dest,{links:[{targetId:src,collectionId:a}]});
      const [,pair]=await applyConnections(tx,viewer,left,{links:[{targetId:src,collectionId:a},{targetId:right}]});
      expect((await read(right)).reverse).toHaveLength(2);
      await expect(applyConnections(tx,viewer,src,{links:[{targetId:src,collectionId:a}]})).rejects.toMatchObject({code:"INVALID_INPUT"});
      await expect(readConnections(tx,src,null)).rejects.toMatchObject({code:"NOT_FOUND"});
      await expect(readConnections(tx,book.targetId,null)).rejects.toMatchObject({code:"NOT_FOUND"});
      await owner.query("UPDATE creator_accounts SET handle='maya',display_name='Maya',onboarding_status='complete',public_profile=true WHERE id=$1",[accountId]);
      await owner.query("UPDATE account_category_settings SET is_public=true WHERE category='places' AND account_id=$1",[accountId]);
      await owner.query("UPDATE collections SET visibility='public',publication_state='published' WHERE id=$1",[a]);
      await owner.query("UPDATE recommendations SET publication_state='published' WHERE id=$1",[cafe]);
      const publicView=await readConnections(tx,src,null);
      expect(publicView.edges).toEqual([book]);
      expect(publicView.reverse.map(e=>e.title)).toEqual(["alpha"]);
      expect(publicView).not.toHaveProperty("hidden");
      expect((await read(src)).hidden).toBe(true);
      await owner.query("UPDATE recommendations SET publication_state='published' WHERE id=$1",[park]);
      expect((await readConnections(tx,src,null)).edges).toContainEqual({...tip,author:"Maya",collectionTitle:"alpha"});
      await applyConnections(tx,viewer,src,{links:[{targetId:dest,collectionId:b,role:"Secret path"}]});
      expect((await readConnections(tx,dest,null)).reverse).toHaveLength(1);
      expect((await readConnections(tx,src,null)).edges).toHaveLength(2);
      await unlinkConnection(tx,viewer,publicView.dishes[0].id);
      expect((await read(src)).dishes).toHaveLength(1);
      expect((await readConnections(tx,book.targetId,null)).reverse.map(e=>e.title)).toEqual(["Cafe"]);
      await owner.query(`WITH added AS (
        INSERT INTO collections(account_id,category,title,slug,display_order)
        SELECT $1,'places','More','more-'||i,i FROM generate_series(1,99) i RETURNING id,display_order
      ) INSERT INTO collection_list_links(account_id,host_collection_id,host_category,linked_collection_id,linked_category,display_order)
        SELECT $1,$2,'places',id,'places',display_order FROM added`,[accountId,a]);
      await unlinkConnection(tx,viewer,pair.id);
      expect((await read(right)).reverse).toHaveLength(1);
      expect((await insertListLink(tx,{accountId,hostCollectionId:a,linkedCollectionId:b,role:null})).displayOrder).toBe(99);
      await unlinkConnection(tx,viewer,book.id);
      await expect(readConnections(tx,book.targetId,null)).rejects.toMatchObject({code:"NOT_FOUND"});
      expect((await owner.query("SELECT FROM entities WHERE title='Guide'")).rowCount).toBe(1);
      await owner.query("DELETE FROM collection_items WHERE collection_id=$1 AND recommendation_id=$2",[a,park]);
      await owner.query("INSERT INTO collection_items VALUES ($1,$2,$3,'places',1)",[a,park,accountId]);
      expect((await read(src)).edges.map(e=>e.title)).toEqual(["beta","Park"]);
      expect((await readConnections(tx,dest,null)).reverse).toEqual([]);

      const user=randomUUID();
      await owner.query("INSERT INTO auth_user(id,name,email) VALUES ($1,'Jules',$2)",[user,user+"@example.invalid"]);
      const foreign=(await ensureInitialAccount(owner,user)).accountId;
      await owner.query("UPDATE creator_accounts SET handle='jules',display_name='Jules',onboarding_status='complete',public_profile=true WHERE id=$1",[foreign]);
      await owner.query("UPDATE account_category_settings SET is_public=true WHERE category='places' AND account_id=$1",[foreign]);
      const trip=(await owner.query(`INSERT INTO collections(account_id,category,title,slug,display_order,visibility,publication_state)
        VALUES ($1,'places','Weekend','weekend',0,'public','published') RETURNING id`,[foreign])).rows[0].id;
      const otherTip=async (original:string,position:number)=>{
        const rec=(await owner.query(`INSERT INTO recommendations(account_id,category,publication_state,entity_id)
          SELECT $1,'places','published',entity_id FROM recommendations WHERE id=$2 RETURNING id`,[foreign,original])).rows[0].id;
        await owner.query("INSERT INTO collection_items VALUES ($1,$2,$3,'places',$4)",[trip,rec,foreign,position]);
        return {targetId:await target(rec),collectionId:trip};
      };
      const same=await otherTip(cafe,0), other=await otherTip(park,1);
      await expect(applyConnections(tx,viewer,src,{links:[same]})).rejects.toMatchObject({code:"INVALID_INPUT"});
      await applyConnections(tx,viewer,src,{links:[other]});
      expect((await readConnections(tx,src,null)).edges).toMatchObject([
        {...other,author:"Jules",authorId:foreign,collectionTitle:"Weekend",title:"Park"}]);
      await owner.query("UPDATE collections SET visibility='private' WHERE id=$1",[trip]);
      expect((await readConnections(tx,src,null)).edges).toEqual([]);

      const activity=(await owner.query("INSERT INTO entities(kind,title,origin) VALUES ('experience','Walk','manual') RETURNING id")).rows[0].id;
      await owner.query(`INSERT INTO experience_entity_details(entity_id,family,form,source_ref,approved_at)
        VALUES ($1,'outdoor','shared','review',now())`,[activity]);
      const plans=(await owner.query(`INSERT INTO collections(account_id,category,title,slug,display_order)
        VALUES ($1,'experiences','Plans','plans',0) RETURNING id`,[accountId])).rows[0].id;
      const walk=(await owner.query(`INSERT INTO recommendations(account_id,category,entity_id)
        VALUES ($1,'experiences',$2) RETURNING id`,[accountId,activity])).rows[0].id;
      await owner.query("INSERT INTO collection_items VALUES ($1,$2,$3,'experiences',0)",[plans,walk,accountId]);
      const walkTarget=await target(walk);
      const plansTarget=await target(plans);
      expect((await searchTips(runtime,viewer,"Plans",true)).items).toContainEqual(expect.objectContaining({targetId:plansTarget}));
      expect((await searchTips(runtime,viewer,"Plans",true,"list")).items).toEqual([]);
      expect((await searchTips(runtime,viewer,"Walk",true,"list")).items).toContainEqual(expect.objectContaining({targetId:walkTarget}));
      // The legacy owner editor cannot decode an Experiences list card in either direction.
      for (const [sourceId,targetId] of [[right,plansTarget],[plansTarget,right]]) {
        await expect(applyConnections(tx,viewer,sourceId,{links:[{targetId}]}))
          .rejects.toMatchObject({code:"INVALID_INPUT"});
      }
      expect((await owner.query("SELECT FROM collection_list_links WHERE host_collection_id=$1 OR linked_collection_id=$1",[plans])).rowCount).toBe(0);
      await applyConnections(tx,viewer,src,{links:[{targetId:walkTarget,collectionId:plans}]});
      expect((await read(src)).edges.some(e=>e.targetId===walkTarget)).toBe(true);
      await owner.query("UPDATE experience_entity_details SET approved_at=NULL WHERE entity_id=$1",[activity]);
      expect((await read(src)).edges.some(e=>e.targetId===walkTarget)).toBe(false);
    } finally { tx.release(); }
  } finally { await db.close(); }
},60000);
