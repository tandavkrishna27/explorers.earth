import type { Pool } from "pg";

const capabilityRole = "music_runtime";
const safeRoleName = /^[a-z_][a-z0-9_]{1,62}$/;
const safePassword = /^[A-Za-z0-9_-]{43,256}$/;
const subjectReadOnly = [
  "participation_targets",
  "participations",
  "restricted_logistics",
  "public_credits",
  "experience_assignments",
  "experience_entity_details",
  "experience_families",
  "experience_locations",
  "experience_media",
  "experience_offerings",
  "experience_recommendation_context",
  "experience_runs",
  "experience_sessions",
  "experience_steps",
  "experience_terms",
  "packing_items",
  "person_profile_matches",
  "place_profile_matches",
  "live_endorsements","phase1_subject_state","recommendation_subjects","subject_entities"];
const phase1StagedTables = [
  "trips",
  "trip_related_lists",
  "phase1_commitment_write_fences",
  "phase1_subject_quarantine",
  "access_grants",
  "binding_history",
  "change_events",
  "claim_authorities",
  "claim_proofs",
  "content_targets",
  "deliveries",
  "invitations",
  "phase1_delivery_state",
  "phase1_policy_exceptions",
  "phase1_policy_progress",
  "phase1_policy_state",
  "profile_claims",
  "profile_editions",
  "resource_access",
  "share_links",
];
const phase1OwnerOnlyFunctions = [
  "phase1_record_trip_confirmation()",
  "phase1_capture_trip_source_related_lists()",
  "phase1_guard_ended_trip()",
  "phase1_trip_overview_valid(jsonb)",
  "phase1_trip_meeting_valid(jsonb)",
  "phase1_duplicate_trip_day_blocks(jsonb,jsonb)",
  "phase1_guard_trip_cover_asset()",
  "phase1_source_guide_cover(uuid,uuid)",
  "phase1_capture_trip_source_cover()",
  "phase1_trip_destination_labels(boolean,jsonb)",
  "phase1_enforce_legacy_guide_mapped_stop()",
  "phase1_drop_trip_before_copy()",
  "phase1_guard_trip_copy()",
  "phase1_sync_trip_pool()",
  "phase1_trip_identity()",
  "phase1_trip_principal(text)",
  "phase1_guide_block_entries(jsonb)",
  "phase1_guard_guide_copy_credit()",
  "phase1_guard_guide_entry_ref()",
  "phase1_redact_guide_entry_ref()",
  "phase1_validate_guide_entry_refs()",
  "phase1_protect_commitment_visibility()",
  "phase1_commitment_context(uuid,text)",
  "phase1_save_run_checked_legacy(text,uuid,uuid,uuid,bigint,jsonb)",
  "phase1_purge_attendance()",
  "phase1_sync_pool()",
  "phase1_guard_pool()",
  "phase1_count_seat()",
  "phase1_copy_order()",
  "phase1_copy_origin()",
  "phase1_copy_parent()",
  "phase1_detach_saved()",
  "phase1_check_connection()",
  "phase1_check_subject_coverage()",
  "phase1_experience_asset()",
  "phase1_experience_identity()",
  "phase1_guard_subject()",
  "phase1_sync_subject_trigger()",
  "guard_phase1_claim()",
  "guard_phase1_command_insert()",
  "guard_phase1_event()",
  "guard_phase1_target()",
  "phase1_date_identity()",
  "phase1_default_policy()",
  "phase1_dispatch(text,jsonb)",
  "phase1_membership_trigger()",
  "phase1_mirror(text,uuid)",
  "phase1_mirror_trigger()",
  "phase1_offering_identity()",
  "phase1_outline_day()",
  "phase1_run_bounds()",
  "phase1_retire_publisher(uuid,text,uuid)",
  "retire_phase1_commands(integer)",
];
const phase1RuntimeFunctions = [
  "phase1_trip_lifecycle(uuid,text,text,uuid,bigint,bigint,text,text)",
  "phase1_update_trip(text,uuid,uuid,bigint,bigint,jsonb)",
  "phase1_list_trips(text)",
  "phase1_create_trip(text,uuid,jsonb,jsonb)",
  "phase1_read_trip(text,uuid)",
  "phase1_read_trip(text,uuid,integer)",
  "phase1_trip_summary(uuid,text,text,bytea,boolean)",
  "phase1_configure_trip_pool(uuid,text,text,uuid,bigint,bigint,text,integer)",
  "phase1_cancel_trip(uuid,text,text,uuid,bigint,bigint)",
  "phase1_end_trip_early(uuid,text,text,uuid,bigint,bigint)",
  "phase1_set_trip_cover(text,text,uuid,uuid,bigint,bigint,uuid)",
  "phase1_set_trip_destinations(text,text,uuid,uuid,bigint,bigint,jsonb)",
  "phase1_change_trip_related_list(text,text,uuid,uuid,bigint,bigint,text,uuid)",
  "phase1_trip_related_lists(uuid,text,text,boolean)",
  "phase1_trip_cover_attachment(uuid,boolean)",
  "phase1_ended_early_targets(text,text,uuid[])",
  "phase1_edit_trip_day(text,text,uuid,uuid,uuid,bigint,bigint,text,text)",
  "phase1_public_trip_plan(uuid,integer)",
  "phase1_edit_trip_blocks(text,text,uuid,uuid,uuid,bigint,bigint,jsonb)",
  "phase1_change_trip_days(text,text,uuid,uuid,uuid,bigint,bigint,text,jsonb)",
  "phase1_add_trip_recommendation(text,text,uuid,uuid,uuid,bigint,bigint,uuid,uuid)",
  "phase1_add_trip_link(text,text,uuid,uuid,uuid,bigint,bigint,uuid,boolean)",
  "phase1_replace_trip_link(text,text,uuid,uuid,uuid,bigint,bigint,text,uuid,boolean,boolean)",
  "phase1_trip_link_choice(uuid,text,text,boolean)",
  "phase1_search_trip_lists(text)",
  "phase1_guide_catalog_title(uuid)",
  "phase1_timeline(text,text,text,bytea,uuid,timestamp with time zone,integer,timestamp with time zone,uuid,integer)",
  "phase1_apply_commitments(uuid,text,uuid,jsonb,jsonb,jsonb)",
  "phase1_commitment_impact(uuid,text,jsonb)",
  "phase1_lock_pool(uuid)",
  "phase1_lock_participation(uuid,text)",
  "phase1_lock_seat_context(uuid)",
  "phase1_seat_facts(uuid)",
  "phase1_write_participation(uuid,text,text,text,uuid)",
  "phase1_participant_invite_valid(uuid,text,uuid,integer)",
  "phase1_participant_share(text,text,text,uuid,jsonb)",
  "phase1_create_experience(uuid,uuid,text,jsonb)",
  "phase1_recommend_context(uuid,uuid,uuid,jsonb,text,boolean)",
  "phase1_sync_subject(uuid)",
  "complete_phase1_command(uuid,uuid,bigint)",
  "phase1_bell(text,text,uuid,integer,uuid)",
  "phase1_change_access(uuid,text,text,bigint,text,boolean)",
  "phase1_claim(text,text,text,uuid,jsonb)",
  "phase1_claim_state(text,text)",
  "phase1_enqueue(uuid,uuid,uuid,bigint,text,jsonb)",
  "phase1_legacy_edit(text,uuid)",
  "phase1_lock_experience(uuid)",
  "phase1_policy(text,uuid,text,text,bytea)",
  "phase1_public(text,uuid)",
  "phase1_guide_mapped_stop_required(uuid,text,text)",
  "phase1_release_publisher(uuid,uuid)",
  "phase1_save_offering(text,uuid,uuid,uuid,bigint,bigint,jsonb)",
  "phase1_save_run(text,uuid,uuid,uuid,bigint,jsonb)",
  "phase1_share(text,text,text,uuid,jsonb)",
];
const expectedRuntimeTables = [
  "access_grants",
  "account_category_content_state",
  "account_category_pin_state",
  "account_category_settings",
  "account_handle_holds",
  "account_lifecycle_operations",
  "account_memberships",
  "account_music_identity",
  "account_presentation",
  "account_recovery_proofs",
  "activity_logs",
  "analytics_event_receipts",
  "analytics_events",
  "analytics_snapshots",
  "api_tokens",
  "app_enrichment_acceptances",
  "app_enrichment_bindings",
  "app_enrichment_entitlements",
  "app_enrichment_generation_retirements",
  "app_enrichment_generations",
  "app_enrichment_job_candidates",
  "app_enrichment_jobs",
  "app_enrichment_retention_policy",
  "app_enrichment_snapshots",
  "app_enrichment_source_approvals",
  "app_enrichment_worker_run_authorities",
  "app_enrichment_worker_runs",
  "app_entity_details",
  "application_command_receipts",
  "auth_account",
  "auth_session",
  "auth_user",
  "auth_verification",
  "binding_history",
  "book_entity_details",
  "book_recommendation_context",
  "canonical_music_numeric_retirements",
  "category_recommendation_pins",
  "change_events",
  "claim_authorities",
  "claim_proofs",
  "collection_items",
  "collection_list_links",
  "collection_location_links",
  "collection_media",
  "collection_place_pins",
  "collection_slug_redirects",
  "collections",
  "command_receipts",
  "connected_items",
  "content_targets",
  "copied_entries",
  "copy_sources",
  "creator_accounts",
  "deletion_feedback",
  "deliveries",
  "email_logs",
  "email_suppressions",
  "email_templates",
  "entities",
  "entity_identifiers",
  "experience_assignments",
  "experience_entity_details",
  "experience_families",
  "experience_locations",
  "experience_media",
  "experience_offerings",
  "experience_recommendation_context",
  "experience_runs",
  "experience_sessions",
  "experience_steps",
  "experience_terms",
  "explorers_analytics_receipts",
  "game_entity_details",
  "guest_interactions",
  "guide_collection_details",
  "guide_entry_refs",
  "guide_section_photos",
  "guide_sections",
  "initial_account_bindings",
  "invitations",
  "live_endorsements",
  "media_assets",
  "media_objects",
  "movie_entity_details",
  "movie_entity_provider_genres",
  "movie_provider_genre_terms",
  "movie_recommendation_context",
  "music_credential_revocation_operations",
  "music_identity_lifecycle_operations",
  "music_identity_tombstones",
  "music_owner_operations",
  "music_publication_operation_archive",
  "music_publication_operations",
  "music_reactivation_tokens",
  "music_request_quota",
  "music_schema_migrations",
  "packing_items",
  "page_contents",
  "participation_targets",
  "participations",
  "person_entity_details",
  "person_profile_matches",
  "person_suppression_actions",
  "phase1_commitment_write_fences",
  "phase1_delivery_state",
  "phase1_policy_exceptions",
  "phase1_policy_progress",
  "phase1_policy_state",
  "phase1_subject_quarantine",
  "phase1_subject_state",
  "place_collection_details",
  "place_entity_details",
  "place_menu_items",
  "place_pin_draft_chunks",
  "place_pin_draft_items",
  "place_pin_drafts",
  "place_profile_matches",
  "place_recommendation_context",
  "places_chunk_validation_dirty",
  "places_collection_mutation_state",
  "places_pin_validation_dirty",
  "playback_states",
  "played_songs",
  "playlist_songs",
  "playlists",
  "product_entity_details",
  "product_recommendation_context",
  "profile_claims",
  "profile_editions",
  "profile_feed_items",
  "profile_media",
  "public_credits",
  "recommendation_app_screenshots",
  "recommendation_book_covers",
  "recommendation_display_overrides",
  "recommendation_media",
  "recommendation_movie_media",
  "recommendation_place_photos",
  "recommendation_subjects",
  "recommendation_taxonomy",
  "recommendations",
  "resource_access",
  "restricted_logistics",
  "sample_seeding_receipts",
  "saved",
  "saved_dishes",
  "saved_source_paths",
  "saved_sources",
  "seo_settings",
  "session",
  "share_links",
  "songs",
  "subject_entities",
  "system_settings",
  "taxonomy_catalogs",
  "taxonomy_import_receipts",
  "taxonomy_legacy_slug_mappings",
  "taxonomy_source_mappings",
  "taxonomy_term_translations",
  "taxonomy_terms",
  "team_members",
  "trip_related_lists",
  "trips",
  "user_activity",
  "user_profiles",
  "user_security_state",
  "user_sessions",
  "users",
  "widgets",
  "youtube_api_calls",
  "youtube_api_usage",
  "youtube_music",
  "youtube_music_playlists",
  "youtube_playlists",
  "youtube_tokens",
] as const;
const expectedRuntimeSequences = [
  "activity_logs_id_seq",
  "analytics_snapshots_id_seq",
  "api_tokens_id_seq",
  "email_logs_id_seq",
  "email_templates_id_seq",
  "guest_interactions_id_seq",
  "page_contents_id_seq",
  "playback_states_id_seq",
  "played_songs_id_seq",
  "playlist_songs_id_seq",
  "playlists_id_seq",
  "seo_settings_id_seq",
  "songs_id_seq",
  "system_settings_id_seq",
  "team_members_id_seq",
  "user_activity_id_seq",
  "user_profiles_id_seq",
  "user_sessions_id_seq",
  "users_id_seq",
  "widgets_id_seq",
  "youtube_api_calls_id_seq",
  "youtube_api_usage_id_seq",
  "youtube_music_id_seq",
  "youtube_music_playlists_id_seq",
  "youtube_playlists_id_seq",
  "youtube_tokens_id_seq",
] as const;
const expectedRuntimeFunctions = [
  "phase1_trip_lifecycle(uuid,text,text,uuid,bigint,bigint,text,text)",
  "phase1_record_trip_confirmation()",
  "phase1_capture_trip_source_related_lists()",
  "phase1_guard_ended_trip()",
  "phase1_trip_overview_valid(jsonb)",
  "phase1_trip_meeting_valid(jsonb)",
  "phase1_duplicate_trip_day_blocks(jsonb,jsonb)",
  "phase1_guard_trip_cover_asset()",
  "phase1_source_guide_cover(uuid,uuid)",
  "phase1_capture_trip_source_cover()",
  "phase1_trip_destination_labels(boolean,jsonb)",
  "phase1_enforce_legacy_guide_mapped_stop()",
  "app_enrichment_acceptance_admission()",
  "app_enrichment_acceptance_guard()",
  "app_enrichment_binding_identity()",
  "app_enrichment_canonical_json(jsonb)",
  "app_enrichment_current_generation_guard()",
  "app_enrichment_entitlement_guard()",
  "app_enrichment_immutable_payload()",
  "app_enrichment_recommendation_replacement()",
  "app_enrichment_retention_cleanup(bigint,jsonb)",
  "app_enrichment_retention_policy_guard()",
  "app_enrichment_safe_host(text)",
  "app_enrichment_snapshot_guard()",
  "app_enrichment_worker_approval_guard()",
  "app_enrichment_worker_binding_eligible(uuid,uuid,bigint)",
  "app_enrichment_worker_check_fetch(uuid,uuid,uuid,text)",
  "app_enrichment_worker_claim(uuid,text,text,text,text,bigint,text)",
  "app_enrichment_worker_complete(uuid,uuid,uuid,text,uuid[],jsonb)",
  "app_enrichment_worker_enroll_run(uuid,text,text,text,text,text,text,bigint,text)",
  "app_enrichment_worker_finish_outcome(uuid,uuid,uuid,text,bigint)",
  "app_enrichment_worker_job_guard()",
  "app_enrichment_worker_lease_json(app_enrichment_jobs)",
  "app_enrichment_worker_lock_candidates(uuid[])",
  "app_enrichment_worker_record_run(uuid,text,text,timestamp with time zone,timestamp with time zone,jsonb)",
  "app_enrichment_worker_renew(uuid,uuid,uuid)",
  "app_enrichment_worker_reuse_success(uuid,text)",
  "assert_music_venue_owned()",
  "assert_music_venue_owner_retained()",
  "complete_phase1_command(uuid,uuid,bigint)",
  "enforce_music_identity_immutability()",
  "enforce_music_identity_insert()",
  "enforce_music_lifecycle_operation_state()",
  "enforce_music_publication_operation_immutability()",
  "enforce_music_reactivation_token_identity()",
  "enforce_music_tombstone_immutability()",
  "enforce_music_tombstone_insert()",
  "explorers_assert_no_unready_references()",
  "explorers_assert_ready_attachment()",
  "explorers_content_revision_delete()",
  "explorers_content_revision_insert()",
  "explorers_content_revision_lifecycle()",
  "explorers_content_revision_update()",
  "explorers_place_chunk_dirty()",
  "explorers_place_chunk_validate()",
  "explorers_place_draft_immutable()",
  "explorers_place_pins_cleanup()",
  "explorers_place_pins_dirty()",
  "explorers_place_pins_revision()",
  "explorers_place_pins_validate()",
  "explorers_places_category_mutation(uuid)",
  "explorers_places_collection_claim(uuid)",
  "finalize_canonical_music_venue_deletion(integer,text,text)",
  "finalize_music_identity_deletion(integer,text,text)",
  "guard_app_entity_details()",
  "guard_book_entity_details()",
  "guard_book_recommendation_context()",
  "guard_canonical_music_numeric_retirement()",
  "guard_explorers_taxonomy_catalogs()",
  "guard_guide_location_entity()",
  "guard_guide_section_media()",
  "guard_movie_context()",
  "guard_movie_details()",
  "guard_movie_genres()",
  "guard_movie_media()",
  "guard_person_entity_details()",
  "guard_phase1_claim()",
  "guard_phase1_command_insert()",
  "guard_phase1_event()",
  "guard_phase1_target()",
  "guard_place_collection_details()",
  "guard_place_context_kind()",
  "guard_place_entity_details()",
  "guard_product_entity_details()",
  "guard_recommendation_app_screenshot()",
  "guard_recommendation_book_cover()",
  "guard_recommendation_entity_kind()",
  "guard_recommendation_media()",
  "guard_recommendation_place_photo()",
  "guard_recommendation_taxonomy()",
  "guard_taxonomy_import_receipt_immutable()",
  "guard_taxonomy_tree()",
  "lock_explorers_taxonomy_catalog(text)",
  "lock_movie_genre_parent()",
  "lock_movie_media_parent()",
  "lock_music_identity_pair(text,text)",
  "lock_music_numeric_user_id(integer)",
  "lock_recommendation_taxonomy_catalog()",
  "lock_recommendation_taxonomy_parent()",
  "lock_taxonomy_tree()",
  "music_compact_publication_operations(integer)",
  "music_lookup_publication_operation_archive(integer,text)",
  "phase1_apply_commitments(uuid,text,uuid,jsonb,jsonb,jsonb)",
  "phase1_bell(text,text,uuid,integer,uuid)",
  "phase1_change_access(uuid,text,text,bigint,text,boolean)",
  "phase1_check_connection()",
  "phase1_check_subject_coverage()",
  "phase1_claim(text,text,text,uuid,jsonb)",
  "phase1_claim_state(text,text)",
  "phase1_commitment_context(uuid,text)",
  "phase1_commitment_impact(uuid,text,jsonb)",
  "phase1_copy_order()",
  "phase1_copy_origin()",
  "phase1_copy_parent()",
  "phase1_count_seat()",
  "phase1_create_experience(uuid,uuid,text,jsonb)",
  "phase1_create_trip(text,uuid,jsonb,jsonb)",
  "phase1_date_identity()",
  "phase1_default_policy()",
  "phase1_detach_saved()",
  "phase1_dispatch(text,jsonb)",
  "phase1_drop_trip_before_copy()",
  "phase1_enqueue(uuid,uuid,uuid,bigint,text,jsonb)",
  "phase1_experience_asset()",
  "phase1_experience_identity()",
  "phase1_guard_guide_copy_credit()",
  "phase1_guard_guide_entry_ref()",
  "phase1_guard_pool()",
  "phase1_guard_subject()",
  "phase1_guard_trip_copy()",
  "phase1_guide_block_entries(jsonb)",
  "phase1_guide_catalog_title(uuid)",
  "phase1_legacy_edit(text,uuid)",
  "phase1_list_trips(text)",
  "phase1_lock_experience(uuid)",
  "phase1_lock_participation(uuid,text)",
  "phase1_lock_pool(uuid)",
  "phase1_lock_seat_context(uuid)",
  "phase1_membership_trigger()",
  "phase1_mirror(text,uuid)",
  "phase1_mirror_trigger()",
  "phase1_offering_identity()",
  "phase1_outline_day()",
  "phase1_participant_invite_valid(uuid,text,uuid,integer)",
  "phase1_participant_share(text,text,text,uuid,jsonb)",
  "phase1_policy(text,uuid,text,text,bytea)",
  "phase1_protect_commitment_visibility()",
  "phase1_public(text,uuid)",
  "phase1_guide_mapped_stop_required(uuid,text,text)",
  "phase1_purge_attendance()",
  "phase1_read_trip(text,uuid)",
  "phase1_read_trip(text,uuid,integer)",
  "phase1_trip_summary(uuid,text,text,bytea,boolean)",
  "phase1_configure_trip_pool(uuid,text,text,uuid,bigint,bigint,text,integer)",
  "phase1_cancel_trip(uuid,text,text,uuid,bigint,bigint)",
  "phase1_end_trip_early(uuid,text,text,uuid,bigint,bigint)",
  "phase1_set_trip_cover(text,text,uuid,uuid,bigint,bigint,uuid)",
  "phase1_set_trip_destinations(text,text,uuid,uuid,bigint,bigint,jsonb)",
  "phase1_change_trip_related_list(text,text,uuid,uuid,bigint,bigint,text,uuid)",
  "phase1_trip_related_lists(uuid,text,text,boolean)",
  "phase1_trip_cover_attachment(uuid,boolean)",
  "phase1_ended_early_targets(text,text,uuid[])",
  "phase1_edit_trip_day(text,text,uuid,uuid,uuid,bigint,bigint,text,text)",
  "phase1_public_trip_plan(uuid,integer)",
  "phase1_edit_trip_blocks(text,text,uuid,uuid,uuid,bigint,bigint,jsonb)",
  "phase1_change_trip_days(text,text,uuid,uuid,uuid,bigint,bigint,text,jsonb)",
  "phase1_add_trip_recommendation(text,text,uuid,uuid,uuid,bigint,bigint,uuid,uuid)",
  "phase1_add_trip_link(text,text,uuid,uuid,uuid,bigint,bigint,uuid,boolean)",
  "phase1_replace_trip_link(text,text,uuid,uuid,uuid,bigint,bigint,text,uuid,boolean,boolean)",
  "phase1_trip_link_choice(uuid,text,text,boolean)",
  "phase1_search_trip_lists(text)",
  "phase1_recommend_context(uuid,uuid,uuid,jsonb,text,boolean)",
  "phase1_redact_guide_entry_ref()",
  "phase1_release_publisher(uuid,uuid)",
  "phase1_retire_publisher(uuid,text,uuid)",
  "phase1_run_bounds()",
  "phase1_save_offering(text,uuid,uuid,uuid,bigint,bigint,jsonb)",
  "phase1_save_run(text,uuid,uuid,uuid,bigint,jsonb)",
  "phase1_save_run_checked_legacy(text,uuid,uuid,uuid,bigint,jsonb)",
  "phase1_seat_facts(uuid)",
  "phase1_share(text,text,text,uuid,jsonb)",
  "phase1_sync_pool()",
  "phase1_sync_subject(uuid)",
  "phase1_sync_subject_trigger()",
  "phase1_sync_trip_pool()",
  "phase1_timeline(text,text,text,bytea,uuid,timestamp with time zone,integer,timestamp with time zone,uuid,integer)",
  "phase1_trip_identity()",
  "phase1_trip_principal(text)",
  "phase1_update_trip(text,uuid,uuid,bigint,bigint,jsonb)",
  "phase1_validate_guide_entry_refs()",
  "phase1_write_participation(uuid,text,text,text,uuid)",
  "provision_music_runtime_login(name,text)",
  "purge_expired_account_recovery_proofs(integer)",
  "purge_expired_analytics_events(integer)",
  "purge_explorers_account_content(uuid,uuid)",
  "refuse_person_suppression_audit_change()",
  "reject_account_music_identity_mutation()",
  "reject_music_credential_revocation_history_mutation()",
  "reject_music_numeric_user_id_update()",
  "reject_music_publication_archive_mutation()",
  "reject_unauthorized_music_identity_delete()",
  "retain_music_identity_tombstone_on_delete()",
  "retire_phase1_commands(integer)",
  "stamp_explorers_session_version()",
  "validate_explorers_taxonomy_catalogs()",
  "validate_movie_context(uuid,text,bigint[])",
  "validate_movie_media(uuid)",
] as const;

export interface MusicRuntimeLoginInput {
  loginRole: string;
  password: string;
}

interface MusicRoleAttributes {
  canLogin: boolean;
  inherit: boolean;
  superuser: boolean;
  createRole: boolean;
  createDb: boolean;
  replication: boolean;
  bypassRls: boolean;
}

export interface MusicRuntimeRoleGraph {
  loginRole: string;
  loginAttributes?: MusicRoleAttributes;
  capabilityAttributes?: MusicRoleAttributes;
  loginClosure: string[];
  capabilityClosure: string[];
  capabilityMembers: Array<{
    memberRole: string;
    adminOption: boolean;
    inheritOption: boolean;
    setOption: boolean;
  }>;
  incomingMemberships: MusicRuntimeIncomingMembership[];
  cycleDetected: boolean;
}

export interface MusicRuntimeIncomingMembership {
  rootRole: string;
  grantedRole: string;
  memberRole: string;
  grantorRole: string;
  adminOption: boolean;
  inheritOption: boolean;
  setOption: boolean;
  depth: number;
  cycle: boolean;
}

export interface MusicRuntimeDatabaseConnection {
  connectionString: string;
  user: string;
}

export async function verifyMusicRuntimeDatabaseConnection(
  connection: MusicRuntimeDatabaseConnection,
  migratorRole: string,
): Promise<void> {
  const { default: pg } = await import("pg");
  const pool = new pg.Pool({ connectionString: connection.connectionString, max: 1 });
  try {
    const initialGraph = await readMusicRuntimeRoleGraph(pool, connection.user);
    validateMusicRuntimeRoleGraph(initialGraph);
    const result = await pool.query<{
      current_user: string;
      can_connect_database: boolean;
      can_create_database_objects: boolean;
      can_create_temporary_objects: boolean;
      can_use_schema: boolean;
      can_create_schema_objects: boolean;
    }>(`SELECT current_user,
        has_database_privilege(current_user,current_database(),'CONNECT') AS can_connect_database,
        has_database_privilege(current_user,current_database(),'CREATE') AS can_create_database_objects,
        has_database_privilege(current_user,current_database(),'TEMP') AS can_create_temporary_objects,
        has_schema_privilege(current_user,'public','USAGE') AS can_use_schema,
        has_schema_privilege(current_user,'public','CREATE') AS can_create_schema_objects`);
    const role = result.rows[0];
    if (!role || role.current_user !== connection.user
        || !role.can_connect_database || role.can_create_database_objects || role.can_create_temporary_objects
        || !role.can_use_schema || role.can_create_schema_objects) {
      throw new Error("runtime database authentication or role attestation failed");
    }
    await assertMusicRuntimeSetRoleBoundary(pool, migratorRole);
    await assertMusicRuntimeDirectPrivilegeBoundary(pool, connection.user, migratorRole);
    const finalGraph = await readMusicRuntimeRoleGraph(pool, connection.user);
    validateMusicRuntimeRoleGraph(finalGraph);
    if (JSON.stringify(finalGraph) !== JSON.stringify(initialGraph)) {
      throw new Error("runtime database authentication or role attestation failed");
    }
  } catch {
    throw new Error("runtime database authentication or role attestation failed");
  } finally {
    await pool.end().catch(() => undefined);
  }
}

export async function assertMusicMigratorAuthority(
  ownerPool: Pick<Pool, "query">,
  input: { runtimeLoginRole: string },
): Promise<void> {
  if (!safeRoleName.test(input.runtimeLoginRole) || input.runtimeLoginRole === capabilityRole) {
    throw new Error("runtime database login is invalid");
  }
  const authority = (await ownerPool.query<{
    current_user: string; rolsuper: boolean; rolcreaterole: boolean;
    owns_database: boolean; can_create_database_objects: boolean; can_create_schema_objects: boolean;
  }>(`SELECT current_user,roles.rolsuper,roles.rolcreaterole,
      database.datdba=roles.oid AS owns_database,
      has_database_privilege(current_user,current_database(),'CREATE') AS can_create_database_objects,
      has_schema_privilege(current_user,'public','CREATE') AS can_create_schema_objects
    FROM pg_roles roles JOIN pg_database database ON database.datname=current_database()
    WHERE roles.rolname=current_user`)).rows[0];
  if (!authority || authority.current_user === input.runtimeLoginRole || authority.current_user === capabilityRole
      || (!authority.rolsuper && !authority.rolcreaterole)
      || (!authority.rolsuper && !authority.owns_database)
      || !authority.can_create_database_objects || !authority.can_create_schema_objects) {
    throw new Error("migration gate database role lacks distinct owner/role-bootstrap authority");
  }
}

export async function assertMusicRuntimeCapabilityPreflight(
  ownerPool: Pick<Pool, "query">,
  input: { runtimeLoginRole: string },
): Promise<void> {
  if (!safeRoleName.test(input.runtimeLoginRole) || input.runtimeLoginRole === capabilityRole) {
    throw new Error("runtime database login is invalid");
  }
  const existing = (await ownerPool.query<{
    rolcanlogin: boolean; rolinherit: boolean; rolsuper: boolean; rolcreaterole: boolean;
    rolcreatedb: boolean; rolreplication: boolean; rolbypassrls: boolean; membership_count: number;
  }>(`SELECT role.rolcanlogin,role.rolinherit,role.rolsuper,role.rolcreaterole,
      role.rolcreatedb,role.rolreplication,role.rolbypassrls,
      (SELECT count(*)::int FROM pg_auth_members membership WHERE membership.member=role.oid) AS membership_count
    FROM pg_roles role WHERE role.rolname=$1`, [capabilityRole])).rows[0];
  const members = await readMusicRuntimeIncomingMemberships(ownerPool, input.runtimeLoginRole);
  if (!safeMusicRuntimeIncomingMemberships(members, input.runtimeLoginRole, true)) {
    throw new Error("runtime capability role has unsafe reverse membership");
  }
  if (!existing) return;
  if (existing.rolcanlogin || !existing.rolinherit || existing.rolsuper || existing.rolcreaterole
      || existing.rolcreatedb || existing.rolreplication || existing.rolbypassrls
      || existing.membership_count !== 0) {
    throw new Error("runtime capability role has unsafe attributes or membership");
  }
}

interface MusicRuntimeCapabilityMember {
  memberRole: string;
  adminOption: boolean;
  inheritOption: boolean;
  setOption: boolean;
}

async function readMusicRuntimeIncomingMemberships(
  pool: Pick<Pool, "query">,
  loginRole: string,
): Promise<MusicRuntimeIncomingMembership[]> {
  return (await pool.query<{
    root_role: string; granted_role: string; member_role: string; grantor_role: string;
    admin_option: boolean; inherit_option: boolean; set_option: boolean; depth: number; cycle: boolean;
  }>(`WITH RECURSIVE incoming(root_role,granted_oid,member_oid,grantor_oid,admin_option,inherit_option,set_option,path,cycle,depth) AS (
      SELECT root.rolname,membership.roleid,membership.member,membership.grantor,membership.admin_option,
        COALESCE((to_jsonb(membership)->>'inherit_option')::boolean,true),
        COALESCE((to_jsonb(membership)->>'set_option')::boolean,true),
        ARRAY[root.oid,membership.member],membership.member=root.oid,1
      FROM pg_roles root
      JOIN pg_auth_members membership ON membership.roleid=root.oid
      WHERE root.rolname IN ($1,$2)
      UNION ALL
      SELECT incoming.root_role,membership.roleid,membership.member,membership.grantor,membership.admin_option,
        COALESCE((to_jsonb(membership)->>'inherit_option')::boolean,true),
        COALESCE((to_jsonb(membership)->>'set_option')::boolean,true),
        incoming.path||membership.member,membership.member=ANY(incoming.path),incoming.depth+1
      FROM incoming
      JOIN pg_auth_members membership ON membership.roleid=incoming.member_oid
      WHERE NOT incoming.cycle
    )
    SELECT incoming.root_role,granted.rolname AS granted_role,member.rolname AS member_role,
      grantor.rolname AS grantor_role,incoming.admin_option,incoming.inherit_option,
      incoming.set_option,incoming.depth,incoming.cycle
    FROM incoming
    JOIN pg_roles granted ON granted.oid=incoming.granted_oid
    JOIN pg_roles member ON member.oid=incoming.member_oid
    JOIN pg_roles grantor ON grantor.oid=incoming.grantor_oid
    ORDER BY incoming.root_role,incoming.depth,granted.rolname,member.rolname,grantor.rolname,
      incoming.admin_option,incoming.inherit_option,incoming.set_option`, [loginRole, capabilityRole])).rows.map((row) => ({
    rootRole: row.root_role,
    grantedRole: row.granted_role,
    memberRole: row.member_role,
    grantorRole: row.grantor_role,
    adminOption: row.admin_option,
    inheritOption: row.inherit_option,
    setOption: row.set_option,
    depth: row.depth,
    cycle: row.cycle,
  }));
}

function safeMusicRuntimeIncomingMemberships(
  memberships: readonly MusicRuntimeIncomingMembership[],
  loginRole: string,
  allowUnprovisioned: boolean,
): boolean {
  if (allowUnprovisioned && memberships.length === 0) return true;
  const membership = memberships[0];
  return memberships.length === 1 && Boolean(membership
    && membership.rootRole === capabilityRole && membership.grantedRole === capabilityRole
    && membership.memberRole === loginRole && membership.depth === 1 && !membership.cycle
    && !membership.adminOption && membership.inheritOption && membership.setOption);
}

function safeConfiguredCapabilityMembership(
  membership: MusicRuntimeCapabilityMember | undefined,
  loginRole: string,
): boolean {
  return Boolean(membership && membership.memberRole === loginRole
    && !membership.adminOption && membership.inheritOption && membership.setOption);
}

export async function readMusicRuntimeRoleGraph(
  pool: Pick<Pool, "query">,
  loginRole: string,
): Promise<MusicRuntimeRoleGraph> {
  if (!safeRoleName.test(loginRole) || loginRole === capabilityRole || loginRole === "postgres") {
    throw new Error("runtime database login is invalid");
  }
  const rows = (await pool.query<{
    record_kind: "role" | "incoming"; source_role: string | null; rolcanlogin: boolean | null;
    rolinherit: boolean | null; rolsuper: boolean | null; rolcreaterole: boolean | null;
    rolcreatedb: boolean | null; rolreplication: boolean | null; rolbypassrls: boolean | null;
    granted_role: string | null; cycle: boolean;
    incoming_root_role: string | null; incoming_granted_role: string | null;
    incoming_member_role: string | null; incoming_grantor_role: string | null;
    incoming_admin_option: boolean | null; incoming_inherit_option: boolean | null;
    incoming_set_option: boolean | null; incoming_depth: number | null;
  }>(`WITH RECURSIVE music_role_closure(source_oid,granted_oid,path,cycle) AS (
      SELECT source.oid,membership.roleid,ARRAY[source.oid,membership.roleid],membership.roleid=source.oid
      FROM pg_roles source
      JOIN pg_auth_members membership ON membership.member=source.oid
      WHERE source.rolname IN ($1,$2)
      UNION ALL
      SELECT closure.source_oid,membership.roleid,closure.path||membership.roleid,
        membership.roleid=ANY(closure.path)
      FROM music_role_closure closure
      JOIN pg_auth_members membership ON membership.member=closure.granted_oid
      WHERE NOT closure.cycle
    ), music_incoming_membership(root_role,granted_oid,member_oid,grantor_oid,admin_option,inherit_option,set_option,path,cycle,depth) AS (
      SELECT root.rolname,membership.roleid,membership.member,membership.grantor,membership.admin_option,
        COALESCE((to_jsonb(membership)->>'inherit_option')::boolean,true) AS inherit_option,
        COALESCE((to_jsonb(membership)->>'set_option')::boolean,true) AS set_option,
        ARRAY[root.oid,membership.member],membership.member=root.oid,1
      FROM pg_roles root
      JOIN pg_auth_members membership ON membership.roleid=root.oid
      WHERE root.rolname IN ($1,$2)
      UNION ALL
      SELECT incoming.root_role,membership.roleid,membership.member,membership.grantor,membership.admin_option,
        COALESCE((to_jsonb(membership)->>'inherit_option')::boolean,true),
        COALESCE((to_jsonb(membership)->>'set_option')::boolean,true),
        incoming.path||membership.member,membership.member=ANY(incoming.path),incoming.depth+1
      FROM music_incoming_membership incoming
      JOIN pg_auth_members membership ON membership.roleid=incoming.member_oid
      WHERE NOT incoming.cycle
    )
    SELECT 'role'::text AS record_kind,source.rolname AS source_role,source.rolcanlogin,source.rolinherit,
      source.rolsuper,source.rolcreaterole,source.rolcreatedb,source.rolreplication,source.rolbypassrls,
      granted.rolname AS granted_role,COALESCE(closure.cycle,false) AS cycle,
      NULL::name AS incoming_root_role,NULL::name AS incoming_granted_role,
      NULL::name AS incoming_member_role,NULL::name AS incoming_grantor_role,
      NULL::boolean AS incoming_admin_option,NULL::boolean AS incoming_inherit_option,
      NULL::boolean AS incoming_set_option,NULL::integer AS incoming_depth
    FROM pg_roles source
    LEFT JOIN music_role_closure closure ON closure.source_oid=source.oid
    LEFT JOIN pg_roles granted ON granted.oid=closure.granted_oid
    WHERE source.rolname IN ($1,$2)
    UNION ALL
    SELECT 'incoming'::text,NULL::name,NULL::boolean,NULL::boolean,NULL::boolean,NULL::boolean,
      NULL::boolean,NULL::boolean,NULL::boolean,NULL::name,incoming.cycle,
      incoming.root_role,granted.rolname,member.rolname,grantor.rolname,
      incoming.admin_option,incoming.inherit_option,incoming.set_option,incoming.depth
    FROM music_incoming_membership incoming
    JOIN pg_roles granted ON granted.oid=incoming.granted_oid
    JOIN pg_roles member ON member.oid=incoming.member_oid
    JOIN pg_roles grantor ON grantor.oid=incoming.grantor_oid
    ORDER BY record_kind,source_role,granted_role,incoming_root_role,incoming_depth,
      incoming_granted_role,incoming_member_role,incoming_grantor_role`, [loginRole, capabilityRole])).rows;
  const attributes = (role: string): MusicRoleAttributes | undefined => {
    const row = rows.find((candidate) => candidate.record_kind === "role" && candidate.source_role === role);
    return row ? {
      canLogin: row.rolcanlogin === true,
      inherit: row.rolinherit === true,
      superuser: row.rolsuper === true,
      createRole: row.rolcreaterole === true,
      createDb: row.rolcreatedb === true,
      replication: row.rolreplication === true,
      bypassRls: row.rolbypassrls === true,
    } : undefined;
  };
  const closure = (role: string) => Array.from(new Set(rows
    .filter((row) => row.record_kind === "role" && row.source_role === role && row.granted_role)
    .map((row) => row.granted_role!))).sort();
  const incomingMemberships = rows.filter((row) => row.record_kind === "incoming"
      && row.incoming_root_role && row.incoming_granted_role && row.incoming_member_role
      && row.incoming_grantor_role && row.incoming_depth !== null)
    .map((row) => ({
      rootRole: row.incoming_root_role!,
      grantedRole: row.incoming_granted_role!,
      memberRole: row.incoming_member_role!,
      grantorRole: row.incoming_grantor_role!,
      adminOption: row.incoming_admin_option === true,
      inheritOption: row.incoming_inherit_option === true,
      setOption: row.incoming_set_option === true,
      depth: row.incoming_depth!,
      cycle: row.cycle,
    }));
  const capabilityMembers = incomingMemberships.filter((membership) => membership.rootRole === capabilityRole
      && membership.grantedRole === capabilityRole && membership.depth === 1)
    .map((membership) => ({
      memberRole: membership.memberRole,
      adminOption: membership.adminOption,
      inheritOption: membership.inheritOption,
      setOption: membership.setOption,
    }));
  return {
    loginRole,
    loginAttributes: attributes(loginRole),
    capabilityAttributes: attributes(capabilityRole),
    loginClosure: closure(loginRole),
    capabilityClosure: closure(capabilityRole),
    capabilityMembers,
    incomingMemberships,
    cycleDetected: rows.some((row) => row.cycle),
  };
}

export function validateMusicRuntimeRoleGraph(graph: MusicRuntimeRoleGraph): void {
  const safeAttributes = (attributes: MusicRoleAttributes | undefined, canLogin: boolean) => Boolean(attributes
    && attributes.canLogin === canLogin && attributes.inherit
    && !attributes.superuser && !attributes.createRole && !attributes.createDb
    && !attributes.replication && !attributes.bypassRls);
  if (!graph || !safeRoleName.test(graph.loginRole) || graph.loginRole === capabilityRole
      || graph.cycleDetected || !safeAttributes(graph.loginAttributes, true)
      || !safeAttributes(graph.capabilityAttributes, false)
      || graph.loginClosure.length !== 1 || graph.loginClosure[0] !== capabilityRole
      || graph.capabilityClosure.length !== 0
      || graph.capabilityMembers.length !== 1
      || !safeConfiguredCapabilityMembership(graph.capabilityMembers[0], graph.loginRole)
      || !safeMusicRuntimeIncomingMemberships(graph.incomingMemberships, graph.loginRole, false)) {
    throw new Error("runtime database role graph has unsafe attributes, cycle, or membership");
  }
}

export async function assertMusicRuntimeSetRoleBoundary(
  runtimePool: Pick<Pool, "connect">,
  forbiddenRole: string,
): Promise<void> {
  if (!safeRoleName.test(forbiddenRole) || forbiddenRole === capabilityRole) {
    throw new Error("runtime database role boundary is invalid");
  }
  const client = await runtimePool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL ROLE music_runtime");
    const current = (await client.query<{ current_user: string }>("SELECT current_user")).rows[0]?.current_user;
    if (current !== capabilityRole) throw new Error("runtime database SET ROLE boundary failed");
    let denied = false;
    try {
      await client.query("SELECT set_config('role',$1,true)", [forbiddenRole]);
    } catch (error) {
      denied = (error as { code?: unknown }).code === "42501";
    }
    await client.query("ROLLBACK").catch(() => undefined);
    if (!denied) throw new Error("runtime database SET ROLE boundary failed");
  } catch {
    await client.query("ROLLBACK").catch(() => undefined);
    throw new Error("runtime database SET ROLE boundary failed");
  } finally {
    client.release();
  }
}

export interface MusicRuntimeProvisionOptions {
  /** Optional provenance written atomically with the role, never after COMMIT. */
  ownershipComment?: string;
}

export async function provisionMusicRuntimeLogin(
  ownerPool: Pick<Pool, "connect">,
  input: MusicRuntimeLoginInput,
  options: MusicRuntimeProvisionOptions = {},
): Promise<void> {
  validateInput(input);
  const ownershipComment = options.ownershipComment;
  if (ownershipComment !== undefined && (typeof ownershipComment !== "string"
      || !/^[A-Za-z0-9][A-Za-z0-9:._-]{0,255}$/.test(ownershipComment))) {
    throw new Error("runtime database ownership comment is invalid");
  }
  const client = await ownerPool.connect();
  try {
    await client.query("BEGIN");
    if (ownershipComment !== undefined) {
      const existing = (await client.query<{ ownership_comment: string | null }>(
        "SELECT shobj_description(oid,'pg_authid') AS ownership_comment FROM pg_roles WHERE rolname=$1", [input.loginRole],
      )).rows;
      if (existing.length && (existing.length !== 1 || existing[0].ownership_comment !== ownershipComment)) {
        throw new Error("runtime database ownership comment does not match");
      }
    }
    const existingMembers = await readMusicRuntimeIncomingMemberships(client, input.loginRole);
    if (!safeMusicRuntimeIncomingMemberships(existingMembers, input.loginRole, true)) {
      throw new Error("runtime capability role has unsafe reverse membership");
    }
    await client.query("SELECT provision_music_runtime_login($1::name,$2::text)", [input.loginRole, input.password]);
    validateMusicRuntimeRoleGraph(await readMusicRuntimeRoleGraph(client, input.loginRole));
    const authority = (await client.query<{
      current_user: string;
      current_database: string;
      database_owner: string;
    }>(`SELECT current_user,current_database(),owner.rolname AS database_owner
      FROM pg_database database JOIN pg_roles owner ON owner.oid=database.datdba
      WHERE database.datname=current_database()`)).rows[0];
    if (!authority || !authority.current_user || !authority.current_database || !authority.database_owner) {
      throw new Error("runtime database privilege provisioning failed");
    }
    const database = quoteIdentifier(authority.current_database);
    const migrator = quoteIdentifier(authority.current_user);
    const databaseOwner = quoteIdentifier(authority.database_owner);
    const login = quoteIdentifier(input.loginRole);
    const publicPrincipal = "PUBLIC";

    await client.query(`REVOKE ALL PRIVILEGES ON DATABASE ${database} FROM PUBLIC`);
    await client.query(`REVOKE ALL PRIVILEGES ON DATABASE ${database} FROM ${login}`);
    await client.query(`REVOKE ALL PRIVILEGES ON DATABASE ${database} FROM ${capabilityRole}`);
    await client.query(`GRANT CONNECT ON DATABASE ${database} TO ${capabilityRole}`);
    await client.query(`GRANT CONNECT,CREATE,TEMPORARY ON DATABASE ${database} TO ${databaseOwner}`);
    if (authority.current_user !== authority.database_owner) {
      await client.query(`GRANT CONNECT,CREATE,TEMPORARY ON DATABASE ${database} TO ${migrator}`);
    }

    for (const principal of ["PUBLIC", login, capabilityRole]) {
      await client.query(`REVOKE ALL PRIVILEGES ON SCHEMA public FROM ${principal}`);
      await client.query(`REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM ${principal}`);
      await client.query(`REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public FROM ${principal}`);
      await client.query(`REVOKE ALL PRIVILEGES ON ALL FUNCTIONS IN SCHEMA public FROM ${principal}`);
    }
    await client.query(`GRANT USAGE ON SCHEMA public TO ${capabilityRole}`);
    await client.query(`GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO ${capabilityRole}`);
    await client.query(`REVOKE UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER
      ON canonical_music_numeric_retirements FROM ${capabilityRole}`);
    await client.query(`GRANT USAGE,SELECT,UPDATE ON ALL SEQUENCES IN SCHEMA public TO ${capabilityRole}`);
    await client.query(`GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO ${capabilityRole}`);
    await client.query(`REVOKE UPDATE ON connected_items,place_menu_items FROM ${capabilityRole}`);
    await client.query(`REVOKE INSERT,UPDATE,DELETE ON ${subjectReadOnly.join(",")} FROM ${capabilityRole}`);
    await client.query(`REVOKE ALL ON ${phase1StagedTables.join(",")} FROM ${capabilityRole}`);
    await client.query(`REVOKE EXECUTE ON FUNCTION ${phase1OwnerOnlyFunctions.join(",")} FROM PUBLIC,${capabilityRole}`);
    await client.query(`REVOKE UPDATE,DELETE ON command_receipts FROM ${capabilityRole}`);
    await client.query(`REVOKE ALL ON places_collection_mutation_state FROM ${capabilityRole}`);
    await client.query(`REVOKE ALL ON places_pin_validation_dirty,places_chunk_validation_dirty FROM ${capabilityRole}`);
    await client.query(`REVOKE UPDATE,TRUNCATE,REFERENCES,TRIGGER ON place_pin_draft_chunks,place_pin_draft_items FROM ${capabilityRole}`);
    await client.query(`REVOKE ALL ON FUNCTION explorers_places_category_mutation(uuid),explorers_places_collection_claim(uuid),
      explorers_place_pins_revision(),explorers_place_pins_cleanup(),explorers_place_pins_validate(),explorers_place_draft_immutable(),explorers_place_chunk_validate(),explorers_place_pins_dirty(),explorers_place_chunk_dirty() FROM ${capabilityRole}`);
    // The durable worker authority is separate from the owner runtime.
    await client.query(`REVOKE ALL ON app_enrichment_source_approvals,app_enrichment_jobs,app_enrichment_job_candidates,app_enrichment_worker_runs,app_enrichment_worker_run_authorities,app_enrichment_retention_policy FROM ${capabilityRole}`);
    // Apps enrichment, migration 0055. The blanket GRANT ON ALL TABLES above re-grants exactly
    // what 0055 revoked, so these statements are what actually hold the Apps boundary. 0055's
    // column-level GRANT UPDATE on app_enrichment_bindings is deliberately NOT reproduced here:
    // the attestation below requires the schema to carry no column ACLs at all, the same shape
    // the 0019/0020 column grants on users already rely on. Immutability of the binding identity
    // columns is held by app_enrichment_binding_identity(), not by a column privilege.
    await client.query(`REVOKE DELETE,TRUNCATE,REFERENCES,TRIGGER
      ON app_enrichment_bindings FROM ${capabilityRole}`);
    await client.query(`REVOKE UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER
      ON app_enrichment_generations,app_enrichment_generation_retirements,app_enrichment_acceptances FROM ${capabilityRole}`);
    await client.query(`REVOKE INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER
      ON app_enrichment_snapshots,app_enrichment_entitlements FROM ${capabilityRole}`);
    await client.query(`REVOKE ALL ON FUNCTION app_enrichment_retention_cleanup(bigint,jsonb),app_enrichment_retention_policy_guard() FROM ${capabilityRole}`);
    await client.query(`REVOKE ALL ON FUNCTION app_enrichment_worker_enroll_run(uuid,text,text,text,text,text,text,bigint,text),app_enrichment_worker_claim(uuid,text,text,text,text,bigint,text),app_enrichment_worker_check_fetch(uuid,uuid,uuid,text),app_enrichment_worker_renew(uuid,uuid,uuid),app_enrichment_worker_complete(uuid,uuid,uuid,text,uuid[],jsonb),app_enrichment_worker_finish_outcome(uuid,uuid,uuid,text,bigint),app_enrichment_worker_reuse_success(uuid,text),app_enrichment_worker_record_run(uuid,text,text,timestamp with time zone,timestamp with time zone,jsonb),app_enrichment_worker_approval_guard(),app_enrichment_worker_job_guard(),app_enrichment_worker_lock_candidates(uuid[]),app_enrichment_worker_binding_eligible(uuid,uuid,bigint),app_enrichment_worker_lease_json(app_enrichment_jobs) FROM ${capabilityRole}`);
    await client.query(`REVOKE ALL ON FUNCTION app_enrichment_immutable_payload(),app_enrichment_binding_identity(),
      app_enrichment_current_generation_guard(),app_enrichment_canonical_json(jsonb),app_enrichment_safe_host(text),
      app_enrichment_snapshot_guard(),app_enrichment_entitlement_guard(),app_enrichment_acceptance_admission(),
      app_enrichment_acceptance_guard(),app_enrichment_recommendation_replacement() FROM ${capabilityRole}`);
    await client.query(`REVOKE INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER
      ON account_category_content_state FROM ${capabilityRole}`);
    await client.query(`REVOKE ALL PRIVILEGES ON FUNCTION explorers_content_revision_insert(),
      explorers_content_revision_update(),explorers_content_revision_delete(),explorers_content_revision_lifecycle()
      FROM ${capabilityRole}`);
    await client.query(`REVOKE INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER
      ON music_schema_migrations FROM ${capabilityRole}`);
    await client.query(`GRANT SELECT ON music_schema_migrations TO ${capabilityRole}`);
    await client.query(`REVOKE UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER
      ON music_credential_revocation_operations FROM ${capabilityRole}`);
    await client.query(`REVOKE DELETE,TRUNCATE,REFERENCES,TRIGGER
      ON user_security_state,initial_account_bindings,account_recovery_proofs FROM ${capabilityRole}`);
    await client.query(`REVOKE DELETE,TRUNCATE,REFERENCES,TRIGGER
      ON application_command_receipts,deletion_feedback,account_lifecycle_operations FROM ${capabilityRole}`);
    await client.query(`REVOKE DELETE,TRUNCATE,REFERENCES,TRIGGER
      ON entities,recommendations,account_category_pin_state FROM ${capabilityRole}`);
    // R10 (0066). A list may be deleted permanently; its dependents CASCADE or SET NULL.
    await client.query(`REVOKE TRUNCATE,REFERENCES,TRIGGER ON collections FROM ${capabilityRole}`);
    await client.query(`REVOKE UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER
      ON entity_identifiers,book_entity_details,app_entity_details,product_entity_details,person_entity_details,place_entity_details,movie_entity_details,movie_entity_provider_genres FROM ${capabilityRole}`);
    await client.query(`REVOKE ALL ON taxonomy_catalogs,taxonomy_source_mappings,taxonomy_legacy_slug_mappings,taxonomy_import_receipts FROM ${capabilityRole}`);
    await client.query(`GRANT SELECT ON taxonomy_catalogs,taxonomy_source_mappings,taxonomy_legacy_slug_mappings TO ${capabilityRole}`);
    // P5-9: the suppression audit is operator-only; the runtime never reads or writes it.
    await client.query(`REVOKE ALL ON person_suppression_actions FROM ${capabilityRole}`);
    await client.query(`REVOKE ALL ON FUNCTION refuse_person_suppression_audit_change() FROM ${capabilityRole}`);
    await client.query(`REVOKE ALL ON FUNCTION lock_explorers_taxonomy_catalog(text),lock_recommendation_taxonomy_catalog(),validate_explorers_taxonomy_catalogs(),guard_explorers_taxonomy_catalogs(),guard_taxonomy_import_receipt_immutable() FROM ${capabilityRole}`);
    await client.query(`GRANT EXECUTE ON FUNCTION lock_explorers_taxonomy_catalog(text) TO ${capabilityRole}`);
    await client.query(`REVOKE INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER ON taxonomy_terms,taxonomy_term_translations,movie_provider_genre_terms FROM ${capabilityRole}`);
    await client.query(`REVOKE ALL ON FUNCTION guard_movie_details(),guard_movie_genres(),lock_movie_genre_parent(),guard_movie_media(),lock_movie_media_parent(),validate_movie_media(uuid),guard_taxonomy_tree(),lock_taxonomy_tree(),validate_movie_context(uuid,text,bigint[]),guard_movie_context(),guard_recommendation_taxonomy(),lock_recommendation_taxonomy_parent() FROM ${capabilityRole}`);
    await client.query(`REVOKE ALL ON FUNCTION guard_book_entity_details(),guard_book_recommendation_context(),guard_recommendation_book_cover(),guard_app_entity_details(),guard_recommendation_app_screenshot(),guard_product_entity_details(),guard_person_entity_details(),guard_place_entity_details(),guard_place_context_kind(),guard_recommendation_place_photo(),guard_place_collection_details(),guard_guide_section_media(),guard_guide_location_entity() FROM ${capabilityRole}`);
    await client.query(`REVOKE UPDATE,TRUNCATE,REFERENCES,TRIGGER
      ON collection_location_links,guide_section_photos FROM ${capabilityRole}`);
    // S3 (0071). A seeding receipt is permanent: a deleted receipt would let a sample seed twice.
    await client.query(`REVOKE DELETE,TRUNCATE,REFERENCES,TRIGGER
      ON sample_seeding_receipts FROM ${capabilityRole}`);
    // Decision D2. A suppression is a fact, not a field: no UPDATE, and no DELETE,
    // because un-suppressing an address is the one operation here that can cause mail
    // to reach somebody who asked for none. The GRANT ON ALL TABLES above re-grants
    // what migration 0051 revoked, so this is what actually holds the boundary.
    await client.query(`REVOKE UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER
      ON email_suppressions FROM ${capabilityRole}`);
    // Decision D1. The monthly counter keeps UPDATE - incrementing is an amendment -
    // but not DELETE: a runtime that can delete a period can reset a venue to zero.
    await client.query(`REVOKE DELETE,TRUNCATE,REFERENCES,TRIGGER
      ON music_request_quota FROM ${capabilityRole}`);
    await client.query(`REVOKE UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER
      ON analytics_events,analytics_event_receipts FROM ${capabilityRole}`);
    await client.query(`REVOKE UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER
      ON account_music_identity FROM ${capabilityRole}`);
    await client.query(`GRANT SELECT,INSERT ON music_credential_revocation_operations TO ${capabilityRole}`);
    await client.query(`REVOKE DELETE,TRUNCATE,REFERENCES,TRIGGER
      ON music_publication_operations FROM ${capabilityRole}`);
    await client.query(`GRANT SELECT,INSERT,UPDATE ON music_publication_operations TO ${capabilityRole}`);
    await client.query(`REVOKE UPDATE,TRUNCATE,REFERENCES,TRIGGER
      ON music_owner_operations FROM ${capabilityRole}`);
    await client.query(`GRANT SELECT,INSERT,DELETE ON music_owner_operations TO ${capabilityRole}`);
    await client.query(`REVOKE ALL PRIVILEGES ON music_publication_operation_archive FROM ${capabilityRole}`);
    await client.query(`REVOKE DELETE,TRUNCATE,REFERENCES,TRIGGER
      ON music_identity_tombstones,music_reactivation_tokens FROM ${capabilityRole}`);
    await client.query(`GRANT SELECT,INSERT,UPDATE ON music_reactivation_tokens TO ${capabilityRole}`);
    await client.query(`REVOKE ALL PRIVILEGES ON FUNCTION provision_music_runtime_login(name,text) FROM ${capabilityRole}`);
    await client.query(`ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM ${publicPrincipal}`);
    if (ownershipComment !== undefined) {
      // The validated alphabet excludes quotes/backslashes and the identifier uses
      // the existing quoting routine. Failure rolls back role creation and grants.
      await client.query(`COMMENT ON ROLE ${login} IS '${ownershipComment}'`);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function verifyMusicRuntimeLogin(
  ownerPool: Pick<Pool, "query">,
  runtimePool: Pick<Pool, "query" | "connect">,
  input: Pick<MusicRuntimeLoginInput, "loginRole">,
): Promise<void> {
  if (!safeRoleName.test(input.loginRole) || input.loginRole === capabilityRole || input.loginRole === "postgres") {
    throw new Error("runtime database login is invalid");
  }
  const initialGraph = await readMusicRuntimeRoleGraph(ownerPool, input.loginRole);
  validateMusicRuntimeRoleGraph(initialGraph);
  const ownerRole = (await ownerPool.query<{ current_user: string }>("SELECT current_user")).rows[0]?.current_user;
  if (!ownerRole || !safeRoleName.test(ownerRole) || ownerRole === capabilityRole || ownerRole === input.loginRole) {
    throw new Error("runtime database owner role is invalid");
  }
  await assertMusicRuntimeSetRoleBoundary(runtimePool, ownerRole);
  await assertMusicRuntimeDirectPrivilegeBoundary(runtimePool, input.loginRole, ownerRole);
  const finalGraph = await readMusicRuntimeRoleGraph(ownerPool, input.loginRole);
  validateMusicRuntimeRoleGraph(finalGraph);
  if (JSON.stringify(finalGraph) !== JSON.stringify(initialGraph)) {
    throw new Error("runtime database role graph changed during attestation");
  }
}

async function assertMusicRuntimeDirectPrivilegeBoundary(
  runtimePool: Pick<Pool, "query" | "connect">,
  loginRole: string,
  approvedOwnerRole: string,
): Promise<void> {
  if (!safeRoleName.test(approvedOwnerRole) || approvedOwnerRole === capabilityRole || approvedOwnerRole === loginRole) {
    throw new Error("runtime database owner role is invalid");
  }
  const runtime = (await runtimePool.query<{
    current_user: string; can_connect_database: boolean; can_create_database_objects: boolean;
    can_create_temporary_objects: boolean; can_use_schema: boolean; can_create_schema_objects: boolean;
    database_owner: string; schema_owner: string;
  }>(`SELECT current_user,
      has_database_privilege(current_user,current_database(),'CONNECT') AS can_connect_database,
      has_database_privilege(current_user,current_database(),'CREATE') AS can_create_database_objects,
      has_database_privilege(current_user,current_database(),'TEMP') AS can_create_temporary_objects,
      has_schema_privilege(current_user,'public','USAGE') AS can_use_schema,
      has_schema_privilege(current_user,'public','CREATE') AS can_create_schema_objects,
      (SELECT owner.rolname FROM pg_database database JOIN pg_roles owner ON owner.oid=database.datdba
        WHERE database.datname=current_database()) AS database_owner,
      (SELECT owner.rolname FROM pg_namespace namespace JOIN pg_roles owner ON owner.oid=namespace.nspowner
        WHERE namespace.nspname='public') AS schema_owner`)).rows[0];
  if (!runtime || runtime.current_user !== loginRole || !runtime.can_connect_database
      || runtime.can_create_database_objects || runtime.can_create_temporary_objects
      || !runtime.can_use_schema || runtime.can_create_schema_objects
      || runtime.database_owner !== approvedOwnerRole || runtime.schema_owner !== "pg_database_owner") {
    throw new Error("runtime database privilege matrix is unsafe");
  }
  await assertMusicRuntimeObjectPrivilegeMatrix(runtimePool, loginRole, approvedOwnerRole);
  for (const statement of [
    "SET session_replication_role='replica'",
    "CREATE TEMP TABLE music_runtime_temp_attestation(id integer)",
    "CREATE TABLE music_runtime_schema_attestation(id integer)",
    "TRUNCATE TABLE users",
    "UPDATE command_receipts SET operation=operation WHERE false",
    "DELETE FROM command_receipts WHERE false",
    "SELECT retire_phase1_commands(1)",
    "UPDATE phase1_policy_state SET mode='off' WHERE false",
    "SELECT * FROM phase1_policy_progress LIMIT 0",
    "SELECT * FROM phase1_policy_exceptions LIMIT 0",
    "SELECT phase1_mirror('profile',NULL::uuid)",
    "INSERT INTO account_category_content_state DEFAULT VALUES",
    "UPDATE account_category_content_state SET revision=revision WHERE false",
    "DELETE FROM analytics_events WHERE false",
    "UPDATE analytics_events SET element=element WHERE false",
    "DELETE FROM analytics_event_receipts WHERE false",
    "UPDATE analytics_event_receipts SET input_hash=input_hash WHERE false",
    "DELETE FROM account_category_content_state WHERE false",
    "TRUNCATE TABLE account_category_content_state",
    "SELECT explorers_content_revision_insert()",
    "SELECT explorers_content_revision_update()",
    "SELECT explorers_content_revision_delete()",
    "SELECT explorers_content_revision_lifecycle()",
    "SELECT explorers_places_category_mutation(NULL::uuid)",
    "SELECT explorers_places_collection_claim(NULL::uuid)",
    "UPDATE places_collection_mutation_state SET last_mutation_xid=pg_current_xact_id() WHERE false",
    "INSERT INTO places_collection_mutation_state DEFAULT VALUES",
    "DELETE FROM places_collection_mutation_state WHERE false",
    "SELECT * FROM places_collection_mutation_state LIMIT 0",
    "SELECT * FROM places_pin_validation_dirty LIMIT 0",
    "SELECT * FROM places_chunk_validation_dirty LIMIT 0",
    "INSERT INTO places_pin_validation_dirty DEFAULT VALUES",
    "INSERT INTO places_chunk_validation_dirty DEFAULT VALUES",
    "UPDATE places_pin_validation_dirty SET validation_xid=pg_current_xact_id() WHERE false",
    "UPDATE places_chunk_validation_dirty SET validation_xid=pg_current_xact_id() WHERE false",
    "DELETE FROM places_pin_validation_dirty WHERE false",
    "DELETE FROM places_chunk_validation_dirty WHERE false",
    "UPDATE place_pin_draft_chunks SET hash=hash WHERE false",
    "UPDATE place_pin_draft_items SET recommendation_id=recommendation_id WHERE false",
    "DELETE FROM app_enrichment_bindings WHERE false",
    ...["app_enrichment_source_approvals","app_enrichment_jobs","app_enrichment_job_candidates","app_enrichment_worker_runs","app_enrichment_worker_run_authorities","app_enrichment_retention_policy"].flatMap(table=>[
      `SELECT * FROM ${table} LIMIT 0`,
      `INSERT INTO ${table} DEFAULT VALUES`,
      `DELETE FROM ${table} WHERE false`,
      `TRUNCATE TABLE ${table}`,
    ]),
    "SELECT app_enrichment_worker_renew(NULL::uuid,NULL::uuid,NULL::uuid)",
    "SELECT app_enrichment_retention_cleanup(NULL::bigint,'{}'::jsonb)",
    "UPDATE app_enrichment_generations SET source_id=source_id WHERE false",
    "DELETE FROM app_enrichment_generations WHERE false",
    "UPDATE app_enrichment_generation_retirements SET retired_at=retired_at WHERE false",
    "DELETE FROM app_enrichment_generation_retirements WHERE false",
    "UPDATE app_enrichment_acceptances SET actor_user_id=actor_user_id WHERE false",
    "DELETE FROM app_enrichment_acceptances WHERE false",
    "INSERT INTO app_enrichment_snapshots DEFAULT VALUES",
    "UPDATE app_enrichment_snapshots SET payload=payload WHERE false",
    "DELETE FROM app_enrichment_snapshots WHERE false",
    "TRUNCATE TABLE app_enrichment_snapshots",
    "INSERT INTO app_enrichment_entitlements DEFAULT VALUES",
    "UPDATE app_enrichment_entitlements SET observed_binding_revision=observed_binding_revision WHERE false",
    "DELETE FROM app_enrichment_entitlements WHERE false",
    "SELECT app_enrichment_canonical_json('{}'::jsonb)",
    "SELECT app_enrichment_safe_host('example.com')",
    "SELECT app_enrichment_immutable_payload()",
    "SELECT app_enrichment_binding_identity()",
    "SELECT app_enrichment_current_generation_guard()",
    "SELECT app_enrichment_snapshot_guard()",
    "SELECT app_enrichment_entitlement_guard()",
    "SELECT app_enrichment_acceptance_admission()",
    "SELECT app_enrichment_acceptance_guard()",
    "SELECT app_enrichment_recommendation_replacement()",
    "ALTER TABLE app_enrichment_snapshots DISABLE TRIGGER app_enrichment_snapshot_insert_guard",
    "DROP TRIGGER app_enrichment_binding_identity_guard ON app_enrichment_bindings",
    "UPDATE music_credential_revocation_operations SET reason=reason WHERE false",
    "DELETE FROM music_credential_revocation_operations WHERE false",
    "DELETE FROM music_publication_operations WHERE false",
    "UPDATE music_owner_operations SET status_code=status_code WHERE false",
    "SELECT * FROM music_publication_operation_archive LIMIT 0",
    "SELECT * FROM taxonomy_import_receipts LIMIT 0",
    "SELECT * FROM person_suppression_actions LIMIT 0",
    "DELETE FROM taxonomy_catalogs WHERE false",
    "DELETE FROM taxonomy_source_mappings WHERE false",
    "DELETE FROM taxonomy_legacy_slug_mappings WHERE false",
    "INSERT INTO music_publication_operation_archive(music_user_id,idempotency_key_hash,request_fingerprint,request_mode,completed_at,expires_at) VALUES (1,repeat('0',64),repeat('0',64),'public',clock_timestamp()-interval '24 hours',clock_timestamp())",
    "UPDATE music_publication_operation_archive SET request_mode=request_mode WHERE false",
    "DELETE FROM music_publication_operation_archive WHERE false",
    "UPDATE email_suppressions SET reason=reason WHERE false",
    "DELETE FROM email_suppressions WHERE false",
    "DELETE FROM music_request_quota WHERE false",
    "DELETE FROM music_identity_tombstones WHERE false",
    "UPDATE canonical_music_numeric_retirements SET retired_at=clock_timestamp() WHERE false",
    "DELETE FROM canonical_music_numeric_retirements WHERE false",
    "TRUNCATE canonical_music_numeric_retirements",
    "DELETE FROM music_reactivation_tokens WHERE false",
    "UPDATE music_schema_migrations SET checksum=checksum WHERE false",
    "DELETE FROM music_schema_migrations WHERE false",
    "INSERT INTO music_schema_migrations(id,checksum,schema_checksum) VALUES ('runtime_attestation_probe',repeat('0',64),repeat('0',64))",
    "ALTER TABLE music_credential_revocation_operations DISABLE TRIGGER music_credential_revocation_history_immutability",
    "DROP TRIGGER music_credential_revocation_history_immutability ON music_credential_revocation_operations",
    "CREATE OR REPLACE FUNCTION reject_music_credential_revocation_history_mutation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN OLD; END $$",
  ]) await requirePrivilegeDenial(runtimePool, statement);
}

async function assertMusicRuntimeObjectPrivilegeMatrix(
  runtimePool: Pick<Pool, "query">,
  loginRole: string,
  approvedOwnerRole: string,
): Promise<void> {
  // The schema fingerprint covers trigger definitions, but a disabled trigger
  // has the same definition. Check the actual firing mode before serving traffic.
  const guards = (await runtimePool.query<{ guard: string }>(`
    SELECT c.relname || '.' || t.tgname AS guard
    FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_class c ON c.oid=t.tgrelid
    WHERE c.relnamespace='public'::regnamespace AND t.tgenabled='O'
      AND t.tgname IN ('command_receipts_pending','content_targets_immutable','content_targets_default_policy',
        'lock_copy_member','order_copy_member','guard_copy_entry','lock_copy_reference','order_copy_reference','guard_copy_source','phase1_detach_saved',
        'phase1_offering_identity','phase1_date_identity','phase1_outline_day','phase1_run_bounds','phase1_purge_attendance','phase1_protect_commitment_visibility','phase1_drop_trip_before_copy','phase1_guard_trip_copy','phase1_guard_guide_copy_credit','phase1_mirror_collection_delete','phase1_sync_trip_pool','phase1_trip_identity','phase1_guide_section_entry_registry','phase1_guide_entry_registry','phase1_guard_guide_entry_ref','phase1_redact_guide_entry_ref','phase1_sync_pool','phase1_guard_pool','phase1_count_seat','check_connected_item','check_place_menu_item','phase1_experience_identity','experience_asset_guard','experience_asset_reverse','experience_provider_reverse',
        'phase1_guard_cutover','phase1_guard_parent','phase1_guard_member','phase1_guard_subject','phase1_guard_live','phase1_sync_list','phase1_sync_item','phase1_sync_member','phase1_live_list','phase1_live_item','phase1_live_member','phase1_live_subject','phase1_live_guard',
        'change_events_immutable','profile_claims_approval','phase1_mirror_parent','phase1_mirror_membership',
        'phase1_guard_ended_trip','phase1_trip_cover_asset_guard','phase1_capture_trip_source_cover',
        'phase1_legacy_guide_mapped_stop_details','phase1_legacy_guide_mapped_stop_section','phase1_capture_trip_source_related_lists','phase1_record_trip_confirmation')
    ORDER BY c.relname,t.tgname`)).rows.map(row => row.guard);
  if (!sameRuntimeInventory(guards, [
    "account_lifecycle_operations.phase1_purge_attendance",
    "change_events.change_events_immutable",
    "collection_items.lock_copy_member",
    "collection_items.order_copy_member",
    "collection_items.phase1_guard_member",
    "collection_items.phase1_live_member",
    "collection_items.phase1_mirror_membership",
    "collection_items.phase1_sync_member",
    "collection_list_links.phase1_mirror_membership",
    "collection_media.phase1_mirror_membership",
    "collections.phase1_drop_trip_before_copy",
    "collections.phase1_guard_trip_copy",
    "collections.phase1_guard_guide_copy_credit",
    "collections.phase1_live_list",
    "collections.phase1_mirror_collection_delete",
    "collections.phase1_mirror_parent",
    "collections.phase1_sync_list",
    "command_receipts.command_receipts_pending",
    "connected_items.check_connected_item",
    "content_targets.content_targets_default_policy",
    "content_targets.content_targets_immutable",
    "content_targets.phase1_guard_trip_copy",
    "copied_entries.guard_copy_entry",
    "copied_entries.lock_copy_reference",
    "copied_entries.order_copy_reference",
    "copy_sources.guard_copy_source",
    "creator_accounts.phase1_mirror_parent",
    "entities.phase1_mirror_parent",
    "experience_assignments.experience_provider_reverse",
    "experience_entity_details.phase1_experience_identity",
    "experience_media.experience_asset_guard",
    "experience_offerings.phase1_offering_identity",
    "experience_offerings.phase1_purge_attendance",
    "experience_runs.phase1_date_identity",
    "experience_runs.phase1_run_bounds",
    "experience_runs.phase1_sync_pool",
    "experience_sessions.phase1_date_identity",
    "experience_sessions.phase1_sync_pool",
    "experience_steps.phase1_outline_day",
    "guide_collection_details.phase1_legacy_guide_mapped_stop_details",
    "guide_collection_details.phase1_mirror_membership",
    "guide_entry_refs.phase1_guard_guide_entry_ref",
    "guide_entry_refs.phase1_guide_entry_registry",
    "guide_entry_refs.phase1_redact_guide_entry_ref",
    "guide_sections.phase1_guide_section_entry_registry",
    "guide_sections.phase1_legacy_guide_mapped_stop_section",
    "guide_sections.phase1_mirror_membership",
    "live_endorsements.phase1_guard_live",
    "live_endorsements.phase1_live_guard",
    "media_assets.experience_asset_reverse",
    "media_assets.phase1_trip_cover_asset_guard",
    "participation_targets.phase1_guard_pool",
    "participations.phase1_count_seat",
    "participations.phase1_record_trip_confirmation",
    "phase1_subject_state.phase1_guard_cutover",
    "place_collection_details.phase1_mirror_membership",
    "place_menu_items.check_place_menu_item",
    "profile_claims.profile_claims_approval",
    "recommendation_subjects.phase1_guard_subject",
    "recommendation_subjects.phase1_live_subject",
    "recommendations.phase1_guard_parent",
    "recommendations.phase1_live_item",
    "recommendations.phase1_mirror_parent",
    "recommendations.phase1_sync_item",
    "resource_access.phase1_protect_commitment_visibility",
    "saved.phase1_detach_saved",
    "trips.phase1_capture_trip_source_cover",
    "trips.phase1_capture_trip_source_related_lists",
    "trips.phase1_guard_ended_trip",
    "trips.phase1_sync_trip_pool",
    "trips.phase1_trip_identity",
  ])) {
    throw new Error("Phase 1 trigger checks failed");
  }
  const tableRows = (await runtimePool.query<{
    object_name: string; object_owner: string;
    can_select: boolean; can_insert: boolean; can_update: boolean; can_delete: boolean;
    can_truncate: boolean; can_references: boolean; can_trigger: boolean;
  }>(`SELECT class.relname AS object_name,owner.rolname AS object_owner,
      has_table_privilege(current_user,class.oid,'SELECT') AS can_select,
      has_table_privilege(current_user,class.oid,'INSERT') AS can_insert,
      has_table_privilege(current_user,class.oid,'UPDATE') AS can_update,
      has_table_privilege(current_user,class.oid,'DELETE') AS can_delete,
      has_table_privilege(current_user,class.oid,'TRUNCATE') AS can_truncate,
      has_table_privilege(current_user,class.oid,'REFERENCES') AS can_references,
      has_table_privilege(current_user,class.oid,'TRIGGER') AS can_trigger
    FROM pg_class class JOIN pg_namespace namespace ON namespace.oid=class.relnamespace
      JOIN pg_roles owner ON owner.oid=class.relowner
    WHERE namespace.nspname='public' AND class.relkind IN ('r','p','v','m','f')
    ORDER BY class.relname`)).rows;
  if (!sameRuntimeInventory(tableRows.map((row) => row.object_name), expectedRuntimeTables)
      || tableRows.some((row) => row.object_owner !== approvedOwnerRole)
      || tableRows.some((row) => {
    const expected = phase1StagedTables.includes(row.object_name) || ["app_enrichment_source_approvals","app_enrichment_jobs","app_enrichment_job_candidates","app_enrichment_worker_runs","app_enrichment_worker_run_authorities","app_enrichment_retention_policy"].includes(row.object_name)
      ? [false,false,false,false]
      : ["connected_items","place_menu_items"].includes(row.object_name) ? [true,true,false,true]
      : subjectReadOnly.includes(row.object_name) || row.object_name === "app_enrichment_snapshots" || row.object_name === "app_enrichment_entitlements"
      ? [true, false, false, false]
      : ["app_enrichment_generations","app_enrichment_generation_retirements","app_enrichment_acceptances"].includes(row.object_name)
        ? [true, true, false, false]
      : row.object_name === "app_enrichment_bindings"
        ? [true, true, true, false]
      : row.object_name === "music_schema_migrations" || row.object_name === "account_category_content_state" || ["taxonomy_terms","taxonomy_term_translations","movie_provider_genre_terms","taxonomy_catalogs","taxonomy_source_mappings","taxonomy_legacy_slug_mappings"].includes(row.object_name)
      ? [true, false, false, false]
      : ["analytics_events","analytics_event_receipts","command_receipts"].includes(row.object_name)
        ? [true,true,false,false]
      : row.object_name === "account_music_identity"
        ? [true, true, false, false]
      : row.object_name === "entity_identifiers" || row.object_name === "book_entity_details" || row.object_name === "app_entity_details" || row.object_name === "product_entity_details" || row.object_name === "person_entity_details" || row.object_name === "place_entity_details" || ["movie_entity_details","movie_entity_provider_genres"].includes(row.object_name)
        ? [true, true, false, false]
      : row.object_name === "collection_location_links" || row.object_name === "guide_section_photos"
          || row.object_name === "place_pin_draft_chunks" || row.object_name === "place_pin_draft_items"
        ? [true, true, false, true]
      : row.object_name === "sample_seeding_receipts"
        ? [true, true, true, false]
      : ["music_publication_operation_archive","taxonomy_import_receipts","person_suppression_actions","places_collection_mutation_state","places_pin_validation_dirty","places_chunk_validation_dirty"].includes(row.object_name)
        ? [false, false, false, false]
      : row.object_name === "canonical_music_numeric_retirements"
        ? [true, true, false, false]
      : row.object_name === "music_credential_revocation_operations"
        ? [true, true, false, false]
      : row.object_name === "music_publication_operations"
          ? [true, true, true, false]
      : row.object_name === "email_suppressions"
          ? [true, true, false, false]
      : row.object_name === "music_request_quota"
          ? [true, true, true, false]
      : row.object_name === "music_owner_operations"
          ? [true, true, false, true]
        : row.object_name === "music_identity_tombstones" || row.object_name === "music_reactivation_tokens"
          ? [true, true, true, false]
        : row.object_name === "user_security_state" || row.object_name === "initial_account_bindings"
          || row.object_name === "account_recovery_proofs"
          || row.object_name === "application_command_receipts"
          || row.object_name === "deletion_feedback"
          || row.object_name === "account_lifecycle_operations"
          || row.object_name === "entities"
          || row.object_name === "recommendations"
          || row.object_name === "account_category_pin_state"
          ? [true, true, true, false]
        : [true, true, true, true];
    return JSON.stringify([row.can_select,row.can_insert,row.can_update,row.can_delete]) !== JSON.stringify(expected)
      || row.can_truncate || row.can_references || row.can_trigger;
  })) throw new Error("runtime database privilege matrix is unsafe");

  const sequenceRows = (await runtimePool.query<{
    object_name: string; object_owner: string; can_usage: boolean; can_select: boolean; can_update: boolean;
  }>(`SELECT class.relname AS object_name,owner.rolname AS object_owner,
      has_sequence_privilege(current_user,class.oid,'USAGE') AS can_usage,
      has_sequence_privilege(current_user,class.oid,'SELECT') AS can_select,
      has_sequence_privilege(current_user,class.oid,'UPDATE') AS can_update
    FROM pg_class class JOIN pg_namespace namespace ON namespace.oid=class.relnamespace
      JOIN pg_roles owner ON owner.oid=class.relowner
    WHERE namespace.nspname='public' AND class.relkind='S'
    ORDER BY class.relname`)).rows;
  if (!sameRuntimeInventory(sequenceRows.map((row) => row.object_name), expectedRuntimeSequences)
      || sequenceRows.some((row) => row.object_owner !== approvedOwnerRole
        || !row.can_usage || !row.can_select || !row.can_update)) {
    throw new Error("runtime database privilege matrix is unsafe");
  }

  const functionRows = (await runtimePool.query<{
    function_signature: string; object_owner: string; can_execute: boolean;
  }>(`SELECT procedure.oid::regprocedure::text AS function_signature,owner.rolname AS object_owner,
      has_function_privilege(current_user,procedure.oid,'EXECUTE') AS can_execute
    FROM pg_proc procedure JOIN pg_namespace namespace ON namespace.oid=procedure.pronamespace
      JOIN pg_roles owner ON owner.oid=procedure.proowner
    WHERE namespace.nspname='public' ORDER BY procedure.oid::regprocedure::text`)).rows;
  if (!sameRuntimeInventory(functionRows.map((row) => row.function_signature), expectedRuntimeFunctions)
      || functionRows.some((row) => row.object_owner !== (row.function_signature.startsWith("app_enrichment_worker_") ? "app_enrichment_worker_owner" : row.function_signature.startsWith("app_enrichment_retention_") ? "app_enrichment_retention_owner" : approvedOwnerRole) || row.can_execute
        !== (row.function_signature !== "provision_music_runtime_login(name,text)"
          && !/^explorers_content_revision_(insert|update|delete|lifecycle)\(\)$/.test(row.function_signature)
          && !phase1OwnerOnlyFunctions.includes(row.function_signature)
          && !row.function_signature.startsWith("explorers_place")
          && !row.function_signature.startsWith("app_enrichment_")
          && !["lock_recommendation_taxonomy_catalog()","validate_explorers_taxonomy_catalogs()","guard_explorers_taxonomy_catalogs()","guard_taxonomy_import_receipt_immutable()","refuse_person_suppression_audit_change()","guard_movie_details()","guard_movie_genres()","lock_movie_genre_parent()","guard_movie_media()","lock_movie_media_parent()","validate_movie_media(uuid)","guard_taxonomy_tree()","lock_taxonomy_tree()","validate_movie_context(uuid,text,bigint[])","guard_movie_context()","guard_recommendation_taxonomy()","lock_recommendation_taxonomy_parent()"].includes(row.function_signature)
          && !/^guard_book_(entity_details|recommendation_context)\(\)$/.test(row.function_signature) && row.function_signature!=="guard_recommendation_book_cover()"
          && !/^guard_(app_entity_details|recommendation_app_screenshot|product_entity_details|person_entity_details|place_entity_details|place_context_kind|recommendation_place_photo|place_collection_details|guide_section_media|guide_location_entity)\(\)$/.test(row.function_signature)))) {
    throw new Error("runtime database privilege matrix is unsafe");
  }

  // Effective runtime privileges above cannot see grants to unrelated roles.
  // The enrichment definer needs exactly the public predicate. It cannot
  // delegate it or inspect a private policy, even after reprovisioning.
  const unexpectedSources = Number((await runtimePool.query<{ count: string }>(`WITH principals AS (
      SELECT
        (SELECT oid FROM pg_roles WHERE rolname=$1) AS login_oid,
        (SELECT oid FROM pg_roles WHERE rolname=$2) AS capability_oid
    ), grants AS (
      SELECT acl.grantee,acl.is_grantable,false AS phase1_nonowner,false AS runtime_allowed FROM pg_database database
        CROSS JOIN LATERAL aclexplode(COALESCE(database.datacl,acldefault('d',database.datdba))) acl
        WHERE database.datname=current_database()
      UNION ALL
      SELECT acl.grantee,acl.is_grantable,false,false FROM pg_namespace namespace
        CROSS JOIN LATERAL aclexplode(COALESCE(namespace.nspacl,acldefault('n',namespace.nspowner))) acl
        WHERE namespace.nspname='public'
      UNION ALL
      SELECT acl.grantee,acl.is_grantable,
        class.relname=ANY($3::name[]) AND acl.grantee<>class.relowner,
        class.relname='command_receipts' AND acl.privilege_type IN ('SELECT','INSERT')
          OR (class.relname IN ('copied_entries','copy_sources','saved','saved_dishes','saved_source_paths','saved_sources') AND acl.privilege_type IN ('SELECT','INSERT','UPDATE','DELETE'))
          OR (class.relname IN ('connected_items','place_menu_items') AND acl.privilege_type IN ('SELECT','INSERT','DELETE'))
          OR (class.relname=ANY($6::name[]) AND acl.privilege_type='SELECT')
      FROM pg_class class
        JOIN pg_namespace namespace ON namespace.oid=class.relnamespace
        CROSS JOIN LATERAL aclexplode(COALESCE(class.relacl,
          acldefault(CASE WHEN class.relkind='S' THEN 's'::\"char\" ELSE 'r'::\"char\" END,class.relowner))) acl
        WHERE namespace.nspname='public' AND class.relkind IN ('r','p','v','m','f','S')
      UNION ALL
      SELECT acl.grantee,acl.is_grantable,
        procedure.oid::regprocedure::text=ANY($4::text[]) AND acl.grantee<>procedure.proowner
          AND NOT (procedure.oid::regprocedure::text='phase1_dispatch(text,jsonb)'
            AND acl.grantee='phase1_delivery'::regrole AND acl.grantor=procedure.proowner
            AND acl.privilege_type='EXECUTE' AND NOT acl.is_grantable)
          AND NOT (procedure.oid::regprocedure::text='phase1_public(text,uuid)'
            AND acl.grantee='app_enrichment_worker_owner'::regrole AND acl.grantor=procedure.proowner
            AND acl.privilege_type='EXECUTE' AND NOT acl.is_grantable),
        procedure.oid::regprocedure::text=ANY($5::text[]) AND acl.privilege_type='EXECUTE'
      FROM pg_proc procedure
        JOIN pg_namespace namespace ON namespace.oid=procedure.pronamespace
        CROSS JOIN LATERAL aclexplode(COALESCE(procedure.proacl,acldefault('f',procedure.proowner))) acl
        WHERE namespace.nspname='public'
    ) SELECT count(*)::text AS count FROM grants,principals
      WHERE pg_has_role(current_user,'phase1_delivery','MEMBER')
        OR NOT has_function_privilege('phase1_delivery','public.phase1_dispatch(text,jsonb)','EXECUTE')
        OR NOT (SELECT has_function_privilege('app_enrichment_worker_owner','public.phase1_public(text,uuid)','EXECUTE'))
        OR grants.grantee=0 OR grants.grantee=principals.login_oid
        OR (grants.grantee=principals.capability_oid AND grants.is_grantable)
        OR (grants.phase1_nonowner AND (NOT grants.runtime_allowed
          OR grants.grantee IS DISTINCT FROM principals.capability_oid))`, [
    loginRole, capabilityRole, ["copied_entries", "copy_sources", "saved", "saved_dishes", "saved_source_paths", "saved_sources", "command_receipts", "connected_items", "place_menu_items", ...phase1StagedTables, ...subjectReadOnly],
    [...phase1RuntimeFunctions, ...phase1OwnerOnlyFunctions], phase1RuntimeFunctions, subjectReadOnly,
  ])).rows[0]?.count ?? "1");
  if (unexpectedSources !== 0) throw new Error("runtime database privilege grant source is unsafe");

  const columnAclCount = Number((await runtimePool.query<{ count: string }>(`SELECT count(*)::text AS count
    FROM pg_attribute attribute
    JOIN pg_class class ON class.oid=attribute.attrelid
    JOIN pg_namespace namespace ON namespace.oid=class.relnamespace
    WHERE namespace.nspname='public' AND class.relkind IN ('r','p','v','m','f')
      AND attribute.attnum>0 AND NOT attribute.attisdropped
      AND attribute.attacl IS NOT NULL AND cardinality(attribute.attacl)>0`)).rows[0]?.count ?? "1");
  if (columnAclCount !== 0) throw new Error("runtime database column privilege source is unsafe");
}

function sameRuntimeInventory(actual: string[], expected: readonly string[]): boolean {
  if (actual.length !== expected.length) return false;
  const expectedOrder = [...expected].sort();
  return [...actual].sort().every((value, index) => value === expectedOrder[index]);
}

function validateInput(input: MusicRuntimeLoginInput): void {
  if (!safeRoleName.test(input.loginRole) || input.loginRole === capabilityRole || input.loginRole === "postgres") {
    throw new Error("runtime database login is invalid");
  }
  const decoded = Buffer.from(input.password, "base64url");
  if (!safePassword.test(input.password) || decoded.length < 32 || decoded.toString("base64url") !== input.password) {
    throw new Error("runtime database credential is invalid");
  }
}

function quoteIdentifier(value: string): string {
  if (!value || value.length > 63 || value.includes("\0")) throw new Error("runtime database identifier is invalid");
  return `"${value.replaceAll('"', '""')}"`;
}

async function requirePrivilegeDenial(pool: Pick<Pool, "connect">, statement: string): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    try {
      await client.query(statement);
      await client.query("ROLLBACK");
      throw new Error("runtime database privilege attestation failed");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      if ((error as { code?: unknown }).code !== "42501") throw error;
    }
  } finally {
    client.release();
  }
}
