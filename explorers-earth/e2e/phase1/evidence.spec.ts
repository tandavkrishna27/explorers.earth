import type { BrowserContext, Page } from '@playwright/test';
import { base, command, expect, origin, test } from './fixtures';
import { itinerary } from './guide-seed';

// The M0 inventory records only path shapes. Create all examples through the owner API.
// A previous slug is known to resolve only when this fixture explicitly renamed the list.
const projections = {
  movies: 'movieLists', books: 'bookLists', games: 'gameLists', apps: 'appLists',
  products: 'productLists', people: 'personLists', places: 'recommendationLists', guides: 'guides',
};
type Category = keyof typeof projections;
const roles = ['guest', 'other', 'owner'] as const;
type Role = typeof roles[number];
type Session = (role: Role) => Promise<BrowserContext>;
type List = {id: string; slug: string; title: string; revision: number; category: Category};
const secret = 'Unpublished jade notebook';
const previous = 'earlier-edition';

async function publish(ctx: BrowserContext, category: Category, rename = true): Promise<List> {
  const slug = rename ? 'latest-edition' : 'another-edition';
  const title = (rename ? 'Selected ' : 'Other ') + category;
  const response = await command(ctx.request, 'post', '/collections', {
    category, title, slug: rename ? previous : slug, visibility: 'public', publicationState: 'published',
  });
  expect(response.status()).toBe(201);
  const {collection} = await response.json();
  if (!rename) return collection;
  const changed = await command(ctx.request, 'patch', '/collections/' + collection.id, {
    expectedRevision: collection.revision, slug,
  });
  expect(changed.status()).toBe(200);
  const updated = (await changed.json()).collection;
  expect(updated).toMatchObject({id: collection.id, category, title, slug});
  return updated;
}

async function open(page: Page, path: string, status: number, preview?: string) {
  const response = await page.goto(path);
  if (!response) throw Error('No browser document');
  expect(response.status()).toBe(status);
  expect(response.request().redirectedFrom()).toBeNull();
  expect(response.headers()['cache-control']).toBe('no-store');
  const html = await response.text();
  expect(html).toContain('property="og:url" content="' + origin + (status === 404 ? '/404' : path) + '"');
  expect(html).toContain('property="og:title" content="' + (preview ? preview + ' · Phase One · explorers' : 'explorers') + '"');
  expect(html).not.toContain(secret);
  return response.status();
}

async function checkRoute(ctx: BrowserContext, role: Role, handle: string, list: List,
  kind: 'current'|'previous'|'unknown'|'held', options: {denied?: boolean; movedTo?: string} = {}) {
  const slug = kind === 'previous' ? previous : kind === 'unknown' ? 'never-assigned' : list.slug;
  const suffix = '/' + list.category + '/' + slug;
  const path = '/' + handle + suffix;
  const finalPath = '/' + (options.movedTo ?? handle) + suffix;
  const detail = '/profiles/' + handle + '/recommendations' + suffix;
  const answer = await ctx.request.get(base + detail, {maxRedirects: 0});
  expect(answer.status()).toBe(options.movedTo ? 308 : options.denied ? 404 : 200);
  if (options.movedTo) {
    expect(answer.headers().location).toBe(base + '/profiles/' + options.movedTo + '/recommendations' + suffix);
  } else if (options.denied) {
    expect(await answer.json()).toEqual({version: 'explorers-public-error/v1', error: {code: 'NOT_FOUND'}});
  } else {
    const rows = (await answer.json())[projections[list.category]];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject(list.category === 'games'
      ? {id: list.id, slug: list.slug, title: list.title}
      : {documentId: list.id, slug: list.slug, [list.category === 'guides' ? 'Title' : 'List_Name']: list.title});
  }

  const page = await ctx.newPage();
  // A held handle currently returns neutral HTML. The SPA follows its shell's API redirect.
  const neutral = options.denied || options.movedTo;
  const document = await open(page, path, neutral ? 404 : 200, neutral ? undefined : list.title);
  if (options.denied) {
    await expect(page.getByText('List not found or not published.')).toBeVisible();
    expect(await page.content()).not.toContain(list.title);
  } else {
    await expect(page.getByRole('heading', {name: list.title, exact: true}).first()).toBeVisible();
  }
  await expect(page).toHaveURL(finalPath);
  expect(await page.content()).not.toContain(secret);
  record(role, kind, document, answer.status(), page.url() === origin + path ? 'same' : 'new-handle');
  await page.close();
}

function record(role: Role, kind: string, html: number, api: number, destination: string) {
  test.info().annotations.push({type: 'route', description: [role, kind, html, api, destination].join(' ')});
}

async function compare(session: Session, handle: string, list: List, denied = false) {
  for (const role of roles) {
    for (const kind of ['current', 'previous'] as const) {
      await test.step(role + ' ' + kind, async () => {
        await checkRoute(await session(role), role, handle, list, kind, {denied});
      });
    }
  }
}

for (const category of Object.keys(projections) as Category[]) {
  test('[G01] ' + category + ' current and previous slugs', async ({session, owner}) => {
    const list = await publish(await session('owner'), category);
    await compare(session, owner.handle, list);
  });
}

test('[G01] second apps list and unknown slug', async ({session, owner}) => {
  const author = await session('owner');
  await publish(author, 'apps');
  const list = await publish(author, 'apps', false);
  for (const role of roles) {
    await checkRoute(await session(role), role, owner.handle, list, 'current');
    await checkRoute(await session(role), role, owner.handle, list, 'unknown', {denied: true});
  }
});

test('[G01] held handle', async ({session, owner}) => {
  const author = await session('owner');
  const list = await publish(author, 'books');
  const {account} = await (await author.request.get(base + '/me')).json();
  const movedTo = 'moved' + owner.handle;
  const changed = await author.request.patch(base + '/account', {
    headers: {Origin: origin, 'Idempotency-Key': crypto.randomUUID(), 'X-Expected-Profile': account.id},
    data: {expectedRevision: account.revision, handle: movedTo}, maxRedirects: 0,
  });
  expect(changed.status()).toBe(200);
  for (const role of roles) {
    await checkRoute(role === 'owner' ? author : await session(role), role, owner.handle, list, 'held', {movedTo});
  }
});

async function hide(author: BrowserContext): Promise<List> {
  const list = await publish(author, 'apps');
  const response = await command(author.request, 'patch', '/collections/' + list.id, {
    expectedRevision: list.revision, visibility: 'private', title: secret,
  });
  expect(response.status()).toBe(200);
  const hidden = (await response.json()).collection;
  expect(hidden).toMatchObject({id: list.id, title: secret, visibility: 'private'});
  return hidden;
}

test('[G01] private list and previous slug', async ({session, owner}) => {
  const list = await hide(await session('owner'));
  await compare(session, owner.handle, list, true);
});

test('[G01] protected routes', async ({session}) => {
  test.setTimeout(180_000);
  const list = await hide(await session('owner'));
  for (const role of roles) {
    const ctx = await session(role);
    const me = await ctx.request.get(base + '/me', {maxRedirects: 0});
    expect(me.status()).toBe(role === 'guest' ? 401 : 200);
    const read = await ctx.request.get(base + '/collections/' + list.id, {maxRedirects: 0});
    expect(read.status()).toBe({guest: 401, other: 404, owner: 200}[role]);
    if (role === 'owner') expect((await read.json()).collection).toMatchObject({id: list.id, title: secret});
    else expect(await read.text()).not.toContain(secret);
    for (const kind of ['home', 'profile', 'recommendations', 'analytics', 'settings', 'editor']) {
      const page = await ctx.newPage();
      const path = kind === 'editor' ? '/recommendations/apps/' + list.id : '/' + kind;
      const document = await open(page, path, 200);
      if (role === 'guest') {
        await expect(page.getByRole('button', {name: /Google/})).toBeVisible();
        await expect(page.locator('#dashboard-sidebar')).toHaveCount(0);
      } else {
        await expect(page.locator('#dashboard-sidebar')).toBeVisible();
        if (kind === 'editor' && role === 'owner') await expect(page.locator('body')).toContainText(secret);
        if (kind === 'editor' && role === 'other') await expect(page.getByRole('alert').filter({hasText: /list didn't load/i})).toBeVisible();
      }
      if (role !== 'owner') expect(await page.content()).not.toContain(secret);
      await expect(page).toHaveURL(role === 'guest' ? '/login' : path);
      record(role, kind, document, kind === 'editor' ? read.status() : me.status(), page.url() === origin + path ? 'same' : 'login');
      await page.close();
    }
  }
});

test('[G05] profile appearance and category visibility', async ({session, owner}) => {
  const author = await session('owner');
  const guest = await session('guest');
  const books = await publish(author, 'books');
  const apps = await publish(author, 'apps');
  const profile = '/' + owner.handle;
  const path = profile + '/books/' + books.slug;
  const getAccount = async () => {
    const response = await author.request.get(base + '/me');
    expect(response.status()).toBe(200);
    return (await response.json()).account;
  };
  const initial = await getAccount();
  const visitor = await guest.newPage();
  const detail = await guest.newPage();
  await open(detail, path, 200, books.title);
  await visitor.goto(profile);
  const update = async (displayName:string, themeSettings:object, visible:boolean) => {
    const {revision, id} = await getAccount();
    const categories = initial.categories.map((item:{category:string; isPublic:boolean}) =>
      item.category==='books' ? {...item,isPublic:visible} : item);
    const result = await author.request.patch(base + '/account', {
      headers:{Origin:origin, 'Idempotency-Key':crypto.randomUUID(), 'X-Expected-Profile':id},
      data:{expectedRevision:revision,displayName,themeSettings,categories}, maxRedirects:0,
    });
    expect(result.status()).toBe(200);
    const current = await getAccount();
    expect(current).toMatchObject({displayName,themeSettings});
    expect(current.categories).toContainEqual(expect.objectContaining({category:'books',isPublic:visible}));
    const preview = await visitor.reload();
    expect(preview?.status()).toBe(200);
    expect(await preview!.text()).toContain(displayName);
    await expect(visitor.getByText(displayName,{exact:true}).first()).toBeVisible();
    const view = await guest.request.get(base + '/profiles' + profile);
    expect(view.status()).toBe(200);
    const publicData = await view.json();
    expect(publicData.Account_Name).toBe(displayName);
    expect(publicData.social_media.theme_settings).toEqual(current.themeSettings);
    const route = base + '/profiles' + profile + '/recommendations/';
    expect((await guest.request.get(route+'apps/'+apps.slug)).status()).toBe(200);
    expect((await guest.request.get(route+'books/'+books.slug)).status()).toBe(visible ? 200 : 404);
    // A visibility change can navigate an open tab back to the profile.
    // Reopen the original deep link to check its own preview and response.
    const refreshed = await detail.goto(path);
    expect(refreshed?.status(),refreshed?.url()).toBe(visible ? 200 : 404);
    expect((await refreshed!.text()).includes(books.title)).toBe(visible);
    if (!visible) {
      await expect(detail).toHaveURL(profile);
      await expect(detail.getByText(displayName,{exact:true}).first()).toBeVisible();
      expect(await detail.content()).not.toContain(books.title);
    } else {
      await expect(detail.getByRole('heading',{name:books.title,exact:true}).first()).toBeVisible();
    }
  };
  await update('Edited publisher',{preset:'cinematic-dark',recommendations:{layout:'grid',categoryOrder:['books','apps']}},true);
  await update('Hidden bookshelf',{preset:'sunset-glow',recommendations:{layout:'shelves',categoryOrder:['apps','books']}},false);
  await update(initial.displayName,initial.themeSettings,true);
});

async function filmFixture(ctx:BrowserContext,list:List) {
  const resolved=await command(ctx.request,'post','/entities/resolve',{category:'movies',kind:'manual',details:{title:'Silver light'}});
  const result=await command(ctx.request,'post','/recommendations',{category:'movies',collectionId:list.id,
    entityId:(await resolved.json()).entity.id,expectedCollectionRevision:list.revision,publicationState:'published'});
  expect(result.status()).toBe(201);
  return (await result.json()).recommendation;
}

async function changeList(ctx:BrowserContext,id:string,changes:object) {
  const path='/collections/'+id;
  const current=await ctx.request.get(base+path+'/editable?status=active');
  const result=await command(ctx.request,'patch',path,{expectedRevision:(await current.json()).collection.revision,...changes});
  expect(result.status()).toBe(200);
}

test('[G03] discover renamed lists and remove private pins',async({session,owner})=>{
  const ctx=await session('owner'), guest=await session('guest');
  const list=await publish(ctx,'movies'), film=await filmFixture(ctx,list);
  const pins='/categories/movies/top-picks';
  const page=await (await ctx.request.get(base+pins)).json();
  const pin=await command(ctx.request,'put',pins,{expectedCategoryRevision:page.snapshot,expectedPinRevision:page.pinRevision,
    orderedPins:[{collectionId:list.id,recommendationId:film.id}]});
  expect(pin.status()).toBe(200);
  const path=base+'/profiles/'+owner.handle+'/recommendations/movies';
  async function check(visible:boolean) {
    const result=await guest.request.get(path);
    expect(result.status()).toBe(200);
    const data=await result.json();
    expect(data.movieLists.some((item:List)=>item.slug===list.slug)).toBe(visible);
    expect(JSON.stringify(data.topPicks).includes(film.id)).toBe(visible);
    for(const slug of [list.slug,previous]) {
      const answer=await guest.request.get(path+'/'+slug);
      expect(answer.status()).toBe(visible?200:404);
      expect((await answer.text()).includes(film.id)).toBe(visible);
    }
  }
  await check(true);
  await changeList(ctx,list.id,{visibility:'private'});
  await check(false);
  await changeList(ctx,list.id,{visibility:'public'});
  await check(true);
  await changeList(ctx,list.id,{publicationState:'draft',visibility:'private'});
  await check(false);
  await checkRoute(guest,'guest',owner.handle,list,'previous',{denied:true});
});

test('[G04] remove disposable Guide item, link, day and collection with recovery',async({session})=>{
  test.setTimeout(180_000);
  const ctx=await session('owner');
  const guide=await itinerary(ctx);
  const stopName='G04 removable mapped stop';
  await guide.add(1,{kind:'note',timeLabel:null,text:stopName});
  // Reload the current revision before the second write; setup helpers can
  // share a stale revision after concurrent revision-bearing commands.
  const guideState=await ctx.request.get(`${base}/collections/${guide.id}/guide`);
  expect(guideState.ok()).toBeTruthy();
  const currentGuide=(await guideState.json()).guide;
  const appendResponse=await command(ctx.request,'post',`/collections/${guide.id}/guide/days/${currentGuide.sections[0].id}/items`,{revision:currentGuide.revision,item:{kind:'note',timeLabel:null,text:'G04 retained note'}});
  expect(appendResponse.status()).toBe(201);
  const childResponse=await command(ctx.request,'post','/collections',{category:'books',title:'G04 linked reading list',slug:'g04-linked-reading-list'});
  expect(childResponse.status()).toBe(201);
  const child=(await childResponse.json()).collection;
  const page=await ctx.newPage();
  await page.goto(guide.path);
  const manage=()=>page.getByRole('tab',{name:'Manage',exact:true});
  const plan=()=>page.getByRole('tab',{name:'Plan',exact:true});
  const relatedLists=page.getByRole('region',{name:'Related lists',exact:true});
  await plan().click();
  await expect(relatedLists.getByRole('button',{name:'Attach',exact:true})).toBeVisible();
  const linkMutation=(response:{request():{method():string};url():string})=>response.request().method()==='POST'&&new URL(response.url()).pathname===`${base}/collections/${guide.id}/links`;
  const editable=async(id:string)=>(await (await ctx.request.get(`${base}/collections/${id}/editable?status=active`)).json()).collection;
  await relatedLists.getByRole('button',{name:'Attach',exact:true}).click();
  await page.getByRole('dialog',{name:'Attach a list'}).getByRole('button',{name:'Cancel',exact:true}).click();
  expect((await editable(guide.id)).linkedLists).toHaveLength(0);
  const panel=page;
  await relatedLists.getByRole('button',{name:'Attach',exact:true}).click();
  const attached=page.waitForResponse(linkMutation);
  await page.getByRole('dialog',{name:'Attach a list'}).getByRole('option',{name:child.title,exact:true}).click();
  expect((await attached).status()).toBe(201);
  await expect(relatedLists.getByRole('button',{name:'Detach '+child.title,exact:true})).toBeVisible();

  // Cancel the permanent-delete confirmation and prove the collection and link remain intact.
  await manage().click();
  await panel.getByRole('button',{name:'Delete permanently'}).click();
  await panel.getByRole('button',{name:'Cancel',exact:true}).click();
  let current=await editable(guide.id);
  expect(current.linkedLists.map((row:{collection:{id:string}})=>row.collection.id)).toContain(child.id);
  expect((await editable(child.id)).id).toBe(child.id);

  // A link detaches reversibly with Undo; the linked collection remains independently readable.
  await plan().click();
  const detach=async()=>{
    const pending=page.waitForResponse(response=>response.request().method()==='DELETE'&&new URL(response.url()).pathname.includes('/links/'));
    await relatedLists.getByRole('button',{name:'Detach '+child.title,exact:true}).click();
    expect((await pending).status()).toBe(200);
  };
  await detach();
  current=await editable(guide.id);
  expect(current.linkedLists).toHaveLength(0);
  expect((await editable(child.id)).id).toBe(child.id);
  const linkUndo=page.waitForResponse(linkMutation);
  await page.getByRole('button',{name:'Undo',exact:true}).last().click({force:true});
  expect((await linkUndo).status()).toBe(201);
  await expect(relatedLists.getByRole('button',{name:'Detach '+child.title,exact:true})).toBeVisible();
  await detach();

  // Remove and recover an item, then remove it finally; its sibling note and day identity survive.
  await page.reload();
  await page.getByRole('tab',{name:'Plan',exact:true}).click();
  const aggregate=async()=>(await (await ctx.request.get(`${base}/collections/${guide.id}/guide`)).json()).guide;
  let saved=await aggregate();
  const dayId=saved.sections[0].id;
  expect(saved.sections[0].blocks.items.map((item:{kind:string})=>item.kind)).toEqual(['note','note']);
  const itemActions=page.getByRole('region',{name:'Day 1',exact:true}).getByRole('button',{name:'Actions for '+stopName});
  const removeItem=async()=>{await itemActions.click();const pending=page.waitForResponse(response=>response.request().method()==='DELETE'&&new URL(response.url()).pathname.includes('/guide/days/'));await page.getByRole('menuitem',{name:'Remove from guide'}).click();expect((await pending).status()).toBe(200);};
  await removeItem();
  saved=await aggregate();
  expect(saved.sections[0].id).toBe(dayId);
  expect(saved.sections[0].blocks.items.map((item:{kind:string;text?:string})=>item.text)).toEqual(['G04 retained note']);
  const itemUndo=page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname===`${base}/collections/${guide.id}/guide/days/${dayId}/items`);
  await page.getByRole('button',{name:'Undo',exact:true}).last().click({force:true});
  expect((await itemUndo).status()).toBe(201);
  saved=await aggregate();
  expect(saved.sections[0].blocks.items).toHaveLength(2);
  await removeItem();

  // Day deletion is undoable while the itinerary retains at least one day.
  const stageTwo=page.getByRole('region',{name:'Day 2',exact:true});
  const deleteDay=async()=>{
   await stageTwo.getByRole('button',{name:'Day 2 options'}).click();
   await page.getByRole('menuitem',{name:'Delete day'}).click();
   const confirmation=page.getByRole('dialog',{name:'Remove Day 2?'});
   await expect(confirmation).toBeVisible();
   const pending=page.waitForResponse(response=>response.request().method()==='DELETE'&&new URL(response.url()).pathname.includes('/guide/days/'));
   await confirmation.getByRole('button',{name:'Remove day',exact:true}).click();
   expect((await pending).status()).toBe(200);
  };
  const beforeDays=(await aggregate()).sections.map((section:{id:string})=>section.id);
  await deleteDay();
  saved=await aggregate();
  expect(saved.sections.map((section:{id:string})=>section.id)).toEqual([beforeDays[0]]);
  const restoreDay=page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname===`${base}/collections/${guide.id}/guide/days`);
  await page.getByRole('listitem').filter({hasText:'Day deleted'}).getByRole('button',{name:'Undo',exact:true}).click({force:true});
  expect((await restoreDay).status()).toBe(201);
  saved=await aggregate();
  expect(saved.sections.map((section:{id:string})=>section.id)).toHaveLength(2);
  await deleteDay();
  saved=await aggregate();
  expect(saved.sections.map((section:{id:string})=>section.id)).toEqual([beforeDays[0]]);

  // Archive removes the disposable collection from active owners and Restore recovers the same ID.
  await manage().click();
  await panel.getByRole('button',{name:'Archive Guide'}).click();
  const archived=page.waitForResponse(response=>response.request().method()==='DELETE'&&new URL(response.url()).pathname===`${base}/collections/${guide.id}`);
  await page.getByRole('dialog',{name:'Archive Guide?'}).getByRole('button',{name:'Archive',exact:true}).click();
  expect((await archived).status()).toBe(200);
  expect((await ctx.request.get(`${base}/collections/${guide.id}/editable?status=active`)).status()).toBe(404);
  await page.goto('/recommendations/guides');
  await page.getByRole('radio',{name:'Archived',exact:true}).click();
  const archivedRow=page.getByTestId('archived-lists').getByRole('listitem').filter({hasText:'Two days'});
  const restoreResponse=page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname===`${base}/collections/${guide.id}/restore`);
  await archivedRow.getByRole('button',{name:'Restore',exact:true}).click();
  expect((await restoreResponse).status()).toBe(200);
  const restored=await editable(guide.id);
  expect(restored.id).toBe(guide.id);
  expect(restored.linkedLists).toHaveLength(0);
  expect((await aggregate()).sections.map((section:{id:string})=>section.id)).toEqual([beforeDays[0]]);
  await page.close();
});

test('[G07] recheck ordered movie images after visibility changes',async({session,owner})=>{
  const ctx=await session('owner'),guest=await session('guest');
  const list=await publish(ctx,'movies'), film=await filmFixture(ctx,list);
  const page=await ctx.newPage();
  const upload=(data:Buffer,type='image/png')=>ctx.request.post(base+'/media',{headers:{
    Origin:origin,'Content-Type':type,'X-Media-Purpose':'recommendation','X-File-Name':'test.png'},data});
  const bad=await upload(Buffer.from('invalid'),'text/plain');
  expect(bad.status()).toBe(422);
  expect(await bad.text()).toContain('JPEG');
  const oversized=await upload(Buffer.alloc(5242881));
  expect(oversized.status()).toBe(422);
  expect(await oversized.text()).toContain('5 MB');
  const ids:string[]=[];
  for(const color of ['green','blue','orange']) {
    await page.setContent('<body style="background:'+color+'"></body>');
    const bytes=await page.screenshot({clip:{x:0,y:0,width:32,height:32}});
    const response=await upload(bytes);
    expect(response.status()).toBe(201);
    ids.push((await response.json()).media.id);
  }
  const path=base+'/profiles/'+owner.handle+'/recommendations/movies/'+list.slug;
  const media=(id:string)=>guest.request.get(base+'/media/'+id+'/content');
  const attach=async(mediaIds:string[])=>{
    const result=await command(ctx.request,'patch','/recommendations/'+film.id,{expectedRevision:film.revision,mediaIds});
    expect(result.status()).toBe(200);
    film.revision=(await result.json()).recommendation.revision;
    const data=await (await guest.request.get(path)).json();
    expect(data.movieLists[0].recommended_movies[0].Media.map((m:{documentId:string})=>m.documentId)).toEqual(mediaIds);
    for(const id of ids) expect((await media(id)).status()).toBe(mediaIds.includes(id)?200:404);
  };
  const [a,b,c]=ids;
  const invalid=await command(ctx.request,'patch','/recommendations/'+film.id,{expectedRevision:film.revision,mediaIds:[a,a]});
  expect(invalid.ok()).toBe(false);
  await attach([a,b]);
  await attach([b,a]);
  await attach([c,a]);
  await attach([c]);
  await changeList(ctx,list.id,{visibility:'private'});
  expect((await media(c)).status()).toBe(404);
  expect((await guest.request.get(path)).status()).toBe(404);
  await changeList(ctx,list.id,{visibility:'public'});
  expect((await media(c)).status()).toBe(200);
  await attach([]);
});
