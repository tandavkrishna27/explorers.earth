import { GuideSaveAction } from "../../Saved/GuideSaveAction";
import { isGuideReaderSection, type GuideReaderSection } from "../../Authentication/returnIntent";
import { convertPublicGuideSection } from "../utils/publicGuidePhotoViewModel";
import { memo, useState, useMemo, useEffect, useRef, useCallback, type CSSProperties } from "react";
import { Link, useParams, useNavigate, useOutletContext, useLocation } from "react-router-dom";
import { ExternalLink, Info, BriefcaseBusiness, X } from "lucide-react";
import { guideDayTipsSchema, guideRelatedPostUrlSchema } from "../../../../../tunes/shared/explorersGuideContract";
import { useTranslation } from "react-i18next";
import JourneyIcon from "../../../assets/icons/JourneyIcon";
import TransportationIcon from "../../../assets/icons/TransportationIcon";
import StayIcon from "../../../assets/icons/StayIcon";
import TipsIcon from "../../../assets/icons/TipsIcon";
import DayNavigationView from "./PublicGuideViews/DayNavigationView";
import { revealHorizontally } from "../../shared/revealHorizontally";
import PublicGuideTransportView from "./PublicGuideViews/PublicGuideTransportView";
import PublicGuideStayView from "./PublicGuideViews/PublicGuideStayView";
import PublicGuideTipsView from "./PublicGuideViews/PublicGuideTipsView";
import { guideStops } from "../utils/guideStops";
import GuideMapView from "./PublicGuideViews/GuideMapView";
import ReaderMapPreview from "../../shared/ReaderMapPreview";
import PublicGuideControlPortal from "./PublicGuideControlPortal";
import { parseTimeline, parseStay } from "../../Guides/utils/guideDataParser";
import { getTransportSegments } from "../../Guides/utils/guideHelpers";
import SEO from "../../../components/SEO";
import { createCanonicalUrl, getBaseUrl } from "../../../utils/getCurrentDomain";
import { guideDescriptionText } from "../../../utils/guideDescriptionText";
import { publicGuideSlug } from "../../../utils/publicGuideSlug";
import { createLocationGEOData } from "../../../utils/geoHelpers";
import { usePublicHeaderDescriptor } from "./PublicHeaderDescriptorContext";
import { measureGuideDayTabsStickyGeometry, measureGuideMainTabsStickyGeometry } from "./guideStickyGeometry";
import { isNonNullObject, PublicRouteErrorState, PublicRouteLoadingState, PublicRoutePartialNotice, settlePublicRouteRetries } from "./PublicRouteContentState";
import { usePublicProfileShell } from "../api/usePublicProfileShell";
import { usePublicProfileDetail } from "../api/usePublicProfileDetail";
import { useTrackAnalytics } from "../../../services/analyticsService";
import { PublicScrollContinuation } from "./PublicScrollContinuation";
import { useFormatMoney } from "../../../lib/money";
import { PublicJourneyHost } from "../../shared/PublicJourneyHost";
import { publicJourneyDestinations, publicJourneyDuration } from "../../shared/publicJourneyCoverMetadata";
import { PublicJourneyCover, PublicJourneyDayRail, PublicJourneySectionRail, readerArticleClass, readerArticleStyle, readerCoverActionClass, readerDetailsCardClass } from "../../shared/PublicJourneyReader";
import { PublicJourneyShare } from "../../shared/PublicJourneyShare";

const hasNonEmptyString = (value: unknown): value is string => (
  typeof value === "string" && value.trim().length > 0
);

const isRenderSafeGuideSection = (value: unknown): value is Record<string, unknown> => (
  isNonNullObject(value) && hasNonEmptyString(value.documentId)
);

const normalizeRenderableGuide = (value: unknown) => {
  if (
    !isNonNullObject(value)
    || !hasNonEmptyString(value.documentId)
    || !hasNonEmptyString(value.Title)
    || !Array.isArray(value.guide_sections)
  ) {
    return undefined;
  }

  const seenSectionIds = new Set<string>();
  const guideSections = value.guide_sections
    .filter(isRenderSafeGuideSection)
    .filter((section) => {
      const documentId = section.documentId as string;
      if (seenSectionIds.has(documentId)) return false;
      seenSectionIds.add(documentId);
      return true;
    })
    .flatMap((section) => { const converted = convertPublicGuideSection(section); return converted.ok ? [converted.section] : []; })
    .sort((a, b) => {
      const sequence = (section: Record<string, unknown>) => {
        if (typeof section.Sequence === "number" && Number.isFinite(section.Sequence)) {
          return section.Sequence;
        }
        if (typeof section.Sequence === "string") {
          const parsed = Number.parseInt(section.Sequence, 10);
          return Number.isFinite(parsed) ? parsed : 0;
        }
        return 0;
      };
      return sequence(a) - sequence(b);
    });

  const relatedPost=guideRelatedPostUrlSchema.safeParse(value.Related_Post_Url);
  return {
    ...value,
    Related_Post_Url:relatedPost.success?relatedPost.data:undefined,
    Source_Credit: isNonNullObject(value.Source_Credit)&&hasNonEmptyString(value.Source_Credit.title)&&
      hasNonEmptyString(value.Source_Credit.author)&&hasNonEmptyString(value.Source_Credit.handle)&&
      hasNonEmptyString(value.Source_Credit.slug)?value.Source_Credit:undefined,
    slug: publicGuideSlug({ slug: value.slug, documentId: value.documentId }),
    Guide_Media: Array.isArray(value.Guide_Media)
      ? value.Guide_Media.filter((media) => isNonNullObject(media) && typeof media.url === "string")
      : [],
    guide_sections: guideSections,
  } as any;
};

const PublicGuideDetailPage = memo(() => {
  const { t } = useTranslation();
  const formatMoney = useFormatMoney();
  const { username, guideSlug } = useParams<{ username: string; guideSlug: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const outlet = useOutletContext<{ setIsPageLoaded?: (loaded: boolean) => void } | null>();
  const params = new URLSearchParams(location.search);
  const requestedSection = params.get("section");
  const activeTab = isGuideReaderSection(requestedSection) ? requestedSection : "journey";
  const requestedDay = /^day-[1-9]\d*$/.test(params.get("day") ?? "") ? params.get("day")! : "overview";
  const isMapView = params.get("view") === "map";
  const highlightedPlaceId = params.get("entry");
  const updateSelection = useCallback((day: string, entry: string | null, map: boolean, section=activeTab) => {
    const next = new URLSearchParams(location.search);
    if (day === "all" || day === "overview") next.delete("day"); else next.set("day", day);
    if (entry) next.set("entry", entry); else next.delete("entry");
    if (map) next.set("view", "map"); else next.delete("view");
    if (section !== "journey") next.set("section", section); else next.delete("section");
    navigate({search: next.toString()}, {replace: true, state: location.state});
  }, [activeTab, location.search, location.state, navigate]);
  const setSelectedDay = useCallback((day: string) => updateSelection(day, null, false), [updateSelection]);
  const [isMainTabsSticky, setIsMainTabsSticky] = useState(false);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const mainTabsRef = useRef<HTMLDivElement>(null);
  const mapTrigger=useRef<HTMLButtonElement>(null);
  const restoreMapFocus=useRef(false);
  useEffect(()=>{
    if(isMapView||!restoreMapFocus.current)return;
    const frame=requestAnimationFrame(()=>{
      restoreMapFocus.current=false;
      mapTrigger.current?.focus({preventScroll:true});
    });
    return ()=>cancelAnimationFrame(frame);
  },[isMapView]);
  const coverImageRef = useRef<HTMLElement>(null);
  const dayTabsRef = useRef<HTMLElement | null>(null);
  const tabsScrollRef = useRef<HTMLDivElement | null>(null);
  const [dayScrollRoot, setDayScrollRoot] = useState<HTMLDivElement | null>(null);
  const setTabsScrollRef = useCallback((node: HTMLDivElement | null) => {
    tabsScrollRef.current = node;
    setDayScrollRoot(node);
  }, []);
  const [isDayTabsSticky, setIsDayTabsSticky] = useState(false);
  const [stickyMainTabsHeight, setStickyMainTabsHeight] = useState(0);

  const handleBack = () => {
    navigate(`/${username}/guides`);
  };


  const { data: shellAccount, loading: accountLoading, error: accountError, refetch: refetchAccount } = usePublicProfileShell(username);
  const page = usePublicProfileDetail(username, "guides", guideSlug);
  const { data, loading, error, refetch: refetchGuide } = page;
  const guide = useMemo(() => normalizeRenderableGuide((Array.isArray(data?.guides) ? data.guides : [])[0]), [data?.guides]);
  const guideFormat = guide?.Guide_Type || "Itinerary";
  const undated = guideFormat === "Theme";
  const selectedDay = undated ? "overview" : requestedDay;
  const hasUsableData = Boolean(guide);
  const queryError = accountError || error;
  const loadingState = accountLoading || loading;
  // A guide reached straight from a shared link or QR code never passes through the list's
  // guide-card click, so the open is recorded here, once per guide per page load.
  const shellAccountId = isNonNullObject(shellAccount) && hasNonEmptyString(shellAccount.username) ? shellAccount.username : "";
  const analytics = useTrackAnalytics({
    accountId: shellAccountId,
    pageName: "public-guides",
    pageUsername: username,
    autoTrackView: false,
    ready: Boolean(guide),
  });
  const { trackInteraction } = analytics;
  const openedGuideId = guide?.documentId;
  const openedGuideTitle = guide?.Title;
  const openedGuideType = (guide as { Guide_Type?: unknown } | undefined)?.Guide_Type;
  useEffect(() => {
    if (!openedGuideId || !shellAccountId) return;
    trackInteraction("guide-open", {
      listId: openedGuideId,
      title: openedGuideTitle,
      ...(typeof openedGuideType === "string" ? { guideType: openedGuideType } : {}),
    });
  }, [openedGuideId, openedGuideTitle, openedGuideType, shellAccountId, trackInteraction]);

  usePublicHeaderDescriptor(guide ? {
    navigationKey: location.key,
    title: guide.Title || "Guide",
    text: "Check out this guide!",
    url: window.location.href,
    analyticsContext: "guide-header",
    analyticsMetadata: {
      guideId: guide.documentId,
      guideName: guide.Title,
    },
  } : undefined);

  useEffect(() => {
    if (!loadingState || hasUsableData) outlet?.setIsPageLoaded?.(true);
  }, [hasUsableData, loadingState, outlet?.setIsPageLoaded]);

  const handleRetry = useCallback(async () => {
    await settlePublicRouteRetries(
      refetchAccount,
      refetchGuide,
    );
  }, [refetchAccount, refetchGuide]);

  // Scroll detection for sticky tabs inside the page-owned overflow root.
  // This effect needs to run after guide data is loaded and DOM is ready
  useEffect(() => {
    // Wait for guide data to be loaded
    if (loadingState || !guide) return;

    let cleanup: (() => void) | null = null;
    let timeoutId: NodeJS.Timeout;

    const initializeScroll = () => {
      const scrollContainer = scrollContainerRef.current;
      const mainTabs = mainTabsRef.current;
      const coverImage = coverImageRef.current;

      if (!scrollContainer || !mainTabs) {
        // Retry after a short delay if refs aren't ready
        timeoutId = setTimeout(initializeScroll, 100);
        return;
      }

      let ticking = false;

      const handleScroll = () => {
        if (!ticking) {
          window.requestAnimationFrame(() => {
            const geometry = measureGuideMainTabsStickyGeometry(scrollContainer, mainTabs, coverImage);
            setIsMainTabsSticky(geometry.shouldStick);
            ticking = false;
          });
          ticking = true;
        }
      };

      // The guide owns this overflow root, so only its scroll drives sticky tabs.
      scrollContainer.addEventListener('scroll', handleScroll, { passive: true });

      // Initial check after a small delay to ensure DOM is fully rendered
      setTimeout(() => {
        handleScroll();
      }, 100);

      cleanup = () => {
        scrollContainer.removeEventListener('scroll', handleScroll);
      };
    };

    // Initialize after a short delay to ensure DOM is ready
    timeoutId = setTimeout(initializeScroll, 50);

    return () => {
      clearTimeout(timeoutId);
      if (cleanup) {
        cleanup();
      }
    };
  }, [loadingState, guide]);

  const sections = guide?.guide_sections ?? [];

  const showEstimate = typeof guide?.Estimated_Budget === "number" && Number.isFinite(guide.Estimated_Budget) &&
    hasNonEmptyString(guide.Estimated_Budget_Currency);
  const estimateBasis = guide?.Estimated_Budget_Basis === "per-person" ? "per person"
    : guide?.Estimated_Budget_Basis === "total" ? "total" : undefined;

  // Helper function to get days with data for a specific tab
  const getDaysWithDataForTab = useMemo(() => {
    return (tabId: string) => {
      if (!sections || sections.length === 0) return [];

      let filteredSections: any[] = [];

      switch (tabId) {
        case "journey":
          // Journey: sections with timeline data (places) or Description
          filteredSections = sections.filter((section: any) => {
            const timeline = parseTimeline(section.Timeline);
            const hasPlaces =
              (timeline.morning?.length || 0) +
              (timeline.afternoon?.length || 0) +
              (timeline.evening?.length || 0) >
              0;
            return Array.isArray(section.Plan_Items) || hasPlaces || section.Description;
          });
          break;

        case "transportation":
          // Transport: sections with transport segments
          filteredSections = sections.filter((section: any) => {
            const segments = getTransportSegments(section);
            return segments.length > 0;
          });
          break;

        case "stay":
          // Stay: sections with stay data (accommodations)
          filteredSections = sections.filter((section: any) => {
            if (!section.Stay) return false;
            const stayData = parseStay(section.Stay);
            const accoms = Array.isArray(stayData.accommodations)
              ? stayData.accommodations
              : [];
            return accoms.length > 0;
          });
          break;

        case "tips":
          // A day's own tips do not require associated places.
          filteredSections = sections.filter((section: any) => {
            const dayTips=guideDayTipsSchema.safeParse(section.Day_Tips);
            if(dayTips.success&&dayTips.data.length>0)return true;
            const timeline = parseTimeline(section.Timeline);
            const allPlaces = [
              ...(timeline.morning || []),
              ...(timeline.afternoon || []),
              ...(timeline.evening || []),
            ];
            return allPlaces.some(
              (place: any) => place && typeof place.tips === "string" && place.tips.trim().length > 0
            );
          });
          break;

        default:
          // Default: return all sections
          filteredSections = sections;
      }

      return filteredSections.sort((a: any, b: any) => {
        const seqA = typeof a.Sequence === 'number' ? a.Sequence : (typeof a.Sequence === 'string' ? parseInt(a.Sequence, 10) : 0);
        const seqB = typeof b.Sequence === 'number' ? b.Sequence : (typeof b.Sequence === 'string' ? parseInt(b.Sequence, 10) : 0);
        return (seqA || 0) - (seqB || 0);
      });
    };
  }, [sections]);

  // Get days with data for the current active tab
  const daysWithData = sections;
  useEffect(() => {
    const rail = tabsScrollRef.current;
    revealHorizontally(rail, rail?.querySelector<HTMLElement>('[aria-pressed="true"]') ?? null);
  }, [activeTab, selectedDay, daysWithData.length]);

  // Check if a tab has any data (at least one day with data)
  const tabHasData = useCallback((tabId: string): boolean => {
    if (tabId === "journey") return true;
    if (tabId === "details") return showEstimate;
    if (tabId === "transportation" && guide?.publicSections?.transport === false) return false;
    if (tabId === "stay" && guide?.publicSections?.stay === false) return false;
    if (tabId === "tips" && guide?.publicSections?.tips === false) return false;
    const daysForTab = getDaysWithDataForTab(tabId);

    // Special case for tips: also check for guide-level tips (Tips_Notes)
    if (tabId === "tips") {
      const hasGuideLevelTips = guide?.Tips_Notes && (
        (typeof guide.Tips_Notes === "string" && guide.Tips_Notes.trim().length > 0) ||
        (Array.isArray(guide.Tips_Notes) && guide.Tips_Notes.length > 0)
      );
      return daysForTab.length > 0 || hasGuideLevelTips;
    }

    return daysForTab.length > 0;
  }, [getDaysWithDataForTab, guide?.Tips_Notes, guide?.publicSections, showEstimate]);

  // Get available tabs (tabs that have at least one day with data)
  const availableTabs = useMemo(() => {
    const allTabs = [
      { id: "journey", icon: <JourneyIcon size="5" color="currentColor" />, label: "Journey" },
      { id: "details", icon: <Info size={20} />, label: "Details" },
      { id: "transportation", icon: <TransportationIcon size="5" color="currentColor" />, label: "Transport" },
      { id: "stay", icon: <StayIcon size="5" color="currentColor" />, label: "Stay" },
      { id: "tips", icon: <TipsIcon size="5" color="currentColor" />, label: "Tips" },
    ] as const;

    return allTabs.filter(tab => tabHasData(tab.id));
  }, [tabHasData]);

  // Ensure activeTab is valid - if current activeTab has no data, switch to first available tab
  useEffect(() => {
    if (guide && (!requestedSection || !page.hasMore) && availableTabs.length > 0 && !tabHasData(activeTab)) {
      updateSelection(selectedDay, null, isMapView, "journey");
    }
  }, [activeTab, availableTabs, guide, isMapView, page.hasMore, requestedSection, selectedDay, tabHasData, updateSelection]);

  // A return can select a day loaded from a later page before sign-in.
  const selectedDayLoaded = selectedDay === "overview" || sections.some((day:{Sequence:number}) => "day-" + day.Sequence === selectedDay);
  useEffect(() => {
    if (!selectedDayLoaded && page.hasMore && !page.loading && !page.loadingMore && !page.loadMoreError) void page.loadMore();
  }, [page.hasMore, page.loading, page.loadingMore, page.loadMore, page.loadMoreError, selectedDayLoaded]);

  const handleTabChange = (newTab: GuideReaderSection) => updateSelection(selectedDay, null, false, newTab);

  // Scroll detection for sticky day tabs
  useEffect(() => {
    if (!scrollContainerRef?.current || !dayTabsRef.current) return;

    const scrollContainer = scrollContainerRef.current;
    const dayTabs = dayTabsRef.current;
    const mainTabs = mainTabsRef.current;
    if (!mainTabs) return;

    const handleScroll = () => {
      // Day tabs should only be sticky when:
      // 1. Main tabs are sticky (we've scrolled past cover image)
      // 2. AND day tabs would be scrolled past their position
      const geometry = measureGuideDayTabsStickyGeometry(
        scrollContainer,
        mainTabs,
        dayTabs,
        isMainTabsSticky,
      );
      setStickyMainTabsHeight((current) => current === geometry.mainTabsHeight ? current : geometry.mainTabsHeight);
      setIsDayTabsSticky(geometry.shouldStick);
    };

    scrollContainer.addEventListener('scroll', handleScroll, { passive: true });
    handleScroll(); // Initial check

    return () => {
      scrollContainer.removeEventListener('scroll', handleScroll);
    };
  }, [activeTab, isMainTabsSticky, daysWithData.length]);

  // Parse Place_Details to extract location information
  const placeDetails = useMemo(() => {
    if (!guide?.Place_Details) return null;
    try {
      return typeof guide.Place_Details === "string"
        ? JSON.parse(guide.Place_Details)
        : guide.Place_Details;
    } catch {
      return null;
    }
  }, [guide?.Place_Details]);

  const stops = useMemo(() => guideStops(sections), [sections]);
  const previewPoints=useMemo(()=>stops.map(({id,lat,lng})=>({id:String(id),lat,lng})),[stops]);
  const hasPlacesForMap = stops.length > 0;
  const mapDay = stops.some(stop => "day-" + stop.day === selectedDay) ? selectedDay : "all";

  // Extract location names for badges
  const locationNames = useMemo(() => {
    if (!placeDetails) return [];
    const locations: string[] = [];

    if (placeDetails.isMultiCity === true) {
      const departure = placeDetails.departure || placeDetails.from || placeDetails.starting;
      if (departure?.Place_Name) {
        locations.push(departure.Place_Name);
      } else if (departure?.Place_Address) {
        locations.push(departure.Place_Address);
      }

      const intermediateCities = placeDetails.intermediateCities || [];
      intermediateCities.forEach((city: any) => {
        if (city.Place_Name) {
          locations.push(city.Place_Name);
        } else if (city.Place_Address) {
          locations.push(city.Place_Address);
        }
      });

      const arrival = placeDetails.arrival || placeDetails.to || placeDetails.ending;
      if (arrival?.Place_Name) {
        locations.push(arrival.Place_Name);
      } else if (arrival?.Place_Address) {
        locations.push(arrival.Place_Address);
      }
    } else {
      if (placeDetails.Place_Name) {
        locations.push(placeDetails.Place_Name);
      } else if (placeDetails.Place_Address) {
        locations.push(placeDetails.Place_Address);
      }
    }

    return publicJourneyDestinations(locations);
  }, [placeDetails]);

  const coverDuration = undated ? null : publicJourneyDuration(guide?.Number_Of_Days);

  // SEO data
  const seoTitle = guide
    ? `${guide.Title} | Travel Guide | explorers`
    : "Travel Guide | explorers";
  const descriptionText = guideDescriptionText(guide?.Description);
  const seoDescription = descriptionText
    || `Explore ${guide?.Title || "this travel guide"} on explorers. Discover curated itineraries, travel tips, and destination insights.`;

  const seoKeywords = useMemo(() => {
    const keywords = [
      "travel guide",
      "travel itinerary",
      "explorers guide",
      guide?.Title || "",
      ...locationNames,
    ];
    if (guide?.Category) {
      const categories = Array.isArray(guide.Category)
        ? guide.Category
        : typeof guide.Category === "string"
          ? [guide.Category]
          : [];
      keywords.push(...categories);
    }
    return keywords.filter(Boolean);
  }, [guide, locationNames]);

  const guideCoords = useMemo(() => {
    if (!placeDetails) return undefined;
    if (placeDetails.isMultiCity) {
      const departure = placeDetails.departure || placeDetails.from;
      if (departure?.Geometry?.lat && departure?.Geometry?.lng) {
        return { lat: Number(departure.Geometry.lat), lng: Number(departure.Geometry.lng) };
      }
    } else {
      if (placeDetails.Geometry?.lat && placeDetails.Geometry?.lng) {
        return { lat: Number(placeDetails.Geometry.lat), lng: Number(placeDetails.Geometry.lng) };
      }
    }
    return undefined;
  }, [placeDetails]);

  const geoData = useMemo(() => {
    if (!guide) return undefined;
    const categories = Array.isArray(guide.Category)
      ? guide.Category
      : typeof guide.Category === "string"
        ? [guide.Category]
        : [];
    return createLocationGEOData({
      locationName: locationNames.join(', ') || "Various Locations",
      recommenderName: username || "explorers User",
      placesCount: sections?.length || 0,
      topCategories: categories,
      locationNote: seoDescription,
      coordinates: guideCoords,
    });
  }, [guide, locationNames, username, sections, seoDescription, guideCoords]);

  if (loadingState && !hasUsableData) {
    return (
      <>
        <SEO
          title={seoTitle}
          description={seoDescription}
          keywords={seoKeywords}
          canonical={createCanonicalUrl(`/${username}/guides/${guideSlug}`)}
          type="article"
          siteName="explorers"
          enableGEO={true}
          geoData={geoData}
        />
        <PublicRouteLoadingState label="Guide loading" />
      </>
    );
  }

  if (queryError && !hasUsableData) {
    return (
      <>
        <SEO
          title={seoTitle}
          description={seoDescription}
          keywords={seoKeywords}
          canonical={createCanonicalUrl(`/${username}/guides/${guideSlug}`)}
          type="article"
          siteName="explorers"
          enableGEO={true}
          geoData={geoData}
        />
        <div className="min-h-screen bg-[var(--category-page,#000000)] text-[var(--category-text,#FFFFFF)]">
          <PublicRouteErrorState
            title="Guide unavailable"
            error={queryError}
            onRetry={handleRetry}
            backAction={(
              <button
                type="button"
                onClick={() => navigate(`/${username}/guides`)}
                className="min-h-11 rounded-xl border border-[var(--category-control-border,rgba(255,255,255,0.15))] px-5 py-2 text-sm font-semibold text-[var(--category-text,#FFFFFF)]"
              >
                Back to Guides
              </button>
            )}
          />
        </div>
      </>
    );
  }

  if (!guide) {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen bg-[var(--category-page,#000000)] p-8">
        <p className="text-red-400 font-poppins text-lg mb-4">Failed to load guide</p>
        <button onClick={handleBack} className="px-4 py-2 bg-[var(--category-card,#374151)] text-[var(--category-text,#FFFFFF)] rounded-lg hover:bg-[var(--category-hover,#4B5563)] transition-colors">
          Back to Guides
        </button>
      </div>
    );
  }

  return (
    <>
      <SEO
        title={seoTitle}
        description={seoDescription}
        keywords={seoKeywords}
        canonical={createCanonicalUrl(`/${username}/guides/${guideSlug}`)}
        image={guide.Guide_Media?.[0]?.url || `${getBaseUrl()}/og-guide-image.jpg`}
        url={createCanonicalUrl(`/${username}/guides/${guideSlug}`)}
        type="article"
        author={username || "explorers User"}
        siteName="explorers"
        noIndex={!guide.Visibility}
        enableGEO={true}
        geoData={geoData}
      />

      <div data-category-page="guides" ref={scrollContainerRef}
        className="h-full min-h-screen overflow-auto bg-[var(--category-page,#000000)] pb-20 preview-scroll"
        aria-busy={loadingState || undefined}>
        {Boolean(queryError) && <PublicRoutePartialNotice message="Some guide data is unavailable." />}
        <div className={readerArticleClass + " pt-4"} style={readerArticleStyle}>
          <PublicJourneyCover kind="Guide" title={guide.Title} coverRef={coverImageRef}
            label={t(`dashboard.wp7.guideType.${guideFormat}`, String(guideFormat))}
            metadata={[locationNames.join(" → "), coverDuration].filter(Boolean).join(" · ")}
            image={guide.Guide_Media?.[0]?.url?<img alt="" className="size-full object-cover" src={guide.Guide_Media[0].url}/>:undefined}
            hosts={<PublicJourneyHost handle={username} hosts={guide.hosts}/>}
            actions={<>
              {username&&guideSlug&&<GuideSaveAction id={guide.documentId} handle={username} slug={guideSlug}
                day={selectedDay} section={activeTab} label={t("guides.saveGuide","Save Guide")}/>}
              {import.meta.env.VITE_PHASE1_TRIPS==="true"&&<Link className={readerCoverActionClass}
                title={t("trips.createFromGuide","Create Trip from Guide")}
                to={"/recommendations/guides/trips?source="+encodeURIComponent(guide.documentId)}>
                <BriefcaseBusiness size={18} aria-hidden="true"/><span className="sr-only">{t("trips.createFromGuide","Create Trip from Guide")}</span>
              </Link>}
              {guide.Visibility===true&&<PublicJourneyShare label="Share Guide" url={createCanonicalUrl(location.pathname)}/>}
              <button type="button" onClick={handleBack} className={readerCoverActionClass} aria-label="Close guide">
                <X size={18} aria-hidden="true"/>
              </button>
            </>}
          />
          {guide.Related_Post_Url&&<a className="inline-flex min-h-11 w-fit items-center gap-2 underline focus-visible:outline-2 focus-visible:outline-offset-2"
            href={guide.Related_Post_Url} target="_blank" rel="noopener noreferrer">
            {t("guides.relatedPost","View related post")} <ExternalLink size={16} aria-hidden="true"/>
          </a>}
          {hasPlacesForMap&&<ReaderMapPreview hidden={isMapView} triggerRef={mapTrigger} points={previewPoints}
            label="Map View" onOpen={()=>updateSelection(mapDay,highlightedPlaceId,true)}/>}

          <div ref={mainTabsRef} data-public-guide-main-tabs
            className={`z-40 min-w-0 ${isMainTabsSticky ? "fixed inset-x-0 top-[var(--public-header-reserved-offset)] bg-[var(--category-page,#000000)]" : "relative"}`}>
            <PublicJourneySectionRail label="Guide sections" items={availableTabs} selected={activeTab} onSelect={handleTabChange}/>
          </div>

          {!undated&&activeTab!=="details"&&(daysWithData.length>0||page.hasMore||page.loadMoreError!=null)&&<nav
            ref={dayTabsRef} aria-label="Guide itinerary days"
            style={{"--guide-main-tabs-height":`${stickyMainTabsHeight}px`} as CSSProperties}
            className={`z-30 min-w-0 ${isDayTabsSticky
              ? `fixed inset-x-0 bg-[var(--category-page,#000000)] px-4 py-2 ${isMainTabsSticky
                ? "top-[calc(var(--public-header-reserved-offset)+var(--guide-main-tabs-height))]"
                : "top-[var(--public-header-reserved-offset)]"}`
              : "relative"}`}>
            <PublicJourneyDayRail items={daysWithData.map((day:{Sequence:number})=>({id:`day-${day.Sequence}`,label:`Day ${day.Sequence}`}))}
              selected={selectedDay} onSelect={setSelectedDay} scrollRef={setTabsScrollRef}>
              <PublicScrollContinuation {...page} label="days" root={dayScrollRoot} className="!w-auto shrink-0"/>
            </PublicJourneyDayRail>
          </nav>}

          {guide.Source_Credit&&<Link className="w-fit underline" to={"/"+encodeURIComponent(guide.Source_Credit.handle)+"/guides/"+encodeURIComponent(guide.Source_Credit.slug)}>
            {t("guides.sourceCredit",{defaultValue:"Based on {{title}} by {{author}}",title:guide.Source_Credit.title,author:guide.Source_Credit.author})}
          </Link>}
          <div className="min-w-0">
            {activeTab==="journey"&&<DayNavigationView sections={sections} guide={guide} selectedDay={selectedDay} undated={undated}
              transportVisible={guide.publicSections?.transport!==false} tipsVisible={guide.publicSections?.tips!==false}/>}
            {activeTab==="details"&&showEstimate&&<section aria-label="Guide estimate" className={readerDetailsCardClass}>
              <h2 className="text-lg font-semibold">Guide estimate</h2>
              <p className="mt-1">{formatMoney(guide.Estimated_Budget,guide.Estimated_Budget_Currency)}{estimateBasis&&` ${estimateBasis}`}</p>
            </section>}
            {activeTab==="transportation"&&guide.publicSections?.transport!==false&&<PublicGuideTransportView guide={guide} sections={sections} selectedDay={selectedDay} undated={undated}/>}
            {activeTab==="stay"&&guide.publicSections?.stay!==false&&<PublicGuideStayView guide={guide} sections={sections} selectedDay={selectedDay} undated={undated}/>}
            {activeTab==="tips"&&guide.publicSections?.tips!==false&&<PublicGuideTipsView guide={guide} sections={sections} selectedDay={selectedDay} undated={undated}/>}
            {activeTab!=="details"&&(selectedDay==="overview"||!selectedDayLoaded)&&<PublicScrollContinuation {...page} label={undated?"items":"days"} className="mt-6"/>}
          </div>
        </div>
      </div>

      {/* Map View */}
      {isMapView && (
        <PublicGuideControlPortal kind="map">
          <GuideMapView
            sections={sections}
            guide={guide}
            isMapView={isMapView}
            initiallyFullscreen
            undated={undated}
            initialDay={mapDay}
            onSelection={(day, id) => updateSelection(day, id, true)}
            onCloseMap={() => {restoreMapFocus.current=true;updateSelection(selectedDay,highlightedPlaceId,false);}}
            highlightedPlaceId={highlightedPlaceId}
          />
        </PublicGuideControlPortal>
      )}

    </>
  );
});

PublicGuideDetailPage.displayName = "PublicGuideDetailPage";

export default PublicGuideDetailPage;
