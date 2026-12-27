import { memo, useRef, useState } from "react";
import { Bus } from "lucide-react";
import { convertPlace, selectGuidePlaceThumbnail } from "../../utils/publicGuidePhotoViewModel";
import { parseTimeline } from "../../../Guides/utils/guideDataParser";
import { getTransportSegments } from "../../../Guides/utils/guideHelpers";
import { formatTravelTime, getTravelModeConfig } from "../../../Guides/utils/travelModeConfig";
import { travelLegBetween } from "../../../Guides/utils/travelLegs";
import type { DayPlace, TravelMode } from "../../../Guides/types/guideSectionTypes";
import GooglePlaceModal from "./GooglePlaceModal";
import ModalPortal from "../../../../components/ui/ModalPortal";
import { guideDescriptionText } from "../../../../utils/guideDescriptionText";
import { PublicJourneyOverview, readerStopActionClass, readerStopCardClass } from "../../../shared/PublicJourneyReader";

type ReaderDay = { documentId?: string; Sequence?: number; Title?: string; Description?: unknown;
  Timeline?: unknown; Plan_Items?: OrderedItem[]; Transport?: unknown; Map_Details?: unknown };
type OrderedItem = { kind: string; localId: string; place?: { name?: string }; text?: string;
  snapshot?: { title?: string }; timeLabel?: string | null; tip?: string };
type ReaderPlace = DayPlace & { localId?: string; rating?: number; user_ratings_total?: number };
type Visit = { key: string; name: string; isPlace: boolean; place?: ReaderPlace; time?: string | null; photo?: string; tip?: string };
type Connector = { mode?:TravelMode; distance?: string; duration?: string };

function publicTransportSegments(section: ReaderDay) {
  return getTransportSegments(section).flatMap(segment => {
    const raw = segment as typeof segment & { fromLocalId?: unknown; toLocalId?: unknown };
    const fromPlaceId = typeof raw.fromPlaceId === "string" ? raw.fromPlaceId : raw.fromLocalId;
    const toPlaceId = typeof raw.toPlaceId === "string" ? raw.toPlaceId : raw.toLocalId;
    return typeof fromPlaceId === "string" && typeof toPlaceId === "string"
      ? [{ ...segment, fromPlaceId, toPlaceId }] : [];
  });
}

function guideVisits(day: ReaderDay, sections: ReaderDay[]): Visit[] {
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

function guideConnectors(day: ReaderDay, visits: Visit[], visible: boolean) {
  const result = new Map<string, Connector>();
  if (!visible) return result;
  const places = visits.filter(visit => visit.isPlace);
  const segments = publicTransportSegments(day);
  for (let index = 1; index < places.length; index += 1) {
    const previous = places[index - 1];
    const current = places[index];
    if (Array.isArray(day.Plan_Items)) {
      const segment = segments.find(item => item.fromPlaceId === previous.key && item.toPlaceId === current.key);
      if (segment) result.set(current.key, {
        mode: segment.mode,
        distance: typeof segment.distanceKm === "number" ? segment.distanceKm < 1
          ? Math.round(segment.distanceKm * 1000) + " m" : segment.distanceKm.toFixed(1) + " km" : undefined,
        duration: typeof segment.estimatedMinutes === "number" ? formatTravelTime(segment.estimatedMinutes) : undefined,
      });
    } else {
      const leg = travelLegBetween(previous.place!, current.place!, segments);
      if (leg) result.set(current.key, { mode: leg.mode, distance: leg.distanceKm.toFixed(1) + " km", duration: formatTravelTime(leg.minutes) });
    }
  }
  return result;
}

function GuideConnector({ connector, versioned }: { connector: Connector; versioned: boolean }) {
  const mode = connector.mode ? getTravelModeConfig(connector.mode)?.label : undefined;
  return <div className="mb-2 flex flex-wrap items-center gap-2 px-2 text-xs text-[var(--category-muted,#9CA3AF)]">
    <Bus size={15} aria-hidden="true"/>
    {mode&&<span>{mode}</span>}
    {versioned?<span>{[connector.distance,connector.duration].filter(Boolean).join(" \u2022 ")}</span>:<>
      {connector.distance&&<span>{connector.distance}</span>}
      {connector.duration&&<span>{connector.duration}</span>}
    </>}
  </div>;
}

function GuideVisitCard({ visit, onOpen }: { visit: Visit; onOpen: (place: DayPlace, opener: HTMLElement) => void }) {
  const place = visit.place;
  const content = <>
    {visit.photo&&<img alt={visit.name} src={visit.photo} loading="lazy" className="aspect-video w-full object-cover"/>}
    <span className="grid gap-1 p-3 sm:p-4">
      <span className="break-words font-medium">{visit.name}</span>
      {visit.time&&<time className="text-sm text-[var(--category-muted,#9CA3AF)]">{visit.time}</time>}
      {place?.formatted_address&&<span className="break-words text-sm text-[var(--category-muted,#9CA3AF)]">{place.formatted_address}</span>}
      {typeof place?.rating==="number"&&<span className="text-sm text-[var(--category-muted,#9CA3AF)]">
        {place.rating.toFixed(1)} / 5{typeof place.user_ratings_total==="number" ? " (" + place.user_ratings_total + ")" : ""}
      </span>}
      {visit.tip&&<span className="whitespace-pre-line break-words text-sm">{visit.tip}</span>}
    </span>
  </>;
  return place?<button type="button" aria-label={"View details for "+visit.name}
    className={readerStopCardClass+" "+readerStopActionClass}
    onClick={event=>onOpen(place,event.currentTarget)}>{content}</button>:<div className={readerStopCardClass}>{content}</div>;
}

interface DayNavigationViewProps {
  sections: ReaderDay[];
  guide: { Description?: unknown; Place_Details?: unknown };
  selectedDay?: string;
  transportVisible?: boolean;
  tipsVisible?: boolean;
  undated?: boolean;
}

const DayNavigationView = memo(({ sections, guide, selectedDay="overview", transportVisible=true, tipsVisible=true, undated=false }: DayNavigationViewProps) => {
  const [selectedPlace, setSelectedPlace] = useState<DayPlace>();
  const placeOpener = useRef<HTMLElement|null>(null);
  const description = guideDescriptionText(guide?.Description);
  const displayedDays = [...sections].sort((a,b)=>(a.Sequence??0)-(b.Sequence??0))
    .filter(day=>selectedDay==="overview"||selectedDay==="day-"+day.Sequence);

  function openPlace(place: DayPlace, opener: HTMLElement) {
    placeOpener.current = opener;
    setSelectedPlace(tipsVisible?place:{...place,tips:undefined});
  }

  function closePlace() {
    setSelectedPlace(undefined);
    requestAnimationFrame(()=>placeOpener.current?.focus({preventScroll:true}));
  }

  const getDayLocation = (day: ReaderDay): string | null => {
    let placeDetails: any = null;
    if (guide?.Place_Details) {
      try {
        placeDetails = typeof guide.Place_Details === "string"
          ? JSON.parse(guide.Place_Details)
          : guide.Place_Details;
      } catch {
        placeDetails = null;
      }
    }

    if (!placeDetails) return null;

    // Store main location as fallback
    const mainLocation = placeDetails.Place_Name || placeDetails.Place_Address || null;

    // For multi-city guides, MUST check Map_Details for section location
    if (placeDetails.isMultiCity === true) {
      // Try to get location from Map_Details - this is the source of truth
      if (day.Map_Details) {
        try {
          let mapDetails = day.Map_Details;

          // Parse if it's a string
          if (typeof day.Map_Details === "string") {
            mapDetails = JSON.parse(day.Map_Details);
          }

          // Get location value from Map_Details
          const locationValue = (mapDetails as {location?: string} | null)?.location;

          if (locationValue) {
            // Check for ending/arrival
            if (locationValue === "ending" || locationValue === "arrival" || locationValue === "to") {
              const ending = placeDetails.ending || placeDetails.arrival || placeDetails.to;
              if (ending?.Place_Name || ending?.Place_Address) {
                return ending.Place_Name || ending.Place_Address;
              }
            }

            // Check for starting/departure
            if (locationValue === "starting" || locationValue === "departure" || locationValue === "from") {
              const starting = placeDetails.starting || placeDetails.departure || placeDetails.from;
              if (starting?.Place_Name || starting?.Place_Address) {
                return starting.Place_Name || starting.Place_Address;
              }
            }

            // Check for intermediate cities - handle both "intermediate-0" and "intermediate-1" formats
            if (locationValue?.startsWith("intermediate-")) {
              const indexStr = locationValue.replace("intermediate-", "");
              const index = parseInt(indexStr);

              if (!isNaN(index)) {
                const intermediateCities = placeDetails.intermediateCities || [];
                // Try by index first
                if (intermediateCities[index]) {
                  const city = intermediateCities[index];
                  if (city?.Place_Name || city?.Place_Address) {
                    return city.Place_Name || city.Place_Address;
                  }
                }
                // Also try by id if index doesn't work
                const cityById = intermediateCities.find((c: any) => c.id === indexStr || c.id === index);
                if (cityById?.Place_Name || cityById?.Place_Address) {
                  return cityById.Place_Name || cityById.Place_Address;
                }
              }
            }
          }
        } catch (error) {
          // If parsing fails, log for debugging but don't use fallback
          console.warn("Error parsing Map_Details for day:", day.Sequence, error, day.Map_Details);
        }
      }

      // For multi-city guides, if Map_Details doesn't exist or location not found,
      // return null instead of guessing - the location should be in Map_Details
      return null;
    }

    // For single-city guides, use main location
    return mainLocation;
  };
  return <div className="grid min-w-0 gap-7">
    {selectedDay==="overview"&&<PublicJourneyOverview summary={description}/>}
    {displayedDays.map((day,index)=>{
      const number = day.Sequence ?? index+1;
      const label = undated ? "Items" : "Day "+number;
      const title = day.Title?.replace(new RegExp(`^Day ${number}(:\\s*|\\s+|$)`,"i"),"").trim();
      const location = getDayLocation(day);
      const body = guideDescriptionText(day.Description);
      const visits = guideVisits(day, sections);
      const connectors = guideConnectors(day, visits, transportVisible);
      return <section key={day.documentId??number} className="min-w-0">
        {!undated&&title&&<p className="text-sm text-[var(--category-muted,#9CA3AF)]">{label}</p>}
        <h3 className="break-words text-xl font-semibold text-[var(--category-text,#F9FAFB)] sm:text-2xl">{title||label}</h3>
        {location&&selectedDay!=="overview"&&<p className="mt-1 break-words text-sm text-[var(--category-muted,#9CA3AF)]">{location}</p>}
        {body&&<p className="mt-2 max-w-prose whitespace-pre-line break-words">{body}</p>}
        {visits.length>0?<ol className={`mt-3 grid gap-3 ${selectedDay==="overview"?"sm:grid-cols-2":"mx-auto max-w-2xl"}`}>
          {visits.map(visit=>{
            const connector = connectors.get(visit.key);
            return <li key={visit.key} className={`min-w-0 ${visit.photo?"":"sm:col-span-full"}`}>
              {connector&&<GuideConnector connector={connector} versioned={Array.isArray(day.Plan_Items)}/>}
              <GuideVisitCard visit={tipsVisible?visit:{...visit,tip:undefined}} onOpen={openPlace}/>
            </li>;
          })}
        </ol>:<p className="mt-3 text-sm text-[var(--category-muted,#9CA3AF)]">
          {undated?"No items yet.":"Nothing planned for this day yet."}
        </p>}
      </section>;
    })}
    {!displayedDays.length&&!description&&<p className="text-sm text-[var(--category-muted,#9CA3AF)]">No journey information available yet.</p>}
    {selectedPlace&&<ModalPortal>
      <div className="fixed inset-0 z-[150] bg-black md:bg-opacity-40 md:backdrop-blur-md"/>
      <div className="fixed inset-x-0 bottom-0 top-0 z-[150] overflow-x-hidden md:mx-auto md:max-w-4xl">
        <GooglePlaceModal place={selectedPlace} isOpen onClose={closePlace} sections={sections}/>
      </div>
    </ModalPortal>}
  </div>;
});

DayNavigationView.displayName = "DayNavigationView";

export default DayNavigationView;
