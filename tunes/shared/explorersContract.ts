import { connectionEdits as edits } from "./phase1/connections";
import {placesTaxonomyAssignmentSchema,peopleSectorAssignmentSchema,curatedTermAssignmentSchema,isFlatCuratedCategory} from './explorersTaxonomyContract';
import {gameExternalIdSchema,gameDetailsSchema} from './explorersGameContract';
import {movieContextSchema,movieDisplayFieldsSchema,resolveProviderMovieSchema,resolveManualMovieSchema} from './explorersMovieContract';
import { z } from "zod/v3";
import { richNoteSchema } from './explorersRichNoteContract';
import {bookDisplayFieldsSchema,bookRecommendationContextSchema,resolveProviderBookSchema,resolveManualBookSchema} from './explorersBookContract';
import {appDisplayFieldsSchema,appScreenshotsSchema,resolveManualAppSchema} from './explorersAppContract';
import {productDisplayFieldsSchema,productDisplayFieldsWriteSchema,productOfferWriteSchema,resolveManualProductSchema} from './explorersProductContract';
import {personDisplayFieldsSchema,resolveManualPersonSchema} from './explorersPersonContract';
import {placeDisplayFieldsSchema,placeRecommendationContextSchema,placePhotosSchema,placeCollectionDetailsSchema,resolveManualPlaceSchema} from './explorersPlaceContract';

// The music category was retired in P3-6 (migration 0057).
export const categoryKeys = [
  "places", "guides", "movies", "books", "games", "apps", "products", "people",
] as const;
/**
 * Accepted on the account write path only, and dropped there: a tab holding an account
 * snapshot read before 0057 still echoes its music row. Rejecting it would fail that
 * owner's save; the repository strips it instead.
 */
const retiredCategoryKeySchema = z.enum([...categoryKeys, "music"]);
export const categoryKeySchema = z.enum(categoryKeys);
export type CategoryKey = z.infer<typeof categoryKeySchema>;

const analyticsInstant=z.string().datetime({offset:true}).refine(value=>Number.isFinite(Date.parse(value)));
export const analyticsQuerySchema=z.object({from:analyticsInstant,to:analyticsInstant,category:categoryKeySchema.optional(),collectionId:z.string().uuid().optional(),recommendationId:z.string().uuid().optional()}).strict().refine(input=>Date.parse(input.to)>Date.parse(input.from)&&Date.parse(input.to)-Date.parse(input.from)<=366*86400000);
export type AnalyticsQuery=z.infer<typeof analyticsQuerySchema>;
export type AnalyticsCounts={views:number;clicks:number;interactions:number};
export type AnalyticsBucket=AnalyticsCounts&{key:string};
export type AnalyticsDimension={buckets:AnalyticsBucket[];truncated:boolean;other:AnalyticsCounts};
export type AnalyticsDimensionKey='page'|'category'|'country'|'trafficSource'|'element'|'platform'|'collection'|'recommendation';
export type AnalyticsSummary={version:1;from:string;to:string;totals:AnalyticsCounts;daily:(AnalyticsCounts&{day:string})[];dimensions:Record<AnalyticsDimensionKey,AnalyticsDimension>};

// Bounded recommendation core. Rich notes, category facts and display overrides have
// separate typed adapters; this boundary intentionally has no arbitrary JSON field.
export const contentCategorySchema = z.enum(['places','guides','movies','books','games','apps','products','people']);
export const recommendationCategorySchema = z.enum(['places','movies','books','games','apps','products','people']);
export const catalogKindSchema = z.enum(['place','movie','book','game','app','product','person']);
const contentRevision = z.number().int().positive().safe();
const contentTitle = z.string().trim().min(1).max(200);
const contentSlug = z.string().max(200).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);
// Decision D7, 2026-10-08. This was z.enum(["en","hi"]) while the frontend ships 47 i18n
// locale bundles, so 45 of the languages a creator can pick in the UI could never be stored
// as their preference. Latent rather than live - no frontend write sends `locale` yet - but
// it would have failed the moment one did.
//
// The shape is migration 0037's, which already validates `taxonomy_term_translations.locale`
// as `^[a-z]{2}(-[A-Z]{2})?$`, so locale validation is one rule in this codebase rather than
// two. `creator_accounts.locale` is plain `text NOT NULL DEFAULT 'en'` (0022:72) with no
// CHECK, so no migration is needed to widen it.
//
// Deliberately a pattern and not a closed list of the ten locales that carry reference
// content: storing a preference the content layer then falls back from is strictly better
// than refusing the write. That is already the resolution rule ticket 7.2 chose, where a
// locale without a Privacy policy gets the English one per section rather than a blank page.
const accountLocale = z.string().regex(/^[a-z]{2}(-[A-Z]{2})?$/);
const publicationState = z.enum(['draft','published']);
const contentVisibility = z.enum(['private','public']);
const userRating = z.number().int().min(1).max(10).nullable();
export const contentIdSchema = z.string().uuid();
export const commandKeySchema = z.string().regex(/^[A-Za-z0-9._~-]{8,200}$/);
export const topPickCategorySchema = z.enum(['books','movies','games','apps','products','people']);
export const categoryContentRevisionSchema = z.string().regex(/^(0|[1-9][0-9]{0,15})$/).refine(v=>Number.isSafeInteger(Number(v)));
const topPickMembershipSchema = z.object({recommendationId:contentIdSchema.transform(v=>v.toLowerCase()),collectionId:contentIdSchema.transform(v=>v.toLowerCase())}).strict();
export const categoryTopPicksInputSchema = z.object({expectedCategoryRevision:categoryContentRevisionSchema,
  expectedPinRevision:contentRevision.nullable(),orderedPins:z.array(topPickMembershipSchema).max(15)
    .refine(pins=>new Set(pins.map(p=>p.recommendationId)).size===pins.length,'Duplicate recommendation')}).strict();
// replace returns the complete replaced set; upsert-order returns supplied rows
// only. Neither response is a category content snapshot or grants completeness.
export const categoryTopPicksResultSchema = z.object({operation:z.enum(['replace','upsert-order']),
  categoryRevision:categoryContentRevisionSchema,pinRevision:contentRevision,
  pins:z.array(topPickMembershipSchema.extend({position:z.number().int().nonnegative()})).max(15)}).strict();
export type TopPickCategory = z.infer<typeof topPickCategorySchema>;
export type CategoryTopPicksInput = z.infer<typeof categoryTopPicksInputSchema>;
export type CategoryTopPicksResult = z.infer<typeof categoryTopPicksResultSchema>;
const collectionPlainText = z.string().max(5000).nullable();
const collectionHeading = z.string().trim().max(200).nullable();
const recommendationMediaIds = z.array(contentIdSchema).max(20).refine(ids=>new Set(ids).size===ids.length,'Duplicate media');
// Read bounds preserve previously accepted canonical/provider text. New writes
// normalize boundary whitespace and reject controls and malformed Unicode.
export const catalogTitleSchema=z.string().trim().refine(v=>v.length>0&&Array.from(v).length<=500,'Invalid title length');
export const displayTitleWriteSchema=z.string().trim().pipe(catalogTitleSchema).refine(v=>!/[\u0000-\u001f\u007f]/.test(v)&&!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(v),'Invalid title characters');
export const displayOverridesSchema=bookDisplayFieldsSchema.extend(movieDisplayFieldsSchema.shape).extend(appDisplayFieldsSchema.shape).extend(productDisplayFieldsSchema.shape).extend(personDisplayFieldsSchema.shape).extend(placeDisplayFieldsSchema.shape).extend({title:displayTitleWriteSchema.nullable().optional()}).strict();
export const displayOverridesReadSchema=bookDisplayFieldsSchema.extend(movieDisplayFieldsSchema.shape).extend(appDisplayFieldsSchema.shape).extend(productDisplayFieldsSchema.shape).extend(personDisplayFieldsSchema.shape).extend(placeDisplayFieldsSchema.shape).extend({title:z.string().refine(v=>v===v.trim(),'Unnormalized stored title').pipe(displayTitleWriteSchema).nullable().optional()}).strict();
export type DisplayOverrides=z.infer<typeof displayOverridesSchema>;
export const contentRevisionSchema = z.object({expectedRevision:contentRevision}).strict();
// Adapt the Phase 1 schema to the original editors' Zod 3 contract.
const connectionEdits = z.unknown().transform((input, ctx) => {
  const result = edits.safeParse(input);
  if (result.success) return result.data;
  ctx.addIssue({code: "custom", message: "Invalid connections or dishes"});
  return z.NEVER;
});
export const createCollectionSchema = z.object({connections:connectionEdits.optional(),category:contentCategorySchema,title:contentTitle,slug:contentSlug,
  visibility:contentVisibility.default('private'),publicationState:publicationState.default('draft'),
  description:collectionPlainText.default(null),heading:collectionHeading.default(null),coverMediaId:contentIdSchema.nullable().default(null),
  // The list's own location selection, for Places only: a location list is distinct
  // from the place recommendations inside it.
  placeLocation:placeCollectionDetailsSchema.optional(),
  // WP10 (LNK-06). "Create a new list" in the attach picker creates the list and links it
  // from the host in one transaction, so a stale host leaves no orphan list. The role bound
  // mirrors LIST_LINK_ROLE_MAX (80) in explorersListLinkContract.ts, which imports this file.
  // expectedHostRevision is the host's CATEGORY content revision, as on every link command.
  attachTo:z.object({hostCollectionId:contentIdSchema,expectedHostRevision:contentRevision,
    role:z.string().trim().max(80).transform(v=>v===''?null:v).nullable().default(null)}).strict().optional()}).strict()
  .refine(v=>v.placeLocation===undefined||v.category==='places','A location aggregate requires the places category');
// Slug syntax is shared; admission is restricted by issued/stored Places category.
export const updateCollectionSchema = z.object({connections:connectionEdits.optional(),expectedRevision:contentRevision,title:contentTitle.optional(),slug:contentSlug.optional(),
  visibility:contentVisibility.optional(),publicationState:publicationState.optional(),description:collectionPlainText.optional(),
  heading:collectionHeading.optional(),coverMediaId:contentIdSchema.nullable().optional(),placeLocation:placeCollectionDetailsSchema.optional(),
  // A list's own place among its category's lists. displayOrder is where it sits;
  // pinOrder is whether it is pinned above the rest, with null meaning not pinned.
  displayOrder:z.number().int().min(0).max(100000).optional(),pinOrder:z.number().int().min(0).max(100000).nullable().optional()}).strict()
  .refine(value=>Object.keys(value).length>1,'At least one editable field required');
export const createRecommendationObjectSchema = z.object({connections:connectionEdits.optional(),category:recommendationCategorySchema,entityId:contentIdSchema,
  collectionId:contentIdSchema,expectedCollectionRevision:contentRevision,userRating:userRating.default(null),
  publicationState:publicationState.default('draft'),mediaIds:recommendationMediaIds.default([]),note:richNoteSchema.nullable().default(null),displayOverrides:displayOverridesSchema.optional(),bookContext:bookRecommendationContextSchema.optional(),movieContext:movieContextSchema.optional(),movieTermIds:z.array(contentIdSchema).max(32).refine(v=>new Set(v).size===v.length).optional(),appScreenshots:appScreenshotsSchema.optional(),productOffer:productOfferWriteSchema.optional(),placeContext:placeRecommendationContextSchema.optional(),placePhotos:placePhotosSchema.optional(),placesTaxonomy:placesTaxonomyAssignmentSchema.optional(),peopleSectorTermId:peopleSectorAssignmentSchema.optional(),curatedTermId:curatedTermAssignmentSchema.optional()}).strict();
// Editable projections use this object; complete commands still run both category refinements.
export const createRecommendationSchema = createRecommendationObjectSchema.refine(v=>(v.category==='places'||v.placesTaxonomy===undefined)&&(v.category==='people'||v.peopleSectorTermId===undefined),'Category taxonomy mismatch').refine(v=>v.curatedTermId===undefined||isFlatCuratedCategory(v.category),'Category taxonomy mismatch').refine(v=>v.category!=='people'||v.userRating===null||v.userRating===undefined,'People are not rated').refine(v=>(v.category==='books'?v.movieContext===undefined&&v.movieTermIds===undefined&&v.appScreenshots===undefined&&v.productOffer===undefined&&v.placeContext===undefined&&v.placePhotos===undefined&&bookDisplayFieldsSchema.extend({title:displayTitleWriteSchema.nullable().optional()}).safeParse(v.displayOverrides??{}).success:v.category==='movies'?v.bookContext===undefined&&v.appScreenshots===undefined&&v.productOffer===undefined&&v.placeContext===undefined&&v.placePhotos===undefined&&movieDisplayFieldsSchema.extend({title:displayTitleWriteSchema.nullable().optional()}).safeParse(v.displayOverrides??{}).success:v.category==='apps'?v.bookContext===undefined&&v.movieContext===undefined&&v.movieTermIds===undefined&&v.productOffer===undefined&&v.placeContext===undefined&&v.placePhotos===undefined&&appDisplayFieldsSchema.extend({title:displayTitleWriteSchema.nullable().optional()}).safeParse(v.displayOverrides??{}).success:v.category==='places'?v.bookContext===undefined&&v.movieContext===undefined&&v.movieTermIds===undefined&&v.appScreenshots===undefined&&v.productOffer===undefined&&placeDisplayFieldsSchema.extend({title:displayTitleWriteSchema.nullable().optional()}).safeParse(v.displayOverrides??{}).success:v.category==='people'?v.bookContext===undefined&&v.movieContext===undefined&&v.movieTermIds===undefined&&v.appScreenshots===undefined&&v.productOffer===undefined&&v.placeContext===undefined&&v.placePhotos===undefined&&personDisplayFieldsSchema.extend({title:displayTitleWriteSchema.nullable().optional()}).safeParse(v.displayOverrides??{}).success:v.category==='products'?v.bookContext===undefined&&v.movieContext===undefined&&v.movieTermIds===undefined&&v.appScreenshots===undefined&&v.placeContext===undefined&&v.placePhotos===undefined&&productDisplayFieldsWriteSchema.extend({title:displayTitleWriteSchema.nullable().optional()}).safeParse(v.displayOverrides??{}).success:v.bookContext===undefined&&v.movieContext===undefined&&v.movieTermIds===undefined&&v.appScreenshots===undefined&&v.productOffer===undefined&&v.placeContext===undefined&&v.placePhotos===undefined&&Object.keys(v.displayOverrides??{}).every(k=>k==='title')),'Category values require their own category').refine(v=>v.placeContext?.recommendationType!=='person'||(v.placeContext.contactName??'').trim().length>0,{path:['placeContext','contactName'],message:'A person recommendation needs a name'});
export const updateRecommendationSchema = z.object({connections:connectionEdits.optional(),expectedRevision:contentRevision,userRating:userRating.optional(),
  publicationState:publicationState.optional(),mediaIds:recommendationMediaIds.optional(),note:richNoteSchema.nullable().optional(),displayOverrides:displayOverridesSchema.optional(),bookContext:bookRecommendationContextSchema.optional(),movieContext:movieContextSchema.optional(),movieTermIds:z.array(contentIdSchema).max(32).refine(v=>new Set(v).size===v.length).optional(),appScreenshots:appScreenshotsSchema.optional(),productOffer:productOfferWriteSchema.optional(),placeContext:placeRecommendationContextSchema.optional(),placePhotos:placePhotosSchema.optional(),placesTaxonomy:placesTaxonomyAssignmentSchema.optional(),peopleSectorTermId:peopleSectorAssignmentSchema.optional(),curatedTermId:curatedTermAssignmentSchema.optional()}).strict().refine(value=>Object.keys(value).length>1,'At least one editable field required');
export const reorderCollectionSchema = z.object({expectedRevision:contentRevision,
  orderedRecommendationIds:z.array(contentIdSchema).max(10000)}).strict();
// Reorders an owner's lists within one category. The caller names the COMPLETE new order of
// the lists it is ordering, never a single move, so the server can assign dense positions in
// one statement and refuse any order composed against a different set of lists.
//   display: every active list of the category, in the order they are listed.
//   pinned:  exactly the lists that are currently pinned, in pin order.
// expectedCategoryRevision is the category content revision the caller read, so an order
// composed before another edit of the category is refused rather than applied to it.
export const categoryListsOrderScopeSchema = z.enum(['display','pinned']);
export const reorderCategoryListsSchema = z.object({expectedCategoryRevision:categoryContentRevisionSchema,scope:categoryListsOrderScopeSchema,
  orderedCollectionIds:z.array(contentIdSchema.transform(v=>v.toLowerCase())).min(1).max(1000)
    .refine(ids=>new Set(ids).size===ids.length,'Duplicate list')}).strict();
export const categoryListsOrderResultSchema = z.object({category:contentCategorySchema,scope:categoryListsOrderScopeSchema,
  categoryRevision:categoryContentRevisionSchema,
  lists:z.array(z.object({id:contentIdSchema,position:z.number().int().nonnegative()}).strict()).min(1).max(1000)}).strict();
export type ReorderCategoryListsInput = z.infer<typeof reorderCategoryListsSchema>;
export type CategoryListsOrderResult = z.infer<typeof categoryListsOrderResultSchema>;
export const collectionCoreDtoSchema = z.object({id:contentIdSchema,accountId:contentIdSchema,category:contentCategorySchema,
  title:contentTitle,slug:contentSlug,visibility:contentVisibility,publicationState,revision:contentRevision,
  description:collectionPlainText,heading:collectionHeading,coverMediaId:contentIdSchema.nullable(),isSample:z.boolean()}).strict();
export const createCollectionResultSchema = collectionCoreDtoSchema.extend({
  attachedTo:z.object({hostCollectionId:contentIdSchema,linkId:contentIdSchema,hostCategoryRevision:contentRevision}).strict().optional()}).strict();
export type CreateCollectionResult = z.infer<typeof createCollectionResultSchema>;
export const recommendationCoreDtoSchema = z.object({id:contentIdSchema,accountId:contentIdSchema,entityId:contentIdSchema,
  category:recommendationCategorySchema,userRating,publicationState,revision:contentRevision,mediaIds:recommendationMediaIds}).strict();
export type CreateCollectionInput = z.input<typeof createCollectionSchema>;
export type UpdateCollectionInput = z.infer<typeof updateCollectionSchema>;
export type CreateRecommendationInput = z.input<typeof createRecommendationSchema>;
export type UpdateRecommendationInput = z.infer<typeof updateRecommendationSchema>;
export type CollectionCoreDto = z.infer<typeof collectionCoreDtoSchema>;
export type RecommendationCoreDto = z.infer<typeof recommendationCoreDtoSchema>;
export const resolveExistingEntitySchema = z.object({entityId:contentIdSchema,category:recommendationCategorySchema}).strict();
export const entityCoreDtoSchema = z.object({id:contentIdSchema,kind:catalogKindSchema,title:catalogTitleSchema}).strict();
export const resolveManualEntitySchema=z.object({kind:z.literal('manual'),category:topPickCategorySchema,details:z.object({title:displayTitleWriteSchema}).strict()}).strict();
/** A manual game with its details; a title-only game still matches resolveManualEntitySchema. */
export const resolveManualGameSchema=z.object({kind:z.literal('manual'),category:z.literal('games'),details:gameDetailsSchema.partial().extend({title:displayTitleWriteSchema}).strict()}).strict();
export const resolveProviderGameSchema=z.object({kind:z.literal('provider'),category:z.literal('games'),provider:z.literal('igdb'),externalKind:z.literal('game'),externalId:gameExternalIdSchema}).strict();
export const resolveEntitySchema=z.union([resolveExistingEntitySchema,resolveManualEntitySchema,resolveManualGameSchema,resolveProviderBookSchema,resolveManualBookSchema,resolveProviderMovieSchema,resolveManualMovieSchema,resolveProviderGameSchema,resolveManualAppSchema,resolveManualProductSchema,resolveManualPersonSchema,resolveManualPlaceSchema]);
export type ResolveManualEntityInput=z.input<typeof resolveManualEntitySchema>;

export const apiErrorCodes = ["UNAUTHENTICATED", "PUBLISHER_REQUIRED", "FORBIDDEN", "NOT_FOUND", "CONFLICT", "INVALID_INPUT", "RATE_LIMITED", "RESOURCE_TOO_LARGE", "READ_LIMIT", "CONTINUATION_LIMIT", "CURSOR_EXPIRED", "PROVIDER_UNAVAILABLE", "PROVIDER_INVALID_RESPONSE", "UNAVAILABLE", "LINK_PREVIEW_BLOCKED", "LINK_PREVIEW_UNAVAILABLE", "UNSUPPORTED_GUIDE_VERSION"] as const;
export const apiErrorSchema = z.object({
  error: z.object({
    code: z.enum(apiErrorCodes),
    message: z.string(),
    requestId: z.string(),
    // PROD-06. Set on a transient failure the same request can retry after Retry-After.
    retryable: z.literal(true).optional(),
  }).strict(),
}).strict();
export type ApiError = z.infer<typeof apiErrorSchema>;

export const mediaDtoSchema = z.object({
  id: z.string().uuid(),
  url: z.string().startsWith("/api/explorers/v1/media/"),
  mimeType: z.string(),
  size: z.number().int().nonnegative().safe(),
  alternativeText: z.string().nullable(),
  caption: z.string().nullable(),
}).strict();
export type MediaDto = z.infer<typeof mediaDtoSchema>;

/** A handle can change once per this many days, and the handle it leaves is held for as long. */
export const HANDLE_CHANGE_COOLDOWN_DAYS = 30;
const shortText = z.string().trim().max(500);
// Postal codes differ by country (SW1A 1AA, K1A 0B1, 100-0001, 110001), so the check is on
// the alphabet and the length rather than on any one national format.
export const POSTAL_CODE_PATTERN = /^(?=.*[\p{L}\p{N}])[\p{L}\p{N} -]{2,10}$/u;
export function isValidPostalCode(value: unknown): boolean {
  return typeof value === "string" && POSTAL_CODE_PATTERN.test(value.trim());
}
/**
 * Postal codes a save introduces that fail the format. Like handles, the rule applies to a value
 * that is being set or changed: a stored legacy value sent back unchanged must not fail an
 * unrelated save. Empty clears the field and is always fine.
 */
export function newInvalidPostalCodes(
  input: { primaryAddress?: { postalCode?: string } | null; additionalAddresses?: Array<{ postalCode?: string }> },
  stored: { primaryAddress?: { postalCode?: string } | null; additionalAddresses?: Array<{ postalCode?: string }> },
): string[] {
  const existing = new Set([stored.primaryAddress?.postalCode, ...(stored.additionalAddresses ?? []).map((a) => a.postalCode)]
    .filter((v): v is string => typeof v === "string").map((v) => v.trim()));
  return [input.primaryAddress?.postalCode, ...(input.additionalAddresses ?? []).map((a) => a.postalCode)]
    .filter((v): v is string => typeof v === "string").map((v) => v.trim())
    .filter((v) => v !== "" && !existing.has(v) && !POSTAL_CODE_PATTERN.test(v));
}
const addressSchema = z.object({
  address: shortText.optional(), streetNumber: shortText.optional(), streetName: shortText.optional(),
  postalCode: shortText.optional(), state: shortText.optional(), city: shortText.optional(),
  country: shortText.optional(), title: shortText.optional(), businessTitle: shortText.optional(),
  businessAddress: shortText.optional(), contact: shortText.optional(), businessContact: shortText.optional(),
  website: z.string().url().startsWith("https://").max(2048).optional(),
  businessWebsite: z.string().url().startsWith("https://").max(2048).optional(),
  about: z.string().max(5000).optional(), businessDescription: z.string().max(5000).optional(),
}).strict();
const publicAddressSchema = addressSchema.extend({
  placeId: shortText.optional(),
  places: z.null().optional(),
}).strict();
const placeDetailsSchema = z.object({ placeId: shortText.optional(), name: shortText.optional(),
  formattedAddress: shortText.optional(), lat: z.number().finite().optional(), lng: z.number().finite().optional() }).strict();
const richTextSchema = z.object({ blocks: z.array(z.object({ text: z.string().max(5000) }).strict()).max(100) }).strict();
const themeSettingsSchema = z.object({
  preset: z.enum(["cinematic-dark", "glassmorphism", "sunset-glow", "minimal-light", "emerald-nature", "neon-cyber"]).optional(),
  wallpaperMode: z.enum(["banner-top", "full-wallpaper-image", "ambient-gradient", "solid-color"]).optional(),
  wallpaperUrl: z.string().regex(/^\/api\/explorers\/v1\/media\/[0-9a-f-]{36}\/content$/i).optional(),
  accentColor: z.string().regex(/^#[0-9a-f]{3,8}$/i).optional(),
  customTextColor: z.string().regex(/^#[0-9a-f]{3,8}$/i).optional(),
  // .catch(undefined) degrades an unknown stored value (a "music" first view the 0057
  // migration missed) to the default instead of failing the owner read. This schema is
  // shared with writes, so an invalid landingTab on a write is silently dropped too;
  // that is acceptable for a presentation preference. Order matters: under zod/v3
  // .catch(undefined).optional() does not type-check.
  landingTab: z.enum(["all-recommendations", "places", "movies", "books", "games", "guides", "apps", "products", "people", "gallery", "business"]).optional().catch(undefined),
  visibleTabs: z.object({ recommendations: z.boolean().optional(), gallery: z.boolean().optional(), business: z.boolean().optional() }).strict().optional(),
  footerBranding: z.enum(["enabled", "minimal", "disabled"]).optional(),
  recommendations: z.object({ layout: z.enum(["shelves", "grid", "featured"]).optional(),
    categoryOrder: z.array(categoryKeySchema).max(8).optional() }).strict().optional(),
}).strict();
const socialLinkSchema = z.object({ platform: z.enum(["instagram", "youtube", "whatsapp", "website", "facebook",
  "linkedin", "snapchat", "tiktok", "email", "gmail", "X", "spotify", "youtubeMusic", "appleMusic", "localTunes"]),
  url: z.string().max(2048), visible: z.boolean() }).strict();
const businessDetailsSchema = z.object({ category: shortText.optional(), description: z.string().max(5000).optional() }).strict();
const feedDetailsSchema = z.object({ fileName: shortText.optional(), aspectRatio: z.enum(["1:1", "4:5", "1.91:1", "9:16"]).optional(),
  width: z.number().int().positive().max(20000).optional(), height: z.number().int().positive().max(20000).optional() }).strict();

export const profileFeedItemSchema = z.object({
  id: z.string().uuid(),
  mediaId: z.string().uuid().nullable(),
  url: z.string().url().or(z.string().startsWith("/api/explorers/v1/media/")),
  source: z.enum(["manual", "google", "instagram"]),
  type: z.enum(["image", "video"]),
  caption: z.string().nullable(),
  details: feedDetailsSchema,
}).strict();
export type ProfileFeedItem = z.infer<typeof profileFeedItemSchema>;
export const profileFeedInputSchema = profileFeedItemSchema.omit({ id: true, url: true }).extend({
  externalUrl: z.string().url().startsWith("https://").nullable(),
}).strict();

export const accountDtoSchema = z.object({
  id: z.string().uuid(),
  handle: z.string().nullable(),
  displayName: z.string().nullable(),
  accountType: z.enum(["Personal", "Creator", "Business"]).nullable(),
  onboardingStatus: z.enum(["incomplete", "complete"]),
  status: z.enum(["active", "suspended", "pending_deletion", "deleted"]),
  revision: z.number().int().positive().safe(),
  /** When the handle may next be changed (ISO 8601); null when it may be changed now. */
  handleChangeAllowedAt: z.string().datetime().nullable().optional(),
  publicProfile: z.boolean(),
  autoPinning: z.boolean(),
  locale: z.string(),
  mobileNumber: z.string().nullable(),
  mobileNumberVisible: z.boolean(),
  bioPlain: z.string().nullable(),
  bioRich: richTextSchema.nullable(),
  primaryAddress: addressSchema.nullable(),
  additionalAddresses: z.array(addressSchema).max(20),
  publicAddress: publicAddressSchema.nullable(),
  profilePlaceDetails: placeDetailsSchema.nullable(),
  categories: z.array(z.object({ category: categoryKeySchema, isPublic: z.boolean(), displayOrder: z.number().int().nonnegative(), pinnedOrder: z.number().int().nonnegative().nullable() }).strict()),
  tripProfile: z.object({visible:z.boolean(),pinnedOrder:z.number().int().min(0).max(3).nullable()}).strict().optional(),
  themeSettings: themeSettingsSchema,
  socialLinks: z.array(socialLinkSchema).max(20),
  businessDetails: businessDetailsSchema,
  profileImage: mediaDtoSchema.optional(),
  backgroundImage: mediaDtoSchema.optional(),
  feedItems: z.array(profileFeedItemSchema),
}).strict();
export type AccountDto = z.infer<typeof accountDtoSchema>;

const nullableText = z.string().trim().max(5000).nullable();
export const updateAccountInputSchema = z.object({
  handle: z.string().trim().min(3).max(30).nullable().optional(),
  displayName: z.string().trim().min(1).max(200).nullable().optional(),
  accountType: z.enum(["Personal", "Creator", "Business"]).nullable().optional(),
  onboardingStatus: z.enum(["complete"]).optional(),
  publicProfile: z.boolean().optional(),
  autoPinning: z.boolean().optional(),
  locale: accountLocale.optional(),
  mobileNumber: nullableText.optional(),
  mobileNumberVisible: z.boolean().optional(),
  bioPlain: nullableText.optional(),
  bioRich: richTextSchema.nullable().optional(),
  primaryAddress: addressSchema.nullable().optional(),
  additionalAddresses: z.array(addressSchema).max(20).optional(),
  publicAddress: publicAddressSchema.nullable().optional(),
  profilePlaceDetails: placeDetailsSchema.nullable().optional(),
  categories: z.array(z.object({ category: retiredCategoryKeySchema, isPublic: z.boolean(), displayOrder: z.number().int().nonnegative(), pinnedOrder: z.number().int().nonnegative().nullable() }).strict()).optional(),
  tripProfile: z.object({visible:z.boolean(),pinnedOrder:z.number().int().min(0).max(3).nullable()}).strict().optional(),
  themeSettings: themeSettingsSchema.optional(),
  socialLinks: z.array(socialLinkSchema).max(20).optional(),
  businessDetails: businessDetailsSchema.optional(),
  profileImageId: z.string().uuid().nullable().optional(),
  backgroundImageId: z.string().uuid().nullable().optional(),
  feedItems: z.array(profileFeedInputSchema).max(100).optional(),
}).strict();
export type UpdateAccountInput = z.infer<typeof updateAccountInputSchema>;
export const updateAccountRequestSchema = updateAccountInputSchema.extend({ expectedRevision: z.number().int().positive().safe() }).strict();

export type Page<T> = { items: T[]; nextCursor: string | null };
export type RevisionInput = { expectedRevision: number };
export type RequestContext = { requestId: string; idempotencyKey?: string };
