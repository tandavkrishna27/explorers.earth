import {expect,it} from "vitest";
import {guideEmptySectionBlocks} from "../../../shared/explorersGuideContract";
import {emptyGuideDetails} from "../../application/guides";
import {attendanceSuite} from "./attendanceFixture";

const fixture=attendanceSuite();

it("copies the approved reusable catalog Experience as an undated reference and rechecks reuse",async()=>{
  const {host,post,get,patch,sql}=await fixture();
  const title="Bali forest walk fixture";
  const {rows:[entity]}=await sql.query("INSERT INTO entities(kind,title,origin) VALUES('experience',$1,'manual') RETURNING id",[title]);
  const {rows:[catalog]}=await sql.query("INSERT INTO experience_entity_details(entity_id,family,form,approved_at,source_ref,reusable) "+
    "VALUES($1,'outdoor','shared',now(),'fixture review',true) RETURNING target_id",[entity.id]);
  const {body:choices}=await get("experience-catalog?intent=host&q="+encodeURIComponent(title),host).expect(200);
  expect(choices.items[0]).toMatchObject({title,targetId:catalog.target_id});
  const {body:guide}=await post("guides",host).send({title:"Reusable forest walk Guide",description:null,
    details:{...emptyGuideDetails,guideType:"itinerary"},sections:[{title:"Forest day",description:null,
      blocks:{...guideEmptySectionBlocks,version:"guide-section-blocks/v3",items:[{kind:"experience",
        localId:"guide-visit",targetId:catalog.target_id,timeLabel:null,snapshot:{title:"Client-supplied title"}}]}}]}).expect(200);
  const source=async()=>(await get("trips/sources/"+guide.collectionId,host).expect(200)).body;
  const copy=async()=>{const selected=await source();return {title:"Forest Trip",source:{kind:"guide",guideId:guide.collectionId,
    expectedRevision:selected.expectedRevision,expectedLegacyRevision:selected.expectedLegacyRevision}};};
  const response=await post("trips",host).send(await copy());
  expect(response.status,JSON.stringify(response.body)).toBe(200);
  const trip=response.body;
  const planPath="trips/"+trip.tripId+"/plan", publicPath="public/trips/"+trip.targetId+"/plan";
  const {body:plan}=await get(planPath,host).expect(200);
  const [entry]=plan.sections[0].blocks.items;
  expect(entry).toMatchObject({kind:"experience",targetId:catalog.target_id,snapshot:{title}});
  expect(entry.localId).not.toBe("guide-visit");
  expect(plan.hostedDates).toEqual([]);

  await sql.query("UPDATE account_category_settings SET is_public=true WHERE account_id=$1 AND category='guides'",[host.accountId]);
  const {body:summary}=await get("trips/targets/"+trip.targetId,host).expect(200);
  await patch("targets/"+trip.targetId+"/access",host).send({expectedRevision:summary.accessRevision,audience:"public"}).expect(200);
  const {body:publicPlan}=await get(publicPath).expect(200);
  const [visible]=publicPlan.sections[0].items;
  expect(visible).toMatchObject({kind:"experience",localId:entry.localId,snapshot:{title}});
  expect(visible).not.toHaveProperty("path");
  expect(JSON.stringify(publicPlan)).not.toContain("Client-supplied title");

  await sql.query("UPDATE experience_entity_details SET reusable=false WHERE target_id=$1",[catalog.target_id]);
  expect((await get(publicPath).expect(200)).body.sections[0].items).toEqual([]);
  const {body:retained}=await get(planPath,host).expect(200);
  expect(retained.sections[0].blocks.items[0]).toMatchObject({localId:entry.localId,snapshot:{title:"Unavailable item"}});
  await post("trips",host).send(await copy()).expect(404);
  expect((await get("trips",host).expect(200)).body.items).toHaveLength(1);
});
