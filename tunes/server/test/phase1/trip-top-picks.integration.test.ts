import {randomUUID} from "node:crypto";
import request from "supertest";
import {expect,it} from "vitest";
import {attendanceAuthConfig,attendanceSuite} from "./attendanceFixture";

const fixture=attendanceSuite();

it("saves ordered public Trip picks without changing public eligibility or the main listing",async()=>{
  const {app,host,a,post,get,patch,sql}=await fixture();
  async function create(title:string,actor=host) {
    return (await post("trips",actor).send({title,source:{kind:"blank"}}).expect(200)).body;
  }
  async function access(trip:{targetId:string},audience:string,actor=host) {
    const {body}=await get("trips/targets/"+trip.targetId,actor).expect(200);
    await patch("targets/"+trip.targetId+"/access",actor).send({expectedRevision:body.accessRevision,audience}).expect(200);
  }
  const first=await create("First public pick");
  const second=await create("Second public pick");
  const draft=await create("Private draft pick");
  const foreign=await create("Foreign pick",a);
  await access(first,"public");
  await access(second,"public");
  await access(foreign,"public",a);
  await sql.query("UPDATE creator_accounts SET trip_profile_visible=true WHERE id=$1",[host.accountId]);
  const path="public/trip-listings/maya";
  const read=async()=>(await get(path).expect(200)).body;
  const edit=(previous:string[],ids:string[],actor=host)=>patch("trips/top-picks",actor).send({previous,ids});
  const listingIds=(await read()).items.map((item:{targetId:string})=>item.targetId);
  expect((await read()).topPicks).toEqual([]);
  await request(app).patch("/api/explorers/v1/trips/top-picks")
    .set("Origin",attendanceAuthConfig.baseURL).set("Idempotency-Key",randomUUID()).send({previous:[],ids:[]}).expect(401);
  await edit([],Array.from({length:6},()=>randomUUID())).expect(422);
  await edit([],[draft.tripId]).expect(422);
  await edit([],[foreign.tripId]).expect(422);
  await edit([],[first.tripId],a).expect(422);
  await edit([],[first.tripId,first.tripId]).expect(422);
  const selected=[second.tripId,first.tripId];
  const reversed=[first.tripId,second.tripId];
  await edit([],selected).expect(200);
  await edit([],selected).expect(200);
  await edit([],reversed).expect(409);
  expect((await get("trips",host).expect(200)).body.topPicks.map((row:{tripId:string})=>row.tripId)).toEqual(selected);
  expect((await read()).topPicks.map((row:{targetId:string})=>row.targetId)).toEqual([second.targetId,first.targetId]);
  await edit(selected,reversed).expect(200);
  expect((await read()).topPicks.map((row:{targetId:string})=>row.targetId)).toEqual([first.targetId,second.targetId]);
  expect((await read()).items.map((item:{targetId:string})=>item.targetId)).toEqual(listingIds);
  await sql.query("UPDATE creator_accounts SET trip_profile_visible=false WHERE id=$1",[host.accountId]);
  expect(await read()).toMatchObject({items:[],topPicks:[]});
  await sql.query("UPDATE creator_accounts SET trip_profile_visible=true WHERE id=$1",[host.accountId]);
  await access(first,"link");
  expect((await read()).topPicks.map((row:{targetId:string})=>row.targetId)).toEqual([second.targetId]);
  await edit(reversed,[]).expect(200);
  expect((await read()).topPicks).toEqual([]);

  const published=[second];
  for(let index=0;index<12;index++){
    const trip=await create("Additional Trip "+index);
    await access(trip,"public");
    published.push(trip);
  }
  const firstPage=await read();
  expect(firstPage.items).toHaveLength(12);
  const continuation=(await get(path+"?after="+firstPage.next.after).expect(200)).body;
  expect(continuation.items).toHaveLength(1);
  expect(continuation).not.toHaveProperty("topPicks");
  const later=published.find(trip=>trip.targetId===continuation.items[0].targetId);
  expect(later).toBeDefined();
  await edit([],[later.tripId]).expect(200);
  const withPicks=await read();
  expect(withPicks.topPicks).toEqual([expect.objectContaining({targetId:later.targetId})]);
  expect(withPicks.items).toEqual(firstPage.items);
});
