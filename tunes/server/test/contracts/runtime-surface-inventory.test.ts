import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { assertNoUnclassifiedSensitiveSurfaces, inventoryRuntimeSurfaces } from "../../../scripts/inventory-runtime-surfaces.ts";

const repositoryRoot = resolve(import.meta.dirname, "../../../..");

describe("runtime route/event/job inventory", () => {
  it("generates classifications and ownership for registered surfaces", () => {
    // Production break caught: an authorization migration misses a route,
    // Socket event, or scheduled lifecycle job that was hand-summarized only.
    const inventory = inventoryRuntimeSurfaces(repositoryRoot);
    // 199 = 177 + 12 Places pin-storage and 10 Apps enrichment surfaces.
    // The Places surfaces are registered by
    // tunes/server/routes/explorersPlacePinsRoutes.ts (6 operations plus their 6 ALL
    // method-guard siblings), added by 82d64b79 "Complete reviewed Places taxonomy and
    // pin storage foundations". Six of them classify as `tombstone` only because
    // musicSurfacePolicy's fail-closed owner allowlist has not yet declared them; see the
    // note in that allowlist. That is an authorization-declaration gap, not an extra
    // surface, and the count pin is honest about the surfaces that exist.
    // 204 = 199 + the five canonical production-readiness surfaces P1 adds to
    // tunes/server/auth/canonicalApp.ts: the ALL retired-surface tombstone, GET
    // /robots.txt, GET /sitemap.xml, GET /api/explorers-sitemap.xml and GET
    // /health/ready. The three SEO paths are deliberately registered twice — once
    // here and once by the Music composition's tunes/server/seo-routes.ts — until
    // Music is deleted; both registrations are real surfaces and both are counted.
    // 202 = 204 - the two Music analytics routes P3-5 removed
    // (POST /api/explorers/analytics/music-account/:id/events and
    // POST /api/explorers/analytics/music/:publicSlug/events).
    // 190 = 202 - the 12 Places pin-storage surfaces P5-8a removed with
    // explorersPlacePinsRoutes.ts (6 operations plus their 6 ALL method guards).
    // 192 = 190 + the owner list-order operation and its ALL method guard
    // (PATCH /api/explorers/v1/categories/:category/lists/order).
    // 193 = 192 + the owner Google profile photo import (POST /api/explorers/v1/media/provider-avatar).
    // 194 = 193 + the Places list-cover import (POST /api/explorers/v1/media/place-photo),
    // which fetches the Google photo server-side so the browser CSP need not allow it.
    // 195 = 194 + the public share page host nginx asks for every HTML route
    // (GET /api/explorers/v1/share-page, explorersSharePageRoutes.ts).
    // 197 = 195 + Home's content summary GET and its fail-closed method boundary (HUB-X02).
    // 198 = 197 + the IGDB game cover import (POST /api/explorers/v1/media/game-cover, GMS-X01).
    // 202 = 198 + restore and permanent delete of a list, each with its fail-closed method boundary (WP3B, LP-08).
    // 204 = 202 + WP6 places nearby (GET /api/explorers/v1/places/nearby and its ALL guard)
    // 210 = 204 + WP8 link preview POST, its image import POST and the app search GET, each with its fail-closed method boundary.
    // 230 = 210 + the ten guide day and day-item commands, each with its fail-closed method boundary (WP9, GD-24..30).
    // 232 = 230 + WP11 Make it mine (POST /api/explorers/v1/collections/:id/make-it-mine and its ALL guard)
    // 234 = 232 + WP10 list links (POST/PATCH/DELETE links and their 2 ALL guards replace
    // the 2 Places location commands and their ALL guard).
    // 254 = 234 + eleven independently gated Support operations and nine method guards.
    expect(inventory.routes).toHaveLength(254);
    const support = inventory.routes.filter(route => route.path.startsWith("/api/explorers/v1/support/"));
    expect(support.filter(route => route.classification==="canonical-explorers-support")).toHaveLength(11);
    expect(support.filter(route => route.method==="ALL" && route.classification==="tombstone")).toHaveLength(9);
    expect(support.filter(route => route.path === "/api/explorers/v1/support/chat")).toEqual([
      expect.objectContaining({method:"GET",classification:"canonical-explorers-support",policy:"test-environment+verified-requester+scoped-intent"}),
      expect.objectContaining({method:"POST",classification:"canonical-explorers-support",policy:"test-environment+verified-requester+scoped-intent"}),
      expect.objectContaining({method:"ALL",classification:"tombstone"}),
    ]);
    expect(support.filter(route => route.path === "/api/explorers/v1/support/chat/sync")).toEqual([
      expect.objectContaining({method:"GET",classification:"canonical-explorers-support",policy:"test-environment+verified-requester+session-bound-cursor"}),
      expect.objectContaining({method:"ALL",classification:"tombstone"}),
    ]);
    expect(inventory.events).toHaveLength(15);
    // 38 = 37 + the Google profile photo fetch deadline (googleAvatarFetch.ts).
    // 39 = 38 + the place photo fetch deadline (tunes/server/services/placePhotoFetch.ts).
    // 40 = 39 + the Open Library request spacing in the Book catalog (bookCatalog.ts).
    // 41 = 40 + the link preview whole-operation deadline (linkPreviewFetch.ts, WP8).
    // The private process owns a bounded graceful-shutdown deadline.
    // 43 includes the private media reader’s three-second S3 and stream deadline.
    expect(inventory.jobs).toHaveLength(43);
    expect(inventory.jobs).toContainEqual(expect.objectContaining({kind:"setTimeout",source:"tunes/server/admin/records/media.ts"}));
    expect(inventory.jobs).toContainEqual(expect.objectContaining({kind:"setTimeout",source:"tunes/server/admin/main.ts"}));
    expect(inventory.jobs).toContainEqual(expect.objectContaining({kind:'setTimeout',source:'tunes/server/application/appEnrichmentLocalScheduler.ts',lifecycle:'scheduled-callback'}));
    expect(inventory.jobs).toContainEqual(expect.objectContaining({kind:'setTimeout',source:'tunes/server/services/appEnrichmentFetch.ts',lifecycle:'scheduled-callback'}));
    expect(inventory.routes.filter(route => route.path === '/api/explorers/v1/profiles/:username/recommendations/people/sectors/:sectorSlug')).toEqual([
      expect.objectContaining({method:'GET',classification:'public',source:'tunes/server/routes/explorersPublicProfileRoutes.ts',policy:'explicit-public-contract',ownerSource:'none'}),
    ]);
    expect(inventory.routes).toEqual(expect.arrayContaining([
      expect.objectContaining({ method: "POST", path: "/api/music/identity/ensure", ownerSource: "authoritative-strapi-user+selected-account", classification: "strapi-identity-boundary" }),
      expect.objectContaining({ method: "GET", path: "/api/music/identity/current", ownerSource: "req.musicPrincipal.musicUserId", classification: "local-music-owner" }),
      expect.objectContaining({ method: "GET", path: "/api/playlists", ownerSource: "req.musicPrincipal.musicUserId", classification: "local-music-owner" }),
      expect.objectContaining({ method: "GET", path: "/api/playlist/:guestUrl", classification: "guest-capability", ownerSource: "hashed-guest-capability-or-explicit-publication" }),
    ]));
    expect(inventory.retiredSurfaces).toEqual(expect.arrayContaining([
      expect.objectContaining({ family: "legacy-browser-identity", disposition: "typed-410-boundary" }),
      expect.objectContaining({ family: "graphql-service-proxy", disposition: "typed-410-boundary" }),
      expect.objectContaining({ family: "legacy-admin", disposition: "typed-410-boundary" }),
      expect.objectContaining({ family: "legacy-mixed-auth-owner-handlers", disposition: "canonical-replacement-or-typed-410" }),
    ]));
    expect(inventory.retiredSurfaces.map(({ family }) => family)).toEqual(expect.arrayContaining([
      "request", "queue", "playlist", "settings", "device", "analytics", "subscription",
      "youtube", "playback", "venue", "public", "admin", "payment", "scrape", "instagram", "gemini",
    ]));
    expect(inventory.routes).toEqual(expect.arrayContaining([
      expect.objectContaining({ method: "ALL", path: "/{*musicRetiredPath}", classification: "tombstone", policy: "normalized-executable-retirement-matcher" }),
      expect.objectContaining({ method: "USE", path: "/api/auth", classification: "canonical-explorers-auth", policy: "better-auth-handler+trusted-origin-for-mutations" }),
      expect.objectContaining({ method: "ALL", path: "/api/auth/*splat", classification: "canonical-explorers-auth" }),
      expect.objectContaining({ method: "POST", path: "/api/explorers/v1/recovery/start", classification: "canonical-explorers-recovery", ownerSource: "trusted-origin+signed-short-lived-recovery-intent", policy: "trusted-origin+signed-short-lived-recovery-intent" }),
      expect.objectContaining({ method: "GET", path: "/api/explorers/v1/me", classification: "canonical-explorers-owner", ownerSource: "verified-google-session+active-initial-account-binding" }),
      expect.objectContaining({ method: "GET", path: "/api/explorers/v1/account/lifecycle", classification: "canonical-explorers-owner" }),
      expect.objectContaining({ method: "POST", path: "/api/explorers/v1/account/deletion-feedback", classification: "canonical-explorers-owner" }),
      expect.objectContaining({ method: "POST", path: "/api/explorers/v1/account/deactivation", classification: "canonical-explorers-owner" }),
      expect.objectContaining({ method: "POST", path: "/api/explorers/v1/account/deletion", classification: "canonical-explorers-owner" }),
      // Read-only observation, bound to the proof but not single-use - see ownerFor. The
      // transition route on the next line is where single-use still holds, and the two
      // being different labels is the point.
      expect.objectContaining({ method: "GET", path: "/api/explorers/v1/recovery/status", classification: "canonical-explorers-recovery", ownerSource: "google-bound-recovery-proof-within-expiry-read-only" }),
      expect.objectContaining({ method: "POST", path: "/api/explorers/v1/recovery/complete", classification: "canonical-explorers-recovery", policy: "google-bound-five-minute-proof+origin-on-mutation" }),
      // Public by parity with the Strapi availability query it replaces, which was
      // reachable unauthenticated from the landing page.
      expect.objectContaining({ method: "GET", path: "/api/explorers/v1/public/handles/:handle/available", classification: "public" }),
      expect.objectContaining({ method: "GET", path: "/api/music/entitlement", classification: "local-music-owner" }),
      expect.objectContaining({ method: "GET", path: "/api/music/dashboard", classification: "local-music-owner" }),
    ]));
    // Taxonomy adds the eleventh fallback outside recommendation routes. The Places
    // pin-storage routes used to add six more ALL guards (twelfth through seventeenth);
    // WP8 adds three (link-preview, link-preview/image, apps): 16 -> 19.
    // P5-8a removed them with explorersPlacePinsRoutes.ts, so 22 -> 16.
    // Pin the count so every new surface receives an explicit method-boundary review.
    // One of them is P1's canonical retired-surface boundary,
    // tunes/server/routes/canonicalRetiredSurfaceRoutes.ts, which answers 410 on every
    // method for a retired path and calls next() for everything else.
    expect(inventory.routes.filter((route) => route.method === "ALL"
      && route.source !== "tunes/server/routes/explorersRecommendationRoutes.ts")).toHaveLength(29); // Twenty existing guards plus nine Support fallbacks.
    // Decision D2. GET reports the address and must not write; POST performs it, which is
    // also what RFC 8058 one-click unsubscribe sends. Both are public: the authority is
    // the purpose-bound HMAC in the token, not the caller.
    expect(inventory.routes).toContainEqual(expect.objectContaining({ method: "GET", path: "/api/explorers/v1/public/email/unsubscribe", classification: "public" }));
    expect(inventory.routes).toContainEqual(expect.objectContaining({ method: "POST", path: "/api/explorers/v1/public/email/unsubscribe", classification: "public" }));
    expect(inventory.routes).toContainEqual(expect.objectContaining({ method: "ALL", path: "/api/explorers/v1/public/email/unsubscribe", classification: "tombstone" }));
    expect(inventory.routes).toContainEqual(expect.objectContaining({method:'GET',path:'/api/explorers/v1/catalog/games',classification:'canonical-explorers-owner'}));
    expect(inventory.routes).toContainEqual(expect.objectContaining({method:'ALL',path:'/api/explorers/v1/catalog/games',classification:'tombstone'}));
    expect(inventory.routes).toContainEqual(expect.objectContaining({method:'GET',path:'/api/explorers/v1/places/nearby',classification:'canonical-explorers-owner'}));
    expect(inventory.routes).toContainEqual(expect.objectContaining({method:'ALL',path:'/api/explorers/v1/places/nearby',classification:'tombstone'}));
    expect(inventory.routes).toContainEqual(expect.objectContaining({method:'GET',path:'/api/explorers/v1/catalog/movie-genres',classification:'canonical-explorers-owner'}));
    expect(inventory.routes).toContainEqual(expect.objectContaining({method:'ALL',path:'/api/explorers/v1/catalog/movie-genres',classification:'tombstone'}));
    expect(inventory.routes).toContainEqual(expect.objectContaining({method:'GET',path:'/api/explorers/v1/catalog/movies',classification:'canonical-explorers-owner'}));
    expect(inventory.routes).toContainEqual(expect.objectContaining({method:'ALL',path:'/api/explorers/v1/catalog/movies',classification:'tombstone'}));
    expect(inventory.routes).toContainEqual(expect.objectContaining({method:'GET',path:'/api/explorers/v1/catalog/books',classification:'canonical-explorers-owner'}));
    expect(inventory.routes).toContainEqual(expect.objectContaining({method:'GET',path:'/api/explorers/v1/catalog/taxonomy',classification:'canonical-explorers-owner'}));
    expect(inventory.routes).toContainEqual(expect.objectContaining({method:'ALL',path:'/api/explorers/v1/catalog/taxonomy',classification:'tombstone',ownerSource:'none-fail-closed'}));
    expect(inventory.routes).toContainEqual(expect.objectContaining({method:'ALL',path:'/api/explorers/v1/public/recommendations/search',classification:'tombstone'}));
    expect(inventory.routes).toContainEqual(expect.objectContaining({method:'GET',path:'/api/explorers/v1/public/recommendations/search',classification:'public',policy:'explicit-public-contract'}));
    expect(inventory.routes.every((route) => route.line > 0)).toBe(true);
    expect(inventory.routes.filter((route) => route.policy === "none").every((route) => route.classification !== "public")).toBe(true);
    expect(inventory.events).toEqual(expect.arrayContaining([
      expect.objectContaining({ direction: "receive", event: "player_state", policy: "sender-event-time-recheck+role-allowlist" }),
      expect.objectContaining({ direction: "emit", event: "player_state", policy: "recipient-lifecycle+capability-recheck-before-delivery" }),
      expect.objectContaining({ direction: "emit", event: "guest_request", policy: "recipient-lifecycle+capability-recheck-before-delivery" }),
    ]));
    expect(inventory.routes.some((route) => [
      "handler-authorization-unknown", "owner-handler-review-required", "admin-handler-review-required", "service-token-proxy",
    ].includes(route.classification))).toBe(false);
    expect(inventory.events.every((event) => event.classification !== "unclassified")).toBe(true);
    expect(inventory.jobs).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "setTimeout", lifecycle: "reactivation-token-cleanup" })]));
  });

  it("discovers every bounded recommendation owner command and fail-closed method boundary", () => {
    const routes=inventoryRuntimeSurfaces(repositoryRoot).routes.filter(route=>route.source === "tunes/server/routes/explorersRecommendationRoutes.ts");
    const ownerCommands=[
      ['POST','/api/explorers/v1/collections/:id/memberships/:recommendationId'],
      ['DELETE','/api/explorers/v1/collections/:id/memberships/:recommendationId'],
      // WP10. Links between two of the owner's lists.
      ['POST','/api/explorers/v1/collections/:id/links'],
      ['PATCH','/api/explorers/v1/collections/:id/links/:linkId'],
      ['DELETE','/api/explorers/v1/collections/:id/links/:linkId'],
      ['POST','/api/explorers/v1/entities/resolve'], ['POST','/api/explorers/v1/collections'],
      ['PATCH','/api/explorers/v1/collections/:id'], ['PATCH','/api/explorers/v1/collections/:id/order'],
      ['DELETE','/api/explorers/v1/collections/:id'], ['POST','/api/explorers/v1/recommendations'],
      // WP3B (LP-08). Restore an archived list; delete a list permanently.
      ['POST','/api/explorers/v1/collections/:id/restore'], ['POST','/api/explorers/v1/collections/:id/purge'],
      // WP11 (SMP-04). Make a sample list your own, in place.
      ['POST','/api/explorers/v1/collections/:id/make-it-mine'],
      ['PATCH','/api/explorers/v1/recommendations/:id'], ['DELETE','/api/explorers/v1/recommendations/:id'],
      ['POST','/api/explorers/v1/recommendations/:id/entity'], ['POST','/api/explorers/v1/recommendations/:id/movie-media/import'], ['POST','/api/explorers/v1/recommendations/:id/book-covers'],
      ['GET','/api/explorers/v1/collections'], ['GET','/api/explorers/v1/collections/:id'],
      ['GET','/api/explorers/v1/recommendations'], ['GET','/api/explorers/v1/recommendations/:id'],
      ['GET','/api/explorers/v1/recommendations/search'],
      // HUB-X02. Home's per-category counts.
      ['GET','/api/explorers/v1/content-summary'],
      ['GET','/api/explorers/v1/collections/:id/editable'], ['GET','/api/explorers/v1/recommendations/:id/editable'],
      ['GET','/api/explorers/v1/categories/:category/content-snapshot'],
      ['GET','/api/explorers/v1/categories/:category/content-snapshot/validate'],
      ['GET','/api/explorers/v1/categories/:category/memberships'],
      ['GET','/api/explorers/v1/categories/:category/top-picks'],
      ['PUT','/api/explorers/v1/categories/:category/top-picks'],
      ['PATCH','/api/explorers/v1/categories/:category/top-picks/order'],
      ['PATCH','/api/explorers/v1/categories/:category/lists/order'],
      // Ticket 5.3. The guide aggregate.
      ['GET','/api/explorers/v1/collections/:id/guide'],
      ['PUT','/api/explorers/v1/collections/:id/guide'],
      ['POST','/api/explorers/v1/collections/:id/guide/sections'],
      ['PATCH','/api/explorers/v1/collections/:id/guide/sections/order'],
      ['PATCH','/api/explorers/v1/collections/:id/guide/sections/:sectionId'],
      ['DELETE','/api/explorers/v1/collections/:id/guide/sections/:sectionId'],
      // WP9 (GD-24..30). Day and day-item commands.
      ['POST','/api/explorers/v1/collections/:id/guide/days'],
      ['PATCH','/api/explorers/v1/collections/:id/guide/days/:sectionId/position'],
      ['POST','/api/explorers/v1/collections/:id/guide/days/:sectionId/duplicate'],
      ['POST','/api/explorers/v1/collections/:id/guide/days/:sectionId/clear'],
      ['DELETE','/api/explorers/v1/collections/:id/guide/days/:sectionId'],
      ['POST','/api/explorers/v1/collections/:id/guide/days/:sectionId/items'],
      ['PATCH','/api/explorers/v1/collections/:id/guide/days/:sectionId/items/:localId/position'],
      ['PUT','/api/explorers/v1/collections/:id/guide/days/:sectionId/items/:localId/time-label'],
      ['PUT','/api/explorers/v1/collections/:id/guide/days/:sectionId/items/:localId/note'],
      ['DELETE','/api/explorers/v1/collections/:id/guide/days/:sectionId/items/:localId'],
      ['PUT','/api/explorers/v1/collections/:id/guide/cover'],
    ];
    const methodBoundaries=['/api/explorers/v1/entities/resolve','/api/explorers/v1/collections','/api/explorers/v1/content-summary',
      '/api/explorers/v1/collections/:id/memberships/:recommendationId',
      '/api/explorers/v1/collections/:id/links','/api/explorers/v1/collections/:id/links/:linkId',
      '/api/explorers/v1/collections/:id','/api/explorers/v1/collections/:id/order',
      '/api/explorers/v1/collections/:id/restore','/api/explorers/v1/collections/:id/purge','/api/explorers/v1/collections/:id/make-it-mine',
      '/api/explorers/v1/collections/:id/editable','/api/explorers/v1/recommendations/:id/editable',
      '/api/explorers/v1/recommendations','/api/explorers/v1/recommendations/:id','/api/explorers/v1/recommendations/search',
      '/api/explorers/v1/categories/:category/content-snapshot','/api/explorers/v1/categories/:category/content-snapshot/validate','/api/explorers/v1/categories/:category/memberships',
      '/api/explorers/v1/categories/:category/top-picks','/api/explorers/v1/categories/:category/top-picks/order','/api/explorers/v1/categories/:category/lists/order','/api/explorers/v1/recommendations/:id/entity','/api/explorers/v1/recommendations/:id/book-covers','/api/explorers/v1/recommendations/:id/movie-media/import',
      '/api/explorers/v1/collections/:id/guide','/api/explorers/v1/collections/:id/guide/sections',
      '/api/explorers/v1/collections/:id/guide/sections/order','/api/explorers/v1/collections/:id/guide/sections/:sectionId',
      '/api/explorers/v1/collections/:id/guide/cover',
      '/api/explorers/v1/collections/:id/guide/days',
      '/api/explorers/v1/collections/:id/guide/days/:sectionId',
      '/api/explorers/v1/collections/:id/guide/days/:sectionId/position',
      '/api/explorers/v1/collections/:id/guide/days/:sectionId/duplicate',
      '/api/explorers/v1/collections/:id/guide/days/:sectionId/clear',
      '/api/explorers/v1/collections/:id/guide/days/:sectionId/items',
      '/api/explorers/v1/collections/:id/guide/days/:sectionId/items/:localId',
      '/api/explorers/v1/collections/:id/guide/days/:sectionId/items/:localId/position',
      '/api/explorers/v1/collections/:id/guide/days/:sectionId/items/:localId/time-label',
      '/api/explorers/v1/collections/:id/guide/days/:sectionId/items/:localId/note'];
    expect(routes).toHaveLength(ownerCommands.length+methodBoundaries.length);
    for(const [method,path] of ownerCommands) expect(routes).toContainEqual(expect.objectContaining({
      method,path,classification:'canonical-explorers-owner',ownerSource:'verified-google-session+active-initial-account-binding',
      policy:'better-auth-session+google-provider+active-initial-account-binding',
    }));
    expect(routes.filter(route=>route.method==='ALL').map(route=>route.path).sort()).toEqual(methodBoundaries.sort());
    expect(routes.filter(route=>route.method==='ALL').every(route=>route.classification==='tombstone' && route.ownerSource==='none-fail-closed')).toBe(true);
  });

  it("declares only the six Apps enrichment owner methods and keeps method guards closed", () => {
    const routes = inventoryRuntimeSurfaces(repositoryRoot).routes.filter(route => route.source === 'tunes/server/routes/explorersAppEnrichmentRoutes.ts');
    const base = '/api/explorers/v1/recommendations/:id/app-enrichment';
    const commands = [['GET', base + '/sources'], ['PUT', base + '/binding'], ['DELETE', base + '/binding'], ['GET', base + '/binding'], ['POST', base + '/acceptances'], ['GET', base + '/suggestions']];
    expect(routes).toHaveLength(10);
    for (const [method, path] of commands) expect(routes).toContainEqual(expect.objectContaining({method, path, classification:'canonical-explorers-owner', ownerSource:'verified-google-session+active-initial-account-binding'}));
    expect(routes.filter(route=>route.method==='ALL')).toHaveLength(4);
    expect(routes.filter(route=>route.method==='ALL').every(route=>route.classification==='tombstone')).toBe(true);
  });

  it("fails closed on an unclassified admin or owner surface", () => {
    // Production break caught: absent route middleware was called public even
    // when an admin check lived in or was missing from the handler.
    expect(() => assertNoUnclassifiedSensitiveSurfaces([{
      method: "DELETE",
      path: "/api/admin/users/:userId",
      classification: "handler-authorization-unknown",
      ownerSource: "handler-derived-or-none",
      policy: "handler-level-unverified",
      lifecycle: "delete",
      source: "server/example.ts",
      line: 1,
    }])).toThrow("unclassified sensitive surface");
  });

  it("records the private sign-in handlers and method guards separately from mounted routes", () => {
    const inventory = inventoryRuntimeSurfaces(repositoryRoot);
    expect(inventory.privateAdminRoutes.map(({ method, path, classification }) => [method, path, classification])).toEqual(expect.arrayContaining([
      ["GET", "/internal/ready", "private-service-readiness"],
      ["POST", "/lookup", "private-admin-records"],
      ["POST", "/auth/start", "private-admin-auth-start"],
      ["ALL", "/auth/start", "private-admin-method-guard"],
      ["GET", "/auth/callback/google", "private-admin-auth-callback"],
      ["ALL", "/auth/callback/google", "private-admin-method-guard"],
    ]));
    expect(inventory.routes.some(route => route.source === "tunes/server/admin/router.ts")).toBe(false);
  });

  it.each([
    ["api.ts", 'import { adminAuthRouter as auth } from "./admin/router"; app.use(prefix, auth(options));'],
    ["api.ts", 'import * as admin from "./admin";'],
    ["routes/index.ts", 'export * from "../admin/router.js";'],
    ["auth/canonicalApp.ts", 'const auth = await import("../admin/router");'],
    ["api.ts", 'app.use(require("./admin/router").adminAuthRouter(options));'],
    ["api.ts", 'app.use("/api/explorers/v1/admin", handler);'],
    ["api.ts", 'app.post("/api/explorers/v1/admin/auth/start", handler);'],
    ["admin/router.ts", 'router.get("/auth/start", handler);'],
  ])("rejects an unreviewed admin dependency or registration in %s (%s)", (source, code) => {
    const root = mkdtempSync(resolve(tmpdir(), "route-inventory-"));
    try {
      const file = resolve(root, "tunes/server", source);
      mkdirSync(resolve(file, ".."), { recursive: true });
      writeFileSync(file, code);
      expect(() => inventoryRuntimeSurfaces(root)).toThrow(/unreviewed admin/);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it("matches the committed generated matrix", () => {
    const generated = inventoryRuntimeSurfaces(repositoryRoot);
    const committed = JSON.parse(readFileSync(resolve(repositoryRoot, "docs/architecture/music-runtime-surface-inventory.json"), "utf8"));
    expect(generated).toEqual(committed);
  });
});
