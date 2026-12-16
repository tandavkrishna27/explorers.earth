import {expect,it} from "vitest";
import {attendanceSuite} from "./attendanceFixture";

const fixture=attendanceSuite();

it("guards rehearsal activation when a preserved profile or alias occupies Explore",async()=>{
  const {get,sql,host}=await fixture();
  await get("public/explore/availability").expect(204);
  await get("public/explore?categories=books").expect(200);
  await get("public/explore?categories=unknown").expect(422);
  await sql.query("UPDATE creator_accounts SET handle='explore' WHERE id=$1",[host.accountId]);
  try {
    await get("public/explore/availability").expect(404);
    await get("public/explore").expect(404);
  } finally {
    await sql.query("UPDATE creator_accounts SET handle='maya' WHERE id=$1",[host.accountId]);
  }
  await sql.query("INSERT INTO account_handle_holds(handle_key,account_id,held_until) VALUES('explore',$1,now()+interval '1 day')",[host.accountId]);
  await get("public/explore/availability").expect(404);
  await sql.query("DELETE FROM account_handle_holds WHERE handle_key='explore'");
  await get("public/explore/availability").expect(204);
});


it("rechecks Explore list membership and suppresses draft or revoked entries",async()=>{
  const {get,sql,host}=await fixture();
  const created=await sql.query(
    "INSERT INTO collections(account_id,category,title,slug,visibility,publication_state,display_order) "+
    "VALUES($1,'books','Acceptance reading list','acceptance-reading-list','public','published',0) RETURNING id",
    [host.accountId]);
  const list=created.rows[0].id;
  await sql.query("UPDATE account_category_settings SET is_public=true WHERE account_id=$1 AND category='books'",[host.accountId]);
  const listed=await sql.query("UPDATE resource_access SET audience='public',published_at=now() "+
    "WHERE target_id=(SELECT id FROM content_targets WHERE collection_id=$1) RETURNING target_id",[list]);
  const listTarget=listed.rows[0].target_id;

  async function addMember(title:string,position:number,published:boolean){
    const {rows:[entity]}=await sql.query(
      "INSERT INTO entities(kind,title,origin) VALUES('book',$1,'manual') RETURNING id",[title]);
    const {rows:[recommendation]}=await sql.query(
      "INSERT INTO recommendations(account_id,category,entity_id,publication_state) VALUES($1,'books',$2,$3) RETURNING id",
      [host.accountId,entity.id,published?"published":"draft"]);
    await sql.query("INSERT INTO collection_items(collection_id,recommendation_id,account_id,category,display_order) "+
      "VALUES($1,$2,$3,'books',$4)",[list,recommendation.id,host.accountId,position]);
    const {rows:[{id:target}]}=await sql.query("SELECT id FROM content_targets WHERE entity_id=$1",[entity.id]);
    if(published){
      await sql.query("INSERT INTO recommendation_subjects(recommendation_id,entity_id,target_id) VALUES($1,$2,$3) "+
        "ON CONFLICT (recommendation_id) DO NOTHING",[recommendation.id,entity.id,target]);
      await sql.query("INSERT INTO live_endorsements(collection_id,recommendation_id,target_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
        [list,recommendation.id,target]);
      await sql.query("UPDATE resource_access SET audience='public',published_at=now() "+
        "WHERE target_id=(SELECT id FROM content_targets WHERE recommendation_id=$1)",[recommendation.id]);
    }
    return {target,recommendation:recommendation.id};
  }

  const hobbit=await addMember("The Hobbit",0,true);
  const draft=await addMember("The Hidden Book",1,false);
  await addMember("Dune",2,true);
  const listPath="public/explore/targets/"+listTarget+"?mode=lists&query=the";
  const memberPath=(target:string)=>"public/explore/targets/"+target+"?source="+listTarget+"&author="+host.accountId;
  const {body:before}=await get(listPath).expect(200);
  expect(before).toMatchObject({memberCount:2,matchingCount:1,members:[
    {title:"The Hobbit",matches:true},{title:"Dune",matches:false},
  ]});
  await get(memberPath(hobbit.target)).expect(200);
  await get(memberPath(draft.target)).expect(404);
  await sql.query("UPDATE resource_access SET audience='private',published_at=NULL,revision=revision+1 "+
    "WHERE target_id=(SELECT id FROM content_targets WHERE recommendation_id=$1)",[hobbit.recommendation]);
  await get(memberPath(hobbit.target)).expect(404);
  const {body:after}=await get(listPath).expect(200);
  expect(after).toMatchObject({memberCount:1,matchingCount:0,members:[{title:"Dune",matches:false}]});
});
