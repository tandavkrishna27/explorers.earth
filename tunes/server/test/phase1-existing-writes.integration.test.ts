import {emptyPlaceContext} from '../../shared/explorersPlaceContract';
import { ensureInitialAccount } from "../auth/initialAccount";
import { createHmac, randomUUID } from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createCanonicalApp } from '../auth/canonicalApp';
import { resolveExplorersAuthConfig } from '../auth/betterAuth';

const config=resolveExplorersAuthConfig({
  EXPLORERS_PUBLIC_ORIGIN:'http://127.0.0.1:51474', EXPLORERS_AUTH_SECRET:'phase1-test-only-'.repeat(4),
  GOOGLE_CLIENT_ID:'fixture-google-id', GOOGLE_CLIENT_SECRET:'fixture-google-secret',
});
const base='/api/explorers/v1';
let db:pg.Pool;
let server:ReturnType<typeof createCanonicalApp>;
beforeAll(()=>{
  if (!process.env.DATABASE_URL_TEST || process.env.MUSIC_INTEGRATION_SETUP!=='1') throw Error('Requires attested integration setup');
  db=new pg.Pool({connectionString:process.env.DATABASE_URL_TEST,max:4});
  server=createCanonicalApp(db,config);
});
afterAll(async()=>{ await db?.end(); });

async function editor() {
  const userId='phase1-'+randomUUID();
  await db.query("INSERT INTO auth_user(id,name,email) VALUES($1,'Editor',$2)",[userId,userId+'@example.invalid']);
  await db.query("INSERT INTO auth_account(id,account_id,provider_id,user_id,updated_at) VALUES($1,$2,'google',$3,now())",
    [randomUUID(),'google-'+userId,userId]);
  const context=await server.auth.$context;
  await ensureInitialAccount(db, userId);
  const session=await context.internalAdapter.createSession(userId,false);
  const cookie=context.authCookies.sessionToken.name+'='+session.token+'.'+createHmac('sha256',config.secret).update(session.token).digest('base64');
  async function get(path:string) {
    return (await request(server.app).get(base+path).set('Cookie',cookie).expect(200)).body;
  }
  const accountId=(await get('/me')).account.id;
  async function write(path:string,body:object,status:number,method:'post'|'patch'='post',key:string=randomUUID()) {
    const response=await request(server.app)[method](base+path).set('Cookie',cookie).set('Origin',config.baseURL)
      .set('Idempotency-Key',key).send(body);
    expect(response.status,path+' '+JSON.stringify(response.body.error)).toBe(status);
    return response.body;
  }
  const createList=async (category:string)=>(await write('/collections',{
    category,title:'Original list',description:'First',slug:'p-'+randomUUID(),visibility:'private',publicationState:'draft',
  },201)).collection;
  const resolve=async (category:string,details:object)=>(await write('/entities/resolve',{kind:'manual',category,details},200)).entity;
  return {accountId,get,write,createList,resolve};
}

it('UAT-002 saves successive Movie revisions, refuses stale editors and replays one accepted intent',async()=>{
  const {createList,resolve,write,get}=await editor();
  const list=await createList('movies');
  const movie=await resolve('movies',{title:'Night train'});
  const {recommendation}=await write('/recommendations',{category:'movies',entityId:movie.id,collectionId:list.id,
    expectedCollectionRevision:list.revision,userRating:6},201);
  const path='/recommendations/'+recommendation.id;
  const before=(await get(path+'/editable')).recommendation;
  const first=await write(path,{expectedRevision:before.revision,userRating:7},200,'patch');
  const change={expectedRevision:first.recommendation.revision,userRating:9};
  const key=randomUUID();
  const second=await write(path,change,200,'patch',key);
  expect(await write(path,change,200,'patch',key)).toEqual(second);
  await write(path,{expectedRevision:before.revision,userRating:1},409,'patch');
  expect((await get(path+'/editable')).recommendation).toMatchObject({userRating:9,revision:before.revision+2});
  expect((await db.query('SELECT user_rating,revision::int FROM recommendations WHERE id=$1',[recommendation.id])).rows)
    .toEqual([{user_rating:9,revision:before.revision+2}]);
});

it('UAT-002 persists distinct Place and Guide links after stale attach, reload, retry and replay',async()=>{
  const {createList,write,get,accountId}=await editor();
  const host=await createList('movies');
  const children=[];
  for (const category of ['places','places','guides','guides']) children.push(await createList(category));
  const read=async (id:string)=>{
    const row=(await get('/collections/'+id+'/editable')).collection;
    return {...row,categoryRevision:Number(row.categoryRevision)};
  };
  const path='/collections/'+host.id+'/links';
  const stale=(await read(host.id)).categoryRevision;
  for (const [i,child] of children.entries()) {
    const input={expectedHostRevision:(await read(host.id)).categoryRevision,linkedCollectionId:child.id,
      expectedLinkedRevision:(await read(child.id)).categoryRevision,role:null};
    if (i===1) await write(path,{...input,expectedHostRevision:stale},409);
    const key=randomUUID();
    const receipt=await write(path,input,201,'post',key);
    expect(await write(path,input,201,'post',key)).toEqual(receipt);
  }
  expect((await read(host.id)).linkedLists).toHaveLength(4);
  const rows=await db.query(`SELECT linked_collection_id FROM collection_list_links
    WHERE account_id=$1 AND host_collection_id=$2 ORDER BY display_order`,[accountId,host.id]);
  expect(rows.rows.map(row=>row.linked_collection_id)).toEqual(children.map(row=>row.id));
});

it.each(['movies','games','apps','products','people','places','books','guides'])(
  'UAT-007 editing only the %s description preserves title and slug through reload',async category=>{
    const {createList,get,write}=await editor();
    const list=await createList(category);
    const path='/collections/'+list.id;
    const before=(await get(path+'/editable')).collection;
    await write(path,{expectedRevision:before.revision,description:'Updated'},200,'patch');
    await write(path,{expectedRevision:before.revision,description:'Conflicting'},409,'patch');
    const expected={title:'Original list',slug:list.slug,description:'Updated'};
    expect((await get(path+'/editable')).collection).toMatchObject(expected);
    expect((await db.query('SELECT title,slug,description FROM collections WHERE id=$1',[list.id])).rows).toEqual([expected]);
  });

it('UAT-009 replays manual creation and existing catalog selection once per intent',async()=>{
  const {accountId,createList,get,write}=await editor();
  const list=await createList('places');
  const entityKey=randomUUID();
  const input={kind:'manual',category:'places',details:{title:'Manual venue',latitude:0,longitude:31}};
  const manual=await write('/entities/resolve',input,200,'post',entityKey);
  expect(await write('/entities/resolve',input,200,'post',entityKey)).toEqual(manual);
  // The catalog selection supplies an existing identity rather than resolving another manual venue.
  const catalog=(await db.query("INSERT INTO entities(kind,title,origin) VALUES('place','Catalog venue','provider') RETURNING id")).rows[0];
  await db.query('INSERT INTO place_entity_details(entity_id,latitude,longitude) VALUES($1,15,0)',[catalog.id]);
  for (const entity of [manual.entity,catalog]) {
    const parent=(await get('/collections/'+list.id+'/editable')).collection;
    const body={category:'places',entityId:entity.id,collectionId:list.id,expectedCollectionRevision:parent.revision};
    const key=randomUUID();
    const accepted=await write('/recommendations',body,201,'post',key);
    expect(await write('/recommendations',body,201,'post',key)).toEqual(accepted);
  }
  const rows=await db.query('SELECT entity_id FROM recommendations WHERE account_id=$1',[accountId]);
  expect(rows.rows.map(row=>row.entity_id).sort()).toEqual([manual.entity.id,catalog.id].sort());
});

it('UAT-010 failed Place corrections preserve original facts and accept zero after correction',async()=>{
  const {createList,resolve,write,get}=await editor();
  const list=await createList('places');
  const good={title:'Original',latitude:0,longitude:21,websiteUrl:'https://venue.invalid/'};
  const entity=await resolve('places',good);
  const {recommendation}=await write('/recommendations',{category:'places',collectionId:list.id,
    expectedCollectionRevision:list.revision,entityId:entity.id},201);
  const path='/recommendations/'+recommendation.id;
  for (const invalid of [{latitude:91},{longitude:181},{latitude:null},{longitude:null},{latitude:1.12345678},
    {latitude:'one'},{websiteUrl:'bad url'},{websiteUrl:'javascript:void(0)'}]) {
    await write('/entities/resolve',{kind:'manual',category:'places',details:{...good,...invalid}},422);
    expect((await get(path+'/editable')).recommendation).toMatchObject({revision:recommendation.revision,entityId:entity.id});
  }
  const corrected=await resolve('places',{...good,latitude:11,longitude:0});
  await write(path+'/entity',{expectedRevision:recommendation.revision,entityId:corrected.id},200);
  const rows=await db.query(`SELECT p.latitude::float,p.longitude::float,p.website_url FROM recommendations r
    JOIN place_entity_details p ON p.entity_id=r.entity_id WHERE r.id=$1`,[recommendation.id]);
  expect(rows.rows).toEqual([{latitude:11,longitude:0,website_url:good.websiteUrl}]);
});

it('Place corrections keep the saved owner title and details without reusing contact disclosure',async()=>{
  const {createList,resolve,write,get}=await editor(), list=await createList('places');
  const source=await resolve('places',{title:'First venue',latitude:0,longitude:21});
  const corrected=await resolve('places',{title:'Second venue',latitude:10,longitude:21});
  const {recommendation}=await write('/recommendations',{category:'places',collectionId:list.id,
    expectedCollectionRevision:list.revision,entityId:source.id},201);
  const path='/recommendations/'+recommendation.id;
  const placeContext={...emptyPlaceContext(),sourceOfRecommendation:'suggestion',contactName:'Venue manager',
    contactNumber:'5551234',contactVisibility:'public',creatorSocialUrl:'https://creator.example/source'};
  const saved=await write(path,{expectedRevision:recommendation.revision,placeContext,displayOverrides:{title:'My venue'}},200,'patch');
  const parent=(await get('/collections/'+list.id+'/editable')).collection;
  const result=await write(path+'/replacement',{version:1,confirmed:true,expectedRevision:saved.recommendation.revision,
    entityId:corrected.id,paths:[{collectionId:list.id,collectionRevision:parent.revision}]},201);
  const fresh=(await get('/recommendations/'+result.recommendation.id+'/editable')).recommendation;
  expect(fresh).toMatchObject({entityId:corrected.id,displayOverrides:{title:'My venue'},placeContext:{...placeContext,contactVisibility:'private'}});
  expect((await db.query('SELECT contact_visibility FROM place_recommendation_context WHERE recommendation_id=$1',[recommendation.id])).rows)
    .toEqual([{contact_visibility:'public'}]);
});

it.each([true,false])('Product replacement retains price and only ordinary links (affiliate %s)',async affiliateDisclosed=>{
  const {createList,resolve,write,get}=await editor(), list=await createList('products');
  const source=await resolve('products',{title:'First',productUrl:'https://shop.example/first'});
  const corrected=await resolve('products',{title:'Second',productUrl:'https://shop.example/second'});
  const productOffer={price:'12.35',currencyCode:'USD',buyUrl:'https://shop.example/buy',affiliateDisclosed};
  const {recommendation}=await write('/recommendations',{category:'products',collectionId:list.id,
    expectedCollectionRevision:list.revision,entityId:source.id,productOffer},201);
  const parent=(await get('/collections/'+list.id+'/editable')).collection;
  const result=await write('/recommendations/'+recommendation.id+'/replacement',{version:1,confirmed:true,
    expectedRevision:recommendation.revision,entityId:corrected.id,paths:[{collectionId:list.id,collectionRevision:parent.revision}]},201);
  const fresh=(await get('/recommendations/'+result.recommendation.id+'/editable')).recommendation;
  expect(fresh.productOffer).toEqual({...productOffer,buyUrl:affiliateDisclosed?null:productOffer.buyUrl,affiliateDisclosed:false});
});
