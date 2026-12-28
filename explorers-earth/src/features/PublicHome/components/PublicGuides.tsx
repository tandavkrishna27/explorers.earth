import { memo, useMemo, useEffect, type CSSProperties } from "react";
import { usePublicCategoryThemeStyles } from "./PublicCategoryThemeContext";
import { useParams, useOutletContext, useLocation } from "react-router-dom";
import GuideCardSkeleton from "../../../components/ui/GuideCardSkeleton";
import HeroSkeleton from "../../../components/ui/HeroSkeleton";
import PublicGuideCard from "../../Guides/components/PublicGuideCard";
import { publicGuidePlaceDetails, publicGuidePlaceNames } from "../../Guides/utils/publicGuidePlaces";
import { publicJourneyListingGrid } from "../../shared/PublicJourneyListingCard";
import { PublicJourneyTopPicks } from "../../shared/PublicJourneyTopPicks";
import { readerArticleStyle } from "../../shared/PublicJourneyReader";
import { publicJourneyDuration } from "../../shared/publicJourneyCoverMetadata";
import { type PublicListingHistory, usePublicListingReturn, useRestorePublicListingCard } from "../../shared/usePublicListingReturn";
import type { Guide } from "../../Guides/types";
import { useTrackAnalytics } from "../../../services/analyticsService";
import SEO from "../../../components/SEO";
import { createCanonicalUrl } from "../../../utils/getCurrentDomain";
import { createWebPageGEOData } from "../../../utils/geoHelpers";
import { guideDescriptionText } from "../../../utils/guideDescriptionText";
import { publicGuideSlug } from "../../../utils/publicGuideSlug";
import { isDisplayableNumber, toDisplayNumber } from "../../../utils/rating";
import { usePublicHeaderDescriptor } from "./PublicHeaderDescriptorContext";
import { isNonNullObject, PublicRouteErrorState, PublicRoutePartialNotice, settlePublicRouteRetries } from "./PublicRouteContentState";
import { usePublicProfileShell } from "../api/usePublicProfileShell";
import { usePublicRecommendationCategory } from "../api/usePublicRecommendationCategory";
import { PublicScrollContinuation } from "./PublicScrollContinuation";

const listingHistory: PublicListingHistory<undefined> = {};

type PublicGuideAccount = {
  username?: string;
  Account_Name?: string;
  public_guides?: string;
  profile_picture?: { url?: string } | null;
  bg_picture?: { url?: string } | null;
};

const isRenderableGuide = (value: unknown): value is Guide =>
  isNonNullObject(value) && typeof value.documentId === "string" && typeof value.Title === "string";

const PublicGuides = memo(() => {
  const categoryStyles = usePublicCategoryThemeStyles();
  const { username } = useParams();
  const location = useLocation();
  const listingPath = `/${username}/guides`;
  const outletContext = useOutletContext<{ isShellRevealed?: boolean; setIsPageLoaded?: (val: boolean) => void } | null>();
  const {pending, done, remember} = usePublicListingReturn(listingHistory);
  const { data: rawAccount, loading: accountLoading, error: accountError, refetch: refetchAccount } = usePublicProfileShell(username);
  const account = rawAccount as PublicGuideAccount | undefined;
  const accountHandle = typeof account?.username === "string" ? account.username : undefined;
  const query = usePublicRecommendationCategory(username, "guides", account?.public_guides === "Yes");
  const { data: guidesData, loading: guidesLoading, error: guidesError, refetch: refetchGuides } = query;
  const loading = Boolean(accountLoading || guidesLoading);
  const queryError = accountError || guidesError;
  const rawGuides = guidesData?.guides;
  const allGuides: Guide[] = (Array.isArray(rawGuides) ? rawGuides : []).filter(isRenderableGuide);
  const completeCollection = Array.isArray(rawGuides) && rawGuides.every(isRenderableGuide);
  const hasUsableData = queryError ? allGuides.length > 0 : completeCollection;
  useRestorePublicListingCard(pending, done, {
    loading: loading || query.loadingMore,
    failed: Boolean(queryError || query.loadMoreError),
    loaded: allGuides.length,
    loadMore: query.hasMore ? query.loadMore : undefined,
  });

  const handleRetry = async () => {
    await settlePublicRouteRetries(refetchAccount, accountHandle ? refetchGuides : undefined);
  };
  usePublicHeaderDescriptor({
    navigationKey: location.key,
    title: `${account?.Account_Name || username}'s Guides`,
    text: "Check out these travel guides!",
    url: window.location.href,
    analyticsContext: "guides-header",
  });

  useEffect(() => {
    if (!loading || hasUsableData) {
      outletContext?.setIsPageLoaded?.(true);
    }
  }, [hasUsableData, loading, outletContext]);

  const analytics = useTrackAnalytics({
    accountId: account?.username || "",
    pageName: "public-guides",
    pageUsername: username,
    autoTrackView: true,
  });

  const pinnedGuides = allGuides.filter(guide=>guide.is_pinned===true)
    .sort((a,b)=>(a.pin_order??999)-(b.pin_order??999));

  const guidePath = (guide: Guide) => `${listingPath}/${publicGuideSlug(guide)}`;
  const trackGuideClick = (guide: Guide) => {
    // Track guide card click for analytics
    // A guide is a Guides collection, so it is the list target (listId -> locationId).
    analytics.trackClick('guide-card', {
      listId: guide.documentId,
      title: guide.Title,
      guideType: guide.Guide_Type,
      category: Array.isArray(guide.Category) ? guide.Category[0] : guide.Category,
    });
  };
  const profileName = account?.Account_Name || username || "User";
  const guidesCount = allGuides.length;
  const pageTitle = `${profileName} | Travel Guides | explorers`;
  const metaDescription = guidesCount > 0
    ? `Explore ${guidesCount}${query.hasMore || query.error ? '+' : ''} travel guide${guidesCount > 1 ? 's' : ''} by ${profileName} on explorers. Discover curated itineraries, travel tips, and destination insights.`
    : `Browse travel guides by ${profileName} on explorers. Discover curated itineraries and destination insights.`;

  const keywords = useMemo(() => [
    `${profileName} explorers guides`,
    `${username} explorers guides`,
    "explorers travel guides",
    "explorers travel itineraries",
    "explorers destination guides",
    "explorers travel tips",
    "explorers curated guides",
    `${profileName} travel guides`,
    `${username} travel guides`,
    "travel guides",
    "travel itineraries",
    "destination guides",
    "travel recommendations",
  ], [profileName, username]);

  const profileImage = account?.profile_picture?.url || account?.bg_picture?.url;
  const currentUrl = createCanonicalUrl(`/${username}/guides`);

  const geoData = createWebPageGEOData({
    pageType: "guides",
    title: pageTitle,
    description: metaDescription,
    keywords: keywords,
    purpose: `Explore travel guides and itineraries curated by ${profileName}`,
  });

  // Check if account exists after loading is complete
  if (!loading && !account && !queryError) {
    return (
      <>
        <SEO
          title={pageTitle}
          description={metaDescription}
          keywords={keywords}
          canonical={currentUrl}
          enableGEO={true}
          geoData={geoData}
        />
        <div className="flex bg-black items-center justify-center min-h-screen">
          <div className="text-white text-center">
            <h2 className="text-lg font-poppins font-semibold mb-2">
              Profile not found
            </h2>
            <p className="text-gray-400 text-sm">
              This user profile is not available.
            </p>
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      <SEO
        title={pageTitle}
        description={metaDescription}
        keywords={keywords}
        canonical={currentUrl}
        image={profileImage}
        url={currentUrl}
        type="website"
        author={profileName}
        siteName="explorers"
        enableGEO={true}
        geoData={geoData}
      />

      <div data-category-page="guides" style={categoryStyles ? { '--skeleton-bg': 'var(--category-card)' } as CSSProperties : undefined} className="h-full bg-[var(--category-page,#000000)] min-h-screen overflow-auto preview-scroll pb-20" aria-busy={loading || undefined}>
        {/* Guides Content */}
        <div className="mx-auto w-full min-w-0 px-4 sm:px-6" style={{maxWidth: readerArticleStyle.maxWidth}}>
          
          {/* ── LOADING SKELETON: shown while account/guides queries resolve ── */}
          {loading && !hasUsableData && (
            outletContext?.isShellRevealed ? (
              <>
                {/* Hero skeleton — Desktop */}
                <div className="hidden md:block w-full mb-6 mt-4 px-4">
                  <div className="max-w-4xl mx-auto">
                    <HeroSkeleton accentColor="yellow" showThumbnails />
                  </div>
                </div>
                {/* Hero skeleton — Mobile */}
                <div className="md:hidden w-full mb-4 mt-4 px-4">
                  <HeroSkeleton accentColor="yellow" mobile />
                </div>
                {/* Guide card grid skeleton */}
                <div className="mt-4">
                  <div className={publicJourneyListingGrid}>
                    <GuideCardSkeleton count={6} variant="public" />
                  </div>
                </div>
              </>
            ) : null
          )}

          {Boolean(queryError) && hasUsableData && <PublicRoutePartialNotice message="Some guide data is unavailable." />}

          <h1 className="sr-only">Guides</h1>
          {Boolean(queryError) && !hasUsableData
            ? <PublicRouteErrorState title="Guides unavailable" error={queryError as { message?: string }} onRetry={handleRetry} />
            : (!loading || hasUsableData) && <>
              {pinnedGuides.length>0&&<div className="pt-4">
                <PublicJourneyTopPicks initialPickId={pending?.cardId} picks={pinnedGuides.map(guide=>{
                  const place=publicGuidePlaceDetails(guide.Place_Details);
                  const duration=guide.Guide_Type==="Theme"?null:publicJourneyDuration(guide.Number_Of_Days);
                  const rating=isDisplayableNumber(place?.Rating)?toDisplayNumber(place?.Rating):null;
                  return {
                    id:"guide-top-pick-"+encodeURIComponent(guide.documentId),to:guidePath(guide),title:guide.Title,
                    state:{fromGuideListing:listingPath},image:guide.Guide_Media?.[0]?.url,
                    description:guideDescriptionText(guide.Description),
                    metadata:[publicGuidePlaceNames(place).join(" → "),duration,rating!==null?"★ "+rating.toFixed(1):null].filter(Boolean).join(" · "),
                    onClick:event=>{remember(event,allGuides.length,undefined);trackGuideClick(guide);},
                  };
                })}/>
              </div>}
              {allGuides.length>0
                ? <ul aria-label="Public Guides" className={publicJourneyListingGrid+" mb-8 py-4"}>
                  {allGuides.map(guide=><li className="min-w-0" key={guide.documentId}>
                    <PublicGuideCard guide={guide} to={guidePath(guide)} fromGuideListing={listingPath}
                      onClick={event=>{remember(event,allGuides.length,undefined);trackGuideClick(guide);}}/>
                  </li>)}
                </ul>
                : <p className="py-12 text-center text-[var(--category-muted,#9CA3AF)]">No public Guides yet.</p>}
            </>}
          <PublicScrollContinuation {...query} label="guides" />
        </div>
      </div>
    </>
  );
});

PublicGuides.displayName = "PublicGuides";

export default PublicGuides;

