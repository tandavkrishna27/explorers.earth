import {ExploreCursorChanged,readExploreDetail,readExploreItems,readExplorePlaceGroups,readExploreProfiles} from "../../repositories/phase1ExploreRepository";
import {exploreQuery} from "../../../shared/phase1/explore";
import {randomUUID} from "node:crypto";
import {afterAll,beforeAll,expect,it} from "vitest";
import {phaseDatabase} from "./database";
import {publicGuidesProjection} from "../../publicProfile/publicGuidesProjection";
import {guideEmptySectionBlocks,GUIDE_SECTION_BLOCK_V3} from "../../../shared/explorersGuideContract";

let db:Awaited<ReturnType<typeof phaseDatabase>>;
const account=randomUUID(),guide=randomUUID(),source=randomUUID(),second=randomUUID(),book=randomUUID(),target=randomUUID(),rec=randomUUID(),section=randomUUID();

beforeAll(async()=>{
  db=await phaseDatabase();
  const p=db.owner;
  await p.query("INSERT INTO creator_accounts(id,handle,display_name,account_type,onboarding_status,public_profile) VALUES($1,'parity','Maya','Creator','complete',true)",[account]);
  await p.query("INSERT INTO account_category_settings(account_id,category,is_public,display_order) VALUES($1,'books',true,0),($1,'guides',true,1) ON CONFLICT (account_id,category) DO UPDATE SET is_public=true",[account]);
  await p.query("INSERT INTO collections(id,account_id,category,title,slug,display_order,visibility,publication_state) VALUES($1,$4,'guides','Guide','guide',0,'public','published'),($2,$4,'books','First','first',0,'public','published'),($3,$4,'books','Second','second',1,'public','published')",[guide,source,second,account]);
  await p.query("INSERT INTO entities(id,kind,title,origin) VALUES($1,'book','Book','manual')",[book]);
  await p.query("INSERT INTO book_entity_details(entity_id,authors,year_text) VALUES($1,ARRAY['An author'],'2025')",[book]);
  await p.query("INSERT INTO recommendations(id,account_id,category,entity_id,publication_state) VALUES($1,$2,'books',$3,'published')",[rec,account,book]);
  await p.query("INSERT INTO collection_items(collection_id,recommendation_id,account_id,category,display_order) VALUES($1,$3,$4,'books',0),($2,$3,$4,'books',0)",[source,second,rec,account]);
  await p.query("INSERT INTO content_targets(profile_id,kind) VALUES($1,'profile') ON CONFLICT (profile_id) DO NOTHING",[account]);
  for(const id of [guide,source,second]) await p.query("INSERT INTO content_targets(collection_id,kind) VALUES($1,'collection') ON CONFLICT (collection_id) DO NOTHING",[id]);
  await p.query("INSERT INTO content_targets(recommendation_id,kind) VALUES($1,'recommendation') ON CONFLICT (recommendation_id) DO NOTHING",[rec]);
  await p.query("INSERT INTO content_targets(id,entity_id,kind) VALUES($1,$2,'entity')",[target,book]);
  await p.query("UPDATE resource_access SET audience='public',published_at=now() WHERE target_id IN (SELECT id FROM content_targets WHERE profile_id=$1 OR collection_id=ANY($2::uuid[]) OR recommendation_id=$3 OR entity_id=$4)",[account,[guide,source,second],rec,book]);
  await p.query("INSERT INTO recommendation_subjects(recommendation_id,entity_id,target_id) VALUES($1,$2,$3)",[rec,book,target]);
  for(const id of [source,second]) await p.query("INSERT INTO live_endorsements(collection_id,recommendation_id,target_id) VALUES($1,$2,$3)",[id,rec,target]);
  await p.query("UPDATE phase1_policy_state SET mode='enforce'");
  const body={...guideEmptySectionBlocks,version:GUIDE_SECTION_BLOCK_V3,items:[
    {kind:"catalogItem",localId:"book",timeLabel:"06:15",targetId:target,snapshot:{title:"Selected title"},tip:"Source-only tip"},
    {kind:"note",localId:"note",timeLabel:"07:00",text:"Leave early"}
  ],budget:{entries:[{localId:"book",name:"Source-only cost",placeId:"legacy-place",priceLevel:null,priceRange:null,customBudget:null,budgetAmount:"10.00",budgetCurrency:"USD"}],standalone:[
    {localId:"fee",name:"City fee",budgetAmount:"0.005",budgetCurrency:"KWD"}
  ]},
  transport:{segments:[{fromLocalId:"book",toLocalId:"note",mode:"walk",distanceKm:1,estimatedMinutes:15}]}};
  const client=await p.connect();
  try{
    await client.query("BEGIN");
    await client.query("INSERT INTO guide_sections(id,collection_id,account_id,display_order,block_version,title,blocks) VALUES($1,$2,$3,0,$4,'Day 1',$5)",[section,guide,account,GUIDE_SECTION_BLOCK_V3,body]);
    await client.query("INSERT INTO guide_entry_refs(section_id,local_id,target_id,source_list_id,source_recommendation_id,source_required) VALUES($1,'book',$2,$3,$4,true)",[section,target,source,rec]);
    await client.query("INSERT INTO guide_sections(collection_id,account_id,display_order,block_version,title,blocks) VALUES($1,$2,1,$3,'Day 2',$4)",
      [guide,account,guideEmptySectionBlocks.version,{...guideEmptySectionBlocks,budget:{entries:[],standalone:[
        {localId:"locker",name:"Locker",budgetAmount:"0",budgetCurrency:"JPY"},
      ]}}]);
    await client.query("COMMIT");
  }catch(error){await client.query("ROLLBACK");throw error;}
  finally{client.release();}
},60_000);
afterAll(async()=>{await db?.close();});

it("revoked_source_hides_tip_photo_fare while another path remains public",async()=>{
  const read=async()=> (await publicGuidesProjection(db.runtime,"parity",1,undefined,"guide")).guides[0].guide_sections[0];
  const initial=await read();
  expect(initial.Plan_Items.map((item:{localId:string})=>item.localId)).toEqual(["book","note"]);
  expect(initial.Plan_Budget.entries).toHaveLength(1);
  expect(initial.Plan_Budget.subtotals).toEqual({USD:"10.00",KWD:"0.005"});
  expect(initial.Transport.segments).toHaveLength(1);

  await db.owner.query("UPDATE resource_access SET audience='private' WHERE target_id=(SELECT id FROM content_targets WHERE collection_id=$1)",[source]);
  const hidden=await read();
  expect(hidden.Plan_Items.map((item:{localId:string})=>item.localId)).toEqual(["note"]);
  expect(JSON.stringify(hidden)).not.toMatch(/Source-only|Selected title/);
  expect(hidden.Plan_Budget.entries).toEqual([]);
  expect(hidden.Plan_Budget.subtotals).toEqual({KWD:"0.005"});
  expect(hidden.Plan_Budget.standalone).toEqual([{localId:"fee",name:"City fee",budgetAmount:"0.005",budgetCurrency:"KWD"}]);
  expect(hidden.Transport.segments).toEqual([]);
});

it("exposes public standalone expenses in legacy Guide days",async()=>{
 const [,legacy]=(await publicGuidesProjection(db.runtime,"parity",1,undefined,"guide")).guides[0].guide_sections;
 expect(legacy.Plan_Budget).toEqual({
  entries:[],standalone:[{localId:"locker",name:"Locker",budgetAmount:"0",budgetCurrency:"JPY"}],subtotals:{JPY:"0"},
 });
 expect(legacy.Plan_Items).toBeUndefined();
});

it("pages a stable worldwide list and invalidates it when a source is hidden",async()=>{
  const targetForList=async(id:string)=>(await db.owner.query("SELECT target_id FROM resource_access WHERE target_id=(SELECT id FROM content_targets WHERE collection_id=$1)",[id])).rows[0].target_id;
  const hidden=await targetForList(source);
  await db.owner.query("UPDATE resource_access SET audience='public' WHERE target_id=$1",[hidden]);
  const query=exploreQuery.parse({mode:"lists",categories:["books"],limit:1});
  const first=await readExploreItems(db.runtime,query);
  expect(first.list.total).toBe(2);
  expect(first.list.items).toHaveLength(1);
  expect(first.list.nextCursor).toBeTruthy();
  const cursor=first.list.nextCursor!;
  const secondPage=await readExploreItems(db.runtime,{...query,cursor});
  expect(secondPage.list.items).toHaveLength(1);
  expect(secondPage.list.items[0].targetId).not.toBe(first.list.items[0].targetId);
  expect(secondPage.list.nextCursor).toBeNull();
  await expect(readExploreItems(db.runtime,{...query,query:"other",cursor})).rejects.toBeInstanceOf(RangeError);
  await db.owner.query("UPDATE resource_access SET audience='private' WHERE target_id=$1",[hidden]);
  await expect(readExploreItems(db.runtime,{...query,cursor})).rejects.toBeInstanceOf(ExploreCursorChanged);
});

it("shows one detail opinion per public profile and removes revoked paths",async()=>{
  const sql=db.owner;
  const row=(await sql.query("SELECT id FROM content_targets WHERE collection_id=$1",[source])).rows[0];
  await sql.query("UPDATE resource_access SET audience='public' WHERE target_id=$1",[row.id]);
  await sql.query("UPDATE recommendations SET note=$2 WHERE id=$1",[rec,{version:1,format:"quill-html",html:"<p>Worth reading</p>"}]);
  const first=await readExploreDetail(db.runtime,target,"items",account);
  expect(first).toMatchObject({title:"Book",authorCount:1,facts:["An author","2025"],recommendations:[{id:account,name:"Maya",note:"<p>Worth reading</p>"}]});
  expect(await readExploreDetail(db.runtime,target,"items",randomUUID())).toBeNull();
  expect(await readExploreDetail(db.runtime,row.id,"lists")).toMatchObject({title:"First",recommendations:[{note:null,listTitle:"First",listPath:"/parity/books/first"}]});
  await sql.query("UPDATE resource_access SET audience='private' WHERE target_id=$1",[row.id]);
  expect(await readExploreDetail(db.runtime,row.id,"lists")).toBeNull();
  expect(await readExploreDetail(db.runtime,target,"items")).toMatchObject({recommendations:[{listTitle:"Second"}]});
});

it("counts a book once per author and omits it after its last public list is hidden",async()=>{
  const query=exploreQuery.parse({categories:["books"],query:"Book",sort:"relevant"});
  expect((await readExploreProfiles(db.runtime,"Maya")).profiles).toEqual([{id:account,handle:"parity",name:"Maya"}]);
  const initial=await readExploreItems(db.runtime,query);
  const lists=await readExploreItems(db.runtime,exploreQuery.parse({mode:"lists",categories:["books"]}));
  expect(lists.list).toMatchObject({total:1,items:[{title:"Second",kind:"collection"}]});
  expect(initial.list).toMatchObject({total:1,items:[{targetId:target,title:"Book",authorCount:1,facts:["An author","2025"]}]});
  await db.owner.query("UPDATE resource_access SET audience='private' WHERE target_id IN (SELECT id FROM content_targets WHERE collection_id=ANY($1::uuid[]))",[[source,second]]);
  expect((await readExploreItems(db.runtime,query)).list).toMatchObject({total:0,items:[]});
});

it("maps one public Place at zero latitude and hides it after source revocation",async()=>{
  const sql=db.owner;
  await sql.query("INSERT INTO account_category_settings(account_id,category,is_public,display_order) VALUES($1,'places',true,2) ON CONFLICT(account_id,category) DO UPDATE SET is_public=true",[account]);
  const {rows:[place]}=await sql.query("INSERT INTO entities(kind,title,origin) VALUES('place','Zero Latitude Cafe','manual') RETURNING id");
  const {rows:[recommendation]}=await sql.query("INSERT INTO recommendations(account_id,category,entity_id,publication_state) VALUES($1,'places',$2,'published') RETURNING id",[account,place.id]);
  const {rows:[list]}=await sql.query("INSERT INTO collections(account_id,category,title,slug,visibility,publication_state,display_order) VALUES($1,'places','Bali places','bali-places','public','published',0) RETURNING id",[account]);
  await sql.query("INSERT INTO place_entity_details(entity_id,latitude,longitude) VALUES($1,0,115)",[place.id]);
  await sql.query("INSERT INTO collection_items(collection_id,account_id,category,recommendation_id,display_order) VALUES($1,$2,'places',$3,0)",[list.id,account,recommendation.id]);
  const {rows:[mapping]}=await sql.query("SELECT id FROM content_targets WHERE entity_id=$1",[place.id]);
  await sql.query("INSERT INTO recommendation_subjects(recommendation_id,entity_id,target_id) VALUES($1,$2,$3)",[recommendation.id,place.id,mapping.id]);
  await sql.query("INSERT INTO live_endorsements(collection_id,recommendation_id,target_id) VALUES($1,$2,$3)",[list.id,recommendation.id,mapping.id]);
  await sql.query("UPDATE resource_access SET audience='public',published_at=now() WHERE target_id IN "+
    "(SELECT id FROM content_targets WHERE collection_id=$1 OR recommendation_id=$2 OR entity_id=$3)",[list.id,recommendation.id,place.id]);
  const query=exploreQuery.parse({categories:["places"],query:"cafe"});
  const local=await readExploreItems(db.runtime,{...query,bounds:[110,-3,120,3]});
  expect(local.list).toMatchObject({scope:"map-area",total:1,items:[{title:"Zero Latitude Cafe"}]});
  const distant=await readExploreItems(db.runtime,{...query,bounds:[-10,-3,10,3]});
  expect(distant.list).toMatchObject({scope:"map-area",total:0});
  const map=()=>readExplorePlaceGroups(db.runtime,query,[110,-5,120,5],9);
  expect((await map()).groups).toMatchObject([{latitude:0,longitude:115,targetIds:[mapping.id]}]);
  await sql.query("UPDATE resource_access SET audience='private' WHERE target_id=(SELECT id FROM content_targets WHERE collection_id=$1)",[list.id]);
  expect((await map()).groups).toEqual([]);
});
