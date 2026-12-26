import request from "supertest";
import {describe,expect,it} from "vitest";
import {emptyTripOverview, type TripLifecycleAction} from "../../../shared/phase1/trips";
import {attendanceAuthConfig,attendanceSuite} from "./attendanceFixture";

const base="/api/explorers/v1/";
const zone="Asia/Makassar";
const date="2035-01-10";
const schedule={startDate:date,endDate:"2035-01-11",timeZone:zone,departure:{date,time:"06:00",zone}};
type Fixture=Awaited<ReturnType<ReturnType<typeof attendanceSuite>>>;
type Trip={tripId:string;targetId:string;tripRevision:number;collectionRevision:number};

async function makeTrip(f:Fixture,title:string,options:{scheduled?:boolean;meeting?:object}={}){
  const {body:trip}=await f.post("trips",f.host).send({title,source:{kind:"blank"}}).expect(200) as {body:Trip};
  if(options.scheduled)await f.patch("trips/"+trip.tripId,f.host).send({
    title,expectedTripRevision:trip.tripRevision,expectedCollectionRevision:trip.collectionRevision,
    schedule,...(options.meeting?{meeting:options.meeting}:{}),
  }).expect(200);
  return trip;
}
const target=(trip:Trip)=>"trips/targets/"+trip.targetId;
const accessPath=(trip:Trip)=>"targets/"+trip.targetId+"/access";
const attendancePath=(trip:Trip)=>"participation/"+trip.targetId;
const summary=async(f:Fixture,trip:Trip)=>(await f.get(target(trip),f.host).expect(200)).body;
const revisions=(value:{revision:number;accessRevision:number})=>({expectedRevision:value.revision,expectedAccessRevision:value.accessRevision});
const lifecycle=async(f:Fixture,trip:Trip,action:TripLifecycleAction,confirmation?:string)=>
  ({action,confirm:true,...revisions(await summary(f,trip)),...(confirmation===undefined?{}:{confirmation})});
const timeline=(f:Fixture,trip:Trip,actor:Fixture["host"])=>
  f.get("viewer/timeline?targetId="+trip.targetId,actor);
async function publish(f:Fixture,trip:Trip,audience:"public"|"link"){
  await f.sql.query("UPDATE account_category_settings SET is_public=true WHERE account_id=$1 AND category='guides'",[f.host.accountId]);
  const expectedRevision=(await summary(f,trip)).accessRevision;
  return f.patch(accessPath(trip),f.host).send({expectedRevision,audience,published:true}).expect(200);
}
async function configure(f:Fixture,trip:Trip,mode:"instant"|"request"){
  await f.patch(target(trip)+"/participation",f.host).send({
    ...revisions(await summary(f,trip)),mode,capacity:4,
  }).expect(200);
}
async function participate(f:Fixture,trip:Trip,actor:Fixture["host"],action:"request"|"join"){
  const {body:status}=await f.get(attendancePath(trip)+"/status",actor).expect(200);
  await f.post(attendancePath(trip)+"/decision",actor).send({
    action,expectedScheduleRevision:status.scheduleRevision,expectedAccessRevision:status.accessRevision,
  }).expect(200);
}
async function approve(f:Fixture,trip:Trip,actor:Fixture["host"]){
  const {rows:[subject]}=await f.sql.query(
    'SELECT roster_subject_id AS "rosterSubjectId",revision::int AS "expectedParticipationRevision" FROM participations WHERE user_id=$1 AND target_id=$2',
    [actor.userId,trip.targetId],
  );
  const {body:status}=await f.get(attendancePath(trip)+"/status",actor).expect(200);
  await f.post(attendancePath(trip)+"/decision",f.host).send({
    action:"approve",...subject,expectedScheduleRevision:status.scheduleRevision,expectedAccessRevision:status.accessRevision,
  }).expect(200);
}
async function localCalendar(f:Fixture,trip:Trip,end:"past"|"future"){
  // Change only the disposable dates, keeping the real API's start/end instants and checks.
  await f.sql.query(`WITH clock AS (SELECT timezone($2,clock_timestamp())::date AS today)
    UPDATE trips SET start_date=clock.today-2,
      end_date=CASE WHEN $3='past' THEN clock.today-1 ELSE clock.today+1 END,
      starts_at=((clock.today-2)+departure_time) AT TIME ZONE departure_zone
    FROM clock WHERE id=$1`,[trip.tripId,zone,end]);
}

describe("Archived Trip access and attendance",()=>{
  const fixture=attendanceSuite();

  it("archives a cancelled Trip with only historical confirmations in Timeline and restores a safe private draft",async()=>{
    const f=await fixture();
    const {host,a,b,c,get,post,sql}=f;
    const tripTitle="Confidential coast retreat";
    const meeting={generalArea:"Coast",detailAudience:"confirmed",placeName:"Secret rendezvous",latitude:-8.67,longitude:115.21,instructions:"Private ferry code"};
    const trip=await makeTrip(f,tripTitle,{scheduled:true,meeting});
    await publish(f,trip,"public");
    await configure(f,trip,"request");
    expect((await summary(f,trip)).guestCounts).toEqual({confirmed:0,pending:0});
    await participate(f,trip,a,"request");
    await participate(f,trip,b,"request");
    await approve(f,trip,a);
    expect((await summary(f,trip)).guestCounts).toEqual({confirmed:1,pending:1});
    const confirmedView=(await get(target(trip),a).expect(200)).body;
    expect(confirmedView.meeting).toMatchObject(meeting);
    expect(confirmedView).not.toHaveProperty("guestCounts");
    expect((await get("public/trips/"+trip.targetId).expect(200)).body).not.toHaveProperty("guestCounts");
    const {body:invited}=await post("targets/"+trip.targetId+"/invitations",host).send({
      expectedRevision:(await summary(f,trip)).accessRevision,role:"participant",email:c.userId+"@example.invalid",
    }).expect(200);
    const cancel={confirm:true,...revisions(await summary(f,trip))};
    await post(target(trip)+"/cancel",host).send(cancel).expect(200);

    const archive=await lifecycle(f,trip,"archive");
    const path=target(trip)+"/lifecycle";
    await post(path,c).send(archive).expect(404);
    await post(path,host).send({...archive,expectedRevision:archive.expectedRevision-1}).expect(409);
    const key=crypto.randomUUID();
    const result=(await post(path,host,key).send(archive).expect(200)).body;
    expect(result).toMatchObject({targetId:trip.targetId,action:"archive",revision:expect.any(Number)});
    expect((await post(path,host,key).send(archive).expect(200)).body).toEqual(result);
    await get("public/trips/"+trip.targetId).expect(404);
    await get("public/trips/"+trip.targetId+"/plan").expect(404);
    await get(target(trip),a).expect(404);
    const history=(await timeline(f,trip,a).expect(200)).body.items[0];
    expect(history).toMatchObject({
      targetId:trip.targetId,status:"cancelled",historicalTrip:true,startsAt:null,endsAt:null,timeZone:null,
    });
    expect(history.title).not.toBe(tripTitle);
    expect(JSON.stringify(history)).not.toMatch(/Secret rendezvous|Private ferry code|115\.21/);
    await timeline(f,trip,b).expect(404);
    await timeline(f,trip,c).expect(404);
    const {rows:[invitation]}=await sql.query(
      "SELECT state,token_digest IS NULL AS token_removed,address_ciphertext IS NULL AS address_removed FROM invitations WHERE id=$1",
      [invited.id],
    );
    expect(invitation).toEqual({state:"revoked",token_removed:true,address_removed:true});

    await post(path,host).send(await lifecycle(f,trip,"restore")).expect(200);
    expect(await summary(f,trip)).toMatchObject({audience:"private",published:false,openForParticipation:false});
    expect((await summary(f,trip)).guestCounts).toEqual({confirmed:0,pending:0});
    await get("public/trips/"+trip.targetId).expect(404);
    expect((await timeline(f,trip,a).expect(200)).body.items[0]).toMatchObject({
      targetId:trip.targetId,status:"cancelled",startsAt:null,endsAt:null,timeZone:null,
    });
    await timeline(f,trip,b).expect(404);
    await post(path,host).send(await lifecycle(f,trip,"delete",tripTitle)).expect(409);
    expect((await sql.query("SELECT state FROM participations WHERE target_id=$1 ORDER BY user_id",[trip.targetId])).rows)
      .toEqual([{state:"cancelled"},{state:"cancelled"}]);
  });

  it("requires the scheduled local end to pass and does not revive an old link after restoration and republication",async()=>{
    const f=await fixture();
    const {host,get,post,app,patch}=f;
    const trip=await makeTrip(f,"Linked shore survey",{scheduled:true});
    const {body:published}=await publish(f,trip,"link");
    const {body:{url}}=await post("targets/"+trip.targetId+"/links",host).send({
      expectedRevision:published.revision,action:"issue",
    }).expect(200);
    const exchange=()=>request(app).post(base+"links/exchange").set("Origin",attendanceAuthConfig.baseURL)
      .set("Idempotency-Key",crypto.randomUUID()).send({targetId:trip.targetId,token:new URL(url).hash.slice(1)});
    const {body:{proof}}=await exchange().expect(200);
    const linkRead=()=>get("targets/"+trip.targetId+"/view").set("X-View-Proof",proof);
    await linkRead().expect(200);

    const path=target(trip)+"/lifecycle";
    await post(path,host).send(await lifecycle(f,trip,"archive")).expect(409);
    await localCalendar(f,trip,"future");
    await post(path,host).send(await lifecycle(f,trip,"complete")).expect(409);
    await localCalendar(f,trip,"past");
    await post(path,host).send(await lifecycle(f,trip,"complete")).expect(200);
    await post(path,host).send(await lifecycle(f,trip,"archive")).expect(200);
    await exchange().expect(404);
    await linkRead().expect(404);
    await post(path,host).send(await lifecycle(f,trip,"restore")).expect(200);
    const restored=await summary(f,trip);
    expect(restored).toMatchObject({audience:"private",published:false,openForParticipation:false});
    await patch(accessPath(trip),host).send({
      expectedRevision:restored.accessRevision,audience:"link",published:true,
    }).expect(200);
    await exchange().expect(404);
    await linkRead().expect(404);
  });

  it("archives an ended-early Trip by closing a pending request and keeping a confirmed guest's redacted history",async()=>{
    const f=await fixture();
    const {host,a,b,post,sql}=f;
    const trip=await makeTrip(f,"Early coastal return",{scheduled:true});
    await publish(f,trip,"public");
    await configure(f,trip,"request");
    await participate(f,trip,a,"request");
    await participate(f,trip,b,"request");
    await approve(f,trip,a);
    await localCalendar(f,trip,"future");
    await post(target(trip)+"/end-early",host).send({
      confirm:true,...revisions(await summary(f,trip)),
    }).expect(200);
    await f.patch(accessPath(trip),host).send({
      expectedRevision:(await summary(f,trip)).accessRevision,audience:"private",published:false,
    }).expect(409);
    await post(target(trip)+"/lifecycle",host).send(await lifecycle(f,trip,"archive")).expect(200);
    const {rows:[pending]}=await sql.query("SELECT state FROM participations WHERE target_id=$1 AND user_id=$2",[trip.targetId,b.userId]);
    expect(pending.state).not.toBe("requested");
    const item=(await timeline(f,trip,a).expect(200)).body.items[0];
    expect(item).toMatchObject({
      targetId:trip.targetId,status:"confirmed",historicalTrip:true,endedEarly:true,startsAt:null,endsAt:null,timeZone:null,
    });
    expect(item.title).not.toBe("Early coastal return");
    await timeline(f,trip,b).expect(404);
  });
});

describe("Owner lifecycle eligibility",()=>{
  const fixture=attendanceSuite();

  it("allows metadata edits only on a restored private Trip while keeping the recorded departure",async()=>{
    const f=await fixture();
    const {host,get,post,patch}=f;
    const title="Private restored Trip";
    const trip=await makeTrip(f,title,{scheduled:true});
    const path="trips/"+trip.tripId;
    const lifecyclePath=target(trip)+"/lifecycle";
    const edit=async(status:number,changes:object={})=>{
      const {body:current}=await get(path+"/plan",host).expect(200);
      return patch(path,host).send({
        title,expectedTripRevision:current.tripRevision,expectedCollectionRevision:current.collectionRevision,
        schedule,overview:{...emptyTripOverview,summary:"Notes for a future itinerary"},...changes,
      }).expect(status);
    };
    await post(target(trip)+"/cancel",host).send({confirm:true,...revisions(await summary(f,trip))}).expect(200);
    await edit(409);
    await post(lifecyclePath,host).send(await lifecycle(f,trip,"archive")).expect(200);
    await edit(409);
    await post(lifecyclePath,host).send(await lifecycle(f,trip,"restore")).expect(200);
    await edit(409,{schedule:{...schedule,departure:{...schedule.departure,time:"08:00"}}});
    await edit(200,{title:"Restored coastal notes"});
    expect(await summary(f,trip)).toMatchObject({
      title:"Restored coastal notes",cancelled:true,restored:true,audience:"private",published:false,
      overview:{summary:"Notes for a future itinerary"},openForParticipation:false,
    });
    await publish(f,trip,"public");
    await edit(409);
  });

  it("records completion for a date-only Trip after the end of its local calendar day",async()=>{
    const f=await fixture();
    const {host,post,sql}=f;
    const {body:trip}=await post("trips",host).send({
      title:"Date-only coast notes",source:{kind:"blank"},startDate:date,endDate:date,timeZone:zone,
    }).expect(200) as {body:Trip};
    const path=target(trip)+"/lifecycle";
    expect(await summary(f,trip)).toMatchObject({startsAt:null,canComplete:false});
    await post(path,host).send(await lifecycle(f,trip,"complete")).expect(409);
    await sql.query(`WITH clock AS (SELECT timezone($2,clock_timestamp())::date AS today)
      UPDATE trips SET start_date=clock.today-2,end_date=clock.today-1
      FROM clock WHERE id=$1`,[trip.tripId,zone]);
    expect(await summary(f,trip)).toMatchObject({startsAt:null,canComplete:true});
    await post(path,host).send(await lifecycle(f,trip,"complete")).expect(200);
    expect(await summary(f,trip)).toMatchObject({completed:true,canArchive:true,canComplete:false});
  });

  it("permanently deletes only an eligible clean private draft with a typed confirmation and replayable receipt",async()=>{
    const f=await fixture();
    const {host,a,get,post,sql}=f;
    const title="Unused coastal draft";
    const trip=await makeTrip(f,title);
    const path=target(trip)+"/lifecycle";
    const remove=await lifecycle(f,trip,"delete",title);
    await post(path,a).send(remove).expect(404);
    await post(path,host).send({...remove,confirmation:title.toLowerCase()}).expect(422);
    const key=crypto.randomUUID();
    const first=(await post(path,host,key).send(remove).expect(200)).body;
    expect(first).toMatchObject({targetId:trip.targetId,action:"delete"});
    expect((await post(path,host,key).send(remove).expect(200)).body).toEqual(first);
    await get(target(trip),host).expect(404);
    expect((await sql.query("SELECT id FROM trips WHERE id=$1",[trip.tripId])).rowCount).toBe(0);
  });
});
