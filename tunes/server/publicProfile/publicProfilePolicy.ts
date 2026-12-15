export const PUBLIC_RECOMMENDATION_CATEGORIES = [
  "places", "movies", "books", "games", "guides", "apps", "products", "people",
] as const;

export type PublicCategory = (typeof PUBLIC_RECOMMENDATION_CATEGORIES)[number];

const visibilityField: Record<PublicCategory, string> = {
  places: "public_recommendations", movies: "public_movie", books: "public_books",
  games: "public_games", guides: "public_guides", apps: "public_apps",
  products: "public_products", people: "public_people",
};

export function parsePublicCategory(value: string): PublicCategory {
  if ((PUBLIC_RECOMMENDATION_CATEGORIES as readonly string[]).includes(value)) return value as PublicCategory;
  throw new Error("PUBLIC_CATEGORY_INVALID");
}

export function canReadPublicCategory(account: Record<string, unknown>, category: PublicCategory): boolean {
  return account.public_profile === "Yes" && account[visibilityField[category]] === "Yes";
}

// Fixed SQL aliases across public projections. Each predicate applies to its
// own row. A recommendation also needs an eligible collection_items path in
// the same read snapshot. An entity alone grants no access to contributions.
export const publicProfileGate = `a.status='active' AND a.onboarding_status='complete'
  AND a.public_profile=true AND public.phase1_public('profile',a.id)`;
export const publicAccountGate = `${publicProfileGate} AND s.is_public`;

export function publicListGate(alias: 'c' | 'c2' | 'self'): string {
  return `${alias}.archived_at IS NULL AND ${alias}.visibility='public' AND ${alias}.publication_state='published'
    AND NOT ${alias}.is_sample AND public.phase1_public('collection',${alias}.id)`;
}
export const publicCollectionGate = publicListGate('c');
export const publicRecommendationGate = `r.archived_at IS NULL AND r.publication_state='published' AND NOT r.is_sample
  AND public.phase1_public('recommendation',r.id) AND public.phase1_public('entity',r.entity_id)
  AND NOT EXISTS(SELECT 1 FROM person_entity_details pd WHERE pd.entity_id=r.entity_id AND pd.suppressed_at IS NOT NULL)`;
