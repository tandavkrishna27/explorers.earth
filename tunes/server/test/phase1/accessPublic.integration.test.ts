import {randomUUID} from 'node:crypto';
import request from 'supertest';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {createCanonicalApp} from '../../auth/canonicalApp';
import {resolveExplorersAuthConfig} from '../../auth/betterAuth';
import {publicLinkedLists} from '../../publicProfile/publicListLinkProjection';
import {PostgresPublicProfileGateway} from '../../publicProfile/postgresPublicProfileGateway';
import {MediaRepository} from '../../repositories/mediaRepository';
import {publicPlaceLookup} from '../../repositories/placeCatalogRepository';
import {assertAppEnrichmentWorkerCapabilityMatrix} from '../../db/app-enrichment-worker-role';
import {phaseDatabase} from './database';

describe.sequential('Phase 1 public reads',()=>{
  let db:Awaited<ReturnType<typeof phaseDatabase>>;
  const api='/api/explorers/v1';
  function replica(){
    return request(createCanonicalApp(db.runtime,resolveExplorersAuthConfig({
      EXPLORERS_PUBLIC_ORIGIN:'http://127.0.0.1:51474',
      EXPLORERS_AUTH_SECRET:'disposable-public-read-fixture-'.repeat(2),
      GOOGLE_CLIENT_ID:'fixture',GOOGLE_CLIENT_SECRET:'fixture',
    })).app);
  }
  beforeAll(async()=>{db=await phaseDatabase();},60_000);
  afterAll(async()=>{await db?.close();});

  async function profile(handle:string){
    const id=randomUUID();
    await db.owner.query(`INSERT INTO creator_accounts(id,handle,display_name,account_type,public_profile,onboarding_status)
      VALUES($1,$2,'Reader','Personal',true,'complete')`,[id,handle]);
    await db.owner.query('INSERT INTO account_presentation(account_id) VALUES($1)',[id]);
    await db.owner.query(`INSERT INTO account_category_settings(account_id,category,is_public,display_order)
      VALUES($1,'books',true,0)`,[id]);
    return id;
  }
  async function list(account:string,slug:string,order:number){
    const id=randomUUID();
    await db.owner.query(`INSERT INTO collections(id,account_id,category,title,slug,display_order,visibility,publication_state)
      VALUES($1,$2,'books',$3,$3,$4,'public','published')`,[id,account,slug,order]);
    return id;
  }
  async function attach(account:string,collection:string,recommendation:string,order=0){
    await db.owner.query(`INSERT INTO collection_items(collection_id,recommendation_id,account_id,category,display_order)
      VALUES($1,$2,$3,'books',$4)`,[collection,recommendation,account,order]);
  }
  async function recommendation(account:string,entity:string,collection:string,order=0){
    const id=randomUUID();
    await db.owner.query(`INSERT INTO recommendations(id,account_id,entity_id,category,user_rating,publication_state)
      VALUES($1,$2,$3,'books',8,'published')`,[id,account,entity]);
    await attach(account,collection,id,order);
    return id;
  }
  // Deliberately leave stale public legacy fields in place. A missing policy check
  // would otherwise be masked by the compatibility write.
  async function restrict(kind:'collection'|'recommendation'|'profile',id:string){
    await db.owner.query(`INSERT INTO content_targets(kind,${kind}_id) VALUES($1,$2) ON CONFLICT DO NOTHING`,[kind,id]);
    await db.owner.query(`UPDATE resource_access SET audience='private',revision=revision+1
      WHERE target_id=(SELECT id FROM content_targets WHERE ${kind}_id=$1)`,[id]);
  }

  it('sitemap_after_revoke rechecks both routes and a conditional request on a hot replica',async()=>{
    const id=await profile('sitemaphot');
    const first=replica(),second=replica();
    const hot=await second.get('/sitemap.xml').expect(200);
    expect(hot.text).toContain('/sitemaphot/books</loc>');
    await first.get('/api/explorers-sitemap.xml').expect(200);
    await db.owner.query('UPDATE creator_accounts SET public_profile=false WHERE id=$1',[id]);
    const current=await second.get('/api/explorers-sitemap.xml').set('If-None-Match',hot.headers.etag).expect(200);
    expect(current.text).not.toContain('/sitemaphot');
    expect(current.headers['x-sitemap-degraded']).toBeUndefined();
    expect(current.headers['cache-control']).toMatch(/no-cache|no-store/);
    expect((await first.get('/sitemap.xml').expect(200)).text).not.toContain('/sitemaphot');
  });

  it('denies held aliases, share pages and sitemap entries after a profile policy change',async()=>{
    const id=await profile('currentreader'),app=replica();
    await db.owner.query(`INSERT INTO account_handle_holds(handle_key,account_id,held_until)
      VALUES('oldreader',$1,now()+interval '1 day')`,[id]);
    await app.get(api+'/profiles/oldreader').redirects(0).expect(308);
    const hot=await app.get(api+'/profiles/currentreader').expect(200);
    await restrict('profile',id);
    await app.get(api+'/profiles/currentreader').set('If-None-Match',hot.headers.etag).expect(404);
    await app.get(api+'/profiles/oldreader').redirects(0).expect(404);
    await app.get(api+'/share-page').set('X-Explorers-Path','/currentreader/books').expect(404);
    const map=await app.get('/sitemap.xml').expect(200);
    expect(map.headers['x-sitemap-degraded']).toBeUndefined();
    expect(map.text).not.toContain('/currentreader');
  });

  it('suppression removes a contribution from public detail, search and page cursors',async()=>{
    const id=await profile('peopleowner'),app=replica(),entity=randomUUID(),rec=randomUUID(),people=randomUUID();
    await db.owner.query("INSERT INTO account_category_settings(account_id,category,is_public,display_order) VALUES($1,'people',true,1)",[id]);
    await db.owner.query(`INSERT INTO collections(id,account_id,category,title,slug,display_order,visibility,publication_state)
      VALUES($1,$2,'people','People','contacts',0,'public','published')`,[people,id]);
    await db.owner.query("INSERT INTO entities(id,kind,title,origin) VALUES($1,'person','A person','manual')",[entity]);
    await db.owner.query("INSERT INTO person_entity_details(entity_id) VALUES($1)",[entity]);
    await db.owner.query(`INSERT INTO recommendations(id,account_id,entity_id,category,publication_state)
      VALUES($1,$2,$3,'people','published')`,[rec,id,entity]);
    await db.owner.query(`INSERT INTO collection_items(collection_id,recommendation_id,account_id,category,display_order)
      VALUES($1,$2,$3,'people',0)`,[people,rec,id]);
    const path=api+'/public/profiles/peopleowner/collections/people/contacts/recommendations';
    const search=api+'/public/recommendations/search?category=people&entityIds='+entity;
    await app.get(path+'/'+rec).expect(200);
    expect((await app.get(search).expect(200)).body.items).toHaveLength(1);
    await db.owner.query('UPDATE person_entity_details SET suppressed_at=now() WHERE entity_id=$1',[entity]);
    await app.get(path+'/'+rec).expect(404);
    for(const endpoint of [path,search]){
      expect((await app.get(endpoint).expect(200)).body).toMatchObject({items:[],nextCursor:null});
    }
  });

  it('counts only distinct eligible creators and removes private-only catalog matches',async()=>{
    const entity=randomUUID();
    await db.owner.query("INSERT INTO entities(id,kind,title,origin) VALUES($1,'place','Fixture place','manual')",[entity]);
    const addPlace=async(handle:string)=>{
      const id=await profile(handle),collection=randomUUID(),rec=randomUUID();
      await db.owner.query("INSERT INTO account_category_settings(account_id,category,is_public,display_order) VALUES($1,'places',true,1)",[id]);
      await db.owner.query(`INSERT INTO collections(id,account_id,category,title,slug,display_order,visibility,publication_state)
        VALUES($1,$2,'places','Places','places-list',0,'public','published')`,[collection,id]);
      await db.owner.query(`INSERT INTO recommendations(id,account_id,entity_id,category,publication_state)
        VALUES($1,$2,$3,'places','published')`,[rec,id,entity]);
      await db.owner.query(`INSERT INTO collection_items(collection_id,recommendation_id,account_id,category,display_order)
        VALUES($1,$2,$3,'places',0)`,[collection,rec,id]);
      return {collection,rec};
    };
    const a=await addPlace('firstplace'),b=await addPlace('secondplace');
    expect(await publicPlaceLookup(db.runtime,entity)).toEqual({found:true,creators:2});
    await restrict('recommendation',b.rec);
    expect(await publicPlaceLookup(db.runtime,entity)).toEqual({found:true,creators:1});
    await restrict('collection',a.collection);
    expect(await publicPlaceLookup(db.runtime,entity)).toEqual({found:false,creators:0});
  });

  it('agrees with the single-target policy on missing rows, editions and inconsistent legacy fields after cutover',async()=>{
    const app=replica(),account=await profile('cutoverreader'),collection=await list(account,'reading',0),entity=randomUUID();
    await db.owner.query("INSERT INTO entities(id,kind,title,origin) VALUES($1,'book','Edition','manual')",[entity]);
    const rec=await recommendation(account,entity,collection);
    const detail=api+'/public/profiles/cutoverreader/collections/books/reading/recommendations/'+rec;
    const search=api+'/public/recommendations/search?category=books&entityIds='+entity;
    async function check(expected:boolean){
      const decision=(await db.runtime.query("SELECT public.phase1_policy('recommendation',$1,NULL,NULL,NULL) AS policy",[rec])).rows[0].policy;
      expect(decision?.publiclyVisible===true).toBe(expected);
      await app.get(detail).expect(expected?200:404);
      expect((await app.get(search).expect(200)).body.items).toHaveLength(expected?1:0);
    }
    await db.owner.query("UPDATE phase1_policy_state SET mode='enforce'");
    try{
      await check(false);
      for(const [kind,id] of [['profile',account],['collection',collection],['recommendation',rec],['entity',entity]]){
        await db.owner.query('SELECT public.phase1_mirror($1,$2)',[kind,id]);
        await check(kind==='entity');
      }
      await db.owner.query("INSERT INTO profile_editions(account_id,revision,status,source_ref) VALUES($1,1,'draft',$2)",[account,randomUUID()]);
      await check(false);
      await db.owner.query("UPDATE profile_editions SET status='published' WHERE account_id=$1",[account]);
      await check(true);
      await restrict('collection',collection);
      await check(false);
    }finally{await db.owner.query("UPDATE phase1_policy_state SET mode='off'");}
  });

  it('worker eligibility follows the last public path without exposing policy tables to the worker',async()=>{
    const id=await profile('appdeveloper'),entity=randomUUID(),rec=randomUUID(),binding=randomUUID(),generation=randomUUID();
    await db.owner.query("INSERT INTO account_category_settings(account_id,category,is_public,display_order) VALUES($1,'apps',true,1)",[id]);
    await db.owner.query("INSERT INTO entities(id,kind,title,origin) VALUES($1,'app','Fixture app','manual')",[entity]);
    await db.owner.query("INSERT INTO recommendations(id,account_id,entity_id,category,publication_state) VALUES($1,$2,$3,'apps','published')",[rec,id,entity]);
    const lists=[randomUUID(),randomUUID()];
    for(const [index,listId] of lists.entries()){
      await db.owner.query(`INSERT INTO collections(id,account_id,category,title,slug,display_order,visibility,publication_state)
        VALUES($1,$2,'apps','Apps',$3,$4,'public','published')`,[listId,id,'apps-'+index,index]);
      await db.owner.query(`INSERT INTO collection_items(collection_id,recommendation_id,account_id,category,display_order)
        VALUES($1,$2,$3,'apps',0)`,[listId,rec,id]);
    }
    await db.owner.query(`INSERT INTO app_enrichment_bindings(id,account_id,recommendation_id,app_entity_id,opt_in)
      VALUES($1,$2,$3,$4,true)`,[binding,id,rec,entity]);
    await db.owner.query(`INSERT INTO app_enrichment_generations(id,binding_id,account_id,recommendation_id,app_entity_id,
      source_id,source_identity,source_identity_hash,canonicalization_version)
      VALUES($1,$2,$3,$4,$5,'fixture','local',repeat('a',64),'fixture-v1')`,[generation,binding,id,rec,entity]);
    await db.owner.query('UPDATE app_enrichment_bindings SET current_generation_id=$2 WHERE id=$1',[binding,generation]);
    const tx=await db.owner.connect();
    try{
      await assertAppEnrichmentWorkerCapabilityMatrix(tx);
      const eligible=async()=>{
        await tx.query('BEGIN READ ONLY');
        try{
          await tx.query('SET LOCAL ROLE app_enrichment_worker_owner');
          return (await tx.query('SELECT public.app_enrichment_worker_binding_eligible($1,$2,1) AS ok',[binding,generation])).rows[0].ok;
        }finally{await tx.query('ROLLBACK');}
      };
      expect(await eligible()).toBe(true);
      await restrict('collection',lists[0]);
      expect(await eligible()).toBe(true);
      await restrict('collection',lists[1]);
      expect(await eligible()).toBe(false);
    }finally{tx.release();}
  });

  it('hidden_membership_on_public_subject checks the exact list, both link ends and each creator before pagination',async()=>{
    const a=await profile('publicreader'),b=await profile('privatewriter');
    const hidden=await list(a,'hidden',0),visible=await list(a,'visible',1),other=await list(b,'other',0);
    const entity=randomUUID();
    await db.owner.query("INSERT INTO entities(id,kind,title,origin) VALUES($1,'book','Common text','manual')",[entity]);
    const privateContribution=await recommendation(b,entity,other);
    const publicContribution=await recommendation(a,entity,visible);
    await attach(a,hidden,publicContribution);
    await db.owner.query(`INSERT INTO collection_slug_redirects(account_id,category,collection_id,old_slug)
      VALUES($1,'books',$2,'former')`,[a,hidden]);
    await db.owner.query(`INSERT INTO collection_list_links(account_id,host_collection_id,host_category,linked_collection_id,linked_category,display_order)
      VALUES($1,$2,'books',$3,'books',0)`,[a,hidden,visible]);
    await db.owner.query(`INSERT INTO account_handle_holds(handle_key,account_id,held_until)
      VALUES('previousreader',$1,now()+interval '1 day')`,[a]);
    const media=new MediaRepository(db.runtime),cover=randomUUID();
    await db.owner.query(`INSERT INTO media_assets(id,account_id,purpose,status,mime_type,byte_size,content_sha256,ready_at)
      VALUES($1,$2,'collection','ready','image/png',1,$3,now())`,[cover,a,Buffer.alloc(32,1)]);
    await db.owner.query("INSERT INTO collection_media(collection_id,account_id,slot,media_id) VALUES($1,$2,'cover',$3)",[hidden,a,cover]);
    expect(await media.isPublicAttachment(cover)).toBe(true);
    const second=replica();
    const oldPath=api+'/profiles/previousreader/recommendations/books/former';
    await second.get(oldPath).redirects(0).expect(308);
    const books=api+'/public/profiles/publicreader/collections/books';
    const detail=(slug:string)=>books+'/'+slug+'/recommendations/'+publicContribution;
    const preview=()=>second.get(api+'/share-page').set('X-Explorers-Path','/publicreader/books/former');
    const links=async(id:string)=>{
      const tx=await db.runtime.connect();
      try{return await publicLinkedLists(tx,a,id);}finally{tx.release();}
    };
    await second.get(detail('former')).expect(200);
    await preview().expect(200);
    expect(await links(visible)).toHaveLength(1);
    await restrict('collection',hidden);
    await restrict('recommendation',privateContribution);

    const direct=(await second.get(detail('hidden'))).status;
    const alias=(await second.get(detail('former'))).status;
    const guestPreview=(await preview()).status;
    const reverseLinkCount=(await links(visible)).length;
    expect([direct,alias,guestPreview,reverseLinkCount]).toEqual([404,404,404,0]);
    expect(await links(hidden)).toEqual([]);
    expect(await media.isPublicAttachment(cover)).toBe(false);
    await second.get(oldPath).redirects(0).expect(404);
    await second.get(detail('visible')).expect(200);
    await second.get(api+'/profiles/publicreader/recommendations/books/former').expect(404);
    const page=await second.get(books+'?limit=1').expect(200);
    expect(page.body).toMatchObject({items:[{id:visible}],nextCursor:null});
    const shell=await new PostgresPublicProfileGateway(db.runtime).resolveAccount('publicreader');
    expect(shell?.public_navigation_counts).toEqual({public_books:1});
    const search=api+'/public/recommendations/search?category=books&limit=1';
    await second.get(search+'&collectionId='+hidden).expect(404);
    const result=await second.get(search+'&entityIds='+entity).expect(200);
    expect(result.body).toMatchObject({items:[{id:publicContribution}],nextCursor:null});
    const privatePage=await second.get(api+'/public/profiles/privatewriter/collections/books/other/recommendations').expect(200);
    expect(privatePage.body.items).toEqual([]);
    const privateDetail=await second.get(api+'/profiles/privatewriter/recommendations/books/other').expect(200);
    expect(privateDetail.text).not.toContain(privateContribution);
  });
});
