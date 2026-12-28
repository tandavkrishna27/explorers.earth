import {expect,it} from "vitest";
import {attendanceSuite} from "./attendanceFixture";

const fixture=attendanceSuite();

it("pins eligible Trips independently of Guides and keeps direct access governed by each Trip",async()=>{
  const {host,a,post,get,patch,sql}=await fixture();
  const {body:trip}=await post("trips",host).send({title:"Listed coast Trip",source:{kind:"blank"}}).expect(200);
  const {body:draft}=await post("trips",host).send({title:"Private draft",source:{kind:"blank"}}).expect(200);
  const {body:foreign}=await post("trips",a).send({title:"Another account’s Trip",source:{kind:"blank"}}).expect(200);
  const list="public/trip-listings/maya",publicPath="public/trips/"+trip.targetId;
  const eligibleCount="trip-profile/eligible-count";
  const entries=async()=>(await get(list).expect(200)).body.items;
  const publish=async(id:string,actor=host)=>{
    const {body}=await get("trips/targets/"+id,actor).expect(200);
    await patch("targets/"+id+"/access",actor).send({expectedRevision:body.accessRevision,audience:"public"}).expect(200);
  };
  const setting=async(visible:boolean,pinnedOrder:number|null,status=200)=>{
    const before=(await get("me",host).expect(200)).body.account;
    const response=await patch("account",host).set("X-Expected-Profile",host.accountId).send({
      expectedRevision:before.revision,tripProfile:{visible,pinnedOrder},
    }).expect(status);
    return {before,response};
  };
  await sql.query("UPDATE account_category_settings SET is_public=false WHERE account_id=$1 AND category='guides'",[host.accountId]);
  await publish(trip.targetId);
  await get(publicPath).expect(200);
  expect(await entries()).toEqual([]);
  expect((await get(eligibleCount,host).expect(200)).body).toEqual({count:1});
  expect((await get(eligibleCount,a).expect(200)).body).toEqual({count:0});
  await get(eligibleCount).expect(401);

  await sql.query("UPDATE account_category_settings SET pinned_order=0 WHERE account_id=$1 AND category='places'",[host.accountId]);
  await setting(true,0,409);
  const {before,response}=await setting(true,1);
  const account=response.body.account;
  expect(account.tripProfile).toEqual({visible:true,pinnedOrder:1});
  expect(account.categories).toEqual(before.categories);
  expect(await entries()).toEqual([expect.objectContaining({targetId:trip.targetId,title:"Listed coast Trip"})]);
  for(const path of ["public/trips/"+draft.targetId,"public/trips/"+foreign.targetId])await get(path).expect(404);
  expect((await get("public/trip-listings/other-handle").expect(200)).body.items).toEqual([]);

  await setting(false,null);
  expect(await entries()).toEqual([]);
  await get(publicPath).expect(200);

  // This is the state assigned by migration 0129 to legacy public Trips hidden by Guides.
  await sql.query("UPDATE trips SET independent_publication=false WHERE id=$1",[trip.tripId]);
  await setting(true,1);
  await get(publicPath).expect(404);
  expect(await entries()).toEqual([]);
  expect((await get(eligibleCount,host).expect(200)).body).toEqual({count:0});
  await publish(trip.targetId);
  await get(publicPath).expect(200);
  expect(await entries()).toHaveLength(1);
});
