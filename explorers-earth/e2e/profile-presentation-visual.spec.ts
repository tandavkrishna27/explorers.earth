import { expect, test, type Page, type Route } from "@playwright/test";
import sharp from "sharp";
import { setupMockAuthentication } from "./setup/auth";
import { canonicalCategoryAccount } from "../src/test/canonicalAccountFixture";

type PresetId =
  | "cinematic-dark"
  | "glassmorphism"
  | "sunset-glow"
  | "minimal-light"
  | "emerald-nature"
  | "neon-cyber";
type LayoutId = "shelves" | "grid" | "featured";
type ScenarioMode =
  | "success"
  | "loading"
  | "empty"
  | "partial-error"
  | "stale-error"
  | "all-error"
  | "missing-image"
  | "broken-image"
  | "disabled";

interface FixtureState {
  preset: PresetId;
  layout: LayoutId;
  mode: ScenarioMode;
  wallpaperMode?:
    | "solid-color"
    | "banner-top"
    | "full-wallpaper-image"
    | "ambient-gradient";
  headerSocial?: boolean;
  landingTab?: string;
  business?: unknown;
  headerImageUrl?: string;
  footerBranding?: "enabled" | "minimal" | "disabled";
  useDefaultAvatar?: boolean;
  allCategoriesVisible?: boolean;
  pinnedNavTabs?: string[];
  attempts: Record<string, number>;
}

const PRESETS: Record<
  PresetId,
  { page: string; card: string; primary: string; secondary: string; accent: string }
> = {
  "cinematic-dark": {
    page: "#090D16",
    card: "#111827",
    primary: "#FFFFFF",
    secondary: "#9CA3AF",
    accent: "#10B981",
  },
  glassmorphism: {
    page: "#0F172A",
    card: "rgba(255, 255, 255, 0.07)",
    primary: "#FFFFFF",
    secondary: "#94A3B8",
    accent: "#38BDF8",
  },
  "sunset-glow": {
    page: "#1A0B2E",
    card: "#2D124D",
    primary: "#FFFFFF",
    secondary: "#E9D5FF",
    accent: "#EC4899",
  },
  "minimal-light": {
    page: "#F8FAFC",
    card: "#FFFFFF",
    primary: "#0F172A",
    secondary: "#64748B",
    accent: "#0F172A",
  },
  "emerald-nature": {
    page: "#064E3B",
    card: "#047857",
    primary: "#FFFFFF",
    secondary: "#A7F3D0",
    accent: "#059669",
  },
  "neon-cyber": {
    page: "#030712",
    card: "#111827",
    primary: "#FFFFFF",
    secondary: "#FCA5A5",
    accent: "#F43F5E",
  },
};

const LAYOUT_TEST_IDS: Record<LayoutId, string> = {
  shelves: "recommendations-shelves",
  grid: "recommendations-grid",
  featured: "recommendations-featured",
};

const ONE_PIXEL_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const BRIGHT_HEADER_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEUlEQVQImWP4/+sSVsQwtCQA4xOywXehYf4AAAAASUVORK5CYII=";
const LONG_TITLE =
  "A deliberately long sixty-four-character recommendation title for zoom";

const categoryOrder = [
  "books",
  "places",
  "guides",
  "movies",
  "games",
  "apps",
  "products",
  "people",
];

const operationName = (route: Route) => {
  const payload = route.request().postDataJSON() as
    | { operationName?: string; query?: string }
    | undefined;
  return (
    payload?.operationName ||
    payload?.query?.match(/(?:query|mutation)\s+(\w+)/)?.[1] ||
    "Unknown"
  );
};

const accountFixture = (state: FixtureState) => {
  const disabled = state.mode === "disabled";
  const allVisible = state.allCategoriesVisible === true;
  return {
    __typename: "Account",
    documentId: "fixture-account",
    Account_Name: "Fixture Explorer",
    Account_Type: "personal",
    mobile_number: null,
    Primary_Address: { address: "Fixture City" },
    Bio: "A deterministic public profile fixture.",
    Feed_Data: [],
    Public_Profile_Address: state.business ?? null,
    bg_picture: {
      url: state.headerImageUrl || "/images/bg-image.jpg",
      alternativeText: "Fixture background",
    },
    profile_picture: state.useDefaultAvatar
      ? null
      : { url: "/images/Profile.jpg", alternativeText: "Fixture avatar" },
    mobile_number_visibility: false,
    public_profile: "Yes",
    public_recommendations: "Yes",
    public_books: disabled ? "No" : "Yes",
    public_guides: disabled ? "No" : "Yes",
    public_music: allVisible ? "Yes" : "No",
    public_movie: allVisible ? "Yes" : "No",
    public_games: allVisible ? "Yes" : "No",
    public_apps: allVisible ? "Yes" : "No",
    public_products: allVisible ? "Yes" : "No",
    public_people: allVisible ? "Yes" : "No",
    localtunes_public: allVisible
      ? "https://localtunes.earth/playlist/fixture-guest"
      : null,
    localtunes_integrated: allVisible,
    users_permissions_users: [
      { role: { name: "Authenticated" } },
    ],
    pinned_nav_tabs: state.pinnedNavTabs || [],
    auto_pinning: false,
    recommendation_lists: [
      {
        documentId: "places-list",
        List_Name: "Fixture City",
        slug: "fixture-city",
        Visibility: true,
        is_pinned: false,
        pin_order: null,
        display_order: 0,
        List_Name_Details: null,
        recommended_places: [],
        person_lists: [],
        product_lists: [],
      },
    ],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    social_media: {
      ...(state.headerSocial
        ? {
            instagram: {
              link: "https://instagram.com/fixture",
              visibility: true,
            },
          }
        : {}),
      theme_settings: {
        preset: state.preset,
        wallpaperMode: state.wallpaperMode || "solid-color",
        accentColor: PRESETS[state.preset].accent,
        landingTab: state.landingTab || "all-recommendations",
        visibleTabs: {
          recommendations: false,
          gallery: false,
          business: false,
        },
        footerBranding: state.footerBranding || "disabled",
        recommendations: {
          layout: state.layout,
          categoryOrder,
        },
      },
    },
  };
};

const emptyGamesPage = {
  version: "explorers-manual-games-page/v1",
  gameLists: [],
  topPicks: [],
  nextCursor: null,
};

const placesFixture = (mode: ScenarioMode) => ({
  recommendationLists: [
    {
      documentId: "places-list",
      List_Name: LONG_TITLE,
      slug: "long-fixture-title",
      Visibility: true,
      List_Name_Details: null,
      collection_revision: "1",
      category_content_revision: "1",
      eligibility_fingerprint: "f".repeat(64),
      eligible_item_count: 1,
      eligible_pin_count: 0,
      recommended_places_next_cursor: null,
      recommendationCount: Array.from({ length: 500 }, (_, index) => ({
        documentId: `place-${index}`,
      })),
      recommended_places: [
        {
          documentId: "place-preview",
          media_details: {
            thumbnail: {
              url:
                mode === "broken-image"
                  ? "http://localhost:5173/broken-cover.jpg"
                  : "http://localhost:5173/e2e-cover.png",
            },
          },
          Media: [],
          Place_Details: {},
        },
      ],
    },
  ],
});

const booksFixture = (mode: ScenarioMode) => ({
  bookLists: [
    {
      documentId: "books-list",
      List_Name: "One thoughtful book list with thirty percent more copy",
      slug: "fixture-books",
      visibility: true,
      cover_image:
        mode === "missing-image"
          ? null
          : { url: "http://localhost:5173/e2e-cover.png" },
      recommendationCount: [{ documentId: "book-1" }],
      recommended_books: [],
    },
  ],
});

const publicBookDetailFixture = {
  bookLists: [
    {
      documentId: "books-list",
      List_Name: "Public sanitizer fixture",
      list_description: "Unauthenticated recommendation detail fixture",
      slug: "fixture-books",
      visibility: true,
      cover_image: null,
      display_order: 0,
      top_reads_heading: null,
      recommended_books: [
        {
          documentId: "book-xss-fixture",
          volume_id: "volume-xss-fixture",
          title: "Fixture unsafe book",
          subtitle: null,
          authors: ["Fixture author"],
          year: "2026",
          cover_url: null,
          cover_url_large: null,
          subjects: [],
          google_rating: null,
          user_rating: null,
          description: null,
          user_recommendation_note: [
            {
              type: "paragraph",
              children: [
                {
                  type: "text",
                  text: [
                    "<h2>Public note heading</h2>",
                    '<p><span style="color: rgb(230, 0, 0)">Palette text</span> <strong>Quill bold E2E</strong></p>',
                    '<ol><li data-list="ordered"><span class="ql-ui"></span>Ordered E2E</li><li data-list="bullet"><span class="ql-ui"></span>Bullet E2E</li></ol>',
                    '<a href="https://trusted.example/note">Trusted E2E link</a>',
                    '<img src="/broken-xss.png" onerror="window.__publicNoteXss=\'image\'">',
                    '<svg onload="window.__publicNoteXss=\'svg\'"></svg>',
                    '<script>window.__publicNoteXss="script"</script>',
                    '<a href="javascript:window.__publicNoteXss=\'link\'">Unsafe E2E link</a>',
                  ].join(""),
                },
              ],
            },
          ],
          buy_links: [],
          is_pinned: false,
          pin_order: null,
          media_details: null,
          Media: [],
          book_list: {
            documentId: "books-list",
            List_Name: "Public sanitizer fixture",
            slug: "fixture-books",
          },
        },
      ],
      account: {
        documentId: "fixture-account",
        username: "presentation-fixture",
      },
    },
  ],
};

const guidesFixture = {
  guides: [
    {
      documentId: "guide-1",
      Title: "Fixture Guide",
      slug: "fixture-guide",
      Visibility: true,
      Guide_Media: [],
    },
  ],
};

const emptyPayload: Record<string, unknown> = {
  GetPlacesLists: { recommendationLists: [] },
  GetBooksLists: { bookLists: [] },
  GetGuidesLists: { guides: [] },
  GetMoviesLists: { movieLists: [] },
  GetGamesLists: { gameLists: [] },
  GetAppsLists: { appLists: [] },
  GetProductsLists: { productLists: [] },
  GetPeopleLists: { personLists: [] },
};

async function installPublicFixture(
  page: Page,
  state: FixtureState,
  observedOperations: string[],
) {
  await page.route("**/api/music/public-profile/fixture-account", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ version: "music-public-descriptor/v1", publication: { mode: "public", publicSlug: "fixture-public-music", revision: 1 } }),
  }));
  await page.route("**/api/explorers/v1/profiles/presentation-fixture", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ ...accountFixture(state), username: "presentation-fixture" }),
  }));
  await page.route("**/api/explorers/v1/profiles/testuser", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ ...accountFixture(state), username: "testuser" }),
  }));
  await page.route("**/api/explorers/v1/profiles/{presentation-fixture,testuser}/recommendations/**", async (route) => {
    const pathSegments = new URL(route.request().url()).pathname.split("/");
    const category = pathSegments[7] ?? "";
    if (category === "books" && pathSegments[8] === "fixture-books") {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(publicBookDetailFixture) });
    }
    const attemptKey = `Gateway:${category}`;
    observedOperations.push(attemptKey);
    state.attempts[attemptKey] = (state.attempts[attemptKey] || 0) + 1;
    const emptyPayloads: Record<string, unknown> = {
      places: { recommendationLists: [] },
      books: { bookLists: [] },
      guides: { guides: [] },
      movies: { movieLists: [], topPicks: [], nextCursor: null },
      games: emptyGamesPage,
      apps: { appLists: [] },
      products: { productLists: [] },
      people: { personLists: [] },
    };
    const payloads: Record<string, unknown> = {
      places: placesFixture(state.mode),
      books: booksFixture(state.mode),
      guides: guidesFixture,
      movies: { movieLists: [], topPicks: [], nextCursor: null },
      games: emptyGamesPage,
      apps: { appLists: [] },
      products: { productLists: [] },
      people: { personLists: [] },
    };
    const payload = state.mode === "empty" ? emptyPayloads[category] : payloads[category];
    if (!payload) return route.fulfill({ status: 404, contentType: "application/json", body: "{}" });
    if (state.mode === "loading") await new Promise((resolve) => setTimeout(resolve, 700));
    if (state.mode === "partial-error" && category === "books") {
      return route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "Fixture Books failure" }) });
    }
    if (state.mode === "stale-error" && category === "places") {
      return route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "Fixture cached Places failure" }) });
    }
    if (state.mode === "all-error" && ["places", "books", "guides"].includes(category) && state.attempts[attemptKey] <= 2) {
      return route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: `Fixture ${category} failure` }) });
    }
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(payload) });
  });
  await page.route("**/api/playlist/fixture-guest", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        songs: [],
        user: {
          id: 1,
          venueName: "Fixture Explorer",
          theme: { primary: "#10B981" },
          allowSongRequests: false,
          allowGuestPlayOnDevice: false,
          allowPlaylistSharing: true,
          allowRecentlyPlayedVisibility: true,
        },
        playedSongs: [],
        allowGuestPlayOnDevice: false,
        playlists: [],
      }),
    });
  });
  await page.route("**/api/subscriptions/**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ success: true, data: [], count: 0 }),
    });
  });
  await page.route("**/e2e-cover.png", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "image/png",
      body: Buffer.from(ONE_PIXEL_PNG, "base64"),
    });
  });
  await page.route("**/e2e-bright-header.png", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "image/png",
      body: Buffer.from(BRIGHT_HEADER_PNG, "base64"),
    });
  });
  await page.route("**/broken-cover.jpg", (route) =>
    route.fulfill({
      status: 200,
      contentType: "image/jpeg",
      body: "broken fixture",
    }),
  );
  await page.route("**/graphql", async (route) => {
    const operation = operationName(route);
    const payload = route.request().postDataJSON() as
      | { query?: string }
      | undefined;
    const query = payload?.query || "";
    observedOperations.push(operation);
    state.attempts[operation] = (state.attempts[operation] || 0) + 1;

    const account = accountFixture(state);
    if (operation === "CheckUsername") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: {
            accounts: [
              { documentId: account.documentId, Account_Name: account.Account_Name },
            ],
          },
        }),
      });
    }
    if (operation.startsWith("AccountByUsername")) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: {
            usersPermissionsUsers: [
              {
                __typename: "UsersPermissionsUser",
                documentId: "fixture-user",
                username: "presentation-fixture",
                accounts: [
                  {
                    __typename: "Account",
                    documentId: account.documentId,
                    Account_Name: account.Account_Name,
                    profile_picture: account.profile_picture,
                  },
                ],
              },
            ],
          },
        }),
      });
    }
    if (operation === "PublicAccountBasic" || operation === "PublicProfileData") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data: { accounts: [account] } }),
      });
    }
    if (operation === "user" && /\baccounts\s*\(/.test(query)) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data: { accounts: [account] } }),
      });
    }
    if (operation === "user") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: {
            usersPermissionsUser: {
              __typename: "UsersPermissionsUser",
              documentId: "fixture-user",
              username: "presentation-fixture",
              email: "fixture@example.test",
              provider: "local",
              confirmed: true,
              blocked: false,
              createdAt: "2026-01-01T00:00:00.000Z",
              updatedAt: "2026-01-01T00:00:00.000Z",
              accounts: [account],
            },
          },
        }),
      });
    }
    if (operation === "Account") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data: { accounts: [account] } }),
      });
    }
    if (operation === "UsersPermissionsUser") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: {
            usersPermissionsUser: {
              __typename: "UsersPermissionsUser",
              documentId: "fixture-user",
              username: "presentation-fixture",
            },
          },
        }),
      });
    }
    if (operation === "MusicIdentityEligibility") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: {
            usersPermissionsUser: {
              __typename: "UsersPermissionsUser",
              documentId: "fixture-user",
              username: "testuser",
              email: "fixture@example.test",
              provider: "local",
              confirmed: true,
              blocked: false,
              accounts: [account],
            },
          },
        }),
      });
    }
    if (operation === "PublicCategoryListCounts") {
      const visible = [{ documentId: "fixture-visible-list" }];
      const categoryVisible = state.allCategoriesVisible ? visible : [];
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: {
            recommendationLists: visible,
            bookLists: state.mode === "disabled" ? [] : visible,
            movieLists: categoryVisible,
            gameLists: categoryVisible,
            appLists: categoryVisible,
            productLists: categoryVisible,
            personLists: categoryVisible,
            guides: state.mode === "disabled" ? [] : visible,
          },
        }),
      });
    }
    const publicCategoryData: Record<string, Record<string, unknown>> = {
      PublicMovieData: { movieLists: [] },
      PublicGameData: { gameLists: [], recommendedGames: [] },
      PublicAppData: { appLists: [], recommendedApps: [] },
      PublicProductData: { productLists: [], recommendedProducts: [] },
      PublicPeopleData: { personLists: [] },
      GetPublicGuides: { guides: [] },
      RecommendedPlaces: { recommendedPlaces: [] },
    };
    if (publicCategoryData[operation]) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data: publicCategoryData[operation] }),
      });
    }
    if (operation === "BookListBySlug") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data: publicBookDetailFixture }),
      });
    }
    if (operation === "PublicBookData") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data: publicBookDetailFixture }),
      });
    }

    const isCategoryOperation = [
      "GetPlacesLists",
      "GetBooksLists",
      "GetGuidesLists",
      "GetMoviesLists",
      "GetGamesLists",
      "GetAppsLists",
      "GetProductsLists",
      "GetPeopleLists",
    ].includes(operation);
    if (!isCategoryOperation) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data: {} }),
      });
    }

    if (state.mode === "loading") {
      await new Promise((resolve) => setTimeout(resolve, 700));
    }

    const successData: Record<string, unknown> = {
      GetPlacesLists: placesFixture(state.mode),
      GetBooksLists: booksFixture(state.mode),
      GetGuidesLists: guidesFixture,
      GetMoviesLists: { movieLists: [] },
      GetGamesLists: { gameLists: [] },
      GetAppsLists: { appLists: [] },
      GetProductsLists: { productLists: [] },
      GetPeopleLists: { personLists: [] },
    };
    if (state.mode === "empty") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data: emptyPayload[operation] }),
      });
    }
    if (state.mode === "partial-error" && operation === "GetBooksLists") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: emptyPayload[operation],
          errors: [{ message: "Fixture Books failure" }],
        }),
      });
    }
    if (state.mode === "stale-error" && operation === "GetPlacesLists") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: successData[operation],
          errors: [{ message: "Fixture cached Places failure" }],
        }),
      });
    }
    if (state.mode === "all-error" && state.attempts[operation] === 1) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: emptyPayload[operation],
          errors: [{ message: `Fixture ${operation} failure` }],
        }),
      });
    }

    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: successData[operation] }),
    });
  });
}

async function openFixture(page: Page, caseId: string) {
  await page.goto(`/presentation-fixture?case=${encodeURIComponent(caseId)}`, {
    waitUntil: "domcontentloaded",
  });
  await expect(
    page.getByRole("tab", { name: "Recommendations" }),
  ).toHaveAttribute("aria-selected", "true");
}

async function expectNoHorizontalOverflow(page: Page) {
  await expect.poll(() => page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )).toBeLessThanOrEqual(1);
}

const toLinearLight = (channel: number) => {
  const normalized = channel / 255;
  return normalized <= 0.04045
    ? normalized / 12.92
    : ((normalized + 0.055) / 1.055) ** 2.4;
};

const luminance = ([red, green, blue]: [number, number, number]) =>
  0.2126 * toLinearLight(red) +
  0.7152 * toLinearLight(green) +
  0.0722 * toLinearLight(blue);

const contrastRatio = (
  first: [number, number, number],
  second: [number, number, number],
) => {
  const lighter = Math.max(luminance(first), luminance(second));
  const darker = Math.min(luminance(first), luminance(second));
  return (lighter + 0.05) / (darker + 0.05);
};

async function renderedPixelContrast(locator: ReturnType<Page["locator"]>) {
  const screenshot = await locator.screenshot({ animations: "disabled" });
  const { data, info } = await sharp(screenshot)
    .flatten({ background: "#ffffff" })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const buckets = new Map<
    string,
    { count: number; red: number; green: number; blue: number }
  >();
  for (let index = 0; index < data.length; index += info.channels) {
    const red = data[index];
    const green = data[index + 1];
    const blue = data[index + 2];
    const key = `${Math.round(red / 8)}:${Math.round(green / 8)}:${Math.round(blue / 8)}`;
    const bucket = buckets.get(key) || { count: 0, red: 0, green: 0, blue: 0 };
    bucket.count += 1;
    bucket.red += red;
    bucket.green += green;
    bucket.blue += blue;
    buckets.set(key, bucket);
  }

  const backgroundBucket = [...buckets.values()].sort(
    (first, second) => second.count - first.count,
  )[0];
  const background: [number, number, number] = [
    Math.round(backgroundBucket.red / backgroundBucket.count),
    Math.round(backgroundBucket.green / backgroundBucket.count),
    Math.round(backgroundBucket.blue / backgroundBucket.count),
  ];
  const ratios: number[] = [];
  for (let index = 0; index < data.length; index += info.channels) {
    ratios.push(
      contrastRatio(
        [data[index], data[index + 1], data[index + 2]],
        background,
      ),
    );
  }
  ratios.sort((first, second) => second - first);

  // Require multiple rendered core pixels to carry this contrast so one stray
  // edge pixel cannot make a low-contrast glyph pass. WCAG contrast is defined
  // from the solid glyph color; anti-aliased edge pixels are intentionally not
  // used as the representative foreground.
  return ratios[Math.min(ratios.length - 1, 3)];
}

const visualConsoleIssues = new WeakMap<Page, string[]>();
const visualFailedResponses = new WeakMap<Page, string[]>();

test.describe("public recommendation presentation visual matrix", () => {
  test.beforeEach(async ({ page }) => {
    await page.route(/\/images\/(?:Profile|bg-image)\.jpg$/, (route) => route.fulfill({
      status: 200,
      contentType: "image/png",
      body: Buffer.from(ONE_PIXEL_PNG, "base64"),
    }));
    await page.route("https://zupimages.net/up/19/34/4820.gif", (route) => route.fulfill({
      status: 200,
      contentType: "image/gif",
      body: Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64"),
    }));
    await page.route("**/api/explorers/analytics/events", (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      return route.fulfill({ status: 201, json: { status: "committed", duplicate: false } });
    });
    const consoleIssues: string[] = [];
    const failedResponses: string[] = [];
    visualConsoleIssues.set(page, consoleIssues);
    visualFailedResponses.set(page, failedResponses);

    page.on("console", (message) => {
      const text = message.text();
      const expectedScenarioError =
        text.includes("Fixture Books failure") ||
        text.includes("Fixture cached Places failure") ||
        text.includes("Fixture GetPlacesLists failure") ||
        text.includes("Fixture GetBooksLists failure") ||
        text.includes("Fixture GetGuidesLists failure") ||
        text.includes("status of 503 (Service Unavailable)") ||
        // The public fixture intentionally uses the app's invalid local Maps key;
        // Chromium reports the provider lookup as a console resource error while
        // the deterministic map fallback remains rendered and interactive.
        text === "Failed to load resource: net::ERR_NAME_NOT_RESOLVED" ||
        text === "Failed to load resource: Could not resolve hostname" ||
        text.includes("<ApiProvider> failed to load the Google Maps JavaScript API") ||
        text.includes("downloadable font: download failed") ||
        text.includes("Cross-Origin Request Blocked:") && text.includes("localtunes.test") ||
        text.includes("Beacon API cannot load https://") && text.includes("clarity.ms/collect");
      if (
        !expectedScenarioError &&
        (message.type() === "error" ||
          (message.type() === "warning" && text.includes("go.apollo.dev")))
      ) {
        consoleIssues.push(text);
      }
    });

    page.on("response", (response) => {
      const isDeliberateFixtureFailure =
        response.status() === 503 &&
        response.url().includes("/api/explorers/v1/profiles/presentation-fixture/recommendations/");
      if (response.status() >= 400 && !isDeliberateFixtureFailure) {
        failedResponses.push(`${response.status()} ${response.url()}`);
      }
    });
  });

  test.afterEach(async ({ page }) => {
    expect(visualFailedResponses.get(page) || []).toEqual([]);
    expect(visualConsoleIssues.get(page) || []).toEqual([]);
  });

  test("tracks anonymous public views and clicks with complete UTM attribution", async ({
    page,
  }) => {
    const events: Array<{
      body: Record<string, any>;
      headers: Record<string, string>;
    }> = [];
    await page.addInitScript(() => {
      localStorage.setItem("explorers-cookie-consent", JSON.stringify({ essential: true, analytics: false, marketing: false }));
      Object.defineProperty(navigator, "share", {
        configurable: true,
        value: () => Promise.resolve(),
      });
    });
    await page.route("**/api/explorers/analytics/events*", async (route) => {
      events.push({
        body: route.request().postDataJSON() as Record<string, any>,
        headers: route.request().headers(),
      });
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({ status: "committed", duplicate: false }),
      });
    });

    const state: FixtureState = {
      preset: "cinematic-dark",
      layout: "shelves",
      mode: "success",
      attempts: {},
    };
    await installPublicFixture(page, state, []);
    const attribution =
      "utm_source=newsletter&utm_medium=email&utm_campaign=launch" +
      "&utm_term=profiles&utm_content=hero";

    await page.goto(`/presentation-fixture?${attribution}`, {
      waitUntil: "domcontentloaded",
    });
    await expect(page.getByRole("tab", { name: "Recommendations" })).toBeVisible();
    await expect.poll(() => events.length).toBe(1);

    const share = page.getByRole("button", { name: "Share" });
    await share.click();
    await expect.poll(() => events.length).toBe(2);
    await share.click();
    await page.waitForTimeout(200);
    expect(events).toHaveLength(2);

    const [view, click] = events;
    expect(view.headers.authorization).toBeUndefined();
    expect(view.body).toMatchObject({
      basis: "anonymous-v1",
      accountId: "presentation-fixture",
      locationId: null,
      recommendationId: null,
      event: {
        type: "view",
        page: "public-profile",
        canonicalPath: "/presentation-fixture",
        utmParams: {
          utm_source: "newsletter",
          utm_medium: "email",
          utm_campaign: "launch",
          utm_term: "profiles",
          utm_content: "hero",
        },
      },
    });
    expect(view.body).not.toHaveProperty("consent");
    expect(click.body).toMatchObject({
      basis: "anonymous-v1",
      accountId: "presentation-fixture",
      event: {
        type: "click",
        element: "share-button",
        canonicalPath: "/presentation-fixture",
      },
    });
    expect(click.body.event.utmParams).toEqual(view.body.event.utmParams);
    expect(click.body.eventId).not.toBe(view.body.eventId);
    const serialized = JSON.stringify(events);
    expect(serialized).not.toContain("ipAddress");
    expect(serialized).not.toContain("rawIp");
    expect(serialized).not.toContain("userAgent");
    expect(serialized).not.toContain(`?${attribution}`);
    expect(view.headers.referer).toBeUndefined();
    expect(click.headers.referer).toBeUndefined();
  });

  test("does not track an authenticated owner viewing their own public profile", async ({
    context,
    page,
  }) => {
    await setupMockAuthentication(context);
    await page.route("**/api/explorers/v1/me", (route) => route.fulfill({
      status: 200,
      json: { account: canonicalCategoryAccount({ handle: "testuser" }) },
    }));
    let analyticsRequests = 0;
    await page.route("**/api/explorers/analytics/events*", async (route) => {
      analyticsRequests += 1;
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({ status: "committed" }),
      });
    });
    const state: FixtureState = {
      preset: "cinematic-dark",
      layout: "shelves",
      mode: "success",
      attempts: {},
    };
    await installPublicFixture(page, state, []);

    // The dashboard verifies the cookie and resolves the canonical owner. Keep that
    // in-memory session when navigating to the public route in the same SPA.
    await page.goto("/profile", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("tab", { name: "Appearance", exact: true })).toBeVisible();
    await page.evaluate(() => {
      history.pushState(null, "", "/testuser");
      dispatchEvent(new PopStateEvent("popstate"));
    });
    await expect(page.getByRole("tab", { name: "Recommendations" })).toBeVisible();
    await page.waitForTimeout(300);
    expect(analyticsRequests).toBe(0);
  });

  test("keeps valid public routes and replaces hidden or invalid routes with the profile root", async ({
    page,
  }) => {
    const state: FixtureState = {
      preset: "cinematic-dark",
      layout: "shelves",
      mode: "success",
      attempts: {},
    };
    await installPublicFixture(page, state, []);

    await page.goto("/presentation-fixture/books", {
      waitUntil: "domcontentloaded",
    });
    await expect(page).toHaveURL(/\/presentation-fixture\/books$/);

    const attribution =
      "utm_source=newsletter&utm_medium=email&utm_campaign=launch" +
      "&utm_term=profiles&utm_content=cta";
    await page.goto(`/presentation-fixture/products?${attribution}#profile`, {
      waitUntil: "domcontentloaded",
    });
    await expect(page).toHaveURL(
      `/presentation-fixture?${attribution}#profile`,
    );
    await expect(page.getByRole("tab", { name: "Recommendations" })).toBeVisible();

    await page.goto(`/presentation-fixture/spaces?${attribution}#profile`, {
      waitUntil: "domcontentloaded",
    });
    await expect(page).toHaveURL(
      `/presentation-fixture?${attribution}#profile`,
    );
    await expect(page.getByRole("tab", { name: "Recommendations" })).toBeVisible();
  });

  test("loads every public category through UI navigation, reload, and browser history", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const state: FixtureState = {
      preset: "cinematic-dark",
      layout: "shelves",
      mode: "success",
      allCategoriesVisible: true,
      pinnedNavTabs: ["public_profile", "public_recommendations"],
      attempts: {},
    };
    await installPublicFixture(page, state, []);

    const cases = [
      { tab: "Places", id: "public_recommendations", path: "places", ready: "No saved locations yet" },
      { tab: "Guides", id: "public_guides", path: "guides", ready: "Fixture Guide" },
      { tab: "Movies", id: "public_movie", path: "movies", ready: "No movies shared yet" },
      { tab: "Books", id: "public_books", path: "books", ready: "No books yet" },
      { tab: "Games", id: "public_games", path: "games", ready: "No games shared yet" },
      { tab: "Apps", id: "public_apps", path: "apps", ready: "No apps shared yet" },
      { tab: "Products", id: "public_products", path: "products", ready: "No products shared yet" },
      { tab: "People", id: "public_people", path: "people", ready: "No people shared yet" },
    ];

    for (const category of cases) {
      state.pinnedNavTabs = ["public_profile", category.id];
      state.attempts = {};
      await page.goto("/presentation-fixture", { waitUntil: "domcontentloaded" });
      const categoryButton = page.getByRole("link", {
        name: category.tab,
        exact: true,
      });
      await expect(categoryButton).toBeVisible();
      await categoryButton.click();
      await expect(page).toHaveURL(`/presentation-fixture/${category.path}`);
      await expect(page.getByText(category.ready, { exact: true }).first()).toBeVisible();

      await page.goBack({ waitUntil: "domcontentloaded" });
      await expect(page).toHaveURL("/presentation-fixture");
      await page.goForward({ waitUntil: "domcontentloaded" });
      await expect(page).toHaveURL(`/presentation-fixture/${category.path}`);
      await expect(page.getByText(category.ready, { exact: true }).first()).toBeVisible();

      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(page).toHaveURL(`/presentation-fixture/${category.path}`);
      await expect(page.getByText(category.ready, { exact: true }).first()).toBeVisible();
    }
  });

  test("keeps the latest public category during rapid navigation and restores the prior route", async ({
    page,
  }) => {
    const state: FixtureState = {
      preset: "cinematic-dark",
      layout: "shelves",
      mode: "success",
      allCategoriesVisible: true,
      pinnedNavTabs: [
        "public_profile",
        "public_recommendations",
        "public_products",
      ],
      attempts: {},
    };
    await installPublicFixture(page, state, []);
    await page.goto("/presentation-fixture", { waitUntil: "domcontentloaded" });

    await page.getByRole("link", { name: "Places", exact: true }).click();
    await page.getByRole("link", { name: "Products", exact: true }).click();
    await expect(page).toHaveURL("/presentation-fixture/products");
    await expect(
      page.getByText("No products shared yet", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("No locations available", { exact: true }),
    ).toHaveCount(0);

    await page.goBack({ waitUntil: "domcontentloaded" });
    await expect(page).toHaveURL("/presentation-fixture/places");
    await expect(
      page.getByText("No saved locations yet", { exact: true }).first(),
    ).toBeVisible();
  });

  test("sanitizes a structured recommendation note in an unauthenticated public modal", async ({
    page,
  }) => {
    const state: FixtureState = {
      preset: "cinematic-dark",
      layout: "shelves",
      mode: "success",
      attempts: {},
    };
    await page.addInitScript(() => {
      (window as Window & { __publicNoteXss?: string }).__publicNoteXss = "clean";
    });
    await installPublicFixture(page, state, []);

    await page.goto("/presentation-fixture/books/fixture-books", {
      waitUntil: "domcontentloaded",
    });
    await page.getByRole("button", { name: /Fixture unsafe book/ }).click();

    const note = page.getByText("Creator's Note").locator("..");
    await expect(note.getByRole("heading", { name: "Public note heading" })).toBeVisible();
    await expect(note.locator("strong")).toHaveText("Quill bold E2E");
    await expect(note.locator('ol li[data-list="ordered"]')).toHaveText("Ordered E2E");
    await expect(note.locator('ul li[data-list="bullet"]')).toHaveText("Bullet E2E");
    await expect(note.getByRole("link", { name: "Trusted E2E link" })).toHaveAttribute(
      "rel",
      "noopener noreferrer",
    );
    await expect(note.getByText("Unsafe E2E link")).not.toHaveAttribute("href");
    await expect(note.locator("script, [onerror], [onload]")).toHaveCount(0);
    expect(
      await page.evaluate(
        () => (window as Window & { __publicNoteXss?: string }).__publicNoteXss,
      ),
    ).toBe("clean");
  });

  test("keeps public location and social icons legible on solid light and dark image headers", async ({
    page,
  }) => {
    const state: FixtureState = {
      preset: "minimal-light",
      layout: "shelves",
      mode: "success",
      wallpaperMode: "solid-color",
      headerSocial: true,
      attempts: {},
    };
    await installPublicFixture(page, state, []);

    const readHeaderColors = async () => {
      const location = page.getByText("Fixture City", { exact: true });
      const socialLink = page.locator('a[href="https://instagram.com/fixture"]');
      await expect(location).toBeVisible();
      await expect(socialLink).toBeVisible();
      return {
        location: await location.locator("..").evaluate((node) =>
          getComputedStyle(node).color,
        ),
        locationIcon: await location.locator("..").locator("svg").evaluate((node) =>
          getComputedStyle(node).fill,
        ),
        social: await socialLink.locator("..").evaluate((node) =>
          getComputedStyle(node).color,
        ),
        socialIcon: await socialLink.locator("path").evaluate((node) =>
          getComputedStyle(node).fill,
        ),
      };
    };

    await openFixture(page, "minimal-light-solid-header-icons");
    expect(await readHeaderColors()).toEqual({
      location: "rgb(100, 116, 139)",
      locationIcon: "rgb(100, 116, 139)",
      social: "rgb(15, 23, 42)",
      socialIcon: "rgb(15, 23, 42)",
    });

    state.preset = "cinematic-dark";
    state.wallpaperMode = "full-wallpaper-image";
    state.attempts = {};
    await openFixture(page, "cinematic-dark-image-header-icons");
    expect(await readHeaderColors()).toEqual({
      location: "rgb(255, 255, 255)",
      locationIcon: "rgb(255, 255, 255)",
      social: "rgb(255, 255, 255)",
      socialIcon: "rgb(255, 255, 255)",
    });
  });

  test("meets rendered-pixel contrast thresholds in every wallpaper branch", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const state: FixtureState = {
      preset: "minimal-light",
      layout: "shelves",
      mode: "success",
      wallpaperMode: "solid-color",
      headerImageUrl: "/e2e-bright-header.png",
      headerSocial: true,
      attempts: {},
    };
    await installPublicFixture(page, state, []);

    const wallpaperModes: NonNullable<FixtureState["wallpaperMode"]>[] = [
      "solid-color",
      "ambient-gradient",
      "banner-top",
      "full-wallpaper-image",
    ];

    for (const width of [375, 1024]) {
      await page.setViewportSize({ width, height: 900 });
      for (const wallpaperMode of wallpaperModes) {
        state.wallpaperMode = wallpaperMode;
        state.attempts = {};
        await openFixture(page, `pixel-contrast-${wallpaperMode}-${width}`);

        if (wallpaperMode === "banner-top" || wallpaperMode === "full-wallpaper-image") {
          const wallpaper = page.locator('img[src="/e2e-bright-header.png"]').first();
          await expect(wallpaper).toBeVisible();
          await expect
            .poll(() => wallpaper.evaluate((image: HTMLImageElement) => image.complete))
            .toBe(true);
        }

        const identityContrast = await renderedPixelContrast(
          page.getByRole("heading", { name: "Fixture Explorer" }),
        );
        const locationContrast = await renderedPixelContrast(
          page.getByText("Fixture City", { exact: true }).locator(".."),
        );
        const socialContrast = await renderedPixelContrast(
          page.locator('a[href="https://instagram.com/fixture"]'),
        );
        const caseLabel = `${wallpaperMode} at ${width}px`;

        expect.soft(identityContrast, `${caseLabel} identity text`).toBeGreaterThanOrEqual(4.5);
        expect.soft(locationContrast, `${caseLabel} location metadata`).toBeGreaterThanOrEqual(4.5);
        expect.soft(socialContrast, `${caseLabel} meaningful social icon`).toBeGreaterThanOrEqual(3);
      }
    }
  });

  test("keeps identity unboxed and branding invariant across every preset and wallpaper", async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const state: FixtureState = {
      preset: "cinematic-dark",
      layout: "shelves",
      mode: "success",
      wallpaperMode: "solid-color",
      footerBranding: "enabled",
      attempts: {},
    };
    await installPublicFixture(page, state, []);
    await page.setViewportSize({ width: 375, height: 812 });

    const wallpaperModes: NonNullable<FixtureState["wallpaperMode"]>[] = [
      "solid-color",
      "ambient-gradient",
      "banner-top",
      "full-wallpaper-image",
    ];
    for (const preset of Object.keys(PRESETS) as PresetId[]) {
      for (const wallpaperMode of wallpaperModes) {
        state.preset = preset;
        state.wallpaperMode = wallpaperMode;
        state.attempts = {};
        await openFixture(page, `identity-${preset}-${wallpaperMode}`);

        const metadata = await page
          .getByTestId("public-profile-header-metadata")
          .evaluate((node) => {
            const style = getComputedStyle(node);
            return {
              background: style.backgroundColor,
              borderWidth: style.borderWidth,
              boxShadow: style.boxShadow,
            };
          });
        expect(metadata).toEqual({
          background: "rgba(0, 0, 0, 0)",
          borderWidth: "0px",
          boxShadow: "none",
        });

        const avatar = page.getByRole("button", {
          name: "View Fixture Explorer's profile photo",
        });
        await expect(avatar).toBeVisible();
        await expect.poll(() => avatar.evaluate((node) => getComputedStyle(node).borderWidth)).toBe("0px");
        await expect(
          page.getByRole("link", { name: "Explorers.Earth home" }).getByRole("img", {
            name: "explorers.earth",
          }),
        ).toBeVisible();
        const footerMark = page.locator("footer").getByRole("img", { name: "Explorers.Earth", exact: true });
        await expect(footerMark).toBeVisible();
        await expect(footerMark.locator("svg")).toBeVisible();
        const footerColors = await page.locator("footer").evaluate((node) => {
          const style = getComputedStyle(node);
          const probe = document.createElement("div");
          probe.style.backgroundColor = style.getPropertyValue("--bg-page");
          node.appendChild(probe);
          const result = { actual: style.backgroundColor, expected: getComputedStyle(probe).backgroundColor };
          probe.remove();
          return result;
        });
        expect(footerColors.actual).toBe(footerColors.expected);
        await expectNoHorizontalOverflow(page);
      }
    }
  });

  test("opens custom and default profile photos in the keyboard-accessible viewer", async ({
    page,
  }) => {
    const state: FixtureState = {
      preset: "cinematic-dark",
      layout: "shelves",
      mode: "success",
      useDefaultAvatar: false,
      attempts: {},
    };
    await installPublicFixture(page, state, []);

    for (const useDefaultAvatar of [false, true]) {
      state.useDefaultAvatar = useDefaultAvatar;
      state.attempts = {};
      await openFixture(page, `avatar-${useDefaultAvatar ? "default" : "custom"}`);
      const avatar = page.getByRole("button", {
        name: "View Fixture Explorer's profile photo",
      });
      await avatar.focus();
      await page.keyboard.press("Enter");
      await expect(page.locator(".yarl__root")).toBeVisible();
      await expect(
        page.locator('.yarl__slide img[alt="Fixture Explorer\'s profile photo"]:visible').first(),
      ).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.locator(".yarl__root")).toHaveCount(0);
    }
  });

  test("renders all 6 presets by 3 layouts at mobile and desktop", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const state: FixtureState = {
      preset: "cinematic-dark",
      layout: "shelves",
      mode: "success",
      attempts: {},
    };
    await installPublicFixture(page, state, []);

    for (const width of [375, 1024]) {
      await page.setViewportSize({ width, height: 900 });
      for (const preset of Object.keys(PRESETS) as PresetId[]) {
        for (const layout of Object.keys(LAYOUT_TEST_IDS) as LayoutId[]) {
          state.preset = preset;
          state.layout = layout;
          state.mode = "success";
          state.attempts = {};
          await openFixture(page, `${preset}-${layout}-${width}`);

          const root = page.getByTestId(LAYOUT_TEST_IDS[layout]);
          await expect(root).toBeVisible();
          await expect(root.locator("[data-category-id]").first()).toHaveAttribute(
            "data-category-id",
            "books",
          );
          const tokens = await page.locator(".preview-scroll").evaluate((node) => {
            const styles = getComputedStyle(node);
            return {
              page: styles.getPropertyValue("--bg-page").trim().toUpperCase(),
              card: styles.getPropertyValue("--bg-card").trim().toUpperCase(),
              primary: styles.getPropertyValue("--text-primary").trim().toUpperCase(),
              accent: styles.getPropertyValue("--accent-color").trim().toUpperCase(),
            };
          });
          expect(tokens).toEqual({
            page: PRESETS[preset].page.toUpperCase(),
            card: PRESETS[preset].card.toUpperCase(),
            primary: PRESETS[preset].primary.toUpperCase(),
            accent: PRESETS[preset].accent.toUpperCase(),
          });
          const pageSurfaces = await Promise.all([
            page
              .getByText("A deterministic public profile fixture.", { exact: true })
              .locator("..")
              .evaluate((node) => {
                const style = getComputedStyle(node);
                return {
                  background: style.backgroundColor,
                  borderWidth: style.borderWidth,
                  borderRadius: style.borderRadius,
                  boxShadow: style.boxShadow,
                };
              }),
            page
              .getByRole("tablist", { name: "Profile sections" })
              .locator("..")
              .evaluate((node) => {
                const style = getComputedStyle(node);
                return {
                  background: style.backgroundColor,
                  borderWidth: style.borderWidth,
                  borderRadius: style.borderRadius,
                  boxShadow: style.boxShadow,
                };
              }),
          ]);
          for (const surface of pageSurfaces) {
            expect(surface).toEqual({
              background: "rgba(0, 0, 0, 0)",
              borderWidth: "0px",
              borderRadius: "0px",
              boxShadow: "none",
            });
          }
          await expectNoHorizontalOverflow(page);

          if (layout === "shelves") {
            const recommendations = page.getByRole("tab", {
              name: "Recommendations",
            });
            const gallery = page.getByRole("tab", { name: "Gallery" });
            await recommendations.focus();
            await recommendations.press("ArrowRight");
            await expect(gallery).toBeFocused();
            const contrast = await gallery.evaluate((node) => {
              const rgba = (value: string) => {
                const values = value.match(/[\d.]+/g)!.map(Number);
                return [values[0], values[1], values[2], values[3] ?? 1];
              };
              const composite = (foreground: number[], background: number[]) => [
                foreground[0] * foreground[3] + background[0] * (1 - foreground[3]),
                foreground[1] * foreground[3] + background[1] * (1 - foreground[3]),
                foreground[2] * foreground[3] + background[2] * (1 - foreground[3]),
                1,
              ];
              const linearChannels = (channels: number[]) =>
                channels.slice(0, 3).map((channel) => {
                    const normalized = channel / 255;
                    return normalized <= 0.04045
                      ? normalized / 12.92
                      : ((normalized + 0.055) / 1.055) ** 2.4;
                  });
              const luminance = ([red, green, blue]: number[]) =>
                0.2126 * red + 0.7152 * green + 0.0722 * blue;
              const ratio = (foreground: number[], background: number[]) => {
                const foregroundLuminance = luminance(linearChannels(foreground));
                const backgroundLuminance = luminance(linearChannels(background));
                return (
                  (Math.max(foregroundLuminance, backgroundLuminance) + 0.05) /
                  (Math.min(foregroundLuminance, backgroundLuminance) + 0.05)
                );
              };
              const pageRoot = document.querySelector(".preview-scroll")!;
              const tabSurface = node.closest('[role="tablist"]')?.parentElement;
              const pageBackground = rgba(getComputedStyle(pageRoot).backgroundColor);
              const surfaceBackground = composite(
                rgba(getComputedStyle(tabSurface || pageRoot).backgroundColor),
                pageBackground,
              );
              return {
                text: ratio(
                  rgba(getComputedStyle(pageRoot).color),
                  pageBackground,
                ),
                focus: ratio(
                  rgba(getComputedStyle(node).outlineColor),
                  surfaceBackground,
                ),
                outlineColor: getComputedStyle(node).outlineColor,
                surfaceBackground: getComputedStyle(tabSurface || pageRoot).backgroundColor,
              };
            });
            expect(contrast.text).toBeGreaterThanOrEqual(4.5);
            expect(
              contrast.focus,
              `${preset}: ${contrast.outlineColor} on ${contrast.surfaceBackground}`,
            ).toBeGreaterThanOrEqual(3);
          }

          for (const tab of await page.getByRole("tab").all()) {
            const box = await tab.boundingBox();
            expect(box?.height || 0).toBeGreaterThanOrEqual(44);
            expect(box?.width || 0).toBeGreaterThanOrEqual(44);
          }
        }
      }
    }
  });

  test("distinguishes loading, empty, partial, failed rereads, and retry states", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const state: FixtureState = {
      preset: "minimal-light",
      layout: "grid",
      mode: "loading",
      attempts: {},
    };
    await installPublicFixture(page, state, []);
    await page.setViewportSize({ width: 375, height: 900 });

    const loadingNavigation = openFixture(page, "loading");
    await expect(page.getByRole("region", { name: "Recommendations" })).toHaveAttribute(
      "aria-busy",
      "true",
    );
    await expect(page.getByLabel("Loading Books")).toBeVisible();
    await loadingNavigation;
    await expect(page.getByTestId("recommendations-grid")).toBeVisible();

    state.mode = "empty";
    state.attempts = {};
    await openFixture(page, "empty");
    await expect(page.getByText("No public recommendations yet")).toBeVisible();

    state.mode = "partial-error";
    state.attempts = {};
    await openFixture(page, "partial-error");
    await expect(page.getByRole("region", { name: "Books unavailable" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Open Places" })).toBeVisible();

    state.layout = "shelves";
    state.mode = "success";
    state.attempts = {};
    await openFixture(page, "stale-seed");
    await expect(page.getByRole("link", { name: LONG_TITLE })).toBeVisible();
    await page.getByRole("link", { name: "Open Places" }).click();
    await expect(page).toHaveURL(/\/presentation-fixture\/places/);

    state.mode = "stale-error";
    state.attempts = {};
    await page.getByRole("link", { name: "Profile", exact: true }).click();
    await expect(page).toHaveURL(/\/presentation-fixture$/);
    await expect(page.getByRole("tab", { name: "Recommendations" })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("region", { name: "Places unavailable" })).toBeVisible();
    await expect(page.getByRole("link", { name: LONG_TITLE })).toHaveCount(0);
    state.mode = "success";
    await page.getByRole("button", { name: "Retry Places" }).click();
    await expect(page.getByRole("link", { name: LONG_TITLE })).toBeVisible();

    state.preset = "cinematic-dark";
    state.layout = "grid";
    state.mode = "all-error";
    state.attempts = {};
    await openFixture(page, "all-error");
    await expect(page.getByRole("region", { name: "Places unavailable" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Books unavailable" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Guides unavailable" })).toBeVisible();
    state.mode = "success";
    for (const category of ["Places", "Books", "Guides"]) {
      const key = `Gateway:${category.toLowerCase()}`;
      const before = state.attempts[key];
      await page.getByRole("button", { name: `Retry ${category}` }).click();
      await expect(page.getByRole("link", { name: `Open ${category}`, exact: true })).toBeVisible();
      expect(state.attempts[key]).toBeGreaterThan(before);
    }
    await expect(page.getByTestId("recommendations-grid")).toBeVisible();
  });

  test("covers responsive, focus, contrast, media resilience, RTL, and privacy boundaries", async ({
    page,
  }) => {
    test.setTimeout(150_000);
    const observed: string[] = [];
    const state: FixtureState = {
      preset: "minimal-light",
      layout: "grid",
      mode: "missing-image",
      attempts: {},
      business: "{ malformed-json",
    };
    await installPublicFixture(page, state, observed);

    for (const width of [320, 639, 640, 767, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      state.layout = "grid";
      state.mode = "missing-image";
      state.attempts = {};
      await openFixture(page, `grid-${width}`);
      const categories = page
        .getByTestId("recommendations-grid")
        .locator(":scope > [data-category-id]");
      await expect(categories.nth(0)).toBeVisible();
      await expect(categories.nth(1)).toBeVisible();
      const settledLayout = await expect.poll(async () => {
        const [first, second] = await Promise.all([categories.nth(0).boundingBox(), categories.nth(1).boundingBox()]);
        if (!first || !second) return "unsettled";
        const horizontalOverlap = Math.min(first.x + first.width, second.x + second.width) - Math.max(first.x, second.x);
        const verticalOverlap = Math.min(first.y + first.height, second.y + second.height) - Math.max(first.y, second.y);
        if (horizontalOverlap > 10 && verticalOverlap <= 10) return "stacked";
        if (verticalOverlap > 10 && horizontalOverlap <= 10) return "row";
        return "unsettled";
      }, { message: `recommendation grid settles without overlap at ${width}px` }).not.toBe("unsettled");
      void settledLayout;
      const [first, second] = await Promise.all([categories.nth(0).boundingBox(), categories.nth(1).boundingBox()]);
      const isStacked = Math.abs(first!.x - second!.x) <= 10;
      if (width < 640) expect(isStacked).toBe(true);
      if (width >= 768) expect(isStacked).toBe(false);
      await expectNoHorizontalOverflow(page);
    }

    await page.setViewportSize({ width: 375, height: 900 });
    state.layout = "featured";
    state.mode = "broken-image";
    state.attempts = {};
    await openFixture(page, "featured-resilience");
    await expect(page.getByTestId("featured-category")).toBeVisible();
    await expect(page.getByText("1 list · 1 place", { exact: true })).toBeVisible();
    await expect(page.getByText("1 list · 0 books", { exact: true })).toBeVisible();
    await expect
      .poll(() =>
        page
          .getByTestId("recommendations-featured")
          .locator('img[src*="broken-cover"]')
          .count(),
      )
      .toBe(0);

    await page.evaluate(() => {
      document.documentElement.dir = "rtl";
      document.documentElement.style.fontSize = "200%";
    });
    await expect(page.getByTestId("featured-category")).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await page.evaluate(() => {
      document.documentElement.dir = "ltr";
      document.documentElement.style.fontSize = "100%";
    });
    state.layout = "shelves";
    state.mode = "success";
    state.attempts = {};
    await openFixture(page, "long-title-shelf");
    await expect(page.getByRole("link", { name: LONG_TITLE })).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await page.emulateMedia({ reducedMotion: "reduce" });
    const recommendationsTab = page.getByRole("tab", { name: "Recommendations" });
    const galleryTab = page.getByRole("tab", { name: "Gallery" });
    await recommendationsTab.focus();
    await recommendationsTab.press("ArrowRight");
    await expect(galleryTab).toBeFocused();
    const focusStyles = await galleryTab.evaluate((node) => {
      const style = getComputedStyle(node);
      return {
        outlineStyle: style.outlineStyle,
        outlineWidth: Number.parseFloat(style.outlineWidth),
        transitionMs: style.transitionDuration.endsWith("ms")
          ? Number.parseFloat(style.transitionDuration)
          : Number.parseFloat(style.transitionDuration) * 1000,
      };
    });
    expect(focusStyles.outlineStyle).not.toBe("none");
    expect(focusStyles.outlineWidth).toBeGreaterThanOrEqual(3);
    expect(focusStyles.transitionMs).toBeLessThanOrEqual(0.01);

    const primaryContrast = await page.locator(".preview-scroll").evaluate((node) => {
      const parse = (value: string) =>
        value
          .match(/[\d.]+/g)!
          .slice(0, 3)
          .map(Number)
          .map((channel) => {
            const normalized = channel / 255;
            return normalized <= 0.04045
              ? normalized / 12.92
              : ((normalized + 0.055) / 1.055) ** 2.4;
          });
      const luminance = ([red, green, blue]: number[]) =>
        0.2126 * red + 0.7152 * green + 0.0722 * blue;
      const style = getComputedStyle(node);
      const foreground = luminance(parse(style.color));
      const background = luminance(parse(style.backgroundColor));
      return (
        (Math.max(foreground, background) + 0.05) /
        (Math.min(foreground, background) + 0.05)
      );
    });
    expect(primaryContrast).toBeGreaterThanOrEqual(4.5);

    state.mode = "disabled";
    state.layout = "shelves";
    state.attempts = {};
    observed.length = 0;
    await openFixture(page, "disabled-query-proof");
    await expect(page.getByTestId("recommendations-shelves")).toBeVisible();
    expect(observed).toContain("Gateway:places");
    expect(observed).not.toContain("Gateway:books");
    expect(observed).not.toContain("Gateway:guides");
    await expect(
      page.getByRole("tab", { name: "Business Details" }),
    ).toHaveCount(0);
  });

  test("renders the dashboard presentation controls in light and dark modes without writing", async ({
    context,
    page,
  }) => {
    test.setTimeout(90_000);
    await setupMockAuthentication(context);
    await context.addInitScript(() => {
      if (!localStorage.getItem("dashboard-theme")) {
        localStorage.setItem("dashboard-theme", "dark");
      }
    });
    await page.route("**/api/auth/sync", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ success: true }),
      });
    });
    await page.route("**/__localtunes/api/music/identity/ensure", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ success: true }),
      });
    });
    const mutations: string[] = [];
    await page.route("**/api/explorers/v1/{me,account}", (route) => {
      if (route.request().method() !== "GET") {
        mutations.push(`${route.request().method()} ${new URL(route.request().url()).pathname}`);
        return route.fulfill({ status: 405 });
      }
      return route.fulfill({
        status: 200,
        json: { account: canonicalCategoryAccount({ handle: "testuser", displayName: "Fixture Explorer" }) },
      });
    });
    const dashboardAccount = {
      __typename: "Account",
      documentId: "fixture-account",
      Account_Name: "Fixture Explorer",
      Account_Type: "personal",
      Bio: "Fixture bio",
      Addresss: {},
      Primary_Address: { address: "Fixture City" },
      Public_Profile_Address: null,
      Feed_Data: [],
      social_media: {
        theme_settings: {
          preset: "cinematic-dark",
          wallpaperMode: "solid-color",
          accentColor: "#10B981",
          landingTab: "all-recommendations",
          recommendations: { layout: "shelves", categoryOrder },
        },
      },
      mobile_number: "+10000000000",
      mobile_number_visibility: false,
      profile_picture: null,
      bg_picture: null,
      localtunes_integrated: false,
      localtunes_public: null,
      public_profile: "Yes",
      public_recommendations: "Yes",
      public_music: "No",
      public_movie: "No",
      public_guides: "No",
      public_books: "No",
      public_games: "No",
      public_apps: "No",
      public_products: "No",
      public_people: "No",
      pinned_nav_tabs: [],
      auto_pinning: false,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
    await page.route("**/graphql", async (route) => {
      const operation = operationName(route);
      const payload = route.request().postDataJSON() as
        | { query?: string }
        | undefined;
      if (/\bmutation\b/.test(payload?.query || "")) mutations.push(operation);
      if (
        operation === "CheckOnboardingStatus" ||
        operation === "CheckOnboardingForSync" ||
        operation === "SidebarAccount" ||
        operation === "MusicIdentityEligibility" ||
        operation === "SettingsAccount" ||
        operation === "user"
      ) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            data: {
              usersPermissionsUser: {
                __typename: "UsersPermissionsUser",
                documentId: "mock-user-123",
                username: "testuser",
                email: "test@explorers.earth",
                provider: "local",
                confirmed: true,
                blocked: false,
                createdAt: "2026-01-01T00:00:00.000Z",
                updatedAt: "2026-01-01T00:00:00.000Z",
                accounts: [
                  {
                    ...dashboardAccount,
                  },
                ],
              },
            },
          }),
        });
      }
      if (operation === "UsersPermissionsUser") {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            data: {
              usersPermissionsUser: {
                __typename: "UsersPermissionsUser",
                documentId: "mock-user-123",
                username: "testuser",
                email: "test@explorers.earth",
                createdAt: "2026-01-01T00:00:00.000Z",
                updatedAt: "2026-01-01T00:00:00.000Z",
                mobile_number: dashboardAccount.mobile_number,
                mobile_number_visibility: false,
                accounts: [dashboardAccount],
              },
            },
          }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data: {} }),
      });
    });

    for (const mode of ["dark", "light"] as const) {
      if (mode === "dark") {
        await page.goto("/profile", { waitUntil: "domcontentloaded" });
      } else {
        await page.evaluate(() => localStorage.setItem("dashboard-theme", "light"));
        await page.reload({ waitUntil: "domcontentloaded" });
      }
      await expect(page).toHaveURL(/\/profile$/);
      await expect
        .poll(() =>
          page.evaluate(() =>
            document.documentElement.classList.contains("dashboard-theme-dark"),
          ),
        )
        .toBe(mode === "dark");

      const appearanceTab = page.getByRole("tab", {
        name: "Appearance",
        exact: true,
      });
      await expect(appearanceTab).toBeVisible();
      if ((await appearanceTab.getAttribute("aria-selected")) !== "true") {
        await appearanceTab.click();
      }
      await expect(page.getByTestId("appearance-workspace")).toBeVisible();
      await expect(page.getByRole("radio", { name: "Classic Shelves" })).toBeVisible();
      await expect(page.getByRole("radio", { name: "Category Mosaic" })).toBeVisible();
      await expect(page.getByRole("radio", { name: "Featured First" })).toBeVisible();
      const firstView = page.getByLabel("First view");
      await expect(firstView.locator("option")).toHaveCount(11);
      await expect(firstView.locator('option[value="music"]')).toHaveCount(0);
      await expect(
        page.getByTestId("recommendations-order-category"),
      ).toHaveCount(8);
      const moveDown = page.getByRole("button", { name: "Move Places down" });
      const box = await moveDown.boundingBox();
      expect(box?.height || 0).toBeGreaterThanOrEqual(44);
      expect(box?.width || 0).toBeGreaterThanOrEqual(44);
    }
    expect(mutations).toEqual([]);
  });
});
