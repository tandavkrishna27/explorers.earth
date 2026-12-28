import {convertPlace,selectGuidePlaceThumbnail} from "./publicGuidePhotoViewModel";
import {parseTimeline} from "../../Guides/utils/guideDataParser";
import type {DayPlace} from "../../Guides/types/guideSectionTypes";

export type ReaderDay = { documentId?: string; Sequence?: number; Title?: string; Description?: unknown;
  Timeline?: unknown; Plan_Items?: OrderedItem[]; Transport?: unknown; Map_Details?: unknown };
type OrderedItem = { kind: string; localId: string; place?: { name?: string }; text?: string;
  snapshot?: { title?: string }; timeLabel?: string | null; tip?: string };
type ReaderPlace = DayPlace & { localId?: string; rating?: number; user_ratings_total?: number };
export type Visit = { key: string; name: string; isPlace: boolean; place?: ReaderPlace; time?: string | null; photo?: string; tip?: string };
export function guideVisits(day: ReaderDay, sections: ReaderDay[]): Visit[] {
  if (Array.isArray(day.Plan_Items)) {
    return day.Plan_Items.flatMap(item => {
      const isPlace = item.kind === "place";
      const place = isPlace ? convertPlace(item.place) : undefined;
      const name = isPlace ? item.place?.name : item.kind === "note" ? item.text : item.snapshot?.title;
      return typeof name==="string"&&name.trim() ? [{ key: item.localId, name, isPlace, place, time: item.timeLabel, photo: place?.photos?.[0]?.url, tip: item.tip }] : [];
    });
  }

  const timeline = parseTimeline(day.Timeline as Parameters<typeof parseTimeline>[0]);
  return [...timeline.morning, ...timeline.afternoon, ...timeline.evening].map((place:ReaderPlace, index) => ({
    key: place.localId || place.id || String(index),
    name: place.name || place.formatted_address || "Place",
    isPlace: true,
    place,
    photo: selectGuidePlaceThumbnail(place, sections)?.url,
  }));
}
