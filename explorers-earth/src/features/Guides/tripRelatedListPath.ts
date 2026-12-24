import type {PublicTripRelatedList} from "../../../../tunes/shared/phase1/trips";

export function publicTripRelatedListPath({handle,category,slug}:Pick<PublicTripRelatedList,"handle"|"category"|"slug">){
  return `/${encodeURIComponent(handle)}/${encodeURIComponent(category)}/${encodeURIComponent(slug)}`;
}
