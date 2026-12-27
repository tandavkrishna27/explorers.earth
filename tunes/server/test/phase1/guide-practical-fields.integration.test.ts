import {expect,it} from "vitest";
import {guideEmptySectionBlocks} from "../../../shared/explorersGuideContract";
import {emptyGuideDetails} from "../../application/guides";
import {publicGuidesProjection} from "../../publicProfile/publicGuidesProjection";
import {attendanceSuite} from "./attendanceFixture";

const fixture=attendanceSuite();

it("keeps owner related posts private and projects day tips only when disclosed",async()=>{
  const {host,a,post,patch,get,sql,db,targetId}=await fixture();
  const activity={localId:"walk",placeId:"activity-walk",name:"Creek walk",formattedAddress:null,geometry:null,types:[],
    tips:"Ask about high water",photos:[],priceLevel:null,priceRange:null,customBudget:"Private activity charge",
    budgetAmount:"44.50",budgetCurrency:"USD",source:"manual",verified:false};
  const hosted={kind:"experience",targetId,localId:"hosted",timeLabel:null,snapshot:{title:"Walk"},tip:"Meet next to the kiosk"};
  const {body:guide}=await post("guides",host).send({
    title:"Ferry advice",description:null,details:{...emptyGuideDetails,guideType:"collection"},
    sections:[{title:"Ferry day",description:null,blocks:{...guideEmptySectionBlocks,version:"guide-section-blocks/v3",
      items:[hosted],activities:{activities:[activity]}}}],
  }).expect(200);
  await sql.query("UPDATE account_category_settings SET is_public=true WHERE account_id=$1 AND category='guides'",[host.accountId]);
  const {rows:[target]}=await sql.query("SELECT p.target_id,p.revision::int,c.slug FROM resource_access p "+
    "JOIN content_targets t ON t.id=p.target_id JOIN collections c ON c.id=t.collection_id WHERE c.id=$1",[guide.collectionId]);
  const path="collections/"+guide.collectionId+"/guide/plan";
  const read=async()=>(await get(path,host).expect(200)).body.plan;
  const publicView=async()=>(await publicGuidesProjection(db.runtime,"maya",1,undefined,target.slug))?.guides[0];
  const update=(plan:Awaited<ReturnType<typeof read>>,changes:unknown[],actor=host)=>patch(path,actor).send({
    expectedRevision:plan.collectionRevision,expectedLegacyRevision:plan.legacyRevision,changes,
  });
  const initial=await read();
  const relatedPostUrl="https://example.org/reel?post=5";
  const dayTip={localId:"ferry-tip",title:"Early ferry",scope:"Before departure",advice:"Bring a printed ticket"};
  const detailChange=(details:unknown)=>({type:"details",details});
  const dayChange=(dayTips:unknown)=>({type:"section",sectionId:initial.sections[0].id,section:{
    title:"Ferry day",description:null,blocks:{...initial.sections[0].blocks,dayTips},
  }});
  await update(initial,[detailChange({...initial.details,relatedPostUrl:"http://example.org"})]).expect(422);
  await update(initial,[detailChange({...initial.details,relatedPostUrl})],a).expect(404);
  await update(initial,[detailChange({...initial.details,relatedPostUrl}),dayChange([dayTip])]).expect(200);
  await update(initial,[dayChange([])]).expect(409);
  expect(await publicView()).toBeUndefined();
  const {rows:[currentAccess]}=await sql.query("SELECT revision::int FROM resource_access WHERE target_id=$1",[target.target_id]);
  await patch("targets/"+target.target_id+"/access",host).send({expectedRevision:currentAccess.revision,audience:"public"}).expect(200);
  const visible=await publicView();
  expect(visible).not.toHaveProperty("Related_Post_Url");
  expect(JSON.stringify(visible)).not.toContain(relatedPostUrl);
  expect(visible.guide_sections[0].Day_Tips).toEqual([dayTip]);
  expect(visible.guide_sections[0].Plan_Items[0]).toMatchObject({tip:hosted.tip});
  expect(visible.guide_sections[0].Recommendation_Activity.activities[0]).toMatchObject({tips:activity.tips});
  expect(JSON.stringify(visible)).not.toMatch(/budgetAmount|budgetCurrency|customBudget|44\.50|Private activity charge/);
  let owner=await read();
  const {relatedPostUrl:omitted,...olderDetails}=owner.details;
  expect(omitted).toBe(relatedPostUrl);
  await update(owner,[detailChange({...olderDetails,publicSections:{transport:true,stay:true,tips:false}}),dayChange(undefined)]).expect(200);
  const hidden=await publicView();
  expect(hidden).not.toHaveProperty("Related_Post_Url");
  expect(hidden.guide_sections[0]).not.toHaveProperty("Day_Tips");
  expect(hidden.guide_sections[0].Plan_Items[0]).not.toHaveProperty("tip");
  expect(hidden.guide_sections[0].Recommendation_Activity.activities[0].tips).toBeNull();
  expect(JSON.stringify(hidden)).not.toContain(hosted.tip);
  expect(JSON.stringify(hidden)).not.toContain(activity.tips);
  owner=await read();
  expect(owner.details.relatedPostUrl).toBe(relatedPostUrl);
  expect(owner.sections[0].blocks.dayTips).toEqual([dayTip]);
  expect(owner.sections[0].blocks.items[0]).toMatchObject(hosted);
  expect(owner.sections[0].blocks.activities.activities[0]).toEqual(activity);
  await update(owner,[detailChange({...owner.details,relatedPostUrl:null}),dayChange([])]).expect(200);
  const cleared=await read();
  expect(cleared.details).not.toHaveProperty("relatedPostUrl");
  expect(cleared.sections[0].blocks.dayTips).toEqual([]);
});

it("keeps Guide checkout identities stable across reorder, duplicate, and copy",async()=>{
  const {host,a,post,patch,get,sql,db}=await fixture();
  const place={localId:"lodge",placeId:"manual-lodge",name:"Harbor Lodge",formattedAddress:null,geometry:null,
    types:[],tips:null,photos:[],priceLevel:null,priceRange:null,customBudget:"Private booking note",
    budgetAmount:"80.00",budgetCurrency:"USD",source:"manual",verified:false};
  const blocks={...guideEmptySectionBlocks,version:"guide-section-blocks/v3"};
  const {body:guide}=await post("guides",host).send({
    title:"Three day plan",description:null,details:{...emptyGuideDetails,guideType:"collection"},
    sections:["Arrival","Regular day","Checkout"].map((title,index)=>({title,description:null,
      blocks:index===0?{...blocks,stay:{accommodations:[place]}}:blocks})),
  }).expect(200);
  const [arrival,middle,departure]=guide.affectedSectionIds as string[];
  const path="collections/"+guide.collectionId+"/guide/plan";
  const read=async(id=guide.collectionId,actor=host)=>(await get("collections/"+id+"/guide/plan",actor).expect(200)).body.plan;
  const update=(plan:Awaited<ReturnType<typeof read>>,changes:unknown[])=>patch(path,host).send({
    expectedRevision:plan.collectionRevision,expectedLegacyRevision:plan.legacyRevision,changes,
  });
  const versionedDay=(row:any)=>({id:row.id,title:row.title,description:row.description,blocks:row.blocks});
  const initial=await read();
  const checkout=(sectionId:string)=>({type:"section",sectionId:arrival,section:{title:"Arrival",description:null,
    blocks:{...initial.sections[0].blocks,stay:{accommodations:[place],checkoutDays:[{localId:"lodge",sectionId}]}}}});
  const invalid=await update(initial,[checkout(globalThis.crypto.randomUUID())]).expect(422);
  expect(invalid.body.error.code).toBe("STAY_CHECKOUT_CONFLICT");
  await update(initial,[checkout(departure)]).expect(200);
  await update(initial,[checkout(middle)]).expect(409);

  await sql.query("UPDATE account_category_settings SET is_public=true WHERE account_id=$1 AND category='guides'",[host.accountId]);
  const {rows:[target]}=await sql.query("SELECT p.target_id,p.revision::int,c.slug FROM resource_access p "+
    "JOIN content_targets t ON t.id=p.target_id JOIN collections c ON c.id=t.collection_id WHERE c.id=$1",[guide.collectionId]);
  await patch("targets/"+target.target_id+"/access",host).send({expectedRevision:target.revision,audience:"public"}).expect(200);
  const publicView=async()=>(await publicGuidesProjection(db.runtime,"maya",1,undefined,target.slug))!.guides[0].guide_sections;
  const visible=await publicView();
  expect(visible[0].Stay_Checkouts).toEqual([{localId:"lodge",sequence:3}]);
  expect(JSON.stringify(visible)).not.toMatch(/sectionId|80\.00|Private booking note/);
  let owner=await read();
  const changeOrder=(...indices:number[])=>[{type:"sections",sections:indices.map(index=>versionedDay(owner.sections[index]))}];
  const reversed=await update(owner,changeOrder(2,1,0)).expect(422);
  expect(reversed.body.error.code).toBe("STAY_CHECKOUT_CONFLICT");
  await update(owner,changeOrder(0,1)).expect(422);
  expect((await read()).collectionRevision).toBe(owner.collectionRevision);
  await update(owner,changeOrder(0,2,1)).expect(200);
  expect((await publicView())[0].Stay_Checkouts).toEqual([{localId:"lodge",sequence:2}]);
  owner=await read();
  expect(owner.sections.map((row:{id:string})=>row.id)).toEqual([arrival,departure,middle]);
  expect(owner.sections[0].blocks.stay.checkoutDays[0].sectionId).toBe(departure);

  // A new Guide gets its own section and stay IDs, including a checkout across days.
  const extract={sourceId:guide.collectionId,revision:owner.collectionRevision,legacyRevision:owner.legacyRevision};
  const {body:{draftId}}=await post("copies",a).send(extract).expect(200);
  const copy=await read(draftId,a);
  expect(copy.sections[0].id).not.toBe(arrival);
  expect(copy.sections[1].id).not.toBe(departure);
  expect(copy.sections[0].blocks.stay.checkoutDays).toEqual([{
    localId:copy.sections[0].blocks.stay.accommodations[0].localId,sectionId:copy.sections[1].id,
  }]);
  expect(copy.sections[0].blocks.stay.accommodations[0].localId).not.toBe("lodge");

  owner=await read();
  await update(owner,[checkout(arrival)]).expect(200);
  owner=await read();
  const [first,...rest]=owner.sections.map(versionedDay);
  const {id:copyFromId,...duplicate}=first;
  await update(owner,[{type:"sections",sections:[first,{...duplicate,copyFromId,title:"Duplicate"},...rest]}]).expect(200);
  const duplicated=await read();
  expect(duplicated.sections[0].blocks.stay.checkoutDays[0].sectionId).toBe(arrival);
  expect(duplicated.sections[1].blocks.stay.checkoutDays[0].sectionId).toBe(duplicated.sections[1].id);
  await update(duplicated,[{type:"details",details:{...duplicated.details,publicSections:{transport:true,stay:false,tips:true}}}]).expect(200);
  const hidden=await publicView();
  expect(hidden[0].Stay.accommodations).toEqual([]);
  expect(hidden[0]).not.toHaveProperty("Stay_Checkouts");
});
