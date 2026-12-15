import { checkViewer, signIn } from './google';
import { readFile } from 'node:fs/promises';
import jsQR from 'jsqr';
import type { BrowserContext, Page } from '@playwright/test';
import { base, command, expect, test } from './fixtures';

const hidden = 'Quiet orchard';
const published = 'Valley weather';
const removed = 'Unlisted trail';
const secret = 'Private field journal';
const otherTitle = 'Draft source';
const previewPath = (id: string) => `${base}/targets/collection/${id}/access`;

async function seed(ctx: BrowserContext) {
  const create = async (path: string, data: object) => {
    const reply = await command(ctx.request, 'post', path, data);
    expect(reply.ok(), `POST ${path} returned ${reply.status()}`).toBeTruthy();
    return reply.json();
  };
  const category = 'apps';
  const {collection: list} = await create('/collections', {category, title:'Field tools', slug:'field-tools'});
  const {collection: other} = await create('/collections', {category, title:otherTitle, slug:'draft-source'});
  for (const [index, title] of [hidden, published, removed].entries()) {
    const {entity} = await create('/entities/resolve', {
      kind: 'manual', category, details: {title, appUrl: `https://example.invalid/field-${index}`},
    });
    const current = await ctx.request.get(`${base}/collections/${list.id}/editable?status=active`);
    expect(current.status()).toBe(200);
    const {recommendation} = await create('/recommendations', {
      category, entityId:entity.id, collectionId:list.id, publicationState:'draft',
      expectedCollectionRevision:(await current.json()).collection.revision,
      ...(title === hidden && {note:{version:1, format:'quill-html', html:'<p>' + secret + '</p>'}}),
    });
    // Removing a connection must leave the recommendation in its other list.
    // A second private membership for the public item must stay private too.
    if (title !== hidden) {
      const {membership} = await create(`/collections/${other.id}/memberships/${recommendation.id}`, {
        expectedCollectionRevision:other.revision, expectedRecommendationRevision:recommendation.revision,
      });
      other.revision = membership.collection.revision;
    }
  }
  return {list, other};
}

async function changeStatus(page: Page, action: 'Public'|'Draft') {
  await page.getByRole('button', {name:/Visibility:/}).click();
  await page.getByRole('menuitemradio', {name:new RegExp(action)}).click();
  const review = page.getByRole('dialog', {name:'Review visibility'});
  await expect(review).toBeVisible();
  return review;
}

function assertOmissions(text: string) {
  for (const value of [hidden, secret, removed, otherTitle, 'draft-source']) expect(text).not.toContain(value);
}

test('[A03] list access review and revocation', async ({session, owner}) => {
  const author = await session('owner');
  const guest = await session('guest');
  const otherUser = await session('other');
  const {list, other} = await seed(author);
  const path = `/${owner.handle}/apps/${list.slug}`;
  const detail = `${base}/profiles/${owner.handle}/recommendations/apps/${list.slug}`;
  const access = previewPath(list.id);
  const guestRead = async (ctx: BrowserContext, status: 404|200) => {
    const reply = await ctx.request.get(detail, {maxRedirects:0});
    expect(reply.status()).toBe(status);
    assertOmissions(await reply.text());
    if (status === 404) {
      expect(await reply.text()).not.toContain(published);
      expect(await reply.text()).not.toContain(list.title);
      return;
    }
    const {appLists} = await reply.json();
    expect(appLists).toHaveLength(1);
    expect(appLists[0].recommended_apps).toHaveLength(1);
    expect(appLists[0].recommended_apps[0]).toMatchObject({title:published, app_list:{documentId:list.id}});
  };
  await guestRead(guest, 404);
  const denied = await otherUser.request.get(access);
  expect(denied.status()).toBe(404);
  assertOmissions(await denied.text());

  const page = await author.newPage();
  await page.goto('/recommendations/apps/' + list.id);
  const preview = page.waitForResponse(r => new URL(r.url()).pathname === access);
  const review = await changeStatus(page, 'Public');
  const checked = await preview;
  expect(checked.status()).toBe(200);
  expect(checked.headers()['cache-control']).toContain('no-store');
  const policy = await checked.json();
  const group = (title: string) => review.getByRole('group', {name:title});
  for (const title of [hidden, published, removed]) await expect(group(title).getByRole('radio', {name:'Keep hidden'})).toBeChecked();
  await expect(group(hidden).getByRole('radio', {name:'Remove connection'})).toHaveCount(0);
  await group(published).getByRole('radio', {name:'Change visibility'}).check();
  await group(removed).getByRole('radio', {name:'Remove connection'}).check();
  await guestRead(guest, 404);

  const patch = () => page.waitForResponse(r => r.request().method() === 'PATCH' &&
    new URL(r.url()).pathname === `${base}/targets/${policy.targetId}/access`);
  const release = patch();
  await review.getByRole('button', {name:'Publish',exact:true}).click();
  const saved = await release;
  expect(saved.status()).toBe(200);
  expect(saved.request().postDataJSON().connections).toHaveLength(2);
  await expect(review).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('button', {name:/Visibility: Public/})).toBeVisible();
  await page.getByRole('tab', {name:'Share',exact:true}).click();
  await expect(page.getByRole('group', {name:hidden}).getByRole('radio', {name:'Keep hidden'})).toBeChecked();
  await expect(page.getByRole('group', {name:removed})).toHaveCount(0);
  const retained = await author.request.get(previewPath(other.id));
  expect(retained.status()).toBe(200);
  expect((await retained.json()).connections).toEqual([expect.objectContaining({title:removed})]);

  for (const ctx of [guest, otherUser]) await guestRead(ctx, 200);
  const visitor = await guest.newPage();
  const document = await visitor.goto(path);
  expect(document?.status()).toBe(200);
  assertOmissions(await document!.text());
  await expect(visitor.getByText(published, {exact:true}).first()).toBeVisible();
  assertOmissions(await visitor.content());

  const unpublish = await changeStatus(page, 'Draft');
  const revoke = patch();
  await unpublish.getByRole('button', {name:'Make private draft'}).click();
  const revoked = await revoke;
  expect(revoked.status()).toBe(200);
  expect(await revoked.json()).toMatchObject({audience:'private', published:false});
  await expect(unpublish).toHaveCount(0);
  await guestRead(guest, 404);
  const now = await author.request.get(access);
  expect(now.status()).toBe(200);
  expect(await now.json()).toMatchObject({audience:'private', published:false});
  const current = await author.request.get(`${base}/collections/${list.id}/editable?status=active`);
  expect(current.status()).toBe(200);
  expect((await current.json()).collection).toMatchObject({visibility:'private', publicationState:'draft'});
  await expect(page.getByRole('button', {name:/Visibility:/})).toHaveAccessibleName('Visibility: Draft');
  await page.reload();
  await expect(page.getByRole('button', {name:/Visibility:/})).toHaveAccessibleName('Visibility: Draft');
  await page.getByRole('tab', {name:'Share',exact:true}).click();
  await expect(page.getByText(/no public link/)).toBeVisible();
  await expect(page.getByRole('button', {name:'Copy link'})).toHaveCount(0);
  for (const ctx of [guest, otherUser]) await guestRead(ctx, 404);
  const gone = await visitor.reload();
  expect(gone?.status()).toBe(404);
  await expect(visitor.getByText('List not found or not published.')).toBeVisible();
  expect(await visitor.content()).not.toContain(published);
  assertOmissions(await visitor.content());
});

async function shareList(ctx:BrowserContext, audience:'invited'|'link') {
  const {list}=await seed(ctx);
  const page=await ctx.newPage();
  await page.goto('/recommendations/apps/'+list.id);
  await page.getByRole('tab',{name:'Share',exact:true}).click();
  await page.getByLabel('Audience',{exact:true}).selectOption(audience);
  await page.getByRole('button',{name:'Save audience'}).click();
  await expect(page.getByRole('button',{name:audience==='link'?'Get link':'Invite by email'})).toBeVisible();
  return {page,list};
}

async function openRestricted(ctx:BrowserContext,url:string) {
  const page=await ctx.newPage();
  const response=await page.goto(url);
  expect(response?.status()).toBe(200);
  expect(await response!.text()).not.toContain('Field tools');
  await expect.poll(()=>new URL(page.url()).hash.length).toBe(0);
  return page;
}

async function unavailable(page:Page) {
  await expect(page.getByText(/Access unavailable/)).toBeVisible();
  expect(await page.content()).not.toContain('Field tools');
}

test('[A04] restricted list QR rotation',async({session})=>{
  const author=await session('owner');
  const {page}=await shareList(author,'link');
  const link=page.getByLabel('Restricted link');
  const button=(name:string)=>page.getByRole('button',{name,exact:true});
  await button('Get link').click();
  const url=await link.inputValue();
  expect(new URL(url).search).toBe('');
  const pending=page.waitForEvent('download');
  await button('Download QR').click();
  const download=await pending;
  const png=await readFile(await download.path());
  const image=await page.evaluate(async bytes=>{
    const img=new Image();
    img.src='data:image/png;base64,'+bytes;
    await img.decode();
    const canvas=document.createElement('canvas');
    canvas.width=img.width;
    canvas.height=img.height;
    const ctx=canvas.getContext('2d')!;
    ctx.drawImage(img,0,0);
    return {rgba:Array.from(ctx.getImageData(0,0,img.width,img.height).data),size:img.width};
  },png.toString('base64'));
  expect(jsQR(new Uint8ClampedArray(image.rgba),image.size,image.size)?.data===url).toBe(true);

  const guest=await session('guest');
  const visitor=await openRestricted(guest,url);
  await expect(visitor.getByRole('heading',{name:'Field tools'})).toBeVisible();
  assertOmissions(await visitor.content());
  await button('Rotate link').click();
  await expect.poll(async()=> (await link.inputValue())!==url).toBe(true);
  const rotated=await link.inputValue();
  await unavailable(await openRestricted(guest,url));
  await page.getByLabel('Audience',{exact:true}).selectOption('private');
  await expect(button('Download QR')).toHaveCount(0);
  await expect(button('Copy link')).toHaveCount(0);
  await button('Save audience').click();
  await expect(button('Save audience')).toHaveCount(0);
  await page.getByLabel('Audience',{exact:true}).selectOption('link');
  await button('Save audience').click();
  await button('Get link').click();
  await expect(link).toBeVisible();
  await unavailable(await openRestricted(guest,rotated));
  await unavailable(await openRestricted(guest,url));
  await visitor.reload();
  await unavailable(visitor);
});

async function sendInvite(page:Page,userId:string,role:'viewer'|'editor'){
  await page.getByLabel('Email address').fill(userId+'@example.invalid');
  await page.getByLabel('Invitation role').selectOption(role);
  await page.getByRole('button',{name:'Invite by email'}).click();
  await expect(page.getByText(role+' · pending',{exact:false})).toBeVisible();
}
const inviteUrl=(token:string)=>'/recommendations/invite#'+token;

test('[A05] individual list invitations',async({session,accounts,mail})=>{
  const author=await session('owner');
  const other=await session('other');
  const {page}=await shareList(author,'invited');
  // A new recipient only needs a verified login. Return to preview without
  // putting the secret in the callback or granting access implicitly.
  if (!accounts.visitorId) throw Error('Missing synthetic recipient');
  await sendInvite(page,accounts.visitorId,'viewer');
  const first=(await mail()).pending[0];
  const visitor=await openRestricted(await session('guest'),inviteUrl(first.token));
  await signIn(visitor,visitor.getByRole('button',{name:'Sign in with Google'}),accounts.callbackCode,
    '/recommendations/access/'+first.id+'?ref=invite');
  await expect(visitor.getByText(/invited as a viewer/)).toBeVisible();
  expect(await visitor.evaluate(()=>Object.keys(sessionStorage).some(k=>k.startsWith('invite-return-')))).toBe(false);
  const identity=await (await visitor.request.get(base+'/viewer')).json();
  await checkViewer(visitor,identity.loginId);
  expect((await mail()).grants).toBe(0);
  await visitor.getByRole('button',{name:'Accept'}).click();
  await visitor.getByRole('button',{name:'Give up viewer access'}).click();
  await expect(visitor.getByText(/You gave up this role/)).toBeVisible();
  await page.getByRole('button',{name:'Manage invitations'}).click();
  await expect(page.getByText(/viewer · revoked/)).toBeVisible();
  expect((await mail()).grants).toBe(0);
  await sendInvite(page,accounts.other.userId,'viewer');
  const original=(await mail()).pending[0];
  const guest=await session('guest');
  const unsigned=await openRestricted(guest,inviteUrl(original.token));
  await expect(unsigned.getByRole('button',{name:'Sign in with Google'})).toBeVisible();
  expect(await unsigned.content()).not.toContain('Field tools');
  await unavailable(await openRestricted(author,inviteUrl(original.token)));
  expect((await mail()).grants).toBe(0);
  await page.getByRole('button',{name:'Resend'}).click();
  await expect.poll(async()=> (await mail()).pending[0]?.generation).toBe(2);
  await unavailable(await openRestricted(other,inviteUrl(original.token)));
  const valid=await openRestricted(other,inviteUrl((await mail()).pending[0].token));
  await valid.getByRole('button',{name:'Decline'}).click();
  await expect(valid.getByText('Invitation declined.')).toBeVisible();
  expect((await mail()).grants).toBe(0);
  await sendInvite(page,accounts.other.userId,'editor');
  const editor=(await mail()).pending[0];
  const accept=await openRestricted(other,inviteUrl(editor.token));
  await expect(accept.getByText(/invited as an editor/)).toBeVisible();
  await accept.getByRole('button',{name:'Accept'}).click();
  await expect(accept).toHaveURL(/\/recommendations\/access\/[a-f0-9-]+$/);
  await expect(accept.getByRole('heading',{name:'Field tools'})).toBeVisible();
  await unavailable(await openRestricted(other,inviteUrl(editor.token)));
  expect((await mail()).grants).toBe(1);
  await page.getByRole('button',{name:'Manage invitations'}).click();
  await expect(page.getByText(/editor · accepted/)).toBeVisible();
  await page.getByRole('button',{name:'Revoke',exact:true}).click();
  await expect.poll(async()=> (await mail()).grants).toBe(0);
  await accept.reload();
  await unavailable(accept);
});

test('[A06] list invitation deadline',async({session,accounts,mail,expireInvitations})=>{
  const author=await session('owner');
  const other=await session('other');
  const {page}=await shareList(author,'invited');
  await sendInvite(page,accounts.other.userId,'editor');
  await sendInvite(page,accounts.other.userId,'viewer');
  const {pending}=await mail();
  const editor=await openRestricted(other,inviteUrl(pending.find(row=>row.role==='editor')!.token));
  await editor.getByRole('button',{name:'Accept'}).click();
  await expect(editor).toHaveURL(/\/recommendations\/access\/[a-f0-9-]+$/);
  const viewer=await openRestricted(other,inviteUrl(pending.find(row=>row.role==='viewer')!.token));
  await expect(viewer.getByRole('button',{name:'Accept'})).toBeVisible();
  await expireInvitations();
  await viewer.getByRole('button',{name:'Accept'}).click();
  await unavailable(viewer);
  await editor.reload();
  await expect(editor.getByRole('heading',{name:'Field tools'})).toBeVisible();
  await page.getByRole('button',{name:'Manage invitations'}).click();
  await expect(page.getByText(/viewer · expired/)).toBeVisible();
  await expect(page.getByText(/editor · accepted/)).toBeVisible();
  expect((await mail()).grants).toBe(1);
});

test('[G02] revocation across accounts',async({session,accounts,mail})=>{
  const author=await session('owner');
  const recipient=await session('other');
  const guest=await session('guest');
  const {page,list}=await shareList(author,'invited');
  const editable=base+'/collections/'+list.id+'/editable?status=active';
  const readOwner=async()=>{
    const response=await author.request.get(editable);
    expect(response.status()).toBe(200);
    return (await response.json()).collection;
  };
  const policy=await author.request.get(previewPath(list.id));
  expect(policy.status()).toBe(200);
  const {targetId}=await policy.json();
  const view=base+'/targets/'+targetId+'/view';
  const restricted='/recommendations/access/'+targetId;
  async function checkIsolation(accepted:boolean){
    const before=await readOwner();
    expect(before.title).toBe('Field tools');
    for(const ctx of [guest,recipient]){
      const response=await ctx.request.get(view);
      const allowed=accepted && ctx===recipient;
      expect(response.status()).toBe(ctx===guest ? 401 : allowed ? 200 : 404);
      const content=await response.text();
      expect(content.includes('Field tools')).toBe(allowed);
      expect(content).not.toContain(secret);
    }
    for(const path of [editable,previewPath(list.id)]){
      const read=await recipient.request.get(path);
      expect(read.status()).toBe(404);
      expect(await read.text()).not.toContain('Field tools');
    }
    const write=await command(recipient.request,'patch','/collections/'+list.id,{
      expectedRevision:before.revision,title:'Unauthorized rename',
    });
    expect(write.status()).toBe(404);
    expect(await readOwner()).toEqual(before);
  }
  await sendInvite(page,accounts.other.userId,'viewer');
  const invite=(await mail()).pending[0];
  await checkIsolation(false);
  await unavailable(await openRestricted(recipient,restricted));
  const access=await openRestricted(recipient,inviteUrl(invite.token));
  await access.getByRole('button',{name:'Accept'}).click();
  await expect(access.getByRole('heading',{name:'Field tools'})).toBeVisible();
  await checkIsolation(true);
  await page.getByRole('button',{name:'Manage invitations'}).click();
  await page.getByRole('button',{name:'Revoke',exact:true}).click();
  await expect.poll(async()=> (await mail()).grants).toBe(0);
  await checkIsolation(false);
  await access.reload();
  await unavailable(access);
  await unavailable(await openRestricted(recipient,inviteUrl(invite.token)));
});
