import {recommendationEditor} from "../routes/phase1Recommend";
import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { createExplorersAuth, resolveExplorersAuthConfig } from "../auth/betterAuth";
import { ensureInitialAccount } from "../auth/initialAccount";
import { recommendExperience } from "../application/phase1/recommendExperience";
import { phaseDatabase } from "./phase1/database";

it("creates one private endorsement atomically, without hosting or joining", async () => {
  const db = await phaseDatabase();
  try {
    const {owner,runtime} = db;
    const auth = createExplorersAuth(runtime, resolveExplorersAuthConfig({
      EXPLORERS_PUBLIC_ORIGIN:"http://127.0.0.1:51474", EXPLORERS_AUTH_SECRET:"test-only-secret-".repeat(3),
      GOOGLE_CLIENT_ID:"fixture", GOOGLE_CLIENT_SECRET:"fixture",
    }));
    await owner.query("UPDATE phase1_policy_state SET mode='mirror'");
    const userId = randomUUID();
    await owner.query("INSERT INTO auth_user(id,name,email) VALUES ($1,'Viewer',$2)",[userId,userId+"@example.invalid"]);
    await owner.query("INSERT INTO auth_account(id,account_id,provider_id,user_id,updated_at) VALUES ($1,$2,'google',$2,now())",[randomUUID(),userId]);
    const {accountId} = await ensureInitialAccount(owner,userId);
    const session = await (await auth.$context).internalAdapter.createSession(userId,false);
    const actor = {userId,sessionId:session.id,sessionVersion:1};
    await owner.query("UPDATE phase1_policy_state SET mode='enforce'");
    await owner.query("UPDATE phase1_subject_state SET mode='mirror'");
    await owner.query("UPDATE phase1_subject_state SET mode='enforce'");
    const submit = (input:unknown) => recommendExperience(actor,input,runtime);
    const draft = {requestId:randomUUID(),list:{title:"Weekend"},note:"<quiet>",selfGuided:true,
      sourceUrl:"https://example.org/post",provider:{kind:"manual",value:"Studio"},
      subject:{title:"Walk",family:"outdoor",plan:{durationQty:1,durationUnit:"hour",steps:["Start","Stop"],packing:["Hat"]}}};
    const counts = async () => (await owner.query(`SELECT
      (SELECT count(*)::int FROM live_endorsements) endorsements,
      (SELECT count(*)::int FROM experience_entity_details) subjects,
      (SELECT count(*)::int FROM collections WHERE category='experiences') lists,
      (SELECT count(*)::int FROM command_receipts) receipts,
      count(*) FILTER(WHERE event_type ~ 'host|offering|run')::int AS "hostingEvents",
      count(*) FILTER(WHERE event_type ~ 'attend|participat|registration')::int AS "attendanceEvents"
      FROM change_events`)).rows[0];
    for (const extra of [{schedule:[]},{price:1},{registration:true},{sourceUrl:"javascript:alert(1)"},
      {subject:{...draft.subject,plan:{price:1}}}]) {
      await expect(submit({...draft,...extra})).rejects.toMatchObject({code:"INVALID_INPUT"});
    }
    const snapshot = async () => (await owner.query(`SELECT
      (SELECT count(*) FROM entities) entities,(SELECT count(*) FROM connected_items) edges,
      (SELECT count(*) FROM place_menu_items) dishes,(SELECT count(*) FROM live_endorsements) endorsements,
      (SELECT count(*) FROM command_receipts) receipts,(SELECT count(*) FROM collections) lists`)).rows[0];
    const before = await snapshot();
    // The first link creates a real entity and edge before the second target fails.
    await expect(submit({...draft,connections:{links:[
      {create:{kind:"book",title:"Rollback reference"}},{targetId:randomUUID()}
    ]}})).rejects.toMatchObject({code:"NOT_FOUND"});
    expect(await snapshot()).toEqual(before);
    const {rows:[placeList]} = await owner.query(`INSERT INTO collections(account_id,category,title,slug,display_order)
      VALUES ($1,'places','Weekend','weekend',0) RETURNING id`,[accountId]);
    await expect(submit({...draft,list:{listId:placeList.id,expectedRevision:1}})).rejects.toMatchObject({code:"NOT_FOUND"});
    const {rows:[provider]} = await owner.query("INSERT INTO creator_accounts DEFAULT VALUES RETURNING id");
    await owner.query("DELETE FROM creator_accounts WHERE id=$1",[provider.id]);
    await expect(submit({...draft,provider:{profileId:provider.id}})).rejects.toMatchObject({code:"CONFLICT"});
    const {rows:[asset]} = await owner.query(`INSERT INTO media_assets
      (account_id,purpose,status,mime_type,byte_size,content_sha256,ready_at,created_at)
      VALUES ($1,'recommendation','ready','image/png',512,$2,now(),now()-interval '25 hours') RETURNING id`,[accountId,Buffer.alloc(32)]);
    await owner.query(`INSERT INTO media_objects(media_id,variant,storage_environment,object_key,mime_type,byte_size,content_sha256)
      SELECT id,'original','local','local/'||account_id||'/'||id,mime_type,byte_size,content_sha256 FROM media_assets WHERE id=$1`,[asset.id]);
    const command = {...draft,mediaIds:[asset.id]};
    await expect(submit(command)).rejects.toMatchObject({code:"CONFLICT"});
    expect(await counts()).toMatchObject({endorsements:0,subjects:0,lists:0,receipts:0});
    await owner.query("UPDATE media_assets SET created_at=now() WHERE id=$1",[asset.id]);
    const [first,replay] = await Promise.all([submit(command),submit(command)]);
    expect(replay).toEqual(first);
    expect(await counts()).toEqual({endorsements:1,subjects:1,lists:1,receipts:1,hostingEvents:0,attendanceEvents:0});
    expect((await owner.query(`SELECT r.note->>'html' note, c.visibility, x.self_guided,x.suggestion_value,m.media_id,
      public.phase1_public('recommendation',r.id) visible,
      (SELECT array_agg(title ORDER BY position) FROM experience_steps WHERE parent_id=$2) steps
      FROM recommendations r JOIN experience_recommendation_context x ON x.recommendation_id=r.id
      JOIN recommendation_media m ON m.recommendation_id=r.id JOIN collections c ON c.id=$3 WHERE r.id=$1`,
    [first.recommendationId,first.targetId,first.listId])).rows).toEqual([{note:"<p>&lt;quiet&gt;</p>",visibility:"private",
      self_guided:true,suggestion_value:"Studio",media_id:asset.id,visible:false,steps:["Start","Stop"]}]);
    await expect(submit({...command,note:"changed"})).rejects.toMatchObject({code:"REQUEST_MISMATCH"});

    const {rows:[entity]} = await owner.query("INSERT INTO entities(kind,title,origin) VALUES('experience','Walk','manual') RETURNING id");
    const {rows:[shared]} = await owner.query(`INSERT INTO experience_entity_details(entity_id,family,form,source_ref,approved_at)
      VALUES ($1,'outdoor','shared','review',now()) RETURNING target_id`,[entity.id]);
    const providerUser = randomUUID();
    await owner.query("INSERT INTO auth_user(id,name,email) VALUES ($1,'Host',$2)",[providerUser,providerUser+"@example.invalid"]);
    const profileId = (await ensureInitialAccount(owner,providerUser)).accountId;
    await owner.query("UPDATE creator_accounts SET handle='studio',display_name='Studio',onboarding_status='complete',public_profile=true WHERE id=$1",[profileId]);
    const selected = {requestId:randomUUID(),provider:{profileId},subject:{targetId:shared.target_id,expectedRevision:1},
      list:{listId:first.listId,expectedRevision:first.revision}};
    await expect(submit({...selected,list:{...selected.list,expectedRevision:first.revision+1}})).rejects.toMatchObject({code:"CONFLICT"});
    await expect(submit({...selected,subject:{...selected.subject,expectedRevision:2}})).rejects.toMatchObject({code:"CONFLICT"});
    const second = await submit(selected);
    expect(second.targetId).toBe(shared.target_id);
    expect((await owner.query("SELECT provider_id,status FROM experience_assignments WHERE entity_id=$1",[entity.id])).rows)
      .toEqual([{provider_id:profileId,status:"proposed"}]);
    await expect(submit({...selected,requestId:randomUUID(),list:{...selected.list,expectedRevision:second.revision}}))
      .rejects.toMatchObject({code:"CONFLICT"});
    expect((await owner.query("SELECT revision::int FROM experience_entity_details WHERE entity_id=$1",[entity.id])).rows).toEqual([{revision:1}]);
    expect(await counts()).toMatchObject({endorsements:2,subjects:2,lists:1,receipts:2});
    await owner.query("UPDATE experience_entity_details SET approved_at=NULL,reviewed_title='Hidden' WHERE entity_id=$1",[entity.id]);
    expect((await recommendationEditor(runtime,accountId)).items.map((item:{title:string})=>item.title).sort()).toEqual(["Unavailable experience","Walk"]);
    await owner.query("UPDATE collections SET archived_at=now() WHERE id=$1",[first.listId]);
    await expect(submit(command)).rejects.toMatchObject({code:"NOT_FOUND"});
    await owner.query("UPDATE creator_accounts SET status='suspended',suspended_at=now() WHERE id=$1",[accountId]);
    await expect(submit({...draft,requestId:randomUUID()})).rejects.toMatchObject({code:"FORBIDDEN"});
  } finally { await db.close(); }
},60000);
