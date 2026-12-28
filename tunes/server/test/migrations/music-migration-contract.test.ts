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
    expect(EXPECTED_MUSIC_MIGRATION_ID).toBe("0130_trip_top_picks");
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
      "0072_phase1_commands",
      "0073_phase1_access",
      "0074_phase1_viewer",
      "0075_phase1_policy",
      "0076_phase1_delivery",
      "0077_phase1_sharing",
      "0078_phase1_claims",
      "0079_phase1_purge",
      "0080_phase1_retirement",
      "0081_phase1_categories",
      "0082_phase1_subjects",
      "0083_phase1_catalog",
      "0084_phase1_recommend",
      "0085_phase1_connections",
      "0086_phase1_saved",
      "0087_phase1_offerings",
      "0088_phase1_runs",
      "0089_phase1_participation",
      "0090_phase1_participant_invites",
      "0091_phase1_commitments",
      "0092_phase1_guide_v3",
      "0093_phase1_trips",
      "0094_phase1_trip_plan_pages",
      "0095_phase1_guide_copy_credit",
      "0096_phase1_trip_scoped_sources",
      "0097_phase1_trip_itinerary",
      "0098_phase1_trip_recommendations",
      "0099_phase1_trip_link_picker",
      "0100_guide_budget_estimate_consent",
      "0101_guide_public_sections",
      "0102_trip_public_sections",
      "0103_trip_source_list_projection",
      "0104_trip_end_early",
      "0105_trip_public_overview",
      "0106_trip_meeting_access",
      "0107_trip_replace_hosted_link",
      "0108_trip_day_move_to",
      "0109_trip_day_swap",
      "0110_trip_duplicate_day",
      "0111_trip_cover",
      "0112_trip_group_origin",
      "0113_trip_source_cover",
      "0114_trip_cover_itinerary_metadata",
      "0115_trip_destinations",
      "0116_guide_final_stop_invariant",
      "0117_trip_related_lists",
      "0118_guide_legacy_mapped_stop_trigger",
      "0119_trip_source_related_lists",
      "0120_guide_owner_list_items",
      "0121_trip_lifecycle",
      "0122_trip_listing_cards",
      "0123_trip_owner_guest_counts",
      "0124_trip_create_departure",
      "0125_guide_related_post",
      "0126_trip_guest_extra_costs",
      "0127_trip_stay_checkout",
      "0128_trip_stop_photos",
      "0129_trip_profile_discovery",
      "0130_trip_top_picks",
    ]);
    expect(EXPECTED_MUSIC_MIGRATION_ID).toBe(migrations.at(-1)?.id);
    expect(migrations.every(({ checksum }) => /^[a-f0-9]{64}$/.test(checksum))).toBe(true);
    expect(() => loadMusicMigrations(resolve(repositoryRoot, "tunes/server/test/fixtures/migrations-missing"))).toThrow();
  });
  it("extends only the owner Trip list with source Guide and cancellation metadata",()=>{
    const migration=loadMusicMigrations(resolve(repositoryRoot,"tunes/migrations"))
      .find(({id})=>id==="0103_trip_source_list_projection");
    expect(migration?.sql).toMatch(/CREATE OR REPLACE FUNCTION public\.phase1_list_trips\(sid text\)/i);
    expect(migration?.sql).toMatch(/FROM public\.phase1_trip_principal\(sid\)/i);
    expect(migration?.sql).toMatch(/'sourceGuideId',q\.source_guide_id/i);
    expect(migration?.sql).toMatch(/'cancelled',q\.cancelled_at IS NOT NULL/i);
    expect(migration?.sql).toMatch(/LIMIT 50/i);
    expect(migration?.sql).toMatch(/REVOKE ALL ON FUNCTION public\.phase1_list_trips\(text\) FROM PUBLIC,music_runtime/i);
    expect(migration?.sql).toMatch(/GRANT EXECUTE ON FUNCTION public\.phase1_list_trips\(text\) TO music_runtime/i);
    expect(migration?.sql).not.toMatch(/SECURITY DEFINER SET search_path=public/i);
  });

  it("adds a revision-checked End early command and distinct authorized guest event",()=>{
    const sql=loadMusicMigrations(resolve(repositoryRoot,"tunes/migrations"))
      .find(({id})=>id==="0104_trip_end_early")?.sql??"";
    expect(sql).toMatch(/tr\.starts_at>clock_timestamp\(\)/i);
    expect(sql).toMatch(/phase1_policy\('target',target,uid,sid,NULL\)/i);
    expect(sql).toMatch(/ended_early_at IS NULL/i);
    expect(sql).toMatch(/ev\.event_type='ended_early'.*p\.admissions_paused/s);
    expect(sql).toMatch(/'ended_early'/i);
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.phase1_end_trip_early/i);
  });

  it("adds only validated public-safe Trip overview fields to the chained owner writer and projection",()=>{
    const sql=loadMusicMigrations(resolve(repositoryRoot,"tunes/migrations"))
      .find(({id})=>id==="0105_trip_public_overview")?.sql??"";
    expect(sql).toMatch(/ADD COLUMN overview jsonb NOT NULL/i);
    expect(sql).toMatch(/phase1_trip_overview_valid/i);
    expect(sql).toMatch(/summary.*relatedPostUrl.*included.*excluded.*optional/s);
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\.phase1_update_trip/i);
    expect(sql).toMatch(/phase1_trip_principal\(sid\)/i);
    expect(sql).toMatch(/confirmScheduleChange/i);
    expect(sql).toMatch(/phase1_enqueue\(action.*'schedule'/s);
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\.phase1_trip_summary/i);
    expect(sql).toMatch(/'overview',tr\.overview/i);
    expect(sql).toMatch(/NEW\.public_sections,NEW\.overview,NEW\.cancelled_at/i);
  });
  it("stores meeting details separately and returns them only to the authorized meeting audience",()=>{
    const sql=loadMusicMigrations(resolve(repositoryRoot,"tunes/migrations"))
      .find(({id})=>id==="0106_trip_meeting_access")?.sql??"";
    expect(sql).toMatch(/ADD COLUMN meeting jsonb NOT NULL/i);
    expect(sql).toMatch(/detailAudience.*confirmed/i);
    expect(sql).toMatch(/q\.state='confirmed'/i);
    expect(sql).toMatch(/NEW\.meeting/i);
    expect(sql).toMatch(/meeting=CASE/i);
    expect(sql).toMatch(/phase1_trip_meeting_valid/i);
    expect(sql).toMatch(/phase1_update_trip/i);
    expect(sql).toMatch(/phase1_trip_summary/i);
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
      "0072_phase1_commands",
      "0073_phase1_access",
      "0074_phase1_viewer",
      "0075_phase1_policy",
      "0076_phase1_delivery",
      "0077_phase1_sharing",
      "0078_phase1_claims",
      "0079_phase1_purge",
      "0080_phase1_retirement",
      "0081_phase1_categories",
      "0082_phase1_subjects",
      "0083_phase1_catalog",
      "0084_phase1_recommend",
      "0085_phase1_connections",
      "0086_phase1_saved",
      "0087_phase1_offerings",
      "0088_phase1_runs",
      "0089_phase1_participation",
      "0090_phase1_participant_invites",
      "0091_phase1_commitments",
      "0092_phase1_guide_v3",
      "0093_phase1_trips",
      "0094_phase1_trip_plan_pages",
      "0095_phase1_guide_copy_credit",
      "0096_phase1_trip_scoped_sources",
      "0097_phase1_trip_itinerary",
      "0098_phase1_trip_recommendations",
      "0099_phase1_trip_link_picker",
      "0100_guide_budget_estimate_consent",
      "0101_guide_public_sections",
      "0102_trip_public_sections",
      "0103_trip_source_list_projection",
      "0104_trip_end_early",
      "0105_trip_public_overview",
      "0106_trip_meeting_access",
      "0107_trip_replace_hosted_link",
      "0108_trip_day_move_to",
      "0109_trip_day_swap",
      "0110_trip_duplicate_day",
      "0111_trip_cover",
      "0112_trip_group_origin",
      "0113_trip_source_cover",
      "0114_trip_cover_itinerary_metadata",
      "0115_trip_destinations",
      "0116_guide_final_stop_invariant",
      "0117_trip_related_lists",
      "0118_guide_legacy_mapped_stop_trigger",
      "0119_trip_source_related_lists",
      "0120_guide_owner_list_items",
      "0121_trip_lifecycle",
      "0122_trip_listing_cards",
      "0123_trip_owner_guest_counts",
      "0124_trip_create_departure",
      "0125_guide_related_post",
      "0126_trip_guest_extra_costs",
      "0127_trip_stay_checkout",
      "0128_trip_stop_photos",
      "0129_trip_profile_discovery",
      "0130_trip_top_picks",
    ]);
    expect(DEPLOYABLE_MUSIC_MIGRATION_MARKERS.map(musicMigrationMarkerRank)).toEqual(Array.from({length: DEPLOYABLE_MUSIC_MIGRATION_MARKERS.length},(_,index)=>index));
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
    expect(musicMigrationMarkerRank("0072_phase1_commands")).toBe(71);
    expect(musicMigrationMarkerRank("0073_phase1_access")).toBe(72);
    expect(musicMigrationMarkerRank("0074_phase1_viewer")).toBe(73);
    expect(musicMigrationMarkerRank("0075_phase1_policy")).toBe(74);
    expect(musicMigrationMarkerRank("0076_phase1_delivery")).toBe(75);
    expect(musicMigrationMarkerRank("0077_phase1_sharing")).toBe(76);
    expect(musicMigrationMarkerRank("0078_phase1_claims")).toBe(77);
    expect(musicMigrationMarkerRank("0079_phase1_purge")).toBe(78);
    expect(musicMigrationMarkerRank("0080_phase1_retirement")).toBe(79);
    expect(musicMigrationMarkerRank("0081_phase1_categories")).toBe(80);
    expect(musicMigrationMarkerRank("0082_phase1_subjects")).toBe(81);
    expect(musicMigrationMarkerRank("0083_phase1_catalog")).toBe(82);
    expect(musicMigrationMarkerRank("0084_phase1_recommend")).toBe(83);
    expect(musicMigrationMarkerRank("0085_phase1_connections")).toBe(84);
    expect(musicMigrationMarkerRank("0086_phase1_saved")).toBe(85);
    expect(musicMigrationMarkerRank("0087_phase1_offerings")).toBe(86);
    expect(musicMigrationMarkerRank("0088_phase1_runs")).toBe(87);
    expect(musicMigrationMarkerRank("0089_phase1_participation")).toBe(88);
    expect(musicMigrationMarkerRank("0090_phase1_participant_invites")).toBe(89);
    expect(musicMigrationMarkerRank("0091_phase1_commitments")).toBe(90);
    expect(musicMigrationMarkerRank("0092_phase1_guide_v3")).toBe(91);
    expect(musicMigrationMarkerRank("0093_phase1_trips")).toBe(92);
    expect(musicMigrationMarkerRank("0094_phase1_trip_plan_pages")).toBe(93);
    expect(musicMigrationMarkerRank("0095_phase1_guide_copy_credit")).toBe(94);
    expect(musicMigrationMarkerRank("0096_phase1_trip_scoped_sources")).toBe(95);
    expect(musicMigrationMarkerRank("0097_phase1_trip_itinerary")).toBe(96);
    expect(musicMigrationMarkerRank("0099_phase1_trip_link_picker")).toBe(98);
    expect(musicMigrationMarkerRank("9999_unknown")).toBeUndefined();
  });

  it("declares every manifested runtime table and the durable identity tombstone", () => {
    const manifest = JSON.parse(read("fixtures/db/music-runtime-table-manifest.json")) as { tables: Array<{ name: string }> };
    expect(manifest.tables).toHaveLength(151);
    for (const name of ["connected_items","place_menu_items","trip_related_lists"]) expect(manifest.tables).toContainEqual(expect.objectContaining({name,lifecycle:"delete-with-parent"}));
    for (const name of [
      "access_grants", "binding_history", "change_events", "claim_authorities", "claim_proofs", "content_targets",
      "deliveries", "invitations", "profile_claims", "profile_editions", "resource_access", "share_links",
    ]) expect(manifest.tables).toContainEqual(expect.objectContaining({name, managedBy: "unmanaged-raw-sql"}));
    expect(manifest.tables).toContainEqual({
      name: "command_receipts", managedBy: "unmanaged-raw-sql", family: "security-audit", lifecycle: "retire-response",
    });
    const placesTables = ["places_collection_mutation_state", "places_pin_validation_dirty", "places_chunk_validation_dirty", "collection_place_pins", "place_pin_drafts", "place_pin_draft_chunks", "place_pin_draft_items"];
    const placesSql = read("tunes/migrations/0054_explorers_place_individual_pins.sql");
    expect([...placesSql.matchAll(/CREATE TABLE public\.([a-z_]+)/g)].map((match) => match[1])).toEqual(placesTables);
    for (const name of placesTables.slice(3)) expect(manifest.tables).toContainEqual(expect.objectContaining({ name, managedBy: "unmanaged-raw-sql" }));
    const controls = JSON.parse(read("fixtures/db/music-runtime-table-manifest.json")).migrationChain.controlTables;
    for (const name of placesTables.slice(0, 3)) expect(controls).toContain(name);
    for (const name of ["phase1_policy_exceptions", "phase1_policy_progress", "phase1_policy_state", "phase1_subject_state", "phase1_subject_quarantine", "phase1_delivery_state"]) {
      expect(controls).toContain(name);
      expect(manifest.tables.map(table => table.name)).not.toContain(name);
    }
    expect(JSON.parse(read("fixtures/db/music-runtime-table-manifest.json")).controlTablePolicies).toEqual([
      { name: "places_collection_mutation_state", managedBy: "unmanaged-raw-sql", family: "security-audit", lifecycle: "cascade-on-collection-deletion" },
      { name: "places_pin_validation_dirty", managedBy: "unmanaged-raw-sql", family: "security-audit", lifecycle: "transaction-final-validation-delete" },
      { name: "places_chunk_validation_dirty", managedBy: "unmanaged-raw-sql", family: "security-audit", lifecycle: "transaction-final-validation-delete" },
      { name: "phase1_policy_exceptions", managedBy: "unmanaged-raw-sql", family: "security-audit", lifecycle: "delete-with-parent" },
      { name: "phase1_policy_progress", managedBy: "unmanaged-raw-sql", family: "security-audit", lifecycle: "retain-policy" },
      { name: "phase1_policy_state", managedBy: "unmanaged-raw-sql", family: "security-audit", lifecycle: "retain-policy" },
      { name: "phase1_subject_state", managedBy: "unmanaged-raw-sql", family: "security-audit", lifecycle: "retain-policy" },
      { name: "phase1_subject_quarantine", managedBy: "unmanaged-raw-sql", family: "security-audit", lifecycle: "delete-with-parent" },
      { name: "phase1_commitment_write_fences", managedBy: "unmanaged-raw-sql", family: "security-audit", lifecycle: "transaction-final-validation-delete" },
      { name: "phase1_delivery_state", managedBy: "unmanaged-raw-sql", family: "security-audit", lifecycle: "retain-policy" },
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
