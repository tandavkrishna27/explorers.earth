import {createHash,randomUUID} from 'node:crypto';
import pg from 'pg';
import {beforeAll,afterAll,it,expect} from 'vitest';
import {provisionMusicRuntimeLogin} from '../db/music-runtime-role';
import {ensureInitialAccount} from '../auth/initialAccount';
import {publicBooksProjection} from '../publicProfile/publicBooksProjection';
let seed:pg.Pool,runtime:pg.Pool;const role=`books_public_${randomUUID().replaceAll('-','').slice(0,12)}`,ownership=`books-public:${randomUUID()}`;let handle:string,accountId:string,listId:string;
beforeAll(async()=>{seed=new pg.Pool({connectionString:process.env.DATABASE_URL_TEST,max:2});const password=createHash('sha256').update(randomUUID()).digest('base64url');await provisionMusicRuntimeLogin(seed,{loginRole:role,password},{ownershipComment:ownership});const url=new URL(process.env.DATABASE_URL_TEST!);url.username=role;url.password=password;runtime=new pg.Pool({connectionString:url.toString(),max:2});const user=`books-public-${randomUUID()}`;await seed.query("INSERT INTO auth_user(id,name,email) VALUES($1,'Reader',$2)",[user,`${user}@example.invalid`]);accountId=(await ensureInitialAccount(seed,user)).accountId;handle=`books${randomUUID().replaceAll('-','').slice(0,15)}`;await seed.query("UPDATE creator_accounts SET handle=$2,display_name='Reader',account_type='Creator',public_profile=true,onboarding_status='complete' WHERE id=$1",[accountId,handle]);await seed.query("UPDATE account_category_settings SET is_public=true WHERE account_id=$1 AND category='books'",[accountId]);listId=(await seed.query("INSERT INTO collections(account_id,category,title,slug,visibility,publication_state,heading,display_order) VALUES($1,'books','Rich list','rich','public','published','Custom heading',0) RETURNING id",[accountId])).rows[0].id;await seed.query("INSERT INTO account_category_pin_state(account_id,category) VALUES($1,'books')",[accountId]);for(let index=0;index<30;index++){const entity=(await seed.query("INSERT INTO entities(kind,title,origin) VALUES('book',$1,'manual') RETURNING id",[`Book ${index}`])).rows[0].id;await seed.query("INSERT INTO book_entity_details(entity_id,authors,subjects,isbn_10,language_tag,published_date_text) VALUES($1,ARRAY['Author'],ARRAY['Later Subject'],'123456789X','en','2020-03')",[entity]);const rec=(await seed.query("INSERT INTO recommendations(account_id,category,entity_id,publication_state,note) VALUES($1,'books',$2,'published',$3) RETURNING id",[accountId,entity,{version:1,format:'quill-html',html:'<p>Rich 😀</p>'}])).rows[0].id;await seed.query("INSERT INTO collection_items(account_id,category,collection_id,recommendation_id,display_order) VALUES($1,'books',$2,$3,$4)",[accountId,listId,rec,index]);if(index<15)await seed.query("INSERT INTO category_recommendation_pins(account_id,category,collection_id,recommendation_id,position) VALUES($1,'books',$2,$3,$4)",[accountId,listId,rec,index===1?0:index]);}});
afterAll(async()=>{await runtime?.end();if(seed){const proof=(await seed.query("SELECT shobj_description(oid,'pg_authid') ownership FROM pg_roles WHERE rolname=$1",[role])).rows[0];if(proof?.ownership===ownership)await seed.query(`DROP ROLE ${role}`);await seed.end();}});
it('projects real rich children, independent hero15, rank0/ties and live offset continuation under protected runtime authority',async()=>{const category=await publicBooksProjection(runtime,handle,12);expect(category?.topReads).toHaveLength(15);expect(category?.topReads[0].pin_order).toBe(0);expect(category?.bookLists[0].recommended_books).toHaveLength(12);expect(category?.bookLists[0].recommended_books_next_cursor).toBe('o12');const later=await publicBooksProjection(runtime,handle,24,'o24','rich');expect(later?.bookLists[0].recommended_books).toHaveLength(6);expect(later?.bookLists[0].recommended_books_next_cursor).toBeNull();expect(later?.bookLists[0].recommended_books[5]).toMatchObject({title:'Book 29',volume_id:'',isbn_10:'123456789X',language_tag:'en',published_date:'2020-03',user_recommendation_note:'<p>Rich 😀</p>'});});
it('discards an old committed snapshot when its list is hidden before the final authoritative revision query',async()=>{const wrapped={query:runtime.query.bind(runtime),connect:async()=>{const client=await runtime.connect();return{release:()=>client.release(),query:async(sql:string,values?:unknown[])=>{const result=await client.query(sql,values);if(sql==='COMMIT')await seed.query("UPDATE collections SET visibility='private',publication_state='draft' WHERE id=$1",[listId]);return result;}};}};try{expect(await publicBooksProjection(wrapped as never,handle,24,undefined,'rich')).toBeUndefined();expect(await publicBooksProjection(runtime,handle,24,undefined,'rich')).toBeUndefined();}finally{await seed.query("UPDATE collections SET visibility='public',publication_state='published' WHERE id=$1",[listId]);}expect((await publicBooksProjection(runtime,handle,24,undefined,'rich'))?.bookLists).toHaveLength(1);});

it('does not expose a pinned membership from a private list when the book is public in another list', async () => {
  const recommendation = (await seed.query<{ recommendation_id: string }>(
    "SELECT recommendation_id FROM collection_items WHERE collection_id = $1 AND display_order = 0",
    [listId],
  )).rows[0].recommendation_id;
  const publicListId = (await seed.query<{ id: string }>(
    "INSERT INTO collections(account_id,category,title,slug,visibility,publication_state,display_order) VALUES($1,'books','Other list','other-list','public','published',1) RETURNING id",
    [accountId],
  )).rows[0].id;

  try {
    await seed.query(
      "INSERT INTO collection_items(account_id,category,collection_id,recommendation_id,display_order) VALUES($1,'books',$2,$3,0)",
      [accountId, publicListId, recommendation],
    );
    await seed.query("UPDATE collections SET visibility='private' WHERE id=$1", [listId]);

    const category = await publicBooksProjection(runtime, handle, 12);
    expect(category?.bookLists).toHaveLength(1);
    expect(category?.bookLists[0].recommended_books[0].documentId).toBe(recommendation);
    expect(category?.topReads).toEqual([]);
  } finally {
    await seed.query("UPDATE collections SET visibility='public' WHERE id=$1", [listId]);
    await seed.query("DELETE FROM collection_items WHERE collection_id=$1", [publicListId]);
    await seed.query("DELETE FROM collections WHERE id=$1", [publicListId]);
  }
});
