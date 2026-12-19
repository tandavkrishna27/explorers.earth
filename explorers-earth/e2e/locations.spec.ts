import { test, expect, type Browser, type Page } from '@playwright/test';
import { closeFixture, fixtureState, openFixture } from './setup/category-navigation';
import { bookFixtureId } from './setup/books-owner-content';
import { canonicalAccountFixture } from '../src/test/canonicalAccountFixture';
import { emptyPlaceContext, emptyPlaceDetails, placeEntityDtoSchema, resolveManualPlaceSchema, type PlaceEntityDto } from '../../tunes/shared/explorersPlaceContract';
import { createCollectionResultSchema, createCollectionSchema, createRecommendationSchema, recommendationCoreDtoSchema } from '../../tunes/shared/explorersContract';
import { editableOwnerRecommendationSchema, ownerRecommendationDtoSchema } from '../../tunes/shared/explorersOwnerContentContract';

async function installPlaceWrites(page: Page, onSaved?: (recommendation: {
  summary: unknown;
  detail: Record<string, unknown>;
}) => void) {
  const created: {
    entity?: ReturnType<typeof resolveManualPlaceSchema.parse>;
    recommendation?: ReturnType<typeof createRecommendationSchema.parse>;
    recommendationId?: string;
  } = {};
  let entity: PlaceEntityDto | undefined;
  await page.route(url => url.pathname === '/api/explorers/v1/entities/resolve', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    const body = resolveManualPlaceSchema.parse(route.request().postDataJSON());
    created.entity = body;
    const { title, ...details } = body.details;
    entity = placeEntityDtoSchema.parse({
      id: bookFixtureId('entity', title), kind: 'place', title, details: { ...emptyPlaceDetails(), ...details },
      origin: 'manual', providerPlaceId: null,
    });
    await route.fulfill({ status: 201, json: { entity } });
  });
  await page.route(url => url.pathname === '/api/explorers/v1/recommendations', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    const body = createRecommendationSchema.parse(route.request().postDataJSON());
    expect(entity?.id).toBe(body.entityId);
    created.recommendation = body;
    const recommendation = recommendationCoreDtoSchema.parse({
      id: bookFixtureId('recommendation', body.entityId), accountId: canonicalAccountFixture().id,
      entityId: body.entityId, category: 'places', userRating: body.userRating ?? null,
      publicationState: body.publicationState ?? 'published', revision: 1, mediaIds: [],
    });
    created.recommendationId = recommendation.id;
    if (onSaved && entity) onSaved({
      summary: ownerRecommendationDtoSchema.parse({ ...recommendation, archived: false, pin: null }),
      detail: {
        note: body.note ?? null, entity, displayOverrides: {}, displayTitle: entity.title,
        effectivePlaceDetails: entity.details, placeContext: body.placeContext ?? emptyPlaceContext(),
        placesTaxonomy: { catalogState: 'UNCONFIGURED', catalogVersion: 0, defaultLocale: null,
          category: null, subcategory: null, selectionUnavailable: false },
      },
    });
    await route.fulfill({ status: 201, json: { recommendation } });
  });
  return created;
}

test('Flow 8: Locations List and Autocomplete E2E', async ({ browser, baseURL }) => {
  const state = fixtureState();
  const fixture = await openFixture(browser, baseURL!, state, { owner: true });
  const { context, page } = fixture;
  const listId = bookFixtureId('collection', 'paris-trip');
  const note = 'Must visit iconic landmark.';
  const googleReads = new Set<string>();
  const creates: ReturnType<typeof createCollectionSchema.parse>[] = [];

  try {
    await context.addInitScript(() => {
      Object.assign(globalThis, {
        google: { maps: { event: { clearInstanceListeners: () => {} } } },
        __mapsFixture: { places: {
          legacyPlace: {
            place_id: 'g-paris', name: 'Paris', formatted_address: 'Paris, France',
            geometry: { location: { lat: () => 48.8566, lng: () => 2.3522 } },
            address_components: [{ long_name: 'Paris', short_name: 'Paris', types: ['locality'] }],
          },
          suggestions: [{ placeId: 'g-eiffel', main: 'Eiffel Tower', secondary: 'Paris, France' }],
          place: { id: 'g-eiffel', displayName: 'Eiffel Tower', formattedAddress: 'Paris, France', lat: 48.8584, lng: 2.2945 },
        } },
      });
    });
    await page.route(url => url.hostname === 'places.googleapis.com', async route => {
      const { pathname } = new URL(route.request().url());
      const city = pathname === '/v1/places/g-paris';
      expect(city || pathname === '/v1/places/g-eiffel').toBe(true);
      expect(route.request().method()).toBe('GET');
      googleReads.add(pathname);
      await route.fulfill({ status: 200, json: {
        id: city ? 'g-paris' : 'g-eiffel',
        displayName: { text: city ? 'Paris' : 'Eiffel Tower' }, formattedAddress: 'Paris, France',
        primaryType: city ? 'locality' : 'tourist_attraction',
        location: city ? { latitude: 48.8566, longitude: 2.3522 } : { latitude: 48.8584, longitude: 2.2945 },
        photos: [],
      } });
    });
    let paris: (typeof state.lists.recommendationLists)[number] | undefined;
    await page.route(url => url.pathname === '/api/explorers/v1/collections', async route => {
      if (route.request().method() !== 'POST') return route.fallback();
      const body = createCollectionSchema.parse(route.request().postDataJSON());
      creates.push(body);
      const template = state.lists.recommendationLists[0];
      paris = {
        ...template, documentId: 'paris-trip', List_Name: body.title, slug: body.slug, Visibility: false,
        visibility: false, recommended_places: [], canonicalPlaceLocation: body.placeLocation,
      };
      state.lists.recommendationLists.push(paris);
      await route.fulfill({ status: 201, json: { collection: createCollectionResultSchema.parse({
        id: listId, accountId: canonicalAccountFixture().id, category: 'places', title: body.title, slug: body.slug,
        visibility: 'private', publicationState: 'draft', revision: 1, description: null, heading: null,
        coverMediaId: null, isSample: false,
      }) } });
    });
    const created = await installPlaceWrites(page, recommendation => {
      expect(paris).toBeDefined();
      paris!.ownerRecommendations = [recommendation];
    });

    await page.goto('/recommendations/places');
    await page.getByRole('button', { name: /New list$/ }).filter({ visible: true }).first().click();
    const dialog = page.getByRole('dialog', { name: 'New list' });
    const location = dialog.getByPlaceholder('Search a city or area (e.g. Goa)');
    await location.fill('Paris');
    await location.press('Enter');
    await expect(dialog.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue('Paris');
    await dialog.getByRole('textbox', { name: 'Web address', exact: true }).fill('paris-trip');
    await dialog.getByRole('button', { name: 'Create list', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/recommendations/places/${listId}$`));
    expect(creates).toHaveLength(1);
    expect(creates[0]).toMatchObject({
      category: 'places', title: 'Paris', slug: 'paris-trip', visibility: 'private', publicationState: 'draft',
      placeLocation: { locationEntityId: null, locationSnapshot: {
        providerPlaceId: 'g-paris', name: 'Paris', address: 'Paris, France', latitude: 48.8566, longitude: 2.3522,
      } },
    });

    await page.getByRole('button', { name: /Add place$/i }).click();
    await page.getByPlaceholder('Search a place or paste coordinates').fill('Eiffel');
    await page.getByRole('option', { name: /Eiffel Tower/ }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Eiffel Tower' })).toBeVisible();
    await page.locator('[contenteditable="true"]').fill(note);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/recommendations/places/${listId}$`));
    expect(created.entity?.details).toMatchObject({ title: 'Eiffel Tower', formattedAddress: 'Paris, France', latitude: 48.8584, longitude: 2.2945 });
    expect(created.recommendation).toMatchObject({ collectionId: listId, category: 'places', note: { html: `<p>${note.replaceAll(' ', '&nbsp;')}</p>` } });
    expect([...googleReads]).toEqual(['/v1/places/g-paris', '/v1/places/g-eiffel']);

    await page.reload();
    await expect(page.getByRole('heading', { name: 'Paris', exact: true })).toBeVisible();
    await expect(page.getByText('Eiffel Tower', { exact: true })).toBeVisible();
    await expect(page.getByText(note, { exact: true })).toBeVisible();
    const saved = await page.evaluate(async id => {
      const response = await fetch(`/api/explorers/v1/recommendations/${id}/editable`);
      return { status: response.status, body: await response.json() };
    }, created.recommendationId);
    expect(saved.status).toBe(200);
    expect(editableOwnerRecommendationSchema.parse(saved.body.recommendation)).toMatchObject({
      id: created.recommendationId, displayTitle: 'Eiffel Tower', note: { html: `<p>${note.replaceAll(' ', '&nbsp;')}</p>` },
    });
  } finally {
    await closeFixture(fixture);
  }
});

// WP6 (Task 6-8): the four ways to add a place on the shared add page. Owner reads, auth and
// the taxonomy catalog come from the contained fixture; the nearby endpoint and the two save
// commands are stubbed here so each case can save and land on the shared list route.
test.describe('Places add page entry paths', () => {
  const listId = bookFixtureId('collection', 'places-list');
  type Harness = Awaited<ReturnType<typeof openPlacesAdd>>;
  async function openPlacesAdd(browser: Browser, baseURL: string, mapsFixture: Record<string, unknown> = {}) {
    const fixture = await openFixture(browser, baseURL, fixtureState(), { owner: true });
    const { context, page } = fixture;
    await context.addInitScript((value) => { (globalThis as any).__mapsFixture = value; }, mapsFixture);
    const nearbyRequests: string[] = [];
    await page.route(url => url.pathname === '/api/explorers/v1/places/nearby', async route => {
      nearbyRequests.push(route.request().url());
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ source: 'google', places: [
        { id: 'nearby-1', title: 'Miramar Beach', subtitle: 'Beach', lat: 15.4909, lng: 73.8165 },
      ] }) });
    });
    const created = await installPlaceWrites(page);
    await page.goto(`/recommendations/places/${listId}/add`);
    await expect(page.getByPlaceholder('Search a place or paste coordinates')).toBeVisible();
    return { fixture, context, page, nearbyRequests, created };
  }
  async function saveAndLand({ page, created }: Harness, title?: string) {
    if (title) await page.getByLabel('Place name').fill(title);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.waitForURL(new RegExp(`/recommendations/places/${listId}$`));
    return created;
  }

  test('adds a place by name', async ({ browser, baseURL }) => {
    const h = await openPlacesAdd(browser, baseURL!, { places: {
      suggestions: [{ placeId: 'g-fontainhas', main: 'Fontainhas', secondary: 'Panaji, Goa' }],
      place: { id: 'g-fontainhas', displayName: 'Fontainhas', formattedAddress: 'Panaji, Goa', lat: 15.4989, lng: 73.8278 },
    } });
    // The WP5 save path reads the picked Google place's facts once (and its photos); the
    // fixture answers as Google would, with no photos.
    const googleReads: string[] = [];
    await h.page.route(url => url.hostname === 'places.googleapis.com', async route => {
      googleReads.push(new URL(route.request().url()).pathname);
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
        id: 'g-fontainhas', displayName: { text: 'Fontainhas' }, formattedAddress: 'Panaji, Goa', location: { latitude: 15.4989, longitude: 73.8278 }, photos: [],
      }) });
    });
    await h.page.getByPlaceholder('Search a place or paste coordinates').fill('Fontain');
    await h.page.getByRole('option', { name: /Fontainhas/ }).click();
    await expect(h.page.getByRole('status').filter({ hasText: 'Fontainhas' })).toBeVisible();
    const created = await saveAndLand(h);
    expect(created.entity.details).toMatchObject({ title: 'Fontainhas', formattedAddress: 'Panaji, Goa', latitude: 15.4989, longitude: 73.8278 });
    expect(googleReads.every(path => path === '/v1/places/g-fontainhas')).toBe(true);
    await closeFixture(h.fixture);
  });

  test('adds a place by coordinates with one nearby lookup per area', async ({ browser, baseURL }) => {
    const h = await openPlacesAdd(browser, baseURL!);
    const search = h.page.getByPlaceholder('Search a place or paste coordinates');
    await search.fill('15.49, 73.82');
    await expect(h.page.getByText('Pin at 15.4900, 73.8200')).toBeVisible();
    await expect(h.page.getByRole('option', { name: /Miramar Beach/ })).toBeVisible();
    await search.fill('15.4901, 73.8201');
    await expect(h.page.getByText('Pin at 15.4901, 73.8201')).toBeVisible();
    await expect(h.page.getByRole('option', { name: /Miramar Beach/ })).toBeVisible();
    expect(h.nearbyRequests).toHaveLength(1);
    await h.page.getByRole('button', { name: 'Use the pin as a custom place' }).click();
    const created = await saveAndLand(h, 'Secret cove');
    expect(created.entity.details).toMatchObject({ title: 'Secret cove', latitude: 15.4901, longitude: 73.8201 });
    await closeFixture(h.fixture);
  });

  test('adds a place by my location', async ({ browser, baseURL }) => {
    const h = await openPlacesAdd(browser, baseURL!);
    await h.context.grantPermissions(['geolocation']);
    await h.context.setGeolocation({ latitude: 15.49, longitude: 73.82 });
    expect(h.nearbyRequests).toHaveLength(0);
    await h.page.getByRole('button', { name: 'Use my current location' }).click();
    await expect(h.page.getByRole('option', { name: /Miramar Beach/ })).toBeVisible();
    expect(h.nearbyRequests).toHaveLength(1);
    await h.page.getByRole('button', { name: 'Use the pin as a custom place' }).click();
    const created = await saveAndLand(h, 'Where I stand');
    expect(created.entity.details).toMatchObject({ latitude: 15.49, longitude: 73.82 });
    await closeFixture(h.fixture);
  });

  test('adds a place by map pin', async ({ browser, baseURL }) => {
    const h = await openPlacesAdd(browser, baseURL!, { click: { lat: 15.55, lng: 73.75 } });
    await h.page.getByRole('button', { name: 'Pick on map' }).click();
    await h.page.getByRole('button', { name: 'Fixture map' }).click();
    await h.page.getByRole('button', { name: 'Use this pin' }).click();
    const created = await saveAndLand(h, 'Dropped pin');
    expect(created.entity.details).toMatchObject({ title: 'Dropped pin', latitude: 15.55, longitude: 73.75 });
    expect(h.nearbyRequests).toHaveLength(0);
    await closeFixture(h.fixture);
  });
});
