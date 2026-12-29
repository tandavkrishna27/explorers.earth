import type { TrustedClaim } from '../server/application/phase1/claimProof';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { sharingKeys } from '../server/application/phase1/invitations';
import { createCanonicalApp } from '../server/auth/canonicalApp';
import { resolveExplorersAuthConfig } from '../server/auth/betterAuth';
import { ensureInitialAccount } from '../server/auth/initialAccount';
import { LocalObjectStorage } from '../server/services/objectStorage';
import { cleanup, responseTracker, type Disposal } from './phase1-process';
import { title, tripSignInCase, type Entry } from './phase1-browser-guards';
import { assertProviderCode } from './lifecycle-browser-guards';

type App = ReturnType<typeof createCanonicalApp>;
type Auth = ReturnType<typeof resolveExplorersAuthConfig>;
type Inputs = {
  runId:string; origin:string; apiPort:number; controlPort:number; secret:string; directory:string;
  admin:pg.Pool; template:string; migratorUrl:URL; runtimeUrl:URL; expected:Entry[];
};

async function listen(server:Server, port:number) {
  await new Promise<void>((done,reject)=>{
    server.once('error',reject);
    server.listen(port,'127.0.0.1',done);
  });
  return () => new Promise<void>((done,reject)=>server.close(error=>error?reject(error):done()));
}

// Use the same Better Auth adapter as profile-browser-fixture. Complete onboarding through
// the product route so each newly created account has a real handle, revision and settings.
async function onboard(db:pg.Pool, composed:App, config:Auth, api:string, origin:string, displayName:string) {
  const userId='phase1-'+randomUUID();
  const handle='p'+randomBytes(6).toString('hex');
  await db.query('INSERT INTO auth_user(id,name,email) VALUES ($1,$2,$3)',[userId,handle,userId+'@example.invalid']);
  await db.query("INSERT INTO auth_account(id,account_id,provider_id,user_id,updated_at) VALUES ($1,$2,'google',$3,now())",
    [randomUUID(),'google-'+userId,userId]);
  const context=await composed.auth.$context;
  const session=await context.internalAdapter.createSession(userId,false);
  const signature=createHmac('sha256',config.secret).update(session.token).digest('base64');
  const cookie=context.authCookies.sessionToken.name+'='+session.token+'.'+signature;
  const {accountId}=await ensureInitialAccount(db,userId);
  const headers={ Cookie:cookie,Origin:origin,'Content-Type':'application/json' };
  const account=await db.query('SELECT revision FROM creator_accounts WHERE id=$1',[accountId]);
  async function update(data:unknown) {
    const r=await fetch(api+'/account',{method:'PATCH',headers:{...headers,'X-Expected-Profile':accountId},body:JSON.stringify(data),redirect:'error'});
    if (r.status!==200) throw Error('Onboarding rejected ('+r.status+')');
    await r.body?.cancel();
  }
  await update({expectedRevision:Number(account.rows[0].revision),handle,displayName,accountType:'Personal',onboardingStatus:'complete',publicProfile:true});
  const me=await (await fetch(api+'/me',{headers,redirect:'error'})).json();
  await update({expectedRevision:me.account.revision,categories:me.account.categories.map((row:object)=>({...row,isPublic:true}))});
  return {userId,handle,accountId,cookie};
}

// This app and provider instance exist for one variant. As in the lifecycle
// fixture, only the remote code exchange and profile lookup are simulated.
// Better Auth creates the new login, verifies state and issues the session.
async function freshGoogleLogin(db:pg.Pool, composed:App, reauthenticate=false) {
  const google=(await composed.auth.$context).socialProviders.find(provider=>provider.id==='google');
  if (!google) throw Error('Fixture Google provider missing');
  const code=randomBytes(24).toString('hex');
  const subject='phase1-google-'+randomUUID();
  const email=subject+'@example.invalid';
  const secondCode=reauthenticate?randomBytes(24).toString('hex'):undefined;
  let consumed=0;
  google.validateAuthorizationCode=async input=>{
    assertProviderCode(input.code,consumed===0 ? code : consumed===1 ? secondCode : undefined);
    consumed++;
    return {accessToken:'fixture-only',tokenType:'Bearer'};
  };
  google.getUserInfo=async ()=>{
    if (!consumed) throw Error('Missing fixture code exchange');
    return {user:{name:'Visitor',email,emailVerified:true},
      data:{sub:subject,email,email_verified:true,name:'Visitor'}};
  };
  const read=async ()=>(await db.query(`
    WITH visitor AS (SELECT user_id FROM auth_account WHERE provider_id='google' AND account_id=$1)
    SELECT (SELECT user_id FROM visitor) AS "loginId",
      (SELECT count(*)::int FROM auth_session JOIN visitor USING(user_id)) AS sessions,
      (SELECT count(*)::int FROM creator_accounts) AS publishers,
      (SELECT count(*)::int FROM account_memberships JOIN visitor USING(user_id)) AS memberships,
      (SELECT count(*)::int FROM sample_seeding_receipts WHERE account_id IN
        (SELECT account_id FROM account_memberships JOIN visitor USING(user_id))) AS samples,
      (SELECT json_build_object('id',a.id,'handle',a.handle,'accountType',a.account_type,'publicProfile',a.public_profile)
        FROM visitor JOIN initial_account_bindings b USING(user_id)
        JOIN creator_accounts a ON a.id=b.account_id) AS publisher`,[subject])).rows[0];
  return {code,read,subject,secondCode};
}

async function snapshot(db:pg.Pool, accountId:string, id:string) {
  const notes=await db.query(`SELECT r.note->>'html' AS "savedHtml",r.revision::text,
    (SELECT term_id FROM recommendation_taxonomy t WHERE t.recommendation_id=r.id ORDER BY term_id LIMIT 1) AS "curatedTermId"
    FROM recommendations r WHERE r.account_id=$1 AND NOT r.is_sample AND archived_at IS NULL`,[accountId]);
  if (['UAT-008','UAT-017'].includes(id) && notes.rowCount!==1) throw Error('Expected one owner recommendation');
  const sections=await db.query(`SELECT id,collection_id,title,blocks,display_order FROM guide_sections WHERE account_id=$1
    AND archived_at IS NULL ORDER BY collection_id,display_order`,[accountId]);
  return {...notes.rows[0],sections:sections.rows};
}

// A completely new database cloned from the immutable migrated template for every
// test prevents leakage through jobs, catalog entities, accounts and authentication.
export async function startObserver(input:Inputs, dispose:(label:string,action:()=>unknown)=>void) {
  const {admin,template,origin,apiPort,controlPort,secret,expected}=input;
  const control='http://127.0.0.1:'+controlPort;
  const api='http://127.0.0.1:'+apiPort+'/api/explorers/v1';
  const actions:Disposal[]=[];
  let active:Entry|undefined;
  let composed:App|undefined;
  let responses=responseTracker();
  let read: (()=>Promise<unknown>)|undefined;
  let expire:(()=>Promise<void>)|undefined;
  let busy=false;
  const completed=new Set<Entry>();
  const release=async ()=>{
    composed=undefined;
    read=undefined;
    expire=undefined;
    try { await responses.drain(); }
    finally { await cleanup(actions.splice(0)); }
    active=undefined;
    const failed=responses.failed();
    responses=responseTracker();
    if (failed) throw Error('Unexpected API server error');
  };
  dispose('variant',release);
  dispose('API',await listen(createServer((req,res)=>{
    if (!composed) {res.writeHead(503).end();return;}
    responses.observe(res);
    composed.app(req,res);
  }),apiPort));

  async function prepare(entry:Entry) {
    if (active || completed.has(entry)) throw Error('Reused variant');
    active=entry;
    const database='phase1_'+randomBytes(16).toString('hex');
    await admin.query('CREATE DATABASE '+database+' TEMPLATE '+template);
    actions.unshift(['variant database',()=>admin.query('DROP DATABASE '+database)]);
    await admin.query('REVOKE ALL ON DATABASE '+database+' FROM PUBLIC');
    await admin.query('GRANT CONNECT ON DATABASE '+database+' TO phase1_runtime');
    const pool=(url:URL) => {
      const owned=new URL(url);
      owned.pathname=database;
      const db=new pg.Pool({connectionString:owned.href,max:5});
      actions.unshift(['pool',()=>db.end()]);
      return db;
    };
    const db=pool(input.migratorUrl);
    const runtime=pool(input.runtimeUrl);
    const media=mkdtempSync(join(input.directory,'media-'));
    actions.unshift(['media',()=>rmSync(media,{recursive:true})]);
    const config=resolveExplorersAuthConfig({EXPLORERS_PUBLIC_ORIGIN:origin,EXPLORERS_AUTH_SECRET:randomBytes(32).toString('hex'),
      GOOGLE_CLIENT_ID:'phase1-fixture',GOOGLE_CLIENT_SECRET:'phase1-fixture-secret'});
    // Enable policy enforcement only in the disposable privacy clones, before the
    // first publisher exists. The runtime login cannot change this switch.
    const sharing=['G02','A04','A05','A06','T02','T08','T09','UAT-006'].includes(entry.id) ? sharingKeys(randomBytes(32)) : undefined;
    const proofs=new Map<string,TrustedClaim>();
    const claims=['A07','A08','A09'].includes(entry.id)
      ? {issuer:'fixture',resolve:async(ref:string)=>proofs.get(ref)??null} : undefined;
    const hosting=['E03','E04','E05','E06','E07','T06','T09','X08','X16','X17','X21','X22','X23'].includes(entry.id);
    const experienceRecommend=hosting||['E01','E02','R07'].includes(entry.id);
    const experienceCatalog=hosting||['E01','E02','E03','E06','R07','T01'].includes(entry.id);
    const explore=["X01","X02","X03","X04","X05","X06","X07","X08","X09","X11","X12","X14","X16","X17","X18","X19","X20","X21","X22","X23","X25","X26","X27","D01","D03","D05"].includes(entry.id);
    const saved=["R06","R07","R08","G03","G07","X01","X18","X22","T05"].includes(entry.id);
    const subjects=explore||saved||experienceCatalog||['R01','R02','R03','R04','R05'].includes(entry.id);
    const tripSignIn=tripSignInCase(entry);
    const guideSaveReturn=entry.id==='T05'&&entry.variant==='return to the same public Guide before saving';
    const accessRehearsal=tripSignIn||subjects||['T01','T03','T04','T06','T07','T08','X01'].includes(entry.id)||entry.id==='A03'||entry.id==='G05'||!!sharing||!!claims;
    if (accessRehearsal) await db.query("UPDATE public.phase1_policy_state SET mode='enforce'");
    if(subjects){
      await db.query("UPDATE public.phase1_subject_state SET mode='mirror'");
      await db.query("UPDATE public.phase1_subject_state SET mode='enforce'");
    }
    composed=createCanonicalApp(runtime,config,{mediaStorage:new LocalObjectStorage(media),accessRehearsal,sharing,claims,experienceCatalog,experienceRecommend,hosting,participation:tripSignIn||["E07","T06","T07","T08","T09","X08","X16","X17","X21","X22","X23"].includes(entry.id),guideStandaloneExpenses:["T04","T06"].includes(entry.id),guidePlanWriter:["T01","T02","T03","T04","T05","T06","T07","T08","T09"].includes(entry.id),trips:tripSignIn||["T05","T06","T07","T08","T09"].includes(entry.id),explore,logisticsKeys:hosting?{version:1,keys:new Map([[1,randomBytes(32)]])}:undefined,saved,connections:["R04","R05","R07"].includes(entry.id)});
    if(experienceCatalog){
      // Synthetic records exist only in this isolated browser database.
      for(const [title,form] of [['Hampta Pass','shared'],['Hampta course','original']]){
        const {rows:[{id}]}=await db.query("INSERT INTO entities(kind,title,origin) VALUES('experience',$1,'manual') RETURNING id",[title]);
        await db.query(`INSERT INTO experience_entity_details(entity_id,family,form,reusable,approved_at,source_ref,artwork_key,artwork_version,rights_ref,summary,duration_qty,duration_unit)
          VALUES($1,'outdoor',$2,$2='shared',now(),'browser-test','hampta-pass',1,'fixture','Reviewed route',5,'day')`,[id,form]);
        if(form==='shared') await db.query(`INSERT INTO experience_terms(entity_id,locale,role,normalized,label,source_ref)
          VALUES($1,'en','alias','hamta','Hamta','browser-test')`,[id]);
      }
    }
    const owner=await onboard(db,composed,config,api,origin,'Phase One');
    const other=await onboard(db,composed,config,api,origin,'Phase Two');
    if(entry.id==="T05"){
      await db.query("UPDATE account_category_settings SET is_public=true WHERE category='guides' AND account_id IN ($1,$2)",
        [owner.accountId,other.accountId]);
    }
    if(explore){
      const {rows:[entity]}=await db.query(
        "INSERT INTO entities(kind,title,origin) VALUES('book','Explore reading fixture','manual') RETURNING id");
      const authors=[owner,other];
      if(["X11","X18","X19"].includes(entry.id))for(const name of ["Nina Explorer","Jo Explorer","Kim Explorer","Sasha Explorer"]){
        authors.push(await onboard(db,composed,config,api,origin,name));
      }
      const names=["Maya Explorer","Alex Explorer","Nina Explorer","Jo Explorer","Kim Explorer","Sasha Explorer"];
      for(const [index,author] of authors.entries()){
        await db.query("UPDATE creator_accounts SET display_name=$2,onboarding_status='complete',public_profile=true WHERE id=$1",
          [author.accountId,names[index]]);
        await db.query("UPDATE account_category_settings SET is_public=true WHERE account_id=$1 AND category='books'",[author.accountId]);
        const {rows:[collection]}=await db.query(
          "INSERT INTO collections(account_id,category,title,slug,visibility,publication_state,display_order) "+
          "VALUES($1,'books','Explore reading list','explore-reading-list','public','published',0) RETURNING id",
          [author.accountId]);
        const {rows:[recommendation]}=await db.query(
          "INSERT INTO recommendations(account_id,category,entity_id,publication_state,note) VALUES($1,'books',$2,'published',$3) RETURNING id",
          [author.accountId,entity.id,{version:1,format:'quill-html',html:'<p>'+names[index].split(' ')[0]+'’s reading note</p>'}]);
        await db.query("INSERT INTO collection_items(collection_id,recommendation_id,account_id,category,display_order) "+
          "VALUES($1,$2,$3,'books',0)",[collection.id,recommendation.id,author.accountId]);
        const {rows:[target]}=await db.query("SELECT id FROM content_targets WHERE entity_id=$1",[entity.id]);
        await db.query("INSERT INTO recommendation_subjects(recommendation_id,entity_id,target_id) VALUES($1,$2,$3) "+
          "ON CONFLICT (recommendation_id) DO NOTHING",[recommendation.id,entity.id,target.id]);
        await db.query("INSERT INTO live_endorsements(collection_id,recommendation_id,target_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
          [collection.id,recommendation.id,target.id]);
        await db.query("UPDATE resource_access SET audience='public',published_at=now() "+
          "WHERE target_id IN (SELECT id FROM content_targets WHERE profile_id=$1 OR collection_id=$2 OR recommendation_id=$3)",
          [author.accountId,collection.id,recommendation.id]);
        if(entry.id==="X18"&&index===1){
          const {rows:[secondList]}=await db.query(
            "INSERT INTO collections(account_id,category,title,slug,visibility,publication_state,display_order) "+
            "VALUES($1,'books','Alex’s second list','alex-second-list','public','published',1) RETURNING id",[author.accountId]);
          await db.query("INSERT INTO collection_items(collection_id,recommendation_id,account_id,category,display_order) "+
            "VALUES($1,$2,$3,'books',0)",[secondList.id,recommendation.id,author.accountId]);
          await db.query("UPDATE resource_access SET audience='public',published_at=now() "+
            "WHERE target_id=(SELECT id FROM content_targets WHERE collection_id=$1)",[secondList.id]);
        }
      }
    }
    if(["X12","X14"].includes(entry.id)){
      const {rows:[list]}=await db.query(
        "INSERT INTO collections(account_id,category,title,slug,visibility,publication_state,display_order) "+
        "VALUES($1,'books','Weekend reads','weekend-reads','public','published',1) RETURNING id",[owner.accountId]);
      await db.query("UPDATE resource_access SET audience='public',published_at=now() "+
        "WHERE target_id=(SELECT id FROM content_targets WHERE collection_id=$1)",[list.id]);
      const paged=entry.id==="X14";
      const titles=paged
        ?["Coastal field notes",...Array.from({length:30},(_,index)=>"Trail reading "+String(index+1).padStart(2,"0"))]
        :["The Hobbit","The Secret Book","Dune","The Fellowship of the Ring"];
      for(const [index,title] of titles.entries()){
        const {rows:[entity]}=await db.query(
          "INSERT INTO entities(kind,title,origin) VALUES('book',$1,'manual') RETURNING id",[title]);
        const {rows:[recommendation]}=await db.query(
          "INSERT INTO recommendations(account_id,category,entity_id,publication_state) VALUES($1,'books',$2,$3) RETURNING id",
          [owner.accountId,entity.id,!paged&&index===1?"draft":"published"]);
        await db.query("INSERT INTO collection_items(collection_id,recommendation_id,account_id,category,display_order) "+
          "VALUES($1,$2,$3,'books',$4)",[list.id,recommendation.id,owner.accountId,index]);
        if(!paged&&index===1) continue;
        const {rows:[target]}=await db.query("SELECT id FROM content_targets WHERE entity_id=$1",[entity.id]);
        await db.query("INSERT INTO recommendation_subjects(recommendation_id,entity_id,target_id) VALUES($1,$2,$3) "+
          "ON CONFLICT (recommendation_id) DO NOTHING",[recommendation.id,entity.id,target.id]);
        await db.query("INSERT INTO live_endorsements(collection_id,recommendation_id,target_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
          [list.id,recommendation.id,target.id]);
        await db.query("UPDATE resource_access SET audience='public',published_at=now() "+
          "WHERE target_id=(SELECT id FROM content_targets WHERE recommendation_id=$1)",[recommendation.id]);
      }
    }
    if(["X03","X04","X05","X06","X07","X08","X09","X25"].includes(entry.id)){
      await db.query("UPDATE account_category_settings SET is_public=true WHERE account_id=$1 AND category='places'",[owner.accountId]);
      const {rows:[collection]}=await db.query(
        "INSERT INTO collections(account_id,category,title,slug,visibility,publication_state,display_order) "+
        "VALUES($1,'places','Explorer Places','explorer-places','public','published',0) RETURNING id",[owner.accountId]);
      const places:Array<[string,number,number,string]>=entry.id==="X04"?[
        ["Delhi North",28.72,77.19,"Delhi"],["Delhi Central",28.62,77.21,"Delhi"],["Delhi East",28.65,77.25,"Delhi"],
        ["Mumbai Market",19.07,72.87,"Mumbai"],["Explorer Café",0,115,"Bali"],
      ]:entry.id==="X06"?[
        ["Explorer Café",0,115,"Bali"],["Second Café",0,115,"Bali"],
        ["Nearby Café",0.002,115.002,"Bali"],["Coastal Café",0.003,115.003,"Bali"],
        ["Distant Café",0.1,115.1,"Bali"],
      ]:[["Explorer Café",0,115,"Bali"]];
      for(const [index,[title,latitude,longitude,address]] of places.entries()){
        const {rows:[entity]}=await db.query(
          "INSERT INTO entities(kind,title,origin) VALUES('place',$1,'manual') RETURNING id",[title]);
        await db.query("INSERT INTO place_entity_details(entity_id,latitude,longitude,formatted_address) VALUES($1,$2,$3,$4)",
          [entity.id,latitude,longitude,address]);
        const {rows:[rec]}=await db.query(
          "INSERT INTO recommendations(account_id,category,entity_id,publication_state) VALUES($1,'places',$2,'published') RETURNING id",
          [owner.accountId,entity.id]);
        await db.query("INSERT INTO collection_items(collection_id,recommendation_id,account_id,category,display_order) "+
          "VALUES($1,$2,$3,'places',$4)",[collection.id,rec.id,owner.accountId,index]);
        await db.query("UPDATE resource_access SET audience='public',published_at=now() "+
          "WHERE target_id IN (SELECT id FROM content_targets WHERE collection_id=$1 OR recommendation_id=$2)",[collection.id,rec.id]);
      }
    }
    const hostedTargets:{lessonTargetId?:string;secondLessonTargetId?:string;requestTargetId?:string}={};
    if(["T06","T09","X08","X16","X17","X21","X22","X23"].includes(entry.id)){
      await db.query("ALTER TABLE account_category_settings DROP CONSTRAINT experience_setting_hidden");
      await db.query("UPDATE creator_accounts SET public_profile=true WHERE id=$1",[owner.accountId]);
      await db.query("UPDATE account_category_settings SET is_public=true WHERE account_id=$1 AND category IN ('experiences','guides')",[owner.accountId]);
      const create=async(path:string,body:unknown,host=owner)=>{
        const response=await fetch(api+"/"+path,{method:"POST",headers:{Origin:origin,Cookie:host.cookie,
          "Idempotency-Key":randomUUID(),"Content-Type":"application/json"},body:JSON.stringify(body)});
        if(!response.ok)throw Error("Trip fixture command failed with "+response.status);
        return response.json();
      };
      const exploreParticipation=["X08","X16","X17","X21","X22","X23"].includes(entry.id);
      if(exploreParticipation){
        // Only these disposable fixtures simulate activation of published Experience recommendations.
        await db.query("ALTER TABLE collections DROP CONSTRAINT experience_collection_disabled");
        await db.query("ALTER TABLE recommendations DROP CONSTRAINT experience_recommendation_disabled");
      }
      const {rows:[featured]}=exploreParticipation?await db.query(
        "INSERT INTO collections(account_id,category,title,slug,visibility,publication_state,display_order) "+
        "VALUES($1,'experiences','Surf experiences','surf-experiences','public','published',0) RETURNING id",[owner.accountId]
      ):{rows:[]};
      if(featured)await db.query(
        "UPDATE resource_access SET audience='public',published_at=now() "+
        "WHERE target_id=(SELECT id FROM content_targets WHERE collection_id=$1)",[featured.id]);
      const publishOffering=async(title:string,index:number)=>{
        let base:undefined|{targetId:string;expectedRevision:number};
        if(featured){
          const {rows:[entity]}=await db.query(
            "INSERT INTO entities(kind,title,origin) VALUES('experience',$1,'manual') RETURNING id",[title]);
          const {rows:[reviewed]}=await db.query(
            "INSERT INTO experience_entity_details(entity_id,reviewed_title,family,form,reusable,approved_at,source_ref,delivery) "+
            "VALUES($1,$2,'outdoor','shared',true,now(),'browser-test','in_person') RETURNING target_id,revision::int",
            [entity.id,title]);
          base={targetId:reviewed.target_id,expectedRevision:reviewed.revision};
          const {rows:[rec]}=await db.query(
            "INSERT INTO recommendations(account_id,category,entity_id,publication_state) VALUES($1,'experiences',$2,'published') RETURNING id",
            [owner.accountId,entity.id]);
          await db.query("INSERT INTO collection_items(collection_id,recommendation_id,account_id,category,display_order) "+
            "VALUES($1,$2,$3,'experiences',$4)",[featured.id,rec.id,owner.accountId,index]);
          await db.query("INSERT INTO recommendation_subjects(recommendation_id,entity_id,target_id) VALUES($1,$2,$3) "+
            "ON CONFLICT (recommendation_id) DO NOTHING",[rec.id,entity.id,base.targetId]);
          await db.query("INSERT INTO live_endorsements(collection_id,recommendation_id,target_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
            [featured.id,rec.id,base.targetId]);
          await db.query("UPDATE resource_access SET audience='public',published_at=now() "+
            "WHERE target_id IN ($1,(SELECT id FROM content_targets WHERE recommendation_id=$2))",[base.targetId,rec.id]);
        }
        const {offeringId}=await create("offerings",{title,family:"outdoor",...(base?{base}:{})});
        await db.query("UPDATE resource_access SET audience='public',published_at=now(),revision=revision+1 "+
          "WHERE target_id IN (SELECT id FROM content_targets WHERE profile_id=$1 OR offering_id=$2)",[owner.accountId,offeringId]);
        return offeringId;
      };
      const publishDate=async(offeringId:string,date:string,start:string,end:string,mode:"instant"|"request",capacity:number,host=owner)=>{
        const at=(time:string)=>({date,time,zone:"Asia/Makassar"});
        const {targetId}=await create("offerings/"+offeringId+"/runs",{
          mode:"cohort",start:at(start),end:at(end),logistics:{meeting:"Fixture meeting"},sessions:[],
        },host);
        await db.query("UPDATE resource_access SET audience='public',published_at=now(),revision=revision+1 WHERE target_id=$1",[targetId]);
        await db.query("UPDATE participation_targets SET capacity=$2,mode=$3 WHERE target_id=$1",[targetId,capacity,mode]);
        return targetId as string;
      };
      const sunrise=await publishOffering("Sunrise surf lesson",0);
      if(["X08","X16"].includes(entry.id))await db.query(
        "INSERT INTO experience_locations(hosted,parent_id,position,role,label,lat,lng,source_ref,expires_at) "+
        "SELECT true,target_id,point.position,point.role,point.label,0,point.lng,point.source_ref,now()+interval '1 day' "+
        "FROM experience_offerings CROSS JOIN (VALUES "+
        "(0,'venue','Reviewed surf venue',115,'explore-approved:browser-public'),"+
        "(1,'stop','Unreviewed surf stop',77,NULL)) point(position,role,label,lng,source_ref) WHERE id=$1",[sunrise]);
      if(entry.id==="X17")await db.query(
        "INSERT INTO experience_locations(hosted,parent_id,position,role,label,lat,lng,source_ref,expires_at) "+
        "SELECT true,target_id,point.position,point.role,point.label,point.lat,point.lng,'explore-approved:route-fixture',now()+interval '1 day' "+
        "FROM experience_offerings CROSS JOIN (VALUES "+
        "(0,'stop','Equator stop',0,0),(1,'stop','Same coordinates',0,0),"+
        "(2,'stop','Second route stop',0,3),(3,'area','Coarse area only',0,6)) "+
        "point(position,role,label,lat,lng) WHERE id=$1",[sunrise]);
      hostedTargets.lessonTargetId=await publishDate(sunrise,"2035-01-10","06:00","10:00","instant",exploreParticipation?1:4);
      if(entry.id==="X21"){
        const {rows:[catalog]}=await db.query(
          'SELECT d.target_id AS "targetId",d.revision::int AS "expectedRevision" '+
          "FROM experience_offerings o JOIN experience_entity_details d ON d.entity_id=o.entity_id WHERE o.id=$1",[sunrise]);
        const providers=[other];
        for(const name of ["Nina Explorer","Jo Explorer","Kim Explorer"]){
          providers.push(await onboard(db,composed,config,api,origin,name));
        }
        for(const [index,host] of providers.entries()){
          await db.query("UPDATE creator_accounts SET public_profile=true WHERE id=$1",[host.accountId]);
          await db.query("UPDATE account_category_settings SET is_public=true WHERE account_id=$1 AND category='experiences'",[host.accountId]);
          const {offeringId}=await create("offerings",{title:"Sunrise surf lesson",family:"outdoor",base:catalog},host);
          await db.query("UPDATE resource_access SET audience='public',published_at=now(),revision=revision+1 "+
            "WHERE target_id IN (SELECT id FROM content_targets WHERE profile_id=$1 OR offering_id=$2)",[host.accountId,offeringId]);
          const target=await publishDate(offeringId,"2035-01-"+String(index+11),"06:00","10:00","instant",4,host);
          if(index===0)hostedTargets.secondLessonTargetId=target;
        }
      }else if(entry.id==="T09"){
        const alternate=await publishOffering("Dawn paddle session",4);
        hostedTargets.secondLessonTargetId=await publishDate(alternate,"2035-01-11","06:00","10:00","instant",4);
      }else if(exploreParticipation){
        hostedTargets.secondLessonTargetId=await publishDate(sunrise,"2035-01-11","06:00","10:00","instant",4);
        const sunset=await publishOffering("Sunset surf request",1);
        hostedTargets.requestTargetId=await publishDate(sunset,"2035-01-11","17:00","19:00","request",4);
      }
    }
    if(entry.id==="T08"){
      const {rows:[list]}=await db.query(
        "INSERT INTO collections(account_id,category,title,slug,visibility,publication_state,display_order) "+
        "VALUES($1,'books','Private Trip reading','private-trip-reading','private','draft',0) RETURNING id",
        [owner.accountId]);
      await db.query(
        "INSERT INTO saved(user_id,target_id,direct_target) SELECT $1,id,true FROM content_targets WHERE collection_id=$2",
        [owner.userId,list.id]);
    }
    if (claims) {
      const visitor=await freshGoogleLogin(db,composed,true);
      const school={accountId:randomUUID(),publicationId:randomUUID(),revision:1,handle:'s'+randomBytes(6).toString('hex')};
      const subjectDigest=randomBytes(32).toString('hex');
      const privateId=randomUUID(),privateHandle='s'+randomBytes(6).toString('hex');
      const venueId=randomUUID(),venueHandle='s'+randomBytes(6).toString('hex');
      for (const id of [school.accountId,privateId,venueId]) {
        const handle=id===school.accountId?school.handle:id===privateId?privateHandle:venueHandle;
        const pub=id===school.accountId?school.publicationId:randomUUID();
        await db.query("INSERT INTO creator_accounts(id,handle,display_name,account_type,onboarding_status,public_profile) VALUES($1,$2,'Ridge Yoga School','Business','complete',$3)",[id,handle,id!==privateId]);
        await db.query('INSERT INTO account_presentation(account_id) VALUES($1)',[id]);
        await db.query('INSERT INTO account_category_settings(account_id,category,is_public,display_order) SELECT $1,category,is_public,display_order FROM account_category_settings WHERE account_id=$2',[id,owner.accountId]);
        await db.query("INSERT INTO profile_editions(account_id,publication_id,revision,status,source_ref) VALUES($1,$2,1,'published',$3)",[id,pub,randomUUID()]);
        if(id!==venueId) await db.query("INSERT INTO claim_authorities(account_id,publication_id,issuer,subject_digest) VALUES($1,$2,'fixture',$3)",
          [id,pub,id===privateId?randomBytes(32):Buffer.from(subjectDigest,'hex')]);
      }
      // Only a pending attempt belonging to the local Google fixture can get
      // this test-only assertion. No proof data is accepted over a public route.
      read=async()=>{
        const identity=await visitor.read();
        const {rows:[attempt]}=await db.query("SELECT id FROM profile_claims WHERE user_id=$1 AND account_id=$2 AND state='pending'",[identity.loginId,school.accountId]);
        if(!attempt) return {identity};
        const proofRef=randomBytes(32).toString('base64url');
        proofs.set(proofRef,{accountId:school.accountId,publicationId:school.publicationId,revision:1,
          claimId:attempt.id,userId:identity.loginId,issuer:'fixture',purpose:'profile-claim',
          subjectDigest:entry.id==='A08'?subjectDigest:randomBytes(32).toString('hex'),
          proofId:randomUUID(),issuedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+240000).toISOString()});
        return {identity,proofRef,claimId:attempt.id};
      };
      return {owner,other,school,privateHandle,venueHandle,callbackCode:visitor.code,secondCode:visitor.secondCode};
    }
    if (sharing) {
      await db.query('UPDATE auth_user SET email_verified=true WHERE id=ANY($1::text[])',[[owner.userId,other.userId]]);
      // Resolve only synthetic pending mail. No provider, secret key or raw
      // envelope leaves the observer and no action goes through the public API.
      read=async()=>{
        const pending=await db.query("SELECT * FROM invitations WHERE state='pending' ORDER BY issued_at DESC");
        const {rows:[counts]}=await db.query("SELECT count(*)::integer AS grants FROM access_grants WHERE revoked_at IS NULL");
        return {...counts,pending:pending.rows.map(row=>({
          id:row.id,role:row.role,generation:row.generation,
          token:sharing.open(row.address_ciphertext,row.key_version,row.id,row.generation).token,
        }))};
      };
      if (entry.id==='A05') {
        const visitor=await freshGoogleLogin(db,composed);
        return {owner,other,callbackCode:visitor.code,visitorId:visitor.subject};
      }
      if (entry.id==='A06') expire=async()=>{
        const changed=await db.query("UPDATE invitations SET issued_at=now()-interval '336 hours', expires_at=now()");
        if (changed.rowCount!==2) throw Error('Expected one pending and one accepted invitation');
      };
    } else if (entry.id==='A01' || entry.id==='A02' || entry.id==='R06' || entry.id==='X22' || entry.id==='X23' || guideSaveReturn) {
      const visitor=await freshGoogleLogin(db,composed,guideSaveReturn);
      read=visitor.read;
      return {owner,other,callbackCode:visitor.code,visitorId:visitor.subject,...(visitor.secondCode&&{secondCode:visitor.secondCode}),...hostedTargets};
    }
    if (!sharing) read=()=>snapshot(db,owner.accountId,entry.id);
    return {owner,other,...hostedTargets};
  }

  // This private socket is never proxied or reachable through the product API.
  const server=createServer(async (req,res)=>{
    if (busy || req.socket.remoteAddress!=='127.0.0.1' || req.headers.host!==new URL(control).host ||
        req.url!=='/' || req.method!=='POST' || req.headers['x-phase1-control']!==secret ||
        req.headers.origin || Number(req.headers['content-length'])>2048) {
      res.writeHead(403).end(); return;
    }
    busy=true;
    try {
      let body='';
      for await (const part of req) { body+=part; if (body.length>2048) throw Error('Oversize control'); }
      const message=JSON.parse(body);
      const entry=expected.find(row=>row.project===message.project && title(row)===message.title);
      if (!entry || input.runId!==message.runId) throw Error('Wrong fixture');
      let value:unknown={};
      if (message.action==='prepare') value=await prepare(entry);
      else if (active===entry && message.action==='snapshot' && read) value=await read();
      else if (active===entry && message.action==='expire' && expire) await expire();
      else if (active===entry && message.action==='release') {
        await release();
        completed.add(entry);
      } else throw Error('Invalid fixture action');
      res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(value));
    } catch (error) {
      console.error('Phase 1 observer:', error instanceof Error ? error.message : 'failed');
      res.writeHead(409).end();
    } finally { busy=false; }
  });
  dispose('observer',await listen(server,controlPort));
  return {control, verify:()=>{
    if (active || completed.size!==expected.length) throw Error('Not every variant completed its fixture lifecycle');
  }};
}
