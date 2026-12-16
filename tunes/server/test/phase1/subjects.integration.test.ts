import { getVisibleSource, backfillSubjects, writeSubject } from "../../application/phase1/subjects";
import { randomUUID } from "node:crypto";
import { it, expect } from "vitest";
import { phaseDatabase } from "./database";
import { ensureInitialAccount } from "../../auth/initialAccount";
import { ExplorersRecommendationRepository } from "../../repositories/explorersRecommendationRepository";

it("keeps one exact endorsement per list across concurrent requests and preserves independent authors",async()=>{
  const db=await phaseDatabase();
  try {
    const repo=new ExplorersRecommendationRepository(db.runtime);
    const make=async()=>{
      const user=randomUUID();
      await db.owner.query("INSERT INTO auth_user(id,name,email) VALUES($1,'Owner',$2)",[user,user+'@example.invalid']);
      return (await ensureInitialAccount(db.owner,user)).accountId;
    };
    await db.owner.query("UPDATE phase1_policy_state SET mode='mirror'");
    const a=await make(), b=await make();
    const list=async(id:string,order:number)=>(await db.owner.query(
      "INSERT INTO collections(account_id,category,title,slug,display_order) VALUES($1,'books','Books',$2,$3) RETURNING id",
      [id,"books-"+order,order])).rows[0].id;
    const first=await list(a,0), second=await list(a,1), other=await list(b,0);
    const book=async()=>(await db.owner.query("INSERT INTO entities(kind,title,origin) VALUES('book','Same Title','manual') RETURNING id")).rows[0].id;
    const entityId=await book(), unrelated=await book();
    await db.owner.query("UPDATE phase1_subject_state SET mode='mirror'");
    const enable=()=>db.owner.query("UPDATE phase1_subject_state SET mode='enforce'");
    await expect(enable()).rejects.toMatchObject({code:"23514"});
    await db.owner.query("UPDATE phase1_policy_state SET mode='enforce'");
    await enable();
    const add=(id:string,collectionId:string,key:string,userRating:number)=>repo.createRecommendation(id,
      {category:"books",entityId,collectionId,expectedCollectionRevision:1,userRating,
       note:{version:1,format:"quill-html",html:"<p>Review "+userRating+"</p>"}},key);
    const key=randomUUID();
    const [one,two]=await Promise.all([add(a,first,key,4),add(a,first,randomUUID(),3)]);
    await expect(repo.replaceRecommendationEntity(a,one.id,1,unrelated,randomUUID())).rejects.toMatchObject({status:409});
    expect(two.id).toBe(one.id);
    expect(await add(a,first,key,4)).toEqual(one);
    expect((await add(a,first,randomUUID(),1)).userRating).toBe(one.userRating);
    expect((await add(a,second,randomUUID(),2)).id).not.toBe(one.id);
    const theirs=await add(b,other,randomUUID(),5);
    expect(theirs.id).not.toBe(one.id);
    const notes=await db.owner.query("SELECT id,note FROM recommendations WHERE id=ANY($1::uuid[])",[[one.id,theirs.id]]);
    expect(notes.rows.find(row=>row.id===one.id).note.html).toBe("<p>Review "+one.userRating+"</p>");
    expect(notes.rows.find(row=>row.id===theirs.id).note.html).toBe("<p>Review 5</p>");
    const counts=async()=> (await db.owner.query("SELECT count(*)::int paths,count(distinct target_id)::int targets,count(distinct account_id)::int authors FROM live_endorsements l JOIN recommendations r ON r.id=l.recommendation_id")).rows[0];
    expect(await counts()).toEqual({paths:3,targets:1,authors:2});
    await expect(db.owner.query("UPDATE recommendations SET entity_id=$1 WHERE id=$2",[unrelated,one.id])).rejects.toMatchObject({code:'23514'});
    await expect(db.owner.query("DELETE FROM recommendation_subjects WHERE recommendation_id=$1",[one.id])).rejects.toMatchObject({code:'23514'});
    await expect(db.owner.query("DELETE FROM live_endorsements WHERE recommendation_id=$1",[one.id])).rejects.toMatchObject({code:'23514'});
    await db.owner.query("UPDATE collections SET archived_at=now() WHERE id=$1",[first]);
    expect((await counts()).paths).toBe(2);
    await db.owner.query("UPDATE collections SET archived_at=NULL WHERE id=$1",[first]);
    expect((await counts()).paths).toBe(3);
    const privateList=await list(a,2);
    await db.owner.query("INSERT INTO collection_items(collection_id,recommendation_id,account_id,category,display_order) VALUES($1,$2,$3,'books',0)",[privateList,one.id,a]);
    const target=(await db.runtime.query("SELECT target_id FROM recommendation_subjects WHERE recommendation_id=$1",[one.id])).rows[0].target_id;
    const conn=await db.runtime.connect();
    try {
      await writeSubject(conn,a,one.id,entityId,target,first);
      await expect(writeSubject(conn,b,one.id,entityId,target,first)).rejects.toMatchObject({status:409});
    } finally {conn.release();}
    const read=(collectionId:string)=>getVisibleSource(db.runtime,null,target,{collectionId,recommendationId:one.id});
    expect(await getVisibleSource(db.runtime,null,target)).toBeNull();
    await db.owner.query("UPDATE creator_accounts SET handle='maya',display_name='Maya',onboarding_status='complete',public_profile=true WHERE id=$1",[a]);
    await db.owner.query("UPDATE account_category_settings SET is_public=true WHERE category='books' AND account_id=$1",[a]);
    await db.owner.query("UPDATE collections SET visibility='public',publication_state='published' WHERE id=$1",[first]);
    await db.owner.query("UPDATE recommendations SET publication_state='published' WHERE id=$1",[one.id]);
    expect(await read(first)).toMatchObject({authorId:a,entityId});
    expect(await read(privateList)).toBeNull();
    expect(await read(other)).toBeNull();
    expect(await getVisibleSource(db.runtime,null,target)).toEqual({targetId:target,entityId,authorId:null});
    await db.owner.query("DELETE FROM collection_items WHERE collection_id=$1",[first]);
    expect(await read(first)).toBeNull();
    expect(await getVisibleSource(db.runtime,null,target)).toBeNull();
    const replaced=await repo.createReplacement(a,one.id,{version:1,confirmed:true,entityId:unrelated,
      paths:[{collectionId:privateList,collectionRevision:1}],expectedRevision:1},randomUUID());
    expect(replaced.id).not.toBe(one.id);
    await expect(db.runtime.query("DELETE FROM live_endorsements WHERE recommendation_id=$1",[replaced.id])).rejects.toMatchObject({code:"42501"});
    await expect(db.runtime.query("UPDATE phase1_subject_state SET mode='off'")).rejects.toMatchObject({code:"42501"});
    const sample=await list(a,3);
    await db.owner.query("UPDATE collections SET is_sample=true WHERE id=$1",[sample]);
    const draft=await repo.createRecommendation(a,{category:"books",collectionId:sample,entityId,expectedCollectionRevision:1,isSample:true},randomUUID());
    expect(await getVisibleSource(db.runtime,null,target,{collectionId:sample,recommendationId:draft.id})).toBeNull();
    await expect(repo.createReplacement(a,draft.id,{version:1,confirmed:true,entityId:unrelated,paths:[{collectionId:sample,collectionRevision:2}],expectedRevision:1},randomUUID())).rejects.toThrow();
    expect(await read(privateList)).toBeNull();
  } finally {await db.close();}
},60000);

it("quarantines both sides of legacy collisions and checks coverage before cutover",async()=>{
  const db=await phaseDatabase();
  try {
    const q=(sql:string,args:unknown[]=[])=>db.owner.query(sql,args);
    await q("UPDATE phase1_policy_state SET mode='mirror'");
    const id=(await q("INSERT INTO creator_accounts DEFAULT VALUES RETURNING id")).rows[0].id;
    const list=(await q("INSERT INTO collections(account_id,category,title,slug,display_order) VALUES($1,'books','Books','books',0) RETURNING id",[id])).rows[0].id;
    const book=(await q("INSERT INTO entities(kind,title,origin) VALUES('book','Title','manual') RETURNING id")).rows[0].id;
    const items:string[]=[];
    for(let i=0;i<3;i++){
      const rec=(await q("INSERT INTO recommendations(account_id,category,entity_id) VALUES($1,'books',$2) RETURNING id",[id,book])).rows[0].id;
      items.push(rec);
      if(i<2)await q("INSERT INTO collection_items(collection_id,recommendation_id,account_id,category,display_order) VALUES($1,$2,$3,'books',$4)",[list,rec,id,i]);
    }
    await q("UPDATE phase1_policy_state SET mode='enforce'");
    await q("UPDATE phase1_subject_state SET mode='mirror'");
    const enable=()=>q("UPDATE phase1_subject_state SET mode='enforce'");
    await expect(enable()).rejects.toMatchObject({code:'23514'});
    const page=await backfillSubjects(db.owner,null,2);
    expect(page.quarantined).toBe(2);
    expect(await backfillSubjects(db.owner,page.next,2)).toEqual({quarantined:1,next:null});
    expect((await q("SELECT * FROM live_endorsements")).rowCount).toBe(0);
    await expect(enable()).rejects.toMatchObject({code:'23514'});
    await q("DELETE FROM collection_items WHERE recommendation_id=$1",[items[1]]);
    await q("DELETE FROM recommendations WHERE id=ANY($1::uuid[])",[items.slice(1)]);
    // Games deliberately retain an editable owner record after final detach.
    const game=(await q("INSERT INTO entities(kind,title,origin) VALUES('game','Unfiled','manual') RETURNING id")).rows[0].id;
    const rid=(await q("INSERT INTO recommendations(account_id,category,entity_id) VALUES($1,'games',$2) RETURNING id",[id,game])).rows[0].id;
    expect(await backfillSubjects(db.owner,null)).toEqual({quarantined:0,next:null});
    expect(await backfillSubjects(db.owner,null)).toEqual({quarantined:0,next:null});
    await enable();
    expect((await q("SELECT * FROM live_endorsements")).rowCount).toBe(1);
    const target=(await q("SELECT target_id FROM recommendation_subjects WHERE recommendation_id=$1",[rid])).rows[0].target_id;
    expect(await getVisibleSource(db.owner,null,target)).toBeNull();
  } finally {await db.close();}
},60000);
