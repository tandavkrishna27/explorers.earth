import {randomUUID} from "node:crypto";
import type {PoolClient} from "pg";
import {afterAll,beforeAll,describe,expect,it} from "vitest";
import {phaseDatabase} from "./database";
import {guideEmptySectionBlocks,GUIDE_SECTION_BLOCK_V3} from "../../../shared/explorersGuideContract";

describe("Guide v3 registry upgrade",()=>{
  let db:Awaited<ReturnType<typeof phaseDatabase>>;
  const account=randomUUID(),guide=randomUUID(),source=randomUUID(),book=randomUUID(),target=randomUUID(),rec=randomUUID();
  const localId="reading";
  const entry={kind:"catalogItem",localId,targetId:target,timeLabel:null,snapshot:{title:"Source-only title"},tip:"Hidden source note"};
  const blocks=(items:unknown[])=>({...guideEmptySectionBlocks,version:GUIDE_SECTION_BLOCK_V3,items});

  beforeAll(async()=>{
    db=await phaseDatabase();
    await db.owner.query("INSERT INTO creator_accounts(id) VALUES($1)",[account]);
    await db.owner.query("INSERT INTO collections(id,account_id,category,title,slug,display_order) VALUES ($1,$3,'guides','Guide','guide',0),($2,$3,'books','Shelf','shelf',0)",[guide,source,account]);
    await db.owner.query("INSERT INTO entities(id,kind,title,origin) VALUES ($1,'book','Shared book','manual')",[book]);
    await db.owner.query("INSERT INTO recommendations(id,account_id,category,entity_id) VALUES ($1,$2,'books',$3)",[rec,account,book]);
    await db.owner.query("INSERT INTO collection_items(collection_id,recommendation_id,account_id,category,display_order) VALUES($1,$2,$3,'books',0)",[source,rec,account]);
    await db.owner.query("INSERT INTO content_targets(id,kind,entity_id) VALUES($1,'entity',$2)",[target,book]);
    await db.owner.query("INSERT INTO recommendation_subjects(recommendation_id,entity_id,target_id) VALUES($1,$2,$3)",[rec,book,target]);
  },60_000);
  afterAll(async()=>{await db?.close();});

  async function transaction(method:(client:PoolClient,sectionId:string)=>Promise<void>){
    const client=await db.runtime.connect();
    try {
      await client.query("BEGIN");
      await method(client,randomUUID());
      await client.query("COMMIT");
    } catch(error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {client.release();}
  }

  function write(client:PoolClient,id:string,body:object=blocks([entry]),version=GUIDE_SECTION_BLOCK_V3 as string){
    return client.query("INSERT INTO guide_sections(id,collection_id,account_id,display_order,block_version,title,blocks) VALUES($1,$2,$3,0,$4,'Read',$5)",[id,guide,account,version,body]);
  }
  function mirror(client:PoolClient,id:string,sourced=false){
    return client.query("INSERT INTO guide_entry_refs(section_id,local_id,target_id,source_list_id,source_recommendation_id,source_required) VALUES($1,$2,$3,$4,$5,$6)",[id,localId,target,sourced?source:null,sourced?rec:null,sourced]);
  }

  it("rejects missing, orphan and duplicate local IDs at commit",async()=>{
    await expect(transaction(async(client,id)=>{await write(client,id);})).rejects.toMatchObject({code:"23514"});
    await expect(transaction(async(client,id)=>{
      await write(client,id,blocks([]));await mirror(client,id);
    })).rejects.toMatchObject({code:"23514"});
    await expect(transaction(async(client,id)=>{
      await write(client,id,{...blocks([entry]),packingList:{items:[{localId,label:"Duplicate",done:false}]}});await mirror(client,id);
    })).rejects.toMatchObject({code:"23514"});
  });

  it("keeps legacy v2 writable but forbids downgrading upgraded sections",async()=>{
    await transaction(async(client,id)=>{
      await write(client,id,guideEmptySectionBlocks,"guide-section-blocks/v2");
      await client.query("DELETE FROM guide_sections WHERE id=$1",[id]);
    });
    await expect(transaction(async(client,id)=>{
      await write(client,id);await mirror(client,id);
      await client.query("UPDATE guide_sections SET block_version='guide-section-blocks/v2',blocks=$2 WHERE id=$1",[id,guideEmptySectionBlocks]);
      await client.query("DELETE FROM guide_entry_refs WHERE section_id=$1",[id]);
    })).rejects.toMatchObject({code:"23514"});
  });

  it("redacts the reference and cost when its exact source membership is removed",async()=>{
    let sectionId="";
    await transaction(async(client,id)=>{
      sectionId=id;
      await write(client,id,{...blocks([entry]),budget:{entries:[{localId,amount:"12",currency:"USD"}]}});
      await mirror(client,id,true);
    });
    await db.owner.query("DELETE FROM collection_items WHERE collection_id=$1 AND recommendation_id=$2",[source,rec]);
    const {rows:[row]}=await db.runtime.query("SELECT target_id,target_key,source_list_id,source_recommendation_id,source_required FROM guide_entry_refs WHERE section_id=$1",[sectionId]);
    expect(row).toEqual({target_id:target,target_key:target,source_list_id:null,source_recommendation_id:null,source_required:true});
    const {rows:[section]}=await db.runtime.query("SELECT blocks FROM guide_sections WHERE id=$1",[sectionId]);
    expect(section.blocks.items[0]).toEqual({kind:entry.kind,localId,targetId:target,timeLabel:null,snapshot:{title:"Unavailable item"}});
    expect(section.blocks.budget.entries).toEqual([]);
    await expect(db.runtime.query("UPDATE guide_entry_refs SET source_required=false WHERE section_id=$1",[sectionId])).rejects.toMatchObject({code:"23514"});
  });
});
