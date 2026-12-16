import { z } from "zod";

export const catalogIntent = z.enum(["host", "recommend"]);
const query = {q: z.string().trim().max(120).regex(/^[^\x00]*$/), cursor: z.uuid().optional()};
export const catalogQuery = z.strictObject({...query, intent: catalogIntent});
export const providerQuery = z.strictObject(query);
export const catalogSelection = z.strictObject({targetId: z.uuid(), expectedRevision: z.int().positive()});
export const catalogItem = z.strictObject({
  targetId: z.uuid(), title: z.string(), family: z.string(), revision: z.int().positive(),
  artwork: z.string().optional(), fallbackArtwork: z.string().optional(), familyArtwork: z.string().optional(),
  defaults: z.record(z.string(), z.unknown()).optional(),
});
export const providerItem = z.strictObject({
  profileId: z.uuid(), name: z.string(), handle: z.string(), venue: z.string().optional(),
});
export const catalogPage = z.strictObject({items: z.array(catalogItem).max(20), nextCursor: z.uuid().nullable()});
export const providerPage = z.strictObject({items: z.array(providerItem).max(20), nextCursor: z.uuid().nullable()});

// Suggestions are unverified contribution data. They never select a profile.
export const providerSuggestion = z.strictObject({
  kind: z.enum(["manual","social","site","maps"]), value: z.string().trim().min(1).max(500),
}).refine(({kind,value}) => {
  if (kind==="manual" || kind==="social") return true;
  try {
    const url = new URL(value);
    return url.protocol==="https:" && !url.username && !url.password;
  } catch { return false; }
});

export type CatalogIntent = z.infer<typeof catalogIntent>;
export type CatalogQuery = z.infer<typeof catalogQuery>;
export type ProviderQuery = z.infer<typeof providerQuery>;
export type CatalogSelection = z.infer<typeof catalogSelection>;
export type CatalogItem = z.infer<typeof catalogItem>;
export type CatalogPage = z.infer<typeof catalogPage>;
export type ProviderItem = z.infer<typeof providerItem>;
export type ProviderPage = z.infer<typeof providerPage>;
export type ProviderSuggestion = z.infer<typeof providerSuggestion>;
