import {seedAdmin} from "../../admin/seeding";
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { workspaceDatabase } from "./workspaceDatabase";
import {
  dismissSeedOpportunity, linkSeedLocation, listSeedOpportunities, listSeedSuggestions, refreshOpportunities, unlinkSeedLocation,
} from "../../application/seedOpportunities";

describe("SEED6 guest eligibility", () => {
  const state = workspaceDatabase();
  it("binds a reviewed branch to an active business through versioned settings",async()=>{
    const {db,ctx,fixture}=state();
    const admin=seedAdmin(db);
    const {version}=await admin.workspace(ctx());
    const {rows:[account]}=await db.query("SELECT handle FROM creator_accounts WHERE id=$1",[fixture.linked]);
    const entity=randomUUID();
    await db.query("INSERT INTO entities(id,kind,title,origin) VALUES($1,'place','Market','provider')",[entity]);
    await db.query("INSERT INTO entity_identifiers(entity_id,provider,external_kind,external_id) VALUES($1,'google_places','place','Market')",[entity]);
    const target={placeId:"Market",username:account.handle};
    const link={...target,operatorReviewed:true,label:"Market",address:"Demo avenue",primary:true,mapsUrl:"https://maps.google.com/?q=Market"};
    await expect(admin.settings(ctx(),{version,link:{...link,operatorReviewed:false}})).rejects.toMatchObject({status:422});
    await admin.settings(ctx(),{version,link});
    expect((await admin.workspace(ctx())).locations).toMatchObject([target]);
    await expect(admin.settings(ctx(),{version,unlink:target})).rejects.toMatchObject({status:409});
    await admin.settings(ctx(),{version:version+1,unlink:target});
    expect((await admin.workspace(ctx())).locations).toEqual([]);
  });
  it("counts branches independently and retains dismissals after withdrawal", async () => {
    const {db,fixture} = state();
    const client = await db.connect();
    try {
      await client.query("BEGIN");
      const first = randomUUID(), second = randomUUID();
      for (const [entity,place] of [[first,"Indiranagar"],[second,"Koramangala"]]) {
        await client.query("INSERT INTO entities(id,kind,title,origin) VALUES($1,'place',$2,'provider')",[entity,place]);
        await client.query(`INSERT INTO entity_identifiers(entity_id,provider,external_kind,external_id)
          VALUES($1,'google_places','place',$2)`,[entity,place]);
      }
      async function recommend(handle:string, entity:string, visibility="public") {
        const account = randomUUID(), list = randomUUID(), rec = randomUUID();
        await client.query(`INSERT INTO creator_accounts(id,handle,display_name,account_type,public_profile,onboarding_status)
          VALUES($1,$2,'Synthetic creator','Creator',true,'complete')`,[account,handle]);
        await client.query("INSERT INTO account_presentation(account_id) VALUES ($1)",[account]);
        await client.query("INSERT INTO account_category_settings(account_id,category,is_public,display_order) VALUES ($1,'places',true,0)",[account]);
        await client.query(`INSERT INTO collections(id,account_id,category,title,slug,display_order,visibility,publication_state)
          VALUES ($1,$2,'places','Branches','branches',0,$3,'published')`,[list,account,visibility]);
        await client.query(`INSERT INTO recommendations(id,account_id,category,entity_id,publication_state)
          VALUES($1,$2,'places',$3,'published')`,[rec,account,entity]);
        await client.query(`INSERT INTO collection_items(collection_id,account_id,recommendation_id,category,display_order)
          VALUES ($1,$2,$3,'places',0)`,[list,account,rec]);
        return list;
      }
      await recommend("first-creator",first);
      await recommend("second-creator",first);
      await recommend("other-creator",second);
      const list = await recommend("third-creator",first,"private");
      // Two recommenders for one branch and one for another do not qualify.
      const suggestions=await listSeedOpportunities(client,{});
      expect(suggestions).toHaveLength(0);
      await client.query("UPDATE collections SET visibility='public' WHERE id=$1",[list]);
      expect(await refreshOpportunities(client,{})).toEqual({created:1,updated:0,paused:0});
      await linkSeedLocation(client,{accountId:fixture.linked,placeId:"Indiranagar",operatorReviewed:true,
        label:"Indiranagar",address:"Synthetic street",mapsUrl:"https://maps.google.com/?q=Indiranagar",primary:true});
      expect(await listSeedOpportunities(client,{})).toMatchObject([{count:3,status:"account_review",subject:"Indiranagar"}]);
      expect(await listSeedSuggestions(client,{})).toMatchObject([{displayName:"Indiranagar",subject:"Indiranagar",
        threshold:3,count:3,status:"account_review",evidence:["/first-creator","/second-creator","/third-creator"]}]);
      await unlinkSeedLocation(client,"Indiranagar",fixture.linked);
      expect(await listSeedOpportunities(client,{})).toMatchObject([{count:3,status:"research"}]);
      await client.query("UPDATE collections SET visibility='private' WHERE id=$1",[list]);
      expect((await refreshOpportunities(client,{})).paused).toBe(1);
      expect(await listSeedOpportunities(client,{places:2})).toMatchObject([{count:2}]);
      await dismissSeedOpportunity(client,"places","Indiranagar");
      expect(await listSeedOpportunities(client,{places:2})).toEqual([]);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });
});
