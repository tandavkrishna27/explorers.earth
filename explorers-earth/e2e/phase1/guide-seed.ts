import type {BrowserContext} from '@playwright/test';
import {base, command, expect} from './fixtures';

type Guide = {collectionId: string; revision: number; sections: Array<{id: string}>};
const published = {visibility: 'public', publicationState: 'published'};

async function write(ctx: BrowserContext, path: string, body: object, method: 'post'|'patch' = 'post') {
 const response = await command(ctx.request, method, path, body);
 expect(response.ok(), method + ' ' + path + ' returned ' + response.status()).toBeTruthy();
 return response.json();
}

export async function nairobi(ctx: BrowserContext) {
 const {collection} = await write(ctx, '/collections', {category: 'places', title: 'Nairobi', slug: 'nairobi-kenya', ...published});
 const {entity} = await write(ctx, '/entities/resolve', {kind: 'manual', category: 'places',
  details: {title: 'Original venue', latitude: -1.28, longitude: 36.82}});
 const {recommendation} = await write(ctx, '/recommendations', {category: 'places', entityId: entity.id,
  collectionId: collection.id, expectedCollectionRevision: collection.revision, publicationState: 'published'});
 await write(ctx, '/recommendations/' + recommendation.id,
  {expectedRevision: recommendation.revision, displayOverrides: {title: 'Chosen venue'}}, 'patch');
 return {collectionId: collection.id as string, recommendationId: recommendation.id as string};
}

export function visit(name: string, lng: number) {
 return {kind: 'place', timeLabel: 'morning', place: {
  localId: 'new', placeId: 'fixture-' + name, name, formattedAddress: null, geometry: {location: {lat: 1, lng}},
  types: [], tips: null, photos: [], priceLevel: null, priceRange: null, customBudget: null,
  budgetAmount: null, budgetCurrency: null, source: 'manual', verified: false,
 }};
}

export async function itinerary(ctx: BrowserContext, visible = false) {
 const {collection} = await write(ctx, '/collections', {category: 'guides', title: 'Two days', slug: 'two-days', ...(visible ? published : {})});
 const path = '/collections/' + collection.id + '/guide';
 const response = await ctx.request.get(base + path);
 expect(response.ok()).toBeTruthy();
 let guide: Guide = (await response.json()).guide;
 async function append(suffix: string, body: object) {
  guide = (await write(ctx, path + '/days' + suffix, {revision: guide.revision, ...body})).guide;
 }
 for (let day = guide.sections.length + 1; day <= 2; day++) await append('', {title: 'Stage ' + day});
 return {
  id: guide.collectionId,
  path: '/recommendations/guides/' + guide.collectionId,
  add: (day: number, item: object) => append('/' + guide.sections[day - 1].id + '/items', {item}),
 };
}
