import {base, command, test, expect} from './fixtures';
import {GUIDE_SECTION_BLOCK_V3, guideEmptySectionBlocks} from '../../../tunes/shared/explorersGuideContract';
import {itinerary, nairobi, visit} from './guide-seed';

test('[UAT-001] ordered pins and retry', async ({session, snapshot, owner}) => {
 const ctx = await session('owner');
 const guide = await itinerary(ctx, true);
 await guide.add(1, visit('Meridian', 0));
 await guide.add(2, visit('East', 115.2));
 await nairobi(ctx);
 const rows = (await snapshot('UAT-001', 'ordered pins and retry')).sections.filter(s => s.collection_id === guide.id);
 const ids = rows.flatMap(s => s.blocks.items.map(item => (item as {localId: string}).localId));
 expect(ids).toHaveLength(2);
 const publicRead = await ctx.request.get(base + '/profiles/' + owner.handle + '/recommendations/guides/two-days');
 expect(publicRead.status()).toBe(200);
 const publicSections = (await publicRead.json()).guides[0].guide_sections;
 expect(publicSections.map((section: any) => section.Timeline.morning[0].geometry.location))
  .toEqual([{lat: 1, lng: 0}, {lat: 1, lng: 115.2}]);
 const page = await (await session('guest')).newPage();
 await page.goto('/' + owner.handle + '/guides/two-days');
 const launch = page.getByRole('button', {name: 'Map View', exact: true});
 await launch.click();
 const map = page.locator('[data-public-guide-map-surface]');
 const pins = map.locator('[data-guide-pin]');
 await expect(pins).toHaveCount(2);
 expect(await pins.evaluateAll(nodes => nodes.map(n => n.getAttribute('data-guide-pin')))).toEqual(ids);
 await expect(map.locator('[data-lng="0"] [data-guide-pin]')).toHaveCount(1);
 await map.getByRole('button', {name: 'Day 2', exact: true}).click();
 await expect(pins).toHaveCount(1);
 await expect(pins).toHaveAttribute('data-guide-pin', ids[1]);
 await pins.click();
 await expect(pins).toHaveAttribute('data-selected', 'true');
 await expect(page.getByRole('dialog', {name: 'East'})).toBeVisible();
 await page.keyboard.press('Escape');
 await expect(page.getByRole('dialog', {name: 'East'})).toHaveCount(0);
 await expect(pins).toHaveAttribute('data-selected', 'true');
 await map.getByRole('button', {name: 'Expand map'}).click();
 const fullscreen = page.locator('[data-public-guide-map-portal]');
 const fullscreenPins = fullscreen.locator('[data-guide-pin]');
 await expect(fullscreenPins).toHaveCount(1);
 await expect(fullscreenPins).toHaveAttribute('data-guide-pin', ids[1]);
 await expect(fullscreenPins).toHaveAttribute('data-selected', 'true');
 await fullscreen.getByRole('button', {name: 'Exit fullscreen map'}).click();
 await expect(fullscreen).toHaveCount(0);
 await expect(pins).toHaveAttribute('data-selected', 'true');
 await map.getByRole('button', {name: 'List View'}).click();
 await expect(launch).toBeFocused();
 await launch.click();
 await page.reload();
 await expect(pins).toHaveAttribute('data-selected', 'true');
 await page.evaluate(() => {
  const failure = (window as Window & {gm_authFailure?: () => void}).gm_authFailure;
  if (!failure) throw Error('Missing map failure handler');
  failure();
 });
 await expect(map.getByRole('list')).toContainText('East');
 await expect(pins).toHaveCount(0);
 await map.getByRole('button', {name: 'Retry'}).click();
 await expect(pins).toHaveCount(1);
 await expect(pins).toHaveAttribute('data-guide-pin', ids[1]);
 await expect(pins).toHaveAttribute('data-selected', 'true');
 await page.goto('/' + owner.handle + '/places/nairobi-kenya/map');
 await expect(page.locator('[data-lng="36.82"]')).toBeVisible();

 const first=visit('Harbor',0);
 const second=visit('Harbor return',0);
 const created=await command(ctx.request,'post','/guides',{
  title:'Versioned visits',description:null,details:{
   guideType:'itinerary',numberOfDays:1,multiCity:false,estimatedBudget:null,budgetCurrency:null,budgetType:null,
   budgetTier:null,startDate:null,bestTimeToVisit:[],categories:[],tags:[],tipsNotes:null,
   place:{name:null,address:null,placeId:null,rating:null,ratingsCount:null,lat:null,lng:null},locationEntityId:null,
  },
  sections:[{title:'Harbor day',description:null,blocks:{...guideEmptySectionBlocks,version:GUIDE_SECTION_BLOCK_V3,
   items:[{...first,localId:'first',place:{...first.place,localId:'first'}},
    {...second,localId:'return',place:{...second.place,localId:'return',placeId:first.place.placeId}}]}}],
 });
 expect(created.ok(),await created.text()).toBe(true);
 const versioned=await created.json();
 const publish=await command(ctx.request,'patch','/collections/'+versioned.collectionId,{
  expectedRevision:versioned.collectionRevision,visibility:'public',publicationState:'published',
 });
 expect(publish.ok(),await publish.text()).toBe(true);
 const slug='versioned-visits-'+versioned.collectionId.slice(0,12);
 const versionedRead=await ctx.request.get(base+'/profiles/'+owner.handle+'/recommendations/guides/'+slug);
 expect(versionedRead.ok()).toBe(true);
 expect((await versionedRead.json()).guides[0].guide_sections[0].Plan_Items).toHaveLength(2);
 await page.goto('/'+owner.handle+'/guides/'+slug);
 const rail=page.getByRole('navigation',{name:'Guide itinerary days'});
 await rail.getByRole('button',{name:'Day 1',exact:true}).click();
 const visitButton=page.getByRole('button',{name:'View details for Harbor return',exact:true});
 await visitButton.focus();
 await page.keyboard.press('Enter');
 await expect(page.getByRole('dialog',{name:'Harbor return',exact:true})).toBeVisible();
 await page.keyboard.press('Escape');
 await expect(visitButton).toBeFocused();
 await expect(rail.getByRole('button',{name:'Day 1',exact:true})).toHaveAttribute('aria-pressed','true');
});

test('[UAT-013] opaque place slug', async ({session, owner}) => {
 const {recommendationId} = await nairobi(await session('owner'));
 const list = '/' + owner.handle + '/places/nairobi-kenya';
 const page = await (await session('guest')).newPage();
 await page.goto(list);
 await page.getByRole('button', {name: 'Map View'}).click();
 await expect(page).toHaveURL(list + '/map');
 await page.reload();
 await page.locator('[data-lng="36.82"]').click();
 await page.getByRole('button', {name: 'List View'}).click();
 await expect(page).toHaveURL(list + '?item=' + recommendationId);
 await expect(page.getByRole('dialog', {name: 'Place details'})).toContainText('Chosen venue');
 await page.goBack();
 await expect(page).toHaveURL(list + '/map?item=' + recommendationId);
 await page.goto(list + '/placesmap');
 await page.getByRole('button', {name: 'List View'}).click();
 await expect(page).toHaveURL(list);
});
