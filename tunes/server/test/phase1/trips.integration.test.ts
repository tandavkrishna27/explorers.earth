import {createDeliveryWorker,type Message} from "../../workers/phase1Delivery";
import {guideEmptySectionBlocks} from "../../../shared/explorersGuideContract";
import {expect,it} from "vitest";
import {attendanceSuite} from "./attendanceFixture";

const fixture=attendanceSuite();

it("keeps public Trip seats separate from Experience seats and enforces capacity",async()=>{
  const {app,host,a,b,post,get,patch,sql,decide}=await fixture();
  const {body:trip}=await post("trips",host).send({title:"Bali with friends",source:{kind:"blank"}}).expect(200);
  const target="trips/targets/"+trip.targetId;
  const status="participation/"+trip.targetId+"/status";
  const join="participation/"+trip.targetId+"/decision";
  await get("public/trips/"+trip.targetId).expect(404);
  await get(status,a).expect(404);
  const privateTrip=(await get(target,host).expect(200)).body;
  await patch(target+"/participation",host).send({expectedRevision:trip.tripRevision,
    expectedAccessRevision:privateTrip.accessRevision,mode:"instant",capacity:1}).expect(409);
  await patch("trips/"+trip.tripId,host).send({title:"Bali with friends",expectedTripRevision:trip.tripRevision,
    expectedCollectionRevision:trip.collectionRevision,schedule:{startDate:"2035-01-10",endDate:"2035-01-11",timeZone:"Asia/Makassar",
      departure:{date:"2035-01-10",time:"06:00",zone:"Asia/Makassar"}}}).expect(200);
  await sql.query("UPDATE account_category_settings SET is_public=true WHERE account_id=$1 AND category='guides'",[host.accountId]);
  const access=(await patch("targets/"+trip.targetId+"/access",host).send({expectedRevision:privateTrip.accessRevision,audience:"public"}).expect(200)).body;
  const dated=(await get(target,host).expect(200)).body;
  const settings={expectedRevision:dated.revision,expectedAccessRevision:access.revision,mode:"instant",capacity:1};
  await patch(target+"/participation",a).send(settings).expect(404);
  await patch(target+"/participation",host).send(settings).expect(200);
  const publicTrip=(await get("public/trips/"+trip.targetId).expect(200)).body;
  expect(publicTrip).toMatchObject({title:"Bali with friends",mode:"instant",capacity:1});
  const ownedPlan=(await get("trips/"+trip.tripId+"/plan",host).expect(200)).body;
  const request=(await import("supertest")).default;
  const put=request(app).put("/api/explorers/v1/trips/"+trip.tripId+"/days/"+ownedPlan.sections[0].id+"/blocks")
    .set("Origin","http://127.0.0.1:51474").set("Cookie",host.cookie).set("Idempotency-Key",crypto.randomUUID());
  await put.send({expectedRevision:ownedPlan.tripRevision,expectedPlanRevision:ownedPlan.collectionRevision,
    blocks:{...guideEmptySectionBlocks,items:[{kind:"note",localId:"early",timeLabel:"06:15",text:"Watch the sunrise"}]}}).expect(200);
  const updated=(await get("trips/"+trip.tripId+"/plan",host).expect(200)).body;
  const orderPath="trips/"+trip.tripId+"/days/";
  const order={expectedRevision:updated.tripRevision,expectedPlanRevision:updated.collectionRevision};
  const added=(await post(orderPath+trip.tripId+"/order",host).send({...order,change:"add"}).expect(200)).body;
  const moved=(await post(orderPath+added.dayId+"/order",host).send({
    ...order,expectedPlanRevision:added.collectionRevision,change:"up",
  }).expect(200)).body;
  const reordered=(await get("public/trips/"+trip.targetId+"/plan").expect(200)).body;
  expect(reordered.sections.map((day:{id:string})=>day.id)).toEqual([added.dayId,ownedPlan.sections[0].id]);
  await post(orderPath+added.dayId+"/order",host).send({...order,expectedPlanRevision:moved.collectionRevision,change:"remove"}).expect(200);
  const itinerary=(await get("public/trips/"+trip.targetId+"/plan").expect(200)).body;
  expect(itinerary.sections[0].items).toEqual([{kind:"note",localId:"early",timeLabel:"06:15",text:"Watch the sunrise"}]);
  expect(itinerary.sections[0].referenceBindings).toBeUndefined();
  expect((await get(status,host).expect(200)).body.nextActions).toEqual([]);
  const {scheduleRevision,accessRevision}=(await get(status,a).expect(200)).body;
  const expected={expectedScheduleRevision:scheduleRevision,expectedAccessRevision:accessRevision};
  await decide(a,"join").expect(200);
  await post(join,a).send({action:"join",...expected}).expect(200);
  expect((await get("viewer/timeline",a).expect(200)).body.items)
    .toContainEqual(expect.objectContaining({targetId:trip.targetId,title:"Bali with friends",status:"confirmed"}));
  await post(join,b).send({action:"join",...expected}).expect(409);
  await patch("targets/"+trip.targetId+"/access",host)
    .send({expectedRevision:accessRevision,audience:"private"}).expect(409);
  const current=(await get("trips/"+trip.tripId+"/plan",host).expect(200)).body;
  const change={title:"Bali with friends",expectedTripRevision:current.tripRevision,expectedCollectionRevision:current.collectionRevision,
    schedule:{startDate:"2035-01-11",endDate:"2035-01-12",timeZone:"Asia/Makassar",
      departure:{date:"2035-01-11",time:"06:00",zone:"Asia/Makassar"}}};
  await patch("trips/"+trip.tripId,host).send(change).expect(409);
  await patch("trips/"+trip.tripId,host).send({...change,expectedAccessRevision:accessRevision,confirmScheduleChange:true}).expect(200);
  const after=(await get(status,a).expect(200)).body;
  expect(after.status).toBe("confirmed");
  expect((await sql.query("SELECT count(*)::int AS count FROM change_events WHERE target_id=$1 AND event_type='schedule'",[trip.targetId])).rows[0].count).toBe(1);
  await post(join,a).send({action:"withdraw",expectedScheduleRevision:after.scheduleRevision,expectedAccessRevision:after.accessRevision}).expect(200);
  const {rows:[lesson]}=await sql.query("SELECT state FROM participations WHERE user_id=$1 AND target_id<>$2",[a.userId,trip.targetId]);
  expect(lesson.state).toBe("confirmed");
  await post(join,b).send({action:"join",expectedScheduleRevision:after.scheduleRevision,expectedAccessRevision:after.accessRevision}).expect(200);
  const cancel={expectedRevision:after.scheduleRevision,expectedAccessRevision:after.accessRevision,confirm:true};
  await post(target+"/cancel",b).send(cancel).expect(404);
  await post(target+"/cancel",host).send(cancel).expect(200);
  expect((await get("public/trips/"+trip.targetId).expect(200)).body.cancelled).toBe(true);
  expect((await get(status,b).expect(200)).body.status).toBe("cancelled");
});

it("lets an invited editor edit only the selected Trip day and reserves scheduling for its owner",async()=>{
  const {host,a,post,get,patch,sql,sharing}=await fixture();
  const create=async(title:string)=>(await post("trips",host).send({title,source:{kind:"blank"}}).expect(200)).body;
  const first=await create("January Bali");const second=await create("February Bali");
  const target="trips/targets/"+first.targetId;
  const {body:summary}=await get(target,host).expect(200);
  const access=(await patch("targets/"+first.targetId+"/access",host).send({
    expectedRevision:summary.accessRevision,audience:"invited",published:true,
  }).expect(200)).body;
  const {body:{id}}=await post("targets/"+first.targetId+"/invitations",host).send({
    expectedRevision:access.revision,role:"editor",email:a.userId+"@example.invalid",
  }).expect(200);
  const {rows:[inv]}=await sql.query("SELECT * FROM invitations WHERE id=$1",[id]);
  const {token}=sharing.open(inv.address_ciphertext,inv.key_version,id,inv.generation);
  await post("invitations/"+id+"/decision",a).send({action:"accept",token}).expect(200);
  const path="trips/"+first.tripId+"/plan";
  const plan=(await get(path,a).expect(200)).body;
  expect(plan.canManage).toBe(false);
  const body={expectedRevision:plan.tripRevision,expectedPlanRevision:plan.collectionRevision,title:"New Day 1",description:"Meet at the cafe"};
  const feb=(await get("trips/"+second.tripId+"/plan",host).expect(200)).body;
  await patch("trips/"+second.tripId+"/days/"+feb.sections[0].id,a).send(body).expect(404);
  await patch("trips/"+first.tripId+"/days/"+feb.sections[0].id,a).send(body).expect(404);
  await patch("trips/"+first.tripId+"/days/"+plan.sections[0].id,a).send(body).expect(200);
  expect((await get(path,host).expect(200)).body.sections[0].title).toBe("New Day 1");
  await post("copies",a).send({sourceKind:"trip",sourceId:first.tripId,revision:plan.tripRevision,planRevision:plan.collectionRevision}).expect(404);
  await patch("trips/"+first.tripId,a).send({title:"Changed",expectedTripRevision:plan.tripRevision,
    expectedCollectionRevision:plan.collectionRevision,schedule:null}).expect(404);

});

it("opens an invited Trip only to the invited participant after acceptance",async()=>{
  const {host,a,b,post,get,patch,sql,sharing,db}=await fixture();
  const {body:trip}=await post("trips",host).send({title:"Private sunrise",source:{kind:"blank"}}).expect(200);
  const target="trips/targets/"+trip.targetId;
  await patch("trips/"+trip.tripId,host).send({title:"Private sunrise",expectedTripRevision:trip.tripRevision,
    expectedCollectionRevision:trip.collectionRevision,schedule:{startDate:"2035-01-10",endDate:"2035-01-10",timeZone:"Asia/Makassar",
      departure:{date:"2035-01-10",time:"06:00",zone:"Asia/Makassar"}}}).expect(200);
  const before=(await get(target,host).expect(200)).body;
  const access=(await patch("targets/"+trip.targetId+"/access",host).send({
    expectedRevision:before.accessRevision,audience:"invited",published:true,
  }).expect(200)).body;
  const configured=(await patch(target+"/participation",host).send({expectedRevision:before.revision,
    expectedAccessRevision:access.revision,mode:"request",capacity:2}).expect(200)).body;
  const {body:{id}}=await post("targets/"+trip.targetId+"/invitations",host).send({
    expectedRevision:access.revision,role:"participant",email:a.userId+"@example.invalid",
  }).expect(200);
  const {rows:[inv]}=await sql.query("SELECT * FROM invitations WHERE id=$1",[id]);
  const opened=sharing.open(inv.address_ciphertext,inv.key_version,id,inv.generation);
  const {token}=opened;
  await sql.query("UPDATE phase1_delivery_state SET paused=false,epoch=gen_random_uuid()");
  const deliveries:Message[]=[];
  const delivery=await db.deliveryLogin();
  const worker=createDeliveryWorker(delivery,{deduplicates:true,async send(message){deliveries.push(message);return "sent";},
    invitation:{origin:"https://example.invalid",open:()=>opened}},
    {EXPLORERS_MAINTENANCE_PAUSED:"RUNNING"});
  const {rows:emailBefore}=await sql.query("SELECT state,outcome,next_at FROM deliveries WHERE invite_id=$1",[id]);
  expect(emailBefore).toHaveLength(1);
  for(let attempt=0;attempt<3&&!deliveries.some(message=>message.invitationUrl);attempt++)await worker.tick();
  const {rows:emailAfter}=await sql.query("SELECT state,outcome FROM deliveries WHERE invite_id=$1",[id]);
  expect(emailAfter).toEqual([{state:"delivered",outcome:null}]);
  expect(deliveries).toContainEqual(expect.objectContaining({to:a.userId+"@example.invalid",
    invitationUrl:expect.stringContaining("/recommendations/invite#")}));
  await get(target,a).expect(404);
  await post("invitations/"+id+"/preview",b).send({token}).expect(404);
  expect((await post("invitations/"+id+"/preview",a).send({token}).expect(200)).body.title).toBe("Private sunrise");
  await post("invitations/"+id+"/decision",a).send({action:"accept",token,
    expectedScheduleRevision:configured.revision,expectedAccessRevision:access.revision}).expect(200);
  await get(target,a).expect(200);
  await get(target,b).expect(404);
  await get("public/trips/"+trip.targetId).expect(404);
  await post("participation/"+trip.targetId+"/decision",a).send({action:"withdraw",
    expectedScheduleRevision:configured.revision,expectedAccessRevision:access.revision}).expect(200);
  await get(target,a).expect(404);
});

it("links a public hosted date and whole lists while protecting private Saved content",async()=>{
  const {host,a,post,get,patch,sql,targetId}=await fixture();
  const trip=(await post("trips",host).send({title:"Picker Trip",source:{kind:"blank"}}).expect(200)).body;
  const base="trips/"+trip.tripId;
  const choices=(term:string,source:string)=>base+"/recommendations?"+new URLSearchParams({query:term,source});
  const plan=(await get(base+"/plan",host).expect(200)).body;
  const add=base+"/days/"+plan.sections[0].id+"/recommendations";
  const versions={expectedRevision:trip.tripRevision,expectedPlanRevision:trip.collectionRevision};
  await get(choices("Walk","experiences"),a).expect(404);
  const dates=(await get(choices("Walk","experiences"),host).expect(200)).body.items;
  expect(dates).toContainEqual(expect.objectContaining({kind:"experience",title:"Walk",targetId,detail:"Maya · 2035-01-10 · 06:00 · Asia/Makassar"}));
  const {rows:lists}=await sql.query(
    "INSERT INTO collections(account_id,category,title,slug,visibility,publication_state,display_order) VALUES "+
    "($1,'books','Private itinerary books','private-itinerary-books','private','draft',20),"+
    "($1,'books','Public itinerary books','public-itinerary-books','public','published',21) "+
    "RETURNING id,visibility",[host.accountId]);
  const {rows:targets}=await sql.query("SELECT id,collection_id FROM content_targets WHERE collection_id=ANY($1::uuid[])",
    [lists.map(row=>row.id)]);
  function listTarget(visibility:string){
    return targets.find(row=>row.collection_id===lists.find(list=>list.visibility===visibility)?.id).id as string;
  }
  const privateList=listTarget("private"),publicList=listTarget("public");
  await sql.query("UPDATE account_category_settings SET is_public=true WHERE account_id=$1 AND category IN ('books','guides')",[host.accountId]);
  await sql.query("UPDATE resource_access SET audience='public',published_at=now() WHERE target_id=$1",[publicList]);
  await sql.query("INSERT INTO saved(user_id,target_id,private_note,direct_target) VALUES($1,$2,'Secret personal note',true)",[host.userId,privateList]);
  const saved=(await get(choices("itinerary books","saved"),host).expect(200)).body.items;
  expect(saved).toEqual([expect.objectContaining({kind:"list",title:"Private itinerary books",targetId:privateList})]);
  expect(JSON.stringify(saved)).not.toContain("Secret personal note");
  const publicLists=(await get(choices("itinerary books","lists"),host).expect(200)).body.items;
  expect(publicLists).toEqual([expect.objectContaining({kind:"list",targetId:publicList})]);
  await post(add,host).send({...versions,targetId:privateList,fromSaved:false}).expect(404);
  const hosted=(await post(add,host).send({...versions,targetId,fromSaved:false}).expect(200)).body;
  await post(add,host).send({...versions,targetId:privateList,fromSaved:true}).expect(409);
  const savedLink=(await post(add,host).send({...versions,expectedPlanRevision:hosted.collectionRevision,
    targetId:privateList,fromSaved:true}).expect(200)).body;
  const listLink=(await post(add,host).send({...versions,expectedPlanRevision:savedLink.collectionRevision,
    targetId:publicList,fromSaved:false}).expect(200)).body;
  const owned=(await get(base+"/plan",host).expect(200)).body;
  expect(owned.sections[0].blocks.items.map((item:{snapshot:{title:string}})=>item.snapshot.title))
    .toEqual(["Walk","Private itinerary books","Public itinerary books"]);
  await patch(base,host).send({title:"Picker Trip",expectedTripRevision:trip.tripRevision,expectedCollectionRevision:listLink.collectionRevision,
    schedule:{startDate:"2035-01-10",endDate:"2035-01-10",timeZone:"Asia/Makassar",
      departure:{date:"2035-01-10",time:"05:00",zone:"Asia/Makassar"}}}).expect(200);
  const {body:summary}=await get("trips/targets/"+trip.targetId,host).expect(200);
  await patch("targets/"+trip.targetId+"/access",host).send({expectedRevision:summary.accessRevision,audience:"public"}).expect(200);
  const publicPlan="public/trips/"+trip.targetId+"/plan";
  const published=(await get(publicPlan).expect(200)).body.sections[0].items;
  expect(published.map((item:{snapshot:{title:string}})=>item.snapshot.title)).toEqual(["Walk","Public itinerary books"]);
  expect(JSON.stringify(published)).not.toContain(privateList);
  expect(published[0]).toMatchObject({path:"/maya/experiences/hosted/"+targetId});
  expect(published[0]).not.toHaveProperty("scheduleConflict");
  expect((await get(base+"/plan",host).expect(200)).body.hostedDates).toContainEqual(expect.objectContaining({
    targetId,startsAt:"2035-01-09T22:00:00.000Z",endsAt:"2035-01-10T02:00:00.000Z",
  }));
  const current=(await get(base+"/plan",host).expect(200)).body;
  await patch(base,host).send({title:"Picker Trip",expectedTripRevision:current.tripRevision,expectedCollectionRevision:current.collectionRevision,
    schedule:{startDate:"2035-01-09",endDate:"2035-01-09",timeZone:"Asia/Makassar",
      departure:{date:"2035-01-09",time:"05:00",zone:"Asia/Makassar"}}}).expect(200);
  expect((await get(publicPlan).expect(200)).body.sections[0].items[0]).toMatchObject({scheduleConflict:"outside-trip"});
  expect((await sql.query("SELECT count(*)::int AS count FROM participations WHERE target_id=$1",[targetId])).rows[0].count).toBe(0);
  await sql.query("UPDATE resource_access SET audience='private' WHERE target_id IN ($1,$2)",[targetId,publicList]);
  await get(publicPlan).expect(200).expect(response=>expect(response.body.sections[0].items).toEqual([]));
  expect((await get(choices("Walk","experiences"),host).expect(200)).body.items).not.toContainEqual(expect.objectContaining({targetId}));
});
