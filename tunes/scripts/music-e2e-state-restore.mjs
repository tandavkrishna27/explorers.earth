import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const dockerExecutable = process.platform === "win32" ? "docker.exe" : "docker";
export const MUSIC_FIXTURE_DATA_DUMP_MAX_BYTES = 128 * 1024 * 1024;
const fixtureContainerLabels = Object.freeze({
  "com.explorers.music.fixture": "true",
  "com.explorers.music.project": "explorers-music-fixture",
  "com.docker.compose.project": "explorers-music-fixture",
  "com.docker.compose.service": "postgres",
  "com.docker.compose.container-number": "1",
  "com.docker.compose.oneoff": "False",
});

function checkedRuntimeInventory() {
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(resolve(
      import.meta.dirname, "../../fixtures/db/music-runtime-table-manifest.json",
    ), "utf8"));
  } catch { throw new Error("frozen fixture restore inventory is invalid"); }
  const chain = manifest?.migrationChain;
  const baseTables = Array.isArray(manifest?.tables) ? manifest.tables.map((entry) => entry?.name) : [];
  const controlTables = Array.isArray(chain?.controlTables) ? chain.controlTables : [];
  const files = Array.isArray(chain?.files) ? chain.files : [];
  const validIdentifier = (value) => typeof value === "string" && /^[a-z][a-z0-9_]{0,62}$/.test(value);
  const validMigrationId = (value) => typeof value === "string" && /^\d{4}_[a-z0-9_]+$/.test(value);
  const migrationIds = files.map((file) => (
    typeof file === "string" ? /^(\d{4}_[a-z0-9_]+)\.sql$/.exec(file)?.[1] : undefined
  ));
  if (manifest?.schemaVersion !== "music-runtime-table-manifest/v1"
      || chain?.engine !== "postgresql-15" || !validMigrationId(chain?.expectedId)
      || baseTables.length === 0 || controlTables.length === 0 || migrationIds.length === 0
      || !baseTables.every(validIdentifier) || !controlTables.every(validIdentifier)
      || !migrationIds.every(validMigrationId)
      || new Set(baseTables).size !== baseTables.length
      || new Set(controlTables).size !== controlTables.length
      || new Set(migrationIds).size !== migrationIds.length
      || migrationIds.at(-1) !== chain.expectedId
      || [...migrationIds].sort().join("\0") !== migrationIds.join("\0")) {
    throw new Error("frozen fixture restore inventory is invalid");
  }
  return {
    tables: [...new Set([...baseTables, ...controlTables])].sort(),
    migrationIds,
  };
}

const runtimeInventory = checkedRuntimeInventory();
export const MUSIC_FIXTURE_TABLES = Object.freeze(runtimeInventory.tables);
export const MUSIC_FIXTURE_MIGRATION_IDS = Object.freeze(runtimeInventory.migrationIds);

const policyTriggers = Object.freeze([
  ...["creator_accounts", "collections", "entities", "recommendations"].map(table =>
    Object.freeze({table, name: "phase1_mirror_parent", enabled: "O", type: table==="collections"?21:29})),
  ...["collection_items", "collection_list_links", "collection_media", "guide_collection_details", "guide_sections", "place_collection_details"].map(table =>
    Object.freeze({table, name: "phase1_mirror_membership", enabled: "O", type: 29})),
]);

const revisionTriggers = Object.freeze([
  Object.freeze({table:'collection_place_pins',name:'collection_place_pins_revision',enabled:'O',type:29,function:'explorers_place_pins_revision'}),
  ...['collections','recommendations','collection_items','collection_media','recommendation_media','recommendation_display_overrides','book_recommendation_context','recommendation_book_covers','recommendation_movie_media','movie_recommendation_context','recommendation_taxonomy','category_recommendation_pins','account_category_pin_state','recommendation_app_screenshots','product_recommendation_context','place_recommendation_context','recommendation_place_photos','place_collection_details','collection_location_links','guide_collection_details','guide_sections','collection_list_links'].flatMap(table =>
    [['insert',4],['update',16],['delete',8]].map(([event,type]) => Object.freeze({
      table,name:`${table}_content_revision_${event}`,enabled:'O',type,
      function:`explorers_content_revision_${event}`,
    }))),
  // Migration 0050 registers photos by immutable block membership: INSERT/DELETE only.
  ...[['insert',4],['delete',8]].map(([event,type]) => Object.freeze({
    table:'guide_section_photos',name:`guide_section_photos_content_revision_${event}`,enabled:'O',type,
    function:`explorers_content_revision_${event}`,
  })),
  Object.freeze({table:'creator_accounts',name:'creator_accounts_content_revision_lifecycle',enabled:'O',type:17,function:'explorers_content_revision_lifecycle'}),
]);
export const MUSIC_FIXTURE_TRIGGER_FINGERPRINTS = Object.freeze([
  Object.freeze({"table":"experience_entity_details","name":"phase1_experience_identity","enabled":"O","type":23}),
  Object.freeze({"table":"connected_items","name":"check_connected_item","enabled":"O","type":7}),
  Object.freeze({"table":"collection_items","name":"lock_copy_member","enabled":"O","type":23}),
  Object.freeze({"table":"collection_items","name":"order_copy_member","enabled":"O","type":21}),
  Object.freeze({"table":"copied_entries","name":"guard_copy_entry","enabled":"O","type":23}),
  Object.freeze({"table":"copied_entries","name":"lock_copy_reference","enabled":"O","type":23}),
  Object.freeze({"table":"copied_entries","name":"order_copy_reference","enabled":"O","type":21}),
  Object.freeze({"table":"copy_sources","name":"guard_copy_source","enabled":"O","type":23}),
  Object.freeze({"table":"saved","name":"phase1_detach_saved","enabled":"O","type":19}),
  Object.freeze({"table":"place_menu_items","name":"check_place_menu_item","enabled":"O","type":7}),
  Object.freeze({"table":"experience_media","name":"experience_asset_guard","enabled":"O","type":23}),
  Object.freeze({"table":"experience_offerings","name":"phase1_offering_identity","enabled":"O","type":23}),
  Object.freeze({"table":"account_lifecycle_operations","name":"phase1_purge_attendance","enabled":"O","type":17}),
  Object.freeze({"table":"experience_offerings","name":"phase1_purge_attendance","enabled":"O","type":11}),
  Object.freeze({"table":"experience_runs","name":"phase1_sync_pool","enabled":"O","type":21}),
  Object.freeze({"table":"experience_sessions","name":"phase1_sync_pool","enabled":"O","type":21}),
  Object.freeze({"table":"participation_targets","name":"phase1_guard_pool","enabled":"O","type":23}),
  Object.freeze({"table":"participations","name":"phase1_count_seat","enabled":"O","type":29}),
  Object.freeze({"table":"resource_access","name":"phase1_protect_commitment_visibility","enabled":"O","type":19}),
  Object.freeze({"table":"guide_sections","name":"phase1_guide_section_entry_registry","enabled":"O","type":21}),
  Object.freeze({"table":"collections","name":"phase1_drop_trip_before_copy","enabled":"O","type":11}),
  Object.freeze({"table":"collections","name":"phase1_guard_trip_copy","enabled":"O","type":19}),
  Object.freeze({"table":"collections","name":"phase1_mirror_collection_delete","enabled":"O","type":9}),
  Object.freeze({"table":"content_targets","name":"phase1_guard_trip_copy","enabled":"O","type":7}),
  Object.freeze({"table":"trips","name":"phase1_sync_trip_pool","enabled":"O","type":21}),
  Object.freeze({"table":"trips","name":"phase1_trip_identity","enabled":"O","type":23}),
  Object.freeze({"table":"guide_entry_refs","name":"phase1_guide_entry_registry","enabled":"O","type":29}),
  Object.freeze({"table":"guide_entry_refs","name":"phase1_guard_guide_entry_ref","enabled":"O","type":31}),
  Object.freeze({"table":"guide_entry_refs","name":"phase1_redact_guide_entry_ref","enabled":"O","type":17}),
  Object.freeze({"table":"experience_runs","name":"phase1_date_identity","enabled":"O","type":23}),
  Object.freeze({"table":"experience_runs","name":"phase1_run_bounds","enabled":"O","type":17}),
  Object.freeze({"table":"experience_sessions","name":"phase1_date_identity","enabled":"O","type":23}),
  Object.freeze({"table":"experience_steps","name":"phase1_outline_day","enabled":"O","type":23}),
  Object.freeze({"table":"media_assets","name":"experience_asset_reverse","enabled":"O","type":19}),
  Object.freeze({"table":"experience_assignments","name":"experience_provider_reverse","enabled":"O","type":27}),
  Object.freeze({table:"phase1_subject_state",name:"phase1_guard_cutover",enabled:"O",type:19}),
  Object.freeze({"table":"recommendations","name":"phase1_guard_parent","enabled":"O","type":19}),
  Object.freeze({"table":"collection_items","name":"phase1_guard_member","enabled":"O","type":19}),
  Object.freeze({"table":"recommendation_subjects","name":"phase1_guard_subject","enabled":"O","type":31}),
  Object.freeze({"table":"live_endorsements","name":"phase1_guard_live","enabled":"O","type":19}),
  Object.freeze({"table":"collections","name":"phase1_sync_list","enabled":"O","type":17}),
  Object.freeze({"table":"recommendations","name":"phase1_sync_item","enabled":"O","type":21}),
  Object.freeze({"table":"collection_items","name":"phase1_sync_member","enabled":"O","type":21}),
  Object.freeze({"table":"collections","name":"phase1_live_list","enabled":"O","type":17}),
  Object.freeze({"table":"recommendations","name":"phase1_live_item","enabled":"O","type":21}),
  Object.freeze({"table":"collection_items","name":"phase1_live_member","enabled":"O","type":29}),
  Object.freeze({"table":"recommendation_subjects","name":"phase1_live_subject","enabled":"O","type":29}),
  Object.freeze({"table":"live_endorsements","name":"phase1_live_guard","enabled":"O","type":29}),
  Object.freeze({ table: "account_music_identity", name: "account_music_identity_immutable", enabled: "O", type: 19 }),
  Object.freeze({ table: "account_music_identity", name: "account_music_identity_owner_retained", enabled: "O", type: 9 }),
  Object.freeze({ table: "users", name: "users_music_venue_owned", enabled: "O", type: 21 }),
  Object.freeze({ table: "canonical_music_numeric_retirements", name: "canonical_music_numeric_retirement_insert", enabled: "O", type: 7 }),
  Object.freeze({ table: "canonical_music_numeric_retirements", name: "canonical_music_numeric_retirement_immutable", enabled: "O", type: 27 }),
  Object.freeze({ table: "users", name: "users_music_numeric_id_immutable", enabled: "O", type: 19 }),
  Object.freeze({ table: "auth_session", name: "auth_session_version_before_insert", enabled: "O", type: 7 }),
  Object.freeze({ table: "collection_media", name: "collection_media_ready_guard", enabled: "O", type: 21 }),
  Object.freeze({ table: "entities", name: "entity_recommendation_kind_guard", enabled: "O", type: 17 }),
  Object.freeze({table:'entities',name:'entities_book_details_kind_guard',enabled:'O',type:17}),
  Object.freeze({table:'book_entity_details',name:'book_entity_details_kind_guard',enabled:'O',type:21}),
  Object.freeze({table:'book_recommendation_context',name:'book_recommendation_context_category_guard',enabled:'O',type:21}),
  Object.freeze({table:'recommendations',name:'recommendations_book_context_category_guard',enabled:'O',type:17}),
  Object.freeze({table:'recommendation_book_covers',name:'recommendation_book_cover_ready_guard',enabled:'O',type:21}),
  Object.freeze({table:'media_assets',name:'media_asset_book_cover_reverse_guard',enabled:'O',type:17}),
  Object.freeze({table:'recommendations',name:'recommendation_book_cover_category_guard',enabled:'O',type:17}),
  Object.freeze({ table: "media_assets", name: "media_asset_reference_guard", enabled: "O", type: 17 }),
  Object.freeze({ table: "music_credential_revocation_operations", name: "music_credential_revocation_history_immutability", enabled: "A", type: 27 }),
  Object.freeze({ table: "music_identity_lifecycle_operations", name: "music_lifecycle_operation_state", enabled: "O", type: 19 }),
  Object.freeze({ table: "music_identity_tombstones", name: "music_identity_tombstone_immutability", enabled: "O", type: 19 }),
  Object.freeze({ table: "music_identity_tombstones", name: "music_identity_tombstone_insert", enabled: "O", type: 7 }),
  Object.freeze({ table: "music_publication_operation_archive", name: "music_publication_operation_archive_immutability", enabled: "A", type: 27 }),
  Object.freeze({ table: "music_publication_operations", name: "music_publication_operation_immutability", enabled: "A", type: 31 }),
  Object.freeze({ table: "music_reactivation_tokens", name: "music_reactivation_token_identity_immutability", enabled: "O", type: 19 }),
  Object.freeze({ table: "profile_feed_items", name: "profile_feed_ready_guard", enabled: "O", type: 21 }),
  Object.freeze({ table: "profile_media", name: "profile_media_ready_guard", enabled: "O", type: 21 }),
  Object.freeze({ table: "recommendation_media", name: "recommendation_media_ready_guard", enabled: "O", type: 21 }),
  Object.freeze({ table: "recommendations", name: "recommendation_entity_kind_guard", enabled: "O", type: 21 }),
  Object.freeze({ table: "users", name: "users_music_identity_immutability", enabled: "O", type: 19 }),
  Object.freeze({ table: "users", name: "users_music_identity_insert", enabled: "O", type: 7 }),
  Object.freeze({ table: "users", name: "users_reject_unauthorized_music_identity_delete", enabled: "O", type: 11 }),
  Object.freeze({ table: "users", name: "users_retain_music_identity_tombstone", enabled: "O", type: 9 }),
  Object.freeze({table:'recommendation_taxonomy',name:'recommendation_taxonomy_parent_lock',enabled:'O',type:31}),
  Object.freeze({table:'recommendation_taxonomy',name:'recommendation_taxonomy_constraint',enabled:'O',type:29}),
  Object.freeze({table:'movie_entity_details',name:'movie_details_constraint',enabled:'O',type:21}),
  Object.freeze({table:'entities',name:'movie_details_entity_constraint',enabled:'O',type:17}),
  Object.freeze({table:'entity_identifiers',name:'movie_details_identity_constraint',enabled:'O',type:29}),
  Object.freeze({table:'movie_entity_provider_genres',name:'movie_genre_parent_lock',enabled:'O',type:31}),
  Object.freeze({table:'movie_entity_provider_genres',name:'movie_genres_constraint',enabled:'O',type:29}),
  Object.freeze({table:'movie_entity_details',name:'movie_genres_details_constraint',enabled:'O',type:21}),
  Object.freeze({table:'recommendation_taxonomy',name:'recommendation_taxonomy_catalog_lock',enabled:'O',type:31}),
  Object.freeze({table:'taxonomy_terms',name:'explorers_taxonomy_terms_shape',enabled:'O',type:29}),
  Object.freeze({table:'recommendation_taxonomy',name:'explorers_taxonomy_assignments_shape',enabled:'O',type:29}),
  Object.freeze({table:'taxonomy_catalogs',name:'explorers_taxonomy_catalog_labels',enabled:'O',type:29}),
  Object.freeze({table:'taxonomy_term_translations',name:'explorers_taxonomy_translation_labels',enabled:'O',type:29}),
  Object.freeze({table:'taxonomy_legacy_slug_mappings',name:'explorers_taxonomy_legacy_routes',enabled:'O',type:29}),
  Object.freeze({table:'taxonomy_import_receipts',name:'taxonomy_import_receipt_immutable',enabled:'O',type:27}),
  Object.freeze({table:'taxonomy_terms',name:'taxonomy_tree_lock',enabled:'O',type:23}),
  Object.freeze({table:'taxonomy_terms',name:'taxonomy_tree_constraint',enabled:'O',type:21}),
  Object.freeze({table:'movie_recommendation_context',name:'movie_context_constraint',enabled:'O',type:23}),
  Object.freeze({table:'recommendations',name:'movie_context_replacement_constraint',enabled:'O',type:19}),
  Object.freeze({table:'recommendation_movie_media',name:'movie_media_parent_lock',enabled:'O',type:31}),
  Object.freeze({table:'recommendation_movie_media',name:'movie_media_source_guard',enabled:'O',type:29}),
  Object.freeze({table:'recommendations',name:'movie_media_recommendation_reverse_guard',enabled:'O',type:17}),
  Object.freeze({table:'media_assets',name:'movie_media_asset_reverse_guard',enabled:'O',type:17}),
  Object.freeze({table:'entities',name:'movie_media_entity_reverse_guard',enabled:'O',type:17}),
  Object.freeze({table:'movie_entity_details',name:'movie_media_facts_reverse_guard',enabled:'O',type:25}),
  Object.freeze({table:'entity_identifiers',name:'movie_media_identity_reverse_guard',enabled:'O',type:25}),
  // Deferred integrity guards from migrations 0043�0050 stay active during replay.
  Object.freeze({table:'app_entity_details',name:'app_entity_details_kind_guard',enabled:'O',type:21}),
  Object.freeze({table:'entities',name:'entities_app_details_kind_guard',enabled:'O',type:17}),
  Object.freeze({table:'recommendation_app_screenshots',name:'recommendation_app_screenshots_guard',enabled:'O',type:21}),
  Object.freeze({table:'media_assets',name:'media_assets_app_screenshot_guard',enabled:'O',type:17}),
  Object.freeze({table:'recommendations',name:'recommendations_app_screenshot_guard',enabled:'O',type:17}),
  Object.freeze({table:'product_entity_details',name:'product_entity_details_kind_guard',enabled:'O',type:21}),
  Object.freeze({table:'entities',name:'entities_product_details_kind_guard',enabled:'O',type:17}),
  Object.freeze({table:'person_entity_details',name:'person_entity_details_guard',enabled:'O',type:21}),
  Object.freeze({table:'entities',name:'entities_person_details_kind_guard',enabled:'O',type:17}),
  Object.freeze({table:'person_suppression_actions',name:'person_suppression_actions_append_only',enabled:'O',type:27}),
  Object.freeze({table:'place_entity_details',name:'place_entity_details_guard',enabled:'O',type:21}),
  Object.freeze({table:'entities',name:'entities_place_details_kind_guard',enabled:'O',type:17}),
  Object.freeze({table:'place_recommendation_context',name:'place_recommendation_context_kind_guard',enabled:'O',type:21}),
  Object.freeze({table:'recommendations',name:'recommendations_place_context_kind_guard',enabled:'O',type:17}),
  Object.freeze({table:'recommendation_place_photos',name:'recommendation_place_photos_guard',enabled:'O',type:21}),
  Object.freeze({table:'media_assets',name:'media_assets_place_photo_guard',enabled:'O',type:17}),
  Object.freeze({table:'recommendations',name:'recommendations_place_photo_guard',enabled:'O',type:17}),
  Object.freeze({table:'place_collection_details',name:'place_collection_details_guard',enabled:'O',type:21}),
  Object.freeze({table:'entities',name:'entities_place_collection_kind_guard',enabled:'O',type:17}),
  Object.freeze({table:'guide_sections',name:'guide_section_media_registry',enabled:'O',type:21}),
  Object.freeze({table:'guide_section_photos',name:'guide_section_photo_registry',enabled:'O',type:13}),
  Object.freeze({table:'media_assets',name:'guide_section_photo_asset_guard',enabled:'O',type:17}),
  Object.freeze({table:'entities',name:'guide_location_entity_guard',enabled:'O',type:17}),
  // Places0054 integrity and transaction-owned validation queues remain active.
  Object.freeze({table:'collection_place_pins',name:'collection_place_pins_dirty',enabled:'O',type:29}),
  Object.freeze({table:'collections',name:'places_collection_cleanup',enabled:'O',type:27}),
  Object.freeze({table:'recommendations',name:'places_recommendation_cleanup',enabled:'O',type:27}),
  Object.freeze({table:'collection_items',name:'places_membership_cleanup',enabled:'O',type:27}),
  Object.freeze({table:'entities',name:'places_entity_cleanup',enabled:'O',type:27}),
  Object.freeze({table:'collections',name:'places_collection_pins_dirty',enabled:'O',type:29}),
  Object.freeze({table:'recommendations',name:'places_recommendation_pins_dirty',enabled:'O',type:29}),
  Object.freeze({table:'collection_items',name:'places_membership_pins_dirty',enabled:'O',type:29}),
  Object.freeze({table:'entities',name:'places_entity_pins_dirty',enabled:'O',type:25}),
  Object.freeze({table:'places_pin_validation_dirty',name:'places_pin_validation_final',enabled:'O',type:5}),
  Object.freeze({table:'place_pin_drafts',name:'place_pin_drafts_immutable',enabled:'O',type:19}),
  Object.freeze({table:'place_pin_draft_chunks',name:'place_pin_draft_chunks_immutable',enabled:'O',type:31}),
  Object.freeze({table:'place_pin_draft_items',name:'place_pin_draft_items_immutable',enabled:'O',type:31}),
  Object.freeze({table:'place_pin_draft_chunks',name:'place_pin_draft_chunks_dirty',enabled:'O',type:5}),
  Object.freeze({table:'place_pin_draft_items',name:'place_pin_draft_items_dirty',enabled:'O',type:29}),
  Object.freeze({table:'places_chunk_validation_dirty',name:'places_chunk_validation_final',enabled:'O',type:5}),
  // Apps0055 immutability, identity and deferred current/receipt guards. tgtype is
  // ROW(1)+BEFORE(2 when BEFORE)+INSERT(4)+UPDATE(16); a CREATE CONSTRAINT TRIGGER is AFTER
  // and FOR EACH ROW, so it carries no BEFORE bit. None may be disabled by the runtime.
  Object.freeze({table:'app_enrichment_generations',name:'app_enrichment_generation_immutable',enabled:'O',type:19}),
  Object.freeze({table:'app_enrichment_generation_retirements',name:'app_enrichment_retirement_immutable',enabled:'O',type:19}),
  Object.freeze({table:'app_enrichment_snapshots',name:'app_enrichment_snapshot_immutable',enabled:'O',type:19}),
  Object.freeze({table:'app_enrichment_entitlements',name:'app_enrichment_entitlement_immutable',enabled:'O',type:19}),
  Object.freeze({table:'app_enrichment_acceptances',name:'app_enrichment_acceptance_immutable',enabled:'O',type:19}),
  Object.freeze({table:'app_enrichment_bindings',name:'app_enrichment_binding_identity_guard',enabled:'O',type:23}),
  Object.freeze({table:'app_enrichment_bindings',name:'app_enrichment_binding_current_guard',enabled:'O',type:21}),
  Object.freeze({table:'app_enrichment_generation_retirements',name:'app_enrichment_retired_current_guard',enabled:'O',type:5}),
  Object.freeze({table:'app_enrichment_snapshots',name:'app_enrichment_snapshot_insert_guard',enabled:'O',type:7}),
  Object.freeze({table:'app_enrichment_entitlements',name:'app_enrichment_entitlement_source_guard',enabled:'O',type:7}),
  Object.freeze({table:'app_enrichment_acceptances',name:'app_enrichment_acceptance_admission_guard',enabled:'O',type:7}),
  Object.freeze({table:'app_enrichment_acceptances',name:'app_enrichment_acceptance_receipt_guard',enabled:'O',type:5}),
  Object.freeze({table:'recommendations',name:'app_enrichment_recommendation_replacement_guard',enabled:'O',type:17}),
  Object.freeze({table:'entities',name:'app_enrichment_entity_origin_guard',enabled:'O',type:19}),
  Object.freeze({table:'app_enrichment_source_approvals',name:'app_enrichment_source_approval_guard',enabled:'O',type:23}),
  Object.freeze({table:'app_enrichment_job_candidates',name:'app_enrichment_job_candidate_immutable',enabled:'O',type:19}),
  Object.freeze({table:'app_enrichment_jobs',name:'app_enrichment_job_identity_guard',enabled:'O',type:19}),
  Object.freeze({table:'app_enrichment_worker_runs',name:'app_enrichment_worker_run_immutable',enabled:'O',type:19}),
  Object.freeze({table:'app_enrichment_worker_run_authorities',name:'app_enrichment_worker_run_authority_immutable',enabled:'O',type:19}),
  Object.freeze({table:'app_enrichment_retention_policy',name:'app_enrichment_retention_policy_guard',enabled:'O',type:23}),
  Object.freeze({table:"command_receipts",name:"command_receipts_pending",enabled:"O",type:7}),
  Object.freeze({table:"content_targets",name:"content_targets_default_policy",enabled:"O",type:5}),
  Object.freeze({table:"content_targets",name:"content_targets_immutable",enabled:"O",type:19}),
  Object.freeze({table:"change_events",name:"change_events_immutable",enabled:"O",type:19}),
  Object.freeze({table:"profile_claims",name:"profile_claims_approval",enabled:"O",type:23}),
  Object.freeze({"table":"participations","name":"phase1_record_trip_confirmation","enabled":"O","type":23}),
  Object.freeze({"table":"trips","name":"phase1_guard_ended_trip","enabled":"O","type":19}),
  Object.freeze({"table":"media_assets","name":"phase1_trip_cover_asset_guard","enabled":"O","type":17}),
  Object.freeze({"table":"trips","name":"phase1_capture_trip_source_cover","enabled":"O","type":7}),
  Object.freeze({"table":"guide_sections","name":"phase1_legacy_guide_mapped_stop_section","enabled":"O","type":25}),
  Object.freeze({"table":"guide_collection_details","name":"phase1_legacy_guide_mapped_stop_details","enabled":"O","type":21}),
  Object.freeze({"table":"trips","name":"phase1_capture_trip_source_related_lists","enabled":"O","type":5}),
  ...policyTriggers,
  ...revisionTriggers,
// Deterministic CODE-POINT ordering, not localeCompare. Every name here is ASCII snake_case, but
// ICU collation treats `_` as variable-weight punctuation, so pairs like place_pins vs
// place_pin_draft_chunks can order differently between ICU versions and host locales. This array's
// order is load-bearing: it is compared against array_agg(... ORDER BY class.relname,trigger.tgname)
// below (:247). Those two columns are of type `name`, and in PostgreSQL `name` carries a hardcoded
// C collation -- so the server side orders by BYTE VALUE regardless of the fixture database's
// locale or ICU version. A code-point comparator removes the environment variance on this side AND
// matches that guarantee exactly. Do NOT revert to localeCompare if the fixture is later initdb'd
// with an ICU locale: the reason above does not depend on the database locale, so it still holds.
].sort((a,b) => (a.table<b.table?-1:a.table>b.table?1:0)||(a.name<b.name?-1:a.name>b.name?1:0)));

const replayTriggers = Object.freeze([
  // COPY restores the captured policies and revisions independently of parent row order.
  ...policyTriggers.map(({table, name}) => Object.freeze({table, name, mode:"ENABLE"})),
  // An existing approval may outlive the authority used when it was approved.
  Object.freeze({table:"profile_claims",name:"profile_claims_approval",mode:"ENABLE"}),
  // COPY supplies each existing policy. An automatic default would duplicate it.
  Object.freeze({table:"content_targets",name:"content_targets_default_policy",mode:"ENABLE"}),
  // A completed or retired receipt must survive COPY in its captured state.
  Object.freeze({table:"command_receipts",name:"command_receipts_pending",mode:"ENABLE"}),
  // Replay uses the captured copy provenance and relationships.
  Object.freeze({table:"trips",name:"phase1_capture_trip_source_cover",mode:"ENABLE"}),
  Object.freeze({table:"trips",name:"phase1_capture_trip_source_related_lists",mode:"ENABLE"}),
  Object.freeze({table:"participations",name:"phase1_record_trip_confirmation",mode:"ENABLE"}),
  ...revisionTriggers.map(({table,name}) => Object.freeze({table,name,mode:'ENABLE'})),
  Object.freeze({ table: "users", name: "users_music_identity_insert", mode: "ENABLE" }),
  Object.freeze({ table: "music_identity_tombstones", name: "music_identity_tombstone_insert", mode: "ENABLE" }),
  Object.freeze({ table: "canonical_music_numeric_retirements", name: "canonical_music_numeric_retirement_insert", mode: "ENABLE" }),
  Object.freeze({ table: "music_publication_operations", name: "music_publication_operation_immutability", mode: "ENABLE ALWAYS" }),
]);

function exactIdentifier(value) {
  if (typeof value !== "string" || !/^[a-z][a-z0-9_]{0,62}$/.test(value)) {
    throw new Error("frozen fixture restore identifier is invalid");
  }
  return value;
}

function quotedIdentifier(value) {
  return `"${exactIdentifier(value)}"`;
}

function sqlLiteral(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_|:-]{1,256}$/.test(value)) {
    throw new Error("frozen fixture restore literal is invalid");
  }
  return `'${value}'`;
}

function expectedMigrationFingerprint() {
  return MUSIC_FIXTURE_MIGRATION_IDS.map((id) => {
    const sql = readFileSync(resolve(import.meta.dirname, `../migrations/${id}.sql`));
    return `${id}:${createHash("sha256").update(sql).digest("hex")}`;
  });
}

function textArray(values) {
  return `ARRAY[${values.map(sqlLiteral).join(",")}]::text[]`;
}

const expectedTablesSql = textArray(MUSIC_FIXTURE_TABLES);
const expectedTriggersSql = textArray(MUSIC_FIXTURE_TRIGGER_FINGERPRINTS.map(
  ({ table, name, enabled, type }) => `${table}|${name}|${enabled}|${type}`,
));
const expectedMigrationsSql = textArray(expectedMigrationFingerprint());
const expectedRevisionFunctionsSql = textArray(revisionTriggers.map(
  ({table,name,function:fn}) => `${table}|${name}|${fn}`,
).sort());

const authoritySql = `DO $music_restore_authority$
DECLARE
  actual_tables text[];
  actual_triggers text[];
  actual_migrations text[];
  actual_revision_functions text[];
BEGIN
  IF current_database() IS DISTINCT FROM 'music_fixture' OR current_user IS DISTINCT FROM 'music_migrator' THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='fixture restore database authority mismatch';
  END IF;
  SELECT array_agg(tablename::text ORDER BY tablename) INTO actual_tables
    FROM pg_catalog.pg_tables WHERE schemaname='public';
  IF actual_tables IS DISTINCT FROM ${expectedTablesSql} THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='fixture restore table authority mismatch';
  END IF;
  SELECT array_agg(format('%s|%s|%s|%s',class.relname,trigger.tgname,trigger.tgenabled,trigger.tgtype) ORDER BY class.relname,trigger.tgname)
    INTO actual_triggers
    FROM pg_catalog.pg_trigger trigger
    JOIN pg_catalog.pg_class class ON class.oid=trigger.tgrelid
    JOIN pg_catalog.pg_namespace namespace ON namespace.oid=class.relnamespace
    WHERE namespace.nspname='public' AND NOT trigger.tgisinternal;
  IF actual_triggers IS DISTINCT FROM ${expectedTriggersSql} THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='fixture restore trigger authority mismatch';
  END IF;
  SELECT array_agg(format('%s|%s|%s',class.relname,trigger.tgname,procedure.proname) ORDER BY class.relname,trigger.tgname)
    INTO actual_revision_functions FROM pg_catalog.pg_trigger trigger
    JOIN pg_catalog.pg_class class ON class.oid=trigger.tgrelid
    JOIN pg_catalog.pg_namespace namespace ON namespace.oid=class.relnamespace
    JOIN pg_catalog.pg_proc procedure ON procedure.oid=trigger.tgfoid
    JOIN pg_catalog.pg_namespace function_namespace ON function_namespace.oid=procedure.pronamespace
    WHERE namespace.nspname='public' AND NOT trigger.tgisinternal
      AND function_namespace.nspname='public' AND procedure.pronargs=0
      AND (trigger.tgname LIKE '%_content_revision_%' OR trigger.tgname='collection_place_pins_revision');
  IF actual_revision_functions IS DISTINCT FROM ${expectedRevisionFunctionsSql} THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='fixture restore revision function authority mismatch';
  END IF;
  SELECT array_agg(id || ':' || checksum ORDER BY id) INTO actual_migrations
    FROM public.music_schema_migrations;
  IF actual_migrations IS DISTINCT FROM ${expectedMigrationsSql} THEN
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='fixture restore migration authority mismatch';
  END IF;
END
$music_restore_authority$;`;

export function buildMusicFixtureSchemaInventoryOperation({ containerId } = {}) {
  if (typeof containerId !== "string" || !/^[a-f0-9]{64}$/.test(containerId)) {
    throw new Error("fixture schema inventory authority is invalid");
  }
  return Object.freeze({
    file: dockerExecutable,
    args: Object.freeze([
      "exec", "-i", containerId,
      "psql", "-X", "-v", "ON_ERROR_STOP=1", "-U", "music_migrator", "-d", "music_fixture",
    ]),
    input: Buffer.from(`${authoritySql}\n`, "utf8"),
  });
}

const disableReplayTriggersSql = replayTriggers.map(
  ({ table, name }) => `ALTER TABLE public.${quotedIdentifier(table)} DISABLE TRIGGER ${exactIdentifier(name)};`,
).join("\n");
const enableReplayTriggersSql = replayTriggers.map(
  ({ table, name, mode }) => `ALTER TABLE public.${quotedIdentifier(table)} ${mode} TRIGGER ${exactIdentifier(name)};`,
).join("\n");
const truncateSql = `TRUNCATE TABLE ${MUSIC_FIXTURE_TABLES.map(
  (table) => `public.${quotedIdentifier(table)}`,
).join(", ")} RESTART IDENTITY CASCADE;`;

export function attestMusicFixtureRestoreContainer(value) {
  const labels = value?.Config?.Labels;
  const bindings = value?.HostConfig?.PortBindings?.["5432/tcp"];
  const mounts = Array.isArray(value?.Mounts)
    ? [...value.Mounts].sort((left, right) => String(left?.Destination).localeCompare(String(right?.Destination)))
    : [];
  const labelAuthority = labels && Object.entries(fixtureContainerLabels)
    .every(([key, expected]) => labels[key] === expected);
  const exactMounts = mounts.length === 2
    && mounts[0]?.Type === "bind" && mounts[0]?.Destination === "/run/secrets/music-db-migrator"
    && mounts[0]?.RW === false
    && mounts[1]?.Type === "volume"
    && mounts[1]?.Name === "explorers-music-fixture_music-fixture-postgres"
    && mounts[1]?.Destination === "/var/lib/postgresql/data" && mounts[1]?.RW === true;
  if (!value || typeof value !== "object" || !/^[a-f0-9]{64}$/.test(value.Id ?? "")
      || value.Name !== "/explorers-music-fixture-postgres-1"
      || value.Config?.Image !== "postgres:15-alpine" || !labelAuthority
      || value.State?.Running !== true || value.State?.Health?.Status !== "healthy"
      || !Array.isArray(bindings) || bindings.length !== 1
      || Object.keys(bindings[0] ?? {}).sort().join("\0") !== ["HostIp", "HostPort"].join("\0")
      || bindings[0]?.HostIp !== "127.0.0.1" || bindings[0]?.HostPort !== "55432"
      || Object.keys(value.HostConfig?.PortBindings ?? {}).length !== 1 || !exactMounts) {
    throw new Error("fixture restore container authority is invalid");
  }
  return Object.freeze({ containerId: value.Id });
}

export function buildMusicFixtureRestoreOperation({ containerId, dataDump }) {
  if (typeof containerId !== "string" || !/^[a-f0-9]{64}$/.test(containerId)
      || !Buffer.isBuffer(dataDump) || dataDump.length === 0
      || dataDump.length > MUSIC_FIXTURE_DATA_DUMP_MAX_BYTES) {
    throw new Error("fixture restore authority is invalid");
  }
  const normalizedDump = dataDump.at(-1) === 0x0a ? dataDump : Buffer.concat([dataDump, Buffer.from("\n")]);
  const input = Buffer.concat([
    Buffer.from(`${authoritySql}\n${disableReplayTriggersSql}\n${truncateSql}\n`),
    normalizedDump,
    // COPY queues existing deferred integrity guards. Validate them before ALTER
    // TABLE re-enables the exact replay exceptions, still in this transaction.
    Buffer.from(`SET CONSTRAINTS ALL IMMEDIATE;\n${enableReplayTriggersSql}\n${authoritySql}\n`),
  ]);
  return {
    file: dockerExecutable,
    args: [
      "exec", "-i", containerId,
      "psql", "-X", "-v", "ON_ERROR_STOP=1", "--single-transaction",
      "-U", "music_migrator", "-d", "music_fixture",
    ],
    input,
  };
}

function exactHash(value) {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value) ? value : undefined;
}

export function runMusicFixtureRestoreTransaction({
  containerId,
  dataDump,
  snapshotHash,
  captureHash,
  execute,
}) {
  if (!exactHash(snapshotHash) || typeof captureHash !== "function" || typeof execute !== "function") {
    return { ok: false, stage: "restore-preflight", code: "target-invalid" };
  }
  let beforeAttempt;
  try { beforeAttempt = exactHash(captureHash()); } catch { beforeAttempt = undefined; }
  if (!beforeAttempt) return { ok: false, stage: "restore-preflight", code: "target-invalid" };
  let status = null;
  try {
    const result = execute(buildMusicFixtureRestoreOperation({ containerId, dataDump }));
    status = result?.status;
  } catch { status = null; }
  let afterAttempt;
  try { afterAttempt = exactHash(captureHash()); } catch { afterAttempt = undefined; }
  if (status !== 0) {
    return beforeAttempt === afterAttempt
      ? { ok: false, stage: "database-restore", code: "replay-failed-rolled-back" }
      : { ok: false, stage: "database-restore", code: "rollback-unverified" };
  }
  if (afterAttempt !== snapshotHash) {
    return { ok: false, stage: "verification", code: "restore-mismatch" };
  }
  return { ok: true, beforeHash: snapshotHash, afterHash: afterAttempt };
}
