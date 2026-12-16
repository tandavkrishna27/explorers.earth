import {expect,it} from "vitest";
import {attendanceSuite} from "./attendanceFixture";

const fixture=attendanceSuite();

it("maps approved public Experience stops and withdraws hosted anchors with their exact publication",async()=>{
  const {get,sql,host,offeringId,targetId:runTarget}=await fixture();
  const {rows:[offering]}=await sql.query(
    "SELECT entity_id,target_id FROM experience_offerings WHERE id=$1",[offeringId]);
  const {rows:[subject]}=await sql.query(
    "UPDATE experience_entity_details SET approved_at=now(),source_ref='fixture review' "+
    "WHERE entity_id=$1 RETURNING target_id",[offering.entity_id]);
  await sql.query("ALTER TABLE collections DROP CONSTRAINT experience_collection_disabled");
  await sql.query("ALTER TABLE recommendations DROP CONSTRAINT experience_recommendation_disabled");
  const {rows:[list]}=await sql.query(
    "INSERT INTO collections(account_id,category,title,slug,visibility,publication_state,display_order) "+
    "VALUES($1,'experiences','Explore trail stops','explore-trail-stops','public','published',0) RETURNING id",
    [host.accountId]);
  const {rows:[tip]}=await sql.query(
    "INSERT INTO recommendations(account_id,category,entity_id,publication_state) "+
    "VALUES($1,'experiences',$2,'published') RETURNING id",[host.accountId,offering.entity_id]);
  await sql.query(
    "INSERT INTO collection_items(collection_id,recommendation_id,account_id,category,display_order) "+
    "VALUES($1,$2,$3,'experiences',0)",[list.id,tip.id,host.accountId]);
  await sql.query(
    "INSERT INTO recommendation_subjects(recommendation_id,entity_id,target_id) VALUES($1,$2,$3) "+
    "ON CONFLICT DO NOTHING",[tip.id,offering.entity_id,subject.target_id]);
  await sql.query(
    "INSERT INTO live_endorsements(collection_id,recommendation_id,target_id) VALUES($1,$2,$3) "+
    "ON CONFLICT DO NOTHING",[list.id,tip.id,subject.target_id]);
  await sql.query(
    "UPDATE resource_access SET audience='public',published_at=now() "+
    "WHERE target_id IN (SELECT id FROM content_targets WHERE collection_id=$1 OR recommendation_id=$2)",[list.id,tip.id]);

  await sql.query(
    "INSERT INTO experience_locations(hosted,parent_id,position,role,label,lat,lng,source_ref,expires_at) VALUES "+
    "(false,$1,0,'stop','Public catalog stop',0,180,'explore-approved:fixture-catalog',now()+interval '1 day'), "+
    "(false,$1,1,'stop','Co-located catalog stop',0,-180,'explore-approved:fixture-second-stop',now()+interval '1 day'), "+
    "(true,$2,0,'venue','Public hosted venue',0,77,'explore-approved:fixture-venue',now()+interval '1 day'), "+
    "(true,$2,1,'stop','Unreviewed hosted stop',0,115,NULL,now()+interval '1 day'), "+
    "(true,$2,2,'stop','Expired hosted stop',0,55,'explore-approved:fixture-expired',now()-interval '1 day')",
    [subject.target_id,offering.target_id]);

  async function explore(bounds:string){
    return (await get("public/explore?categories=experiences&viewport="+bounds+"&listViewport="+bounds+"&zoom=12").expect(200)).body;
  }
  for(const [bounds,longitude] of [["-180,-1,-177,1",-180],["75,-1,80,1",77]] as const){
    const result=await explore(bounds);
    expect(result.list).toMatchObject({total:1,items:[{targetId:subject.target_id,authorCount:1}]});
    expect(result.map.groups).toMatchObject([{latitude:0,longitude,targetIds:[subject.target_id]}]);
  }
  for(const bounds of ["113,-1,117,1","52,-1,58,1","78,-1,114,1"]){
    const result=await explore(bounds);
    expect(result.list.total).toBe(0);
    expect(result.map.groups).toEqual([]);
  }
  await sql.query("UPDATE resource_access SET audience='private' WHERE target_id=$1",[runTarget]);
  const unlisted=await explore("75,-1,80,1");
  expect(unlisted.list.total).toBe(0);
  expect(unlisted.map.groups).toEqual([]);

  const worldwide=(await get("public/explore?categories=experiences").expect(200)).body;
  expect(worldwide.list).toMatchObject({total:1,items:[{targetId:subject.target_id}]});
});
