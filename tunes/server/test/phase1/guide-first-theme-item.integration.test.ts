import {randomUUID} from "node:crypto";
import {expect,it} from "vitest";
import {emptyGuideDetails} from "../../application/guides";
import {guideEmptySectionBlocks,type GuideFirstThemeItemInput} from "../../../shared/explorersGuideContract";
import {attendanceSuite} from "./attendanceFixture";

const fixture=attendanceSuite();
type Fixture=Awaited<ReturnType<typeof fixture>>;
type Revisions={collectionRevision:number;legacyRevision:number};

function guidePlan({host,patch,get}:Fixture,collectionId:string){
  const path="collections/"+collectionId+"/guide/plan";
  return {
    read:async()=>(await get(path,host).expect(200)).body.plan,
    add:({collectionRevision,legacyRevision}:Revisions,item:GuideFirstThemeItemInput,actor=host)=>patch(path,actor)
      .send({expectedRevision:collectionRevision,expectedLegacyRevision:legacyRevision,changes:[{type:"firstThemeItem",item}]}),
  };
}

async function createGuide(f:Fixture,title:string,guideType:"collection"|"itinerary"="collection",hasSection=false){
  const sections=hasSection?[{title:"Existing section",description:null,blocks:guideEmptySectionBlocks}]:[];
  const {body}=await f.post("guides",f.host).send({title,description:null,sections,
    details:{...emptyGuideDetails,guideType}}).expect(200);
  expect(body.affectedSectionIds).toHaveLength(sections.length);
  return {collectionId:body.collectionId,...guidePlan(f,body.collectionId)};
}

it("creates one untimed Theme section with a Note or mapped Place in the first write",async()=>{
  const f=await fixture();
  const place={localId:"draft-place",placeId:"fixture-lookout",name:"Fixture lookout",formattedAddress:null,
    geometry:{location:{lat:15,lng:10}},types:[],tips:null,photos:[],priceLevel:null,priceRange:null,customBudget:null,
    budgetAmount:null,budgetCurrency:null,source:"manual" as const,verified:false};
  const options:GuideFirstThemeItemInput[]=[{kind:"note",text:"Bring a camera"},{kind:"place",place}];
  for(const item of options){
    const plan=await createGuide(f,"First "+item.kind);
    const before=await plan.read();
    expect(before.sectionCount).toBe(0);
    const {body:receipt}=await plan.add(before,item).expect(200);
    const after=await plan.read();
    expect(after.details).toMatchObject({guideType:"collection",numberOfDays:null,startDate:null});
    expect(after.sectionCount).toBe(1);
    expect(after.collectionRevision).toBe(before.collectionRevision+1);
    expect(receipt.affectedSectionIds).toEqual([after.sections[0].id]);
    const [section]=after.sections;
    const [saved]=section.blocks.items;
    expect(section).toMatchObject({title:"",description:null,blocks:{version:"guide-section-blocks/v3"}});
    expect(section.blocks.items).toHaveLength(1);
    expect(saved).toMatchObject({kind:item.kind,timeLabel:null,localId:expect.any(String)});
    if(item.kind==="place") expect(saved.place).toEqual({...place,localId:saved.localId});
    else if(item.kind==="note") expect(saved.text).toBe(item.text);
  }
});

it("requires the owner, two current revisions and an eligible Experience, and replays only the same write",async()=>{
  const f=await fixture();
  const plan=await createGuide(f,"First Experience");
  const before=await plan.read();
  const item={kind:"experience" as const,targetId:f.targetId};
  await plan.add(before,item,f.a).expect(404);
  await plan.add({...before,collectionRevision:before.collectionRevision+1},item).expect(409);
  await plan.add({...before,legacyRevision:before.legacyRevision+1},item).expect(409);
  await plan.add(before,{kind:"experience",targetId:randomUUID()}).expect(404);
  expect(await plan.read()).toEqual(before);

  const key=randomUUID();
  const {body:receipt}=await plan.add(before,item).set("Idempotency-Key",key).expect(200);
  expect((await plan.add(before,item).set("Idempotency-Key",key).expect(200)).body).toEqual(receipt);
  const after=await plan.read();
  const [section]=after.sections;
  expect(receipt.affectedSectionIds).toEqual([section.id]);
  expect(section.blocks.items).toEqual([{...item,localId:expect.any(String),timeLabel:null,snapshot:{title:"Walk"}}]);
  const {rows}=await f.sql.query("SELECT local_id,target_id FROM guide_entry_refs WHERE section_id=$1",[section.id]);
  expect(rows).toEqual([{local_id:section.blocks.items[0].localId,target_id:f.targetId}]);
  await plan.add(before,item).expect(409);
  await plan.add(after,item).expect(409);
  expect(await plan.read()).toEqual(after);
});

it("resolves My Lists through owner authority and keeps the first item private after publication",async()=>{
  const f=await fixture();
  const {host,a,sql,patch,get}=f;
  const {rows:[source,wrongList]}=await sql.query("INSERT INTO collections(account_id,category,title,slug,display_order) VALUES "+
    "($1,'books','Theme private shelf','theme-private-shelf',0),($1,'books','Theme wrong shelf','theme-wrong-shelf',1) RETURNING id",[host.accountId]);
  const {rows:[entity]}=await sql.query("INSERT INTO entities(kind,title,origin) VALUES('book','Theme private notebook','manual') RETURNING id");
  const {rows:[owner,foreign]}=await sql.query("INSERT INTO recommendations(account_id,category,entity_id) VALUES "+
    "($1,'books',$3),($2,'books',$3) RETURNING id",[host.accountId,a.accountId,entity.id]);
  await sql.query("INSERT INTO collection_items(collection_id,recommendation_id,account_id,category,display_order) VALUES ($1,$2,$3,'books',0)",
    [source.id,owner.id,host.accountId]);

  const plan=await createGuide(f,"Private selection Theme");
  const before=await plan.read();
  const selection=(recommendationId:string,collectionId:string|null)=>({kind:"listItem" as const,ref:{recommendationId,collectionId}});
  await plan.add(before,selection(foreign.id,null)).expect(404);
  await plan.add(before,selection(owner.id,wrongList.id)).expect(404);
  expect(await plan.read()).toEqual(before);
  await plan.add(before,selection(owner.id,source.id)).expect(200);
  const created=await plan.read();
  expect(created.sections).toHaveLength(1);
  const [item]=created.sections[0].blocks.items;
  expect(created.sections[0].blocks.items).toHaveLength(1);
  expect(item).toMatchObject({kind:"listItem",ref:{recommendationId:owner.id,collectionId:source.id,category:"books"},
    snapshot:{title:"Theme private notebook",collectionTitle:"Theme private shelf"}});

  await sql.query("UPDATE account_category_settings SET is_public=true WHERE account_id=$1 AND category='guides'",[host.accountId]);
  const {rows:[target]}=await sql.query("SELECT p.target_id,p.revision::int,c.slug FROM resource_access p "+
    "JOIN content_targets t ON t.id=p.target_id JOIN collections c ON c.id=t.collection_id WHERE c.id=$1",[plan.collectionId]);
  await patch("targets/"+target.target_id+"/access",host).send({expectedRevision:target.revision,audience:"public"}).expect(200);
  const {body}=await get("profiles/maya/recommendations/guides/"+target.slug).expect(200);
  const publicGuide=JSON.stringify(body);
  expect(publicGuide).toContain("Private selection Theme");
  for(const privateValue of ["Theme private notebook","Theme private shelf",item.localId,owner.id,source.id]){
    expect(publicGuide).not.toContain(privateValue);
  }
  const published=await plan.read();
  expect(published.sections[0].blocks.items).toEqual([item]);
  const {body:{draftId}}=await f.post("copies",host).send({sourceId:plan.collectionId,
    revision:published.collectionRevision,legacyRevision:published.legacyRevision}).expect(200);
  const copied=await guidePlan(f,draftId).read();
  expect(copied.details.guideType).toBe("collection");
  expect(copied.sections.flatMap((section:{blocks:{items:unknown[]}})=>section.blocks.items)).toEqual([]);
  expect((await plan.read()).sections[0].blocks.items).toEqual([item]);
});

it("preserves existing Theme sections and refuses the operation on an itinerary",async()=>{
  const f=await fixture();
  for(const guideType of ["collection","itinerary"] as const){
    const plan=await createGuide(f,"Existing "+guideType,guideType,true);
    const before=await plan.read();
    expect(before.sections[0].blocks.version).toBe("guide-section-blocks/v2");
    await plan.add(before,{kind:"note",text:"Do not replace the original section"}).expect(guideType==="collection"?409:422);
    expect(await plan.read()).toEqual(before);
  }
});
