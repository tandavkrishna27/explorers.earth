import request from "supertest";
import {expect,it} from "vitest";
import {attendanceSuite} from "./attendanceFixture";
const fixture=attendanceSuite();

it("keeps every Trip cost private while preserving the organizer plan",async()=>{
  const {app,host,post,get,patch,sql}=await fixture();
  const trip=(await post("trips",host).send({title:"Private budget trip",source:{kind:"blank"}}).expect(200)).body;
  const access=(await get("trips/targets/"+trip.targetId,host).expect(200)).body;
  const updated=(await patch("trips/"+trip.tripId,host).send({title:"Private budget trip",expectedTripRevision:trip.tripRevision,
    expectedCollectionRevision:trip.collectionRevision,schedule:{startDate:"2035-01-10",endDate:"2035-01-10",timeZone:"Asia/Makassar",
      departure:{date:"2035-01-10",time:"06:00",zone:"Asia/Makassar"}}}).expect(200)).body;
  await sql.query("UPDATE account_category_settings SET is_public=true WHERE account_id=$1 AND category='guides'",[host.accountId]);
  await patch("targets/"+trip.targetId+"/access",host).send({expectedRevision:access.accessRevision,audience:"public"}).expect(200);
  const plan=(await get("trips/"+trip.tripId+"/plan",host).expect(200)).body;
  const section=plan.sections[0];
  await sql.query("UPDATE guide_sections SET blocks=jsonb_set(blocks,'{budget}','{\"entries\":[],\"standalone\":[{\"localId\":\"fee\",\"name\":\"Secret fee\",\"budgetAmount\":\"4.00\",\"budgetCurrency\":\"USD\"}]}'::jsonb) WHERE id=$1",[section.id]);
  const owned=(await get("trips/"+trip.tripId+"/plan",host).expect(200)).body;
  expect(JSON.stringify(owned.sections[0].blocks)).toContain("Secret fee");
  const publicPlan=(await get("public/trips/"+trip.targetId+"/plan").expect(200)).body;
  expect(publicPlan.sections[0]).not.toHaveProperty("budget");
  expect(JSON.stringify(publicPlan)).not.toMatch(/Secret fee|budgetAmount|budgetCurrency/);
  await sql.query("UPDATE resource_access SET audience='private' WHERE target_id=$1",[trip.targetId]);
  await get("public/trips/"+trip.targetId+"/plan").expect(404);
  const retained=(await get("trips/"+trip.tripId+"/plan",host).expect(200)).body;
  expect(retained.sections[0].blocks.budget.standalone).toContainEqual(expect.objectContaining({
    localId:"fee",name:"Secret fee",budgetAmount:"4.00",budgetCurrency:"USD",
  }));
});
