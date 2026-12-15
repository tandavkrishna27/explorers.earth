import { describe, expect, it } from 'vitest';
import { seedEntitySchema } from '../../../shared/admin/seedRecommendation';

const manual = (category: string, fields = {}) => ({
  category, kind: 'manual', details: { title: 'Example', ...fields },
});
const provider = (category: string, provider: string, externalKind: string, externalId: string) =>
  ({ category, kind: 'provider', provider, externalKind, externalId });
const appUrl = 'https://example.org/app';
const productUrl = 'https://example.org/product';

describe('seed recommendation entities', () => {
  it.each([
    manual('places', { latitude: 0, longitude: 10 }),
    manual('movies', { mediaType: 'tv', seasonCount: 2 }),
    manual('books', { authors: ['Author'] }),
    manual('games', { releaseYear: 2002 }),
    manual('apps', { appUrl }),
    manual('products', { productUrl }),
    manual('people', { socialUrls: { website: 'https://example.org/profile' } }),
    provider('places', 'google_places', 'place', 'ChIJ123456789'),
    provider('books', 'open_library', 'edition', 'OL123M'),
    provider('books', 'google_books', 'volume', 'abc'),
    provider('movies', 'tmdb', 'movie', '123'),
    provider('games', 'igdb', 'game', '123'),
  ])('round trips $kind $category $provider', input => {
    expect(seedEntitySchema.parse(input)).toEqual(input);
  });

  it.each([
    manual('guides'), manual('apps'), manual('products'), manual('games', { authors: [] }),
    manual('places', { latitude: 20 }), manual('places', { providerRating: 3 }),
    manual('places', { publicPhone: '123456789' }), manual('places', { priceRange: { hidden: true } }),
    manual('movies', { seasonCount: 2 }), manual('movies', { providerRating: 7 }),
    manual('books', { coverUrl: 'https://books.google.com/cover' }),
    manual('people', { avatarUrl: appUrl }), manual('people', { email: 'private@example.org' }),
    manual('apps', { appUrl, logoUrl: appUrl }), manual('products', { productUrl, imageUrls: [appUrl] }),
    manual('people', { socialUrls: { primary: 'https://localhost/profile' } }),
    manual('apps', { appUrl, otherLinks: [{ label: 'store', url: 'https://127.0.0.1/store' }] }),
    manual('products', { productUrl: 'https://10.0.0.1/product' }),
    provider('places', 'google_places', 'place', 'short'),
    provider('books', 'open_library', 'edition', 'abc'),
    provider('games', 'igdb', 'game', '0'),
    provider('movies', 'igdb', 'movie', '123'),
    { kind: 'existing', entityId: '2209e245-71b4-4547-bf0d-74b69296a381' },
    { ...manual('games'), visibility: 'public' }, { ...manual('games'), userRating: 8 },
  ])('rejects %j', input => {
    expect(seedEntitySchema.safeParse(input).success).toBe(false);
  });
});
