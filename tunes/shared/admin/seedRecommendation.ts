import { z } from 'zod/v3';
import { resolveManualAppSchema } from '../explorersAppContract';
import { resolveManualBookSchema, resolveProviderBookSchema } from '../explorersBookContract';
import { resolveManualGameSchema, resolveProviderGameSchema } from '../explorersContract';
import { resolveManualMovieSchema, resolveProviderMovieSchema } from '../explorersMovieContract';
import { resolveManualPersonSchema } from '../explorersPersonContract';
import { resolveManualPlaceSchema } from '../explorersPlaceContract';
import { resolveManualProductSchema } from '../explorersProductContract';
import { isPublicSeedUrl } from './seedEvidence';

// Stage identity only. Resolution and provider-owned metadata belong to publication.
const googlePlace = z.object({
  kind: z.literal('provider'),
  category: z.literal('places'),
  provider: z.literal('google_places'),
  externalKind: z.literal('place'),
  externalId: z.string().regex(/^[A-Za-z0-9_-]{10,200}$/),
}).strict();

const placeDetails = resolveManualPlaceSchema.shape.details;
const place = resolveManualPlaceSchema.extend({
  details: placeDetails.omit({
    publicPhone: true, providerRating: true, ratingsCount: true,
  }).extend({
    // The owner contract also accepts arbitrary provider JSON here.
    priceRange: z.string().max(200).nullish(),
  }).refine(v => (v.latitude == null) === (v.longitude == null), {
    message: 'Supply both coordinates or neither', path: ['latitude'],
  }),
});

// Use strict owner contracts, excluding media and provider ratings. Preserve
// the movie and person refinements on the original contracts.
export const seedEntitySchema = z.union([
  googlePlace, resolveProviderBookSchema, resolveProviderMovieSchema, resolveProviderGameSchema,
  place, resolveManualGameSchema,
  resolveManualMovieSchema.refine(v => v.details.providerRating === undefined, {
    message: 'Provider ratings cannot be staged', path: ['details', 'providerRating'],
  }),
  resolveManualPersonSchema.refine(v => v.details.avatarUrl === undefined, {
    message: 'External avatars cannot be staged', path: ['details', 'avatarUrl'],
  }),
  resolveManualBookSchema.extend({
    details: resolveManualBookSchema.shape.details.omit({
      coverUrl: true, coverLargeUrl: true, previewLink: true,
    }),
  }),
  resolveManualAppSchema.extend({
    details: resolveManualAppSchema.shape.details.omit({ logoUrl: true }),
  }),
  resolveManualProductSchema.extend({
    details: resolveManualProductSchema.shape.details.omit({ logoUrl: true, imageUrls: true }),
  }),
]).superRefine((entity, ctx) => {
  if (entity.kind !== 'manual') return;
  function check(url: string | null | undefined, ...path: (number | string)[]) {
    if (url != null && !isPublicSeedUrl(url)) {
      ctx.addIssue({ code: 'custom', path: ['details', ...path], message: 'Expected a public HTTPS URL' });
    }
  }
  switch (entity.category) {
    case 'apps':
      check(entity.details.appUrl, 'appUrl');
      check(entity.details.downloadUrl, 'downloadUrl');
      entity.details.otherLinks?.forEach((link, i) => check(link.url, 'otherLinks', i, 'url'));
      break;
    case 'products':
      check(entity.details.productUrl, 'productUrl');
      break;
    case 'people':
      for (const [key, url] of Object.entries(entity.details.socialUrls ?? {})) check(url, 'socialUrls', key);
      break;
    case 'places':
      check(entity.details.websiteUrl, 'websiteUrl');
      break;
  }
});

export type SeedEntity = z.infer<typeof seedEntitySchema>;
