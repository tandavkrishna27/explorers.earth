import {createHmac,randomUUID} from "node:crypto";
import request from "supertest";
import {expect,it} from "vitest";
import {emptyGuideDetails} from "../../application/guides";
import {createCanonicalApp} from "../../auth/canonicalApp";
import {resolveExplorersAuthConfig} from "../../auth/betterAuth";
import {createOwnerFixture} from "../explorers/ownerFixture";
import {phaseDatabase} from "./database";

const config=resolveExplorersAuthConfig({
  EXPLORERS_PUBLIC_ORIGIN:"http://127.0.0.1:51474",EXPLORERS_AUTH_SECRET:"guide-save-fixture-".repeat(4),
  GOOGLE_CLIENT_ID:"fixture",GOOGLE_CLIENT_SECRET:"fixture",
});
const base="/api/explorers/v1/";
const scoped={kind:"collection",scope:"public-guide"};

it("binds a public Guide bookmark to its verified session and reauthorizes exact public access at write and replay",async()=>{
  const db=await phaseDatabase();
  try{
    await db.owner.query("UPDATE phase1_policy_state SET mode='enforce'");
    await db.owner.query("UPDATE phase1_subject_state SET mode='mirror'");
    await db.owner.query("UPDATE phase1_subject_state SET mode='enforce'");
    const server=createCanonicalApp(db.runtime,config,{accessRehearsal:true,guidePlanWriter:true,saved:true});
    const owner=await createOwnerFixture(db.owner,server,config.secret,"guide-save-owner");
    await db.owner.query("UPDATE creator_accounts SET handle='guide-host',display_name='Guide Host',"+
      "onboarding_status='complete',public_profile=true WHERE id=$1",[owner.accountId]);
    await db.owner.query("UPDATE account_category_settings SET is_public=true WHERE account_id=$1 AND category IN('books','guides')",
      [owner.accountId]);
    await db.owner.query("UPDATE resource_access SET audience='public',published_at=now(),revision=revision+1 WHERE target_id IN "+
      "(SELECT id FROM content_targets WHERE profile_id=$1)",[owner.accountId]);

    const api=request(server.app);
    const read=(path:string,cookie?:string)=>{
      const call=api.get(base+path);
      return cookie?call.set("Cookie",cookie):call;
    };
    const command=(method:"post"|"put"|"patch",path:string,cookie:string,key=randomUUID())=>api[method](base+path)
      .set("Cookie",cookie).set("Origin",config.baseURL).set("Idempotency-Key",key);
    const createViewer=async()=>{
      const id=randomUUID();
      await db.owner.query("INSERT INTO auth_user(id,name,email,email_verified) VALUES($1,'Guest',$2,true)",[id,id+"@example.invalid"]);
      await db.owner.query("INSERT INTO auth_account(id,account_id,provider_id,user_id,updated_at) VALUES($1,$2,'google',$2,now())",[randomUUID(),id]);
      return id;
    };
    const context=await server.auth.$context;
    const sessionFor=async(id:string)=>{
      const session=await context.internalAdapter.createSession(id,false);
      const signature=createHmac("sha256",config.secret).update(session.token).digest("base64");
      const cookie=context.authCookies.sessionToken.name+"="+session.token+"."+signature;
      const response=await read("viewer",cookie).expect(200);
      const intent=response.headers["x-viewer-intent"] as string;
      expect(intent).toMatch(/^[a-zA-Z0-9_-]{43}$/);
      return {cookie,intent};
    };
    const firstLogin=await createViewer();
    const first=await sessionFor(firstLogin), sameLoginOtherSession=await sessionFor(firstLogin);
    const second=await sessionFor(await createViewer());
    const ownerIntent=(await read("viewer",owner.cookie).expect(200)).headers["x-viewer-intent"] as string;
    const {body:{collectionId:guideId}}=await command("post","guides",owner.cookie).send({
      title:"Coastal Guide",description:null,details:{...emptyGuideDetails,guideType:"collection"},sections:[],
    }).expect(200);
    const {rows:[guide]}=await db.owner.query("SELECT c.slug,t.id AS target,p.revision::int FROM collections c "+
      "JOIN content_targets t ON t.collection_id=c.id JOIN resource_access p ON p.target_id=t.id WHERE c.id=$1",[guideId]);
    const access=async(audience:string)=>{
      const {rows:[current]}=await db.owner.query("SELECT revision::int FROM resource_access WHERE target_id=$1",[guide.target]);
      return command("patch","targets/"+guide.target+"/access",owner.cookie).send({expectedRevision:current.revision,audience}).expect(200);
    };
    await access("public");
    const publicPath="profiles/guide-host/recommendations/guides/"+guide.slug;
    await read(publicPath).expect(200);

    function save(id:string,cookie:string,intent?:string,key?:string,input:object=scoped){
      const call=command("put","viewer/saved/"+id,cookie,key);
      if(intent)call.set("X-Viewer-Intent",intent);
      return call.send(input);
    }
    await save(guideId,first.cookie).expect(403);
    await save(guideId,second.cookie,first.intent).expect(403);
    await save(guideId,sameLoginOtherSession.cookie,first.intent).expect(403);
    expect((await db.owner.query("SELECT FROM saved WHERE target_id=$1",[guide.target])).rowCount).toBe(0);

    const {rows:[books]}=await db.owner.query("INSERT INTO collections(account_id,category,title,slug,display_order,visibility,publication_state) "+
      "VALUES($1,'books','Books','books',0,'public','published') RETURNING id",[owner.accountId]);
    await save(books.id,first.cookie,first.intent).expect(404);
    await save(books.id,first.cookie,undefined,undefined,{kind:"collection"}).expect(200);

    const key=randomUUID();
    const {body:receipt}=await save(guideId,first.cookie,first.intent,key).expect(200);
    expect((await save(guideId,first.cookie,first.intent,key).expect(200)).body).toEqual(receipt);
    expect((await read("viewer/saved",first.cookie).expect(200)).body.items).toContainEqual(expect.objectContaining({
      savedId:receipt.savedId,collectionId:guideId,url:"/guide-host/guides/"+guide.slug,
    }));
    const narrowing=await db.owner.connect();
    try{
      await narrowing.query("BEGIN");
      await narrowing.query("SELECT id FROM creator_accounts WHERE id=$1 FOR UPDATE",[owner.accountId]);
      const pending=save(guideId,second.cookie,second.intent).then(response=>response.status);
      await expect.poll(async()=>(await narrowing.query("SELECT count(*)::int AS blocked FROM pg_stat_activity "+
        "WHERE pg_backend_pid()=ANY(pg_blocking_pids(pid))")).rows[0].blocked,{timeout:1600,interval:25}).toBeGreaterThan(0);
      await narrowing.query("UPDATE account_category_settings SET is_public=false WHERE account_id=$1 AND category='guides'",[owner.accountId]);
      await narrowing.query("COMMIT");
      expect(await pending).toBe(404);
    }finally{await narrowing.query("ROLLBACK");narrowing.release();}
    await db.owner.query("UPDATE account_category_settings SET is_public=true WHERE account_id=$1 AND category='guides'",[owner.accountId]);
    await access("link");
    await read(publicPath).expect(404);
    await save(guideId,first.cookie,first.intent,key).expect(404);
    await save(guideId,owner.cookie,ownerIntent).expect(404);
    expect((await db.owner.query("SELECT user_id FROM saved WHERE target_id=$1",[guide.target])).rows).toEqual([{user_id:firstLogin}]);
    await save(guideId,owner.cookie,undefined,undefined,{kind:"collection"}).expect(200);
  }finally{await db.close();}
},60000);
