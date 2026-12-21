import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createRequire } from "node:module";
import { IMAGE_TEST_COMMANDS, imageTestEnvironment } from "../../../scripts/music-image-ci-tests";
import { parseC10StandalonePostgresAuthority, validateC10StandalonePostgresInspect } from "../../../scripts/music-qualification-postgres";
import {
  DEPLOYABLE_MUSIC_MIGRATION_MARKERS,
  EXPECTED_MUSIC_MIGRATION_ID,
  musicMigrationMarkerRank,
} from "../../../shared/music-migration-contract";
import {
  createMigrationDefinition,
  loadMusicMigrations,
  migrateMusicDatabase,
  validateDisposableDatabaseTarget,
} from "../../db/migrate";

const repositoryRoot = resolve(import.meta.dirname, "../../../..");
const read = (path: string) => readFileSync(resolve(repositoryRoot, path), "utf8");
const require = createRequire(import.meta.url);
const { load: parseYaml } = require("js-yaml") as { load(source: string): any };

describe("Music migration authority contracts", () => {
  it("retains the append-only database-owned publication clock before durable reactivation and archive authority", () => {
    expect(EXPECTED_MUSIC_MIGRATION_ID).toBe("0111_super_admin_profile_corrections");
    const migration = loadMusicMigrations().find(({ id }) => id === "0013_publication_operation_database_clock");
    expect(migration?.id).toBe("0013_publication_operation_database_clock");
    expect(migration?.sql).toMatch(/CREATE OR REPLACE FUNCTION enforce_music_publication_operation_immutability/i);
    expect(migration?.sql).toMatch(/TG_OP\s*=\s*'INSERT'/i);
    expect(migration?.sql).toMatch(/transaction_timestamp\(\)/i);
    expect(migration?.sql).toMatch(/NEW\.expires_at\s*:=\s*NEW\.completed_at\s*\+\s*interval\s*'24 hours'/i);
    expect(migration?.sql).toMatch(/BEFORE INSERT OR UPDATE OR DELETE/i);
    expect(migration?.sql).not.toMatch(/CREATE TABLE/i);
    expect(migration?.sql).not.toMatch(/capability_(?:plaintext|token|secret)/i);
  });
  it("loads one ordered, contiguous, checksummed forward-only chain", () => {
    const migrations = loadMusicMigrations(resolve(repositoryRoot, "tunes/migrations"));
    expect(migrations.map(({ id }) => id)).toEqual([
      "0001_runtime_baseline",
      "0002_identity_lifecycle",
      "0003_identity_lifecycle_hardening",
      "0004_identity_delete_saga",
      "0005_resource_bound_deletion_history",
      "0006_numeric_identity_lock",
      "0007_identity_provider_snapshot",
      "0008_credential_revocation_operations",
      "0009_credential_revocation_history_immutability",
      "0010_least_privilege_runtime_role",
      "0011_durable_publication_idempotency",
      "0012_publication_replay_expiry_guard",
      "0013_publication_operation_database_clock",
      "0014_durable_reactivation_authority",
      "0015_publication_operation_archive",
      "0016_publication_operation_retention",
      "0017_publication_idempotency_key_retirement",
      "0018_transactional_queue_replacement",
      "0019_queue_visibility_control",
      "0020_public_snapshot_revision",
      "0021_explorers_analytics_receipts",
      "0022_explorers_identity",
      "0023_explorers_authorization",
      "0024_explorers_profile_media",
      "0025_explorers_media_attachment_guard",
      "0026_explorers_media_slot_compatibility",
      "0027_explorers_lifecycle",
      "0028_explorers_recovery_proof_retention",
      "0029_explorers_recommendations",
      "0030_explorers_media_purpose_guard",
      "0031_explorers_content_revision",
      "0032_explorers_owner_page_indexes",
      "0033_explorers_recommendation_display_overrides",
      "0034_explorers_books_provider_context", "0035_explorers_book_cover_import", "0036_explorers_analytics_events", "0037_explorers_movies_provider_context", "0038_explorers_movie_media", "0039_music_venue_account_ownership", "0040_canonical_music_venue_provisioning", "0041_canonical_music_venue_release", "0042_canonical_music_venue_release_function", "0043_explorers_apps_provider_context", "0044_explorers_products_offer_context", "0045_explorers_people_catalog", "0046_explorers_places_catalog", "0047_explorers_place_photo_media", "0048_explorers_place_location_aggregate", "0049_explorers_collection_location_links", "0050_explorers_guide_sections", "0051_explorers_launch_controls", "0052_canonical_music_numeric_retirement", "0053_explorers_taxonomy_catalogs", "0054_explorers_place_individual_pins", "0055_explorers_app_enrichment", "0056_explorers_app_enrichment_jobs", "0057_retire_music_category", "0058_explorers_place_photo_backfill", "0059_explorers_person_suppression_audit", "0060_explorers_guide_budget_tier", "0061_explorers_product_spec_order_budget_scale", "0062_explorers_handle_holds", "0063_explorers_open_library_books", "0064_explorers_game_details", "0065_explorers_collection_live_slug", "0066_explorers_list_redirects_and_delete", "0067_explorers_curated_taxonomy_catalogs", "0068_explorers_category_data_shape", "0069_explorers_guide_day_items", "0070_explorers_list_links", "0071_explorers_samples",
      "0072_super_admin_foundation", "0073_super_admin_operations", "0074_super_admin_metrics", "0075_super_admin_auth", "0076_super_admin_workspace", "0077_super_admin_visibility", "0078_super_admin_reviews", "0079_super_admin_decisions", "0080_super_admin_moderation", "0081_super_admin_seeding", "0082_super_admin_seed_identity", "0083_super_admin_seed_content", "0084_super_admin_seed_review", "0085_super_admin_content_browsing", "0086_super_admin_content_history", "0087_super_admin_content_actions", "0088_super_admin_content_publication", "0089_super_admin_activation_sources", "0090_super_admin_first_guest_publication", "0091_super_admin_daily_growth", "0092_super_admin_support_conversations", "0093_super_admin_growth_series", "0094_super_admin_live_support_associations", "0095_super_admin_support_history", "0096_super_admin_retained_activation", "0097_super_admin_support_timeline_preview", "0098_super_admin_games_rating_actions", "0099_super_admin_requester_conversation_preview", "0100_super_admin_requester_ordering_foundation", "0101_super_admin_live_requester_positions", "0102_super_admin_requester_conversation_pagination", "0103_super_admin_content_creation", "0104_super_admin_growth_breakdowns", "0105_super_admin_founder_draft_publication", "0106_super_admin_traffic_drilldown", "0107_super_admin_support_chat", "0108_super_admin_support_delivery", "0109_super_admin_activation_funnel", "0110_super_admin_inbox_operations", "0111_super_admin_profile_corrections",
    ]);
    expect(EXPECTED_MUSIC_MIGRATION_ID).toBe(migrations.at(-1)?.id);
    expect(migrations.every(({ checksum }) => /^[a-f0-9]{64}$/.test(checksum))).toBe(true);
    expect(() => loadMusicMigrations(resolve(repositoryRoot, "tunes/server/test/fixtures/migrations-missing"))).toThrow();
  });

  it("adds a fail-closed queue visibility setting after backward-compatible queue replacement", () => {
    const migration = loadMusicMigrations(resolve(repositoryRoot, "tunes/migrations"))
      .find(({ id }) => id === "0019_queue_visibility_control");
    expect(migration?.id).toBe("0019_queue_visibility_control");
    expect(migration?.sql).toMatch(/ADD COLUMN allow_queue_visibility BOOLEAN NOT NULL DEFAULT false/i);
    expect(migration?.sql).toMatch(/GRANT UPDATE\(allow_queue_visibility\) ON users TO music_runtime/i);
    expect(migration?.sql).not.toMatch(/DROP TABLE|DROP COLUMN/i);
  });

  it("adds one append-only public snapshot revision with the reviewed checksum and narrow runtime grant", () => {
    // Break caught: the public snapshot counter is missing, mutable history was
    // edited, or the runtime receives broader user-table authority than needed.
    const migrations = loadMusicMigrations(resolve(repositoryRoot, "tunes/migrations"));
    const migration = migrations.find(({ id }) => id === "0020_public_snapshot_revision");
    expect(migration).toMatchObject({
      id: "0020_public_snapshot_revision",
      checksum: "fcb3b932c7c5ea853bd14d8131bc100b898317bdd76c60e3f8386d4c8593ceee",
    });
    expect(migration?.sql).toMatch(/ADD COLUMN public_snapshot_revision BIGINT NOT NULL DEFAULT 0/i);
    expect(migration?.sql).toMatch(/GRANT UPDATE\(public_snapshot_revision\) ON users TO music_runtime/i);
    expect(migration?.sql).not.toMatch(/music_queue_revision|DROP TABLE|DROP COLUMN|GRANT UPDATE ON users/i);
    expect(migrations.find(({ id }) => id === "0018_transactional_queue_replacement")?.checksum)
      .toBe("f2afbacf1fea7edce6190620405d2b8ee7a50493f40eebdd00a8bee624b34461");
    expect(migrations.find(({ id }) => id === "0019_queue_visibility_control")?.checksum)
      .toBe("8f1889a1b5d9c2a292caded84cf64fd697629808b5eed07010b43f6d39eaa012");
  });

  it("moves the existing analytics receipt schema into one append-only admin migration", () => {
    const migration = loadMusicMigrations(resolve(repositoryRoot, "tunes/migrations"))
      .find(({ id }) => id === "0021_explorers_analytics_receipts");
    expect(migration).toMatchObject({
      id: "0021_explorers_analytics_receipts",
      checksum: "1affade4f5e897896bf1ba939f1975963b26d6c67ee131d5e83fef9af7bfb3ee",
    });
    expect(migration?.sql).toMatch(/CREATE TABLE explorers_analytics_receipts/i);
    expect(migration?.sql).toMatch(/CHECK \(status IN \('pending', 'committed', 'failed'\)\)/i);
    expect(migration?.sql).not.toMatch(/DROP TABLE|DROP COLUMN|ALTER TABLE/i);
  });

  it("uses canonical LF Git blobs as migration checksum authority on every checkout platform", () => {
    // Break caught: Git checks SQL out with CRLF, so the raw-text migration
    // loader produces a different journal checksum on Windows than Linux CI.
    const expected = [
      {
        id: "0018_transactional_queue_replacement",
        lf: "f2afbacf1fea7edce6190620405d2b8ee7a50493f40eebdd00a8bee624b34461",
        crlf: "52679c1bdbe2fde3f29312ccb060e563b1eb4beb09f8e4bcc133af55426bf291",
      },
      {
        id: "0019_queue_visibility_control",
        lf: "8f1889a1b5d9c2a292caded84cf64fd697629808b5eed07010b43f6d39eaa012",
        crlf: "04eab06a9f334b3e8174edf794c607344b5a00199d007a051dcf43e1809b4839",
      },
      {
        id: "0020_public_snapshot_revision",
        lf: "fcb3b932c7c5ea853bd14d8131bc100b898317bdd76c60e3f8386d4c8593ceee",
        crlf: "e1731f20761f37d76ba45694f991bd2439a7624cd23cba97df0f35a39b4b83e4",
      },
    ] as const;
    const migrations = new Map(loadMusicMigrations(resolve(repositoryRoot, "tunes/migrations"))
      .map((migration) => [migration.id, migration]));
    for (const authority of expected) {
      const path = `tunes/migrations/${authority.id}.sql`;
      const blob = execFileSync("git", ["show", `HEAD:${path}`], { cwd: repositoryRoot });
      const lf = blob.toString("utf8");
      const crlf = Buffer.from(lf.replace(/\r?\n/g, "\r\n"), "utf8");
      const checksum = (value: Buffer | string) => createHash("sha256").update(value).digest("hex");
      expect(lf).not.toContain("\r\n");
      expect(checksum(blob)).toBe(authority.lf);
      expect(checksum(crlf)).toBe(authority.crlf);
      expect(authority.crlf).not.toBe(authority.lf);
      expect(migrations.get(authority.id)?.checksum).toBe(authority.lf);
      expect(migrations.get(authority.id)?.sql).toBe(lf);
      const attributes = execFileSync("git", ["check-attr", "text", "eol", "--", path], {
        cwd: repositoryRoot,
        encoding: "utf8",
      });
      expect(attributes).toContain(`${path}: text: set`);
      expect(attributes).toContain(`${path}: eol: lf`);
      const normalizedObject = execFileSync("git", ["hash-object", "--path", path, "--stdin"], {
        cwd: repositoryRoot,
        encoding: "utf8",
        input: crlf,
      }).trim();
      const blobObject = execFileSync("git", ["rev-parse", `HEAD:${path}`], {
        cwd: repositoryRoot,
        encoding: "utf8",
      }).trim();
      expect(normalizedObject).toBe(blobObject);
    }
  });

  it("defines one explicit ordered deployment marker authority", () => {
    expect(DEPLOYABLE_MUSIC_MIGRATION_MARKERS).toEqual([
      "containment-no-schema-change",
      "0002_identity_lifecycle",
      "0003_identity_lifecycle_hardening",
      "0004_identity_delete_saga",
      "0005_resource_bound_deletion_history",
      "0006_numeric_identity_lock",
      "0007_identity_provider_snapshot",
      "0008_credential_revocation_operations",
      "0009_credential_revocation_history_immutability",
      "0010_least_privilege_runtime_role",
      "0011_durable_publication_idempotency",
      "0012_publication_replay_expiry_guard",
      "0013_publication_operation_database_clock",
      "0014_durable_reactivation_authority",
      "0015_publication_operation_archive",
      "0016_publication_operation_retention",
      "0017_publication_idempotency_key_retirement",
      "0018_transactional_queue_replacement",
      "0019_queue_visibility_control",
      "0020_public_snapshot_revision",
      "0021_explorers_analytics_receipts",
      "0022_explorers_identity",
      "0023_explorers_authorization",
      "0024_explorers_profile_media",
      "0025_explorers_media_attachment_guard",
      "0026_explorers_media_slot_compatibility",
      "0027_explorers_lifecycle",
      "0028_explorers_recovery_proof_retention",
      "0029_explorers_recommendations",
      "0030_explorers_media_purpose_guard",
      "0031_explorers_content_revision",
      "0032_explorers_owner_page_indexes",
      "0033_explorers_recommendation_display_overrides",
      "0034_explorers_books_provider_context", "0035_explorers_book_cover_import", "0036_explorers_analytics_events", "0037_explorers_movies_provider_context", "0038_explorers_movie_media", "0039_music_venue_account_ownership", "0040_canonical_music_venue_provisioning", "0041_canonical_music_venue_release", "0042_canonical_music_venue_release_function", "0043_explorers_apps_provider_context", "0044_explorers_products_offer_context", "0045_explorers_people_catalog", "0046_explorers_places_catalog", "0047_explorers_place_photo_media", "0048_explorers_place_location_aggregate", "0049_explorers_collection_location_links", "0050_explorers_guide_sections", "0051_explorers_launch_controls", "0052_canonical_music_numeric_retirement", "0053_explorers_taxonomy_catalogs", "0054_explorers_place_individual_pins", "0055_explorers_app_enrichment", "0056_explorers_app_enrichment_jobs", "0057_retire_music_category", "0058_explorers_place_photo_backfill", "0059_explorers_person_suppression_audit", "0060_explorers_guide_budget_tier", "0061_explorers_product_spec_order_budget_scale", "0062_explorers_handle_holds", "0063_explorers_open_library_books", "0064_explorers_game_details", "0065_explorers_collection_live_slug", "0066_explorers_list_redirects_and_delete", "0067_explorers_curated_taxonomy_catalogs", "0068_explorers_category_data_shape", "0069_explorers_guide_day_items", "0070_explorers_list_links", "0071_explorers_samples",
      "0072_super_admin_foundation", "0073_super_admin_operations", "0074_super_admin_metrics", "0075_super_admin_auth", "0076_super_admin_workspace", "0077_super_admin_visibility", "0078_super_admin_reviews", "0079_super_admin_decisions", "0080_super_admin_moderation", "0081_super_admin_seeding", "0082_super_admin_seed_identity", "0083_super_admin_seed_content", "0084_super_admin_seed_review", "0085_super_admin_content_browsing", "0086_super_admin_content_history", "0087_super_admin_content_actions", "0088_super_admin_content_publication", "0089_super_admin_activation_sources", "0090_super_admin_first_guest_publication", "0091_super_admin_daily_growth", "0092_super_admin_support_conversations", "0093_super_admin_growth_series", "0094_super_admin_live_support_associations", "0095_super_admin_support_history", "0096_super_admin_retained_activation", "0097_super_admin_support_timeline_preview", "0098_super_admin_games_rating_actions", "0099_super_admin_requester_conversation_preview", "0100_super_admin_requester_ordering_foundation", "0101_super_admin_live_requester_positions", "0102_super_admin_requester_conversation_pagination", "0103_super_admin_content_creation", "0104_super_admin_growth_breakdowns", "0105_super_admin_founder_draft_publication", "0106_super_admin_traffic_drilldown", "0107_super_admin_support_chat", "0108_super_admin_support_delivery", "0109_super_admin_activation_funnel", "0110_super_admin_inbox_operations", "0111_super_admin_profile_corrections",
    ]);
    expect(DEPLOYABLE_MUSIC_MIGRATION_MARKERS.map(musicMigrationMarkerRank)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76, 77, 78, 79, 80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 91, 92, 93, 94, 95, 96, 97, 98, 99, 100, 101, 102, 103, 104, 105, 106, 107, 108, 109, 110]);
    expect(musicMigrationMarkerRank("0053_explorers_taxonomy_catalogs")).toBe(52);
    expect(musicMigrationMarkerRank("0054_explorers_place_individual_pins")).toBe(53);
    expect(musicMigrationMarkerRank("0055_explorers_app_enrichment")).toBe(54);
    expect(musicMigrationMarkerRank("0056_explorers_app_enrichment_jobs")).toBe(55);
    expect(musicMigrationMarkerRank("0057_retire_music_category")).toBe(56);
    expect(musicMigrationMarkerRank("0058_explorers_place_photo_backfill")).toBe(57);
    expect(musicMigrationMarkerRank("0059_explorers_person_suppression_audit")).toBe(58);
    expect(musicMigrationMarkerRank("0060_explorers_guide_budget_tier")).toBe(59);
    expect(musicMigrationMarkerRank("0061_explorers_product_spec_order_budget_scale")).toBe(60);
    expect(musicMigrationMarkerRank("0062_explorers_handle_holds")).toBe(61);
    expect(musicMigrationMarkerRank("0063_explorers_open_library_books")).toBe(62);
    expect(musicMigrationMarkerRank("0064_explorers_game_details")).toBe(63);
    expect(musicMigrationMarkerRank("0065_explorers_collection_live_slug")).toBe(64);
    expect(musicMigrationMarkerRank("0066_explorers_list_redirects_and_delete")).toBe(65);
    expect(musicMigrationMarkerRank("0067_explorers_curated_taxonomy_catalogs")).toBe(66);
    expect(musicMigrationMarkerRank("0068_explorers_category_data_shape")).toBe(67);
    expect(musicMigrationMarkerRank("0069_explorers_guide_day_items")).toBe(68);
    expect(musicMigrationMarkerRank("0070_explorers_list_links")).toBe(69);
    expect(musicMigrationMarkerRank("0071_explorers_samples")).toBe(70);
    expect(musicMigrationMarkerRank("0072_super_admin_foundation")).toBe(71);
    expect(musicMigrationMarkerRank("0073_super_admin_operations")).toBe(72);
    expect(musicMigrationMarkerRank("0074_super_admin_metrics")).toBe(73);
    expect(musicMigrationMarkerRank("0076_super_admin_workspace")).toBe(75);
    expect(musicMigrationMarkerRank("0077_super_admin_visibility")).toBe(76);
    expect(musicMigrationMarkerRank("0078_super_admin_reviews")).toBe(77);
    expect(musicMigrationMarkerRank("0079_super_admin_decisions")).toBe(78);
    expect(musicMigrationMarkerRank("0080_super_admin_moderation")).toBe(79);
    expect(musicMigrationMarkerRank("0081_super_admin_seeding")).toBe(80);
    expect(musicMigrationMarkerRank("0082_super_admin_seed_identity")).toBe(81);
    expect(musicMigrationMarkerRank("0083_super_admin_seed_content")).toBe(82);
    expect(musicMigrationMarkerRank("0084_super_admin_seed_review")).toBe(83);
    expect(musicMigrationMarkerRank("0085_super_admin_content_browsing")).toBe(84);
    expect(musicMigrationMarkerRank("0086_super_admin_content_history")).toBe(85);
    expect(musicMigrationMarkerRank("0087_super_admin_content_actions")).toBe(86);
    expect(musicMigrationMarkerRank("0088_super_admin_content_publication")).toBe(87);
    expect(musicMigrationMarkerRank("0089_super_admin_activation_sources")).toBe(88);
    expect(musicMigrationMarkerRank("0090_super_admin_first_guest_publication")).toBe(89);
    expect(musicMigrationMarkerRank("0091_super_admin_daily_growth")).toBe(90);
    expect(musicMigrationMarkerRank("0092_super_admin_support_conversations")).toBe(91);
    expect(musicMigrationMarkerRank("0093_super_admin_growth_series")).toBe(92);
    expect(musicMigrationMarkerRank("0094_super_admin_live_support_associations")).toBe(93);
    expect(musicMigrationMarkerRank("0095_super_admin_support_history")).toBe(94);
    expect(musicMigrationMarkerRank("0096_super_admin_retained_activation")).toBe(95);
    expect(musicMigrationMarkerRank("0097_super_admin_support_timeline_preview")).toBe(96);
    expect(musicMigrationMarkerRank("0098_super_admin_games_rating_actions")).toBe(97);
    expect(musicMigrationMarkerRank("0099_super_admin_requester_conversation_preview")).toBe(98);
    expect(musicMigrationMarkerRank("0100_super_admin_requester_ordering_foundation")).toBe(99);
    expect(musicMigrationMarkerRank("0101_super_admin_live_requester_positions")).toBe(100);
    expect(musicMigrationMarkerRank("0102_super_admin_requester_conversation_pagination")).toBe(101);
    expect(musicMigrationMarkerRank("0103_super_admin_content_creation")).toBe(102);
    expect(musicMigrationMarkerRank("0104_super_admin_growth_breakdowns")).toBe(103);
    expect(musicMigrationMarkerRank("0105_super_admin_founder_draft_publication")).toBe(104);
    expect(musicMigrationMarkerRank("0106_super_admin_traffic_drilldown")).toBe(105);
    expect(musicMigrationMarkerRank("0107_super_admin_support_chat")).toBe(106);
    expect(musicMigrationMarkerRank("0108_super_admin_support_delivery")).toBe(107);
    expect(musicMigrationMarkerRank("0109_super_admin_activation_funnel")).toBe(108);
    expect(musicMigrationMarkerRank("0110_super_admin_inbox_operations")).toBe(109);
    expect(musicMigrationMarkerRank("9999_unknown")).toBeUndefined();
  });

  it("declares every manifested runtime table and the durable identity tombstone", () => {
    const manifest = JSON.parse(read("fixtures/db/music-runtime-table-manifest.json")) as { tables: Array<{ name: string }> };
    expect(manifest.tables).toHaveLength(107); // 107 = 104 + collection_slug_redirects (0066) + collection_list_links (0070) + sample_seeding_receipts (0071)
    const placesTables = ["places_collection_mutation_state", "places_pin_validation_dirty", "places_chunk_validation_dirty", "collection_place_pins", "place_pin_drafts", "place_pin_draft_chunks", "place_pin_draft_items"];
    const placesSql = read("tunes/migrations/0054_explorers_place_individual_pins.sql");
    expect([...placesSql.matchAll(/CREATE TABLE public\.([a-z_]+)/g)].map((match) => match[1])).toEqual(placesTables);
    for (const name of placesTables.slice(3)) expect(manifest.tables).toContainEqual(expect.objectContaining({ name, managedBy: "unmanaged-raw-sql" }));
    const controls = JSON.parse(read("fixtures/db/music-runtime-table-manifest.json")).migrationChain.controlTables;
    for (const name of placesTables.slice(0, 3)) expect(controls).toContain(name);
    expect(JSON.parse(read("fixtures/db/music-runtime-table-manifest.json")).controlTablePolicies).toEqual([
      { name: "places_collection_mutation_state", managedBy: "unmanaged-raw-sql", family: "security-audit", lifecycle: "cascade-on-collection-deletion" },
      { name: "places_pin_validation_dirty", managedBy: "unmanaged-raw-sql", family: "security-audit", lifecycle: "transaction-final-validation-delete" },
      { name: "places_chunk_validation_dirty", managedBy: "unmanaged-raw-sql", family: "security-audit", lifecycle: "transaction-final-validation-delete" },
    ]);
    expect((JSON.parse(read("fixtures/db/music-runtime-table-manifest.json")) as { migrationChain: { controlTables: string[] } })
      .migrationChain.controlTables).toContain("music_credential_revocation_operations");
    expect((JSON.parse(read("fixtures/db/music-runtime-table-manifest.json")) as { migrationChain: { controlTables: string[] } })
      .migrationChain.controlTables).toContain("music_publication_operations");
    expect((JSON.parse(read("fixtures/db/music-runtime-table-manifest.json")) as { migrationChain: { controlTables: string[] } })
      .migrationChain.controlTables).toContain("music_publication_operation_archive");
    const sql = loadMusicMigrations(resolve(repositoryRoot, "tunes/migrations")).map((migration) => migration.sql).join("\n");
    for (const { name } of manifest.tables) expect(sql).toMatch(new RegExp(`CREATE TABLE(?: IF NOT EXISTS)? (?:public\\.)?\\"?${name}\\"?`, "i"));
    expect(sql).toMatch(/CREATE TABLE music_identity_tombstones/i);
    expect(sql).toContain("strapi_user_document_id");
    expect(sql).toContain("strapi_account_document_id");
    expect(sql).toMatch(/music_identity_(?:tombstones|lifecycle_operations)[\s\S]*music_user_id/i);
    expect(sql).toMatch(/music_user_id[\s\S]*IS DISTINCT FROM[\s\S]*OLD\.music_user_id/i);
    expect(sql).toMatch(/tombstone\.music_user_id\s*=\s*p_user_id/i);
    expect(sql).toContain("guest_capability_hash");
    expect(sql).not.toMatch(/guest_capability(?:_plaintext|_token|_secret)\s+TEXT/i);
    expect(sql).toMatch(/CREATE TABLE music_credential_revocation_operations/i);
    expect(sql).toMatch(/operation_id[\s\S]*music_user_id[\s\S]*strapi_user_document_id[\s\S]*strapi_account_document_id/i);
    expect(sql).toMatch(/reason[\s\S]*expected_session_version[\s\S]*result_session_version[\s\S]*operation_state/i);
    expect(sql).toMatch(/BEFORE UPDATE OR DELETE ON music_credential_revocation_operations/i);
    expect(sql).toMatch(/credential revocation history is immutable/i);
    expect(sql).toMatch(/publication operation identity is immutable/i);
    expect(sql).toMatch(/CREATE TABLE music_publication_operation_archive/i);
    expect(sql).toMatch(/CREATE (?:OR REPLACE )?FUNCTION music_lookup_publication_operation_archive/i);
    expect(sql).toMatch(/CREATE (?:OR REPLACE )?FUNCTION music_compact_publication_operations/i);
    expect(sql).toMatch(/REVOKE ALL[\s\S]*music_publication_operation_archive[\s\S]*FROM music_runtime/i);
    expect(sql).toMatch(/CREATE TABLE music_reactivation_tokens/i);
    expect(sql).toMatch(/token_hash\s+TEXT\s+PRIMARY KEY/i);
    expect(sql).toMatch(/expires_at\s+TIMESTAMPTZ/i);
    expect(sql).toMatch(/lease_owner\s+UUID/i);
    expect(sql).toMatch(/consumed_at\s+TIMESTAMPTZ/i);
    expect(sql).toMatch(/REVOKE DELETE[\s\S]*music_identity_tombstones[\s\S]*music_reactivation_tokens/i);
    expect(sql).not.toMatch(/music_reactivation_tokens[\s\S]{0,800}\bemail\b/i);
  });

  it("keeps startup schema-free and makes the same-image gate run the real chain", () => {
    const storage = read("tunes/server/storage.ts");
    const packageJson = read("tunes/package.json");
    const compose = read("docker-compose.yml");
    const gate = read("tunes/server/deployment/run-migration-gate.ts");
    expect(storage).toContain("createTableIfMissing: false");
    expect(storage).not.toContain("createTableIfMissing: true");
    expect(packageJson).not.toContain("drizzle-kit push");
    expect(compose).toContain("dist/server/deployment/run-migration-gate.js");
    expect(compose).toContain("dist/server/deployment/run-registration-compat.js");
    expect(compose).toContain("MUSIC_MIGRATION_MARKER:");
    expect(compose).toContain(EXPECTED_MUSIC_MIGRATION_ID);
    expect(gate).toContain("migrateMusicDatabase");
    expect(gate).not.toContain("containment-no-schema-change");
    expect((JSON.parse(packageJson).scripts.build as string)).toContain("server/deployment/run-registration-compat.ts");
  });

  it("has one native registration handler and tombstones it before auth route registration", () => {
    const serverRoot = resolve(repositoryRoot, "tunes/server");
    const productionSources = readdirSync(serverRoot, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(".ts") && !entry.parentPath.replaceAll("\\", "/").includes("/test"))
      .map((entry) => readFileSync(resolve(entry.parentPath, entry.name), "utf8"))
      .join("\n");
    expect(productionSources.match(/\.post\(\s*["']\/api\/register["']/g)).toHaveLength(1);
    const routeIndex = read("tunes/server/routes/index.ts");
    expect(routeIndex.indexOf("setupNativeSessionContainment(app)")).toBeLessThan(routeIndex.indexOf("setupAuthRoutes(app)"));
    expect(read("tunes/server/security-containment.ts")).toMatch(/req\.method === "POST" && isNativeRegistrationPath\(req\.path\)[\s\S]*LEGACY_IDENTITY_ROUTE_REMOVED/);
    expect(read("tunes/server/registration-route-contract.ts")).toContain("/^\\/[aA][pP][iI]\\/[rR][eE][gG][iI][sS][tT][eE][rR]\\/?$/");
  });

  it("runs the PostgreSQL 15 integration chain in authoritative image CI", () => {
    const job = parseYaml(read(".github/workflows/tunes.yml")).jobs["build-test-scan-push"];
    const step = job.steps.find((candidate: any) => candidate.name === "Test Tunes");
    expect(step.workingDirectory ?? step["working-directory"]).toBe("tunes");
    expect(step.run.trim().split(/\r?\n/).map((line: string) => line.trim())).toEqual([
      "npm ci --legacy-peer-deps",
      "node node_modules/tsx/dist/cli.mjs scripts/music-image-ci-tests.ts",
    ]);
    expect(job.services).toBeUndefined();
    expect(job.env?.DATABASE_URL_TEST).toBeUndefined();
    expect(step.env.DATABASE_URL_TEST).toBeUndefined();
    expect(IMAGE_TEST_COMMANDS[1]).toEqual(["run", "test:integration"]);
    const authority = { port: 51643, containerId: "a".repeat(64), commit: "b".repeat(40),
      imageId: `sha256:${"c".repeat(64)}`, contextHost: "unix:///var/run/docker.sock", owned: true as const };
    const environment = imageTestEnvironment({}, authority, "fixture-password");
    expect(environment.MUSIC_C3_POSTGRES_TEST).toBe("1");
    expect(environment.DATABASE_URL_TEST).toBe("postgresql://music_migrator:fixture-password@127.0.0.1:51643/music_fixture");
    expect(environment.MUSIC_C10_STANDALONE_POSTGRES_ACK).toBe("C10_LABELED_LOCAL_PG15");
    expect(parseC10StandalonePostgresAuthority(environment)).toEqual({
      port: authority.port, containerId: authority.containerId, commit: authority.commit,
    });
    const inspect = { Id: authority.containerId, Name: `/music-c10-qualification-${authority.commit.slice(0, 7)}-pg15`,
      Image: authority.imageId, Config: { Image: "postgres:15-alpine", Labels: {
        "com.explorers.music.c10-qualification": "true", "com.explorers.music.owner": "task10",
        "com.explorers.music.commit": authority.commit } }, State: { Running: true, Health: { Status: "healthy" } },
      HostConfig: { PortBindings: { "5432/tcp": [{ HostIp: "127.0.0.1", HostPort: String(authority.port) }] } } };
    expect(validateC10StandalonePostgresInspect(authority, { ...authority, inspect }).imageId).toBe(authority.imageId);
    expect(() => validateC10StandalonePostgresInspect(authority, { ...authority,
      inspect: { ...inspect, Config: { ...inspect.Config, Image: "postgres:16-alpine" } } })).toThrow(/owned PG15/);
    expect(() => parseC10StandalonePostgresAuthority({ ...environment, MUSIC_C10_STANDALONE_POSTGRES_PORT: "55432" })).toThrow(/reserved/);
    expect(() => imageTestEnvironment({ DATABASE_URL_TEST: environment.DATABASE_URL_TEST }, authority, "fixture-password")).toThrow(/ambient/);
  });

  it("permits a loopback-only Strapi host-port override for full fixture rehearsal", () => {
    const compose = read("docker-compose.music-test.yml");
    const smoke = read("tunes/scripts/music-smoke.ts");
    expect(compose).toContain("127.0.0.1:${MUSIC_STRAPI_HOST_PORT:-51337}:1337");
    expect(smoke).toContain('process.env.MUSIC_STRAPI_HOST_PORT ?? "51337"');
    expect(compose).toContain("STRAPI_URL: http://strapi:1337");
  });

  it("builds the disposable Tunes image once and runs migration from that image", () => {
    const compose = parseYaml(read("docker-compose.music-test.yml"));
    expect(compose.services.tunes.image).toBe(compose.services["tunes-migrate"].image);
    expect(compose.services.tunes.build).toBeDefined();
    expect(compose.services["tunes-migrate"].build).toBeUndefined();
    expect(compose.services["tunes-migrate"].command).toEqual([
      "node",
      "dist/server/deployment/run-migration-gate.js",
    ]);
  });

  it("rejects non-fixture, ambient, and unresolved reset/migration targets", () => {
    const valid = {
      databaseUrlTest: "postgresql://music:music@127.0.0.1:55432/music_fixture",
      composeProject: "explorers-music-fixture",
      confirmation: "RESET explorers-music-fixture/music_fixture",
    };
    expect(validateDisposableDatabaseTarget(valid)).toMatchObject({ host: "127.0.0.1", port: 55432, database: "music_fixture" });
    for (const candidate of [
      { ...valid, databaseUrlTest: "postgresql://music:music@db:5432/music_fixture" },
      { ...valid, databaseUrlTest: "postgresql://music:music@127.0.0.1:55432/production" },
      { ...valid, composeProject: "explorers-production" },
      { ...valid, confirmation: "yes" },
      { ...valid, databaseUrl: "postgresql://owner:secret@production.example/music" },
    ]) expect(() => validateDisposableDatabaseTarget(candidate)).toThrow();
  });

  it("computes the checksum from exact bytes, not a caller-supplied value", () => {
    const original = createMigrationDefinition("0003_example", "SELECT 1;\n");
    const modified = createMigrationDefinition("0003_example", "SELECT 2;\n");
    expect(original.checksum).not.toBe(modified.checksum);
  });

  it("rejects any non-production chain before opening a database connection", async () => {
    const production = loadMusicMigrations(resolve(repositoryRoot, "tunes/migrations"));
    const appended = createMigrationDefinition(`${String(Number(production.at(-1)!.id.slice(0,4))+1).padStart(4,'0')}_unapproved`, "SELECT 1;\n");
    const connect = vi.fn();
    await expect(migrateMusicDatabase({ connect } as never, { migrations: [...production, appended] }))
      .rejects.toThrow(/exact production migration chain/i);
    expect(connect).not.toHaveBeenCalled();
  });
});
