// This module also ships next to the standalone backup program. No application imports.
import { createHash } from "node:crypto";

const foundation = ["admin_grants", "admin_sessions", "auth_attempts", "actions", "audit_events", "job_runs"];
const operations = [...foundation, "tickets", "ticket_contacts", "ticket_messages", "ticket_events",
  "visibility_holds", "account_lifecycle_reviews", "account_suspensions", "profile_provenance",
  "account_history", "account_verifications"];
const metrics = [...operations, "creator_milestones", "daily_snapshots"];

const seedReview = [...metrics,"seed_clients","seed_runs","seed_drafts","seed_editions","seed_sources","seed_receipts","seed_review_events","seed_identities","seed_match_conflicts","seed_content","seed_settings","seed_commands","seed_audit","seed_publications","seed_opportunities","seed_location_links"];

const contentHistory = [...seedReview, "content_revisions", "content_revision_media"];

const firstGuestPublication = [...contentHistory, "creator_publication_origins", "creator_publication_checks"];

const supportConversations = [...firstGuestPublication, "support_conversation_tickets"];

const liveSupportAssociations = [...supportConversations, "support_conversation_message_refs"];

const requesterOrdering = [...liveSupportAssociations, "support_requester_positions"];

const supportChat = [...requesterOrdering, "support_chat_threads", "support_chat_messages",
  "support_chat_revisions", "support_chat_receipts"];

const supportDelivery = [...supportChat, "support_chat_delivery"];

const inboxOperations = [...supportDelivery, "support_account_notes"];
const hostedSeed = [...inboxOperations, "hosted_seed_mcp_audit", "hosted_seed_mcp_grants", "hosted_seed_mcp_settings"];
const hostedSeedProfilePilot = [...hostedSeed, "seed_pilot_previews", "seed_pilot_source",
  "hosted_seed_profile_target", "hosted_seed_profile_submission"];

// Reviewed PostgreSQL 15 structures. Never learn a fingerprint from the database being checked.
const versions = new Map([
  ["0072_super_admin_foundation", [foundation, "b4cccd5740769420a319e5ec5d22101a9524df0c0c608f19276c81198bd764f9"]],
  ["0073_super_admin_operations", [operations, "55df3eafb8bb943c611bd42661eff01e9ecf90cd7ad1b1b620c6fb72ed437cd7"]],
  ["0074_super_admin_metrics", [metrics, "efd6f306d366aa85466aa0b6d575d87d9dca7ab85ce7cf9e0841340231da9d27"]],
  ["0075_super_admin_auth", [metrics, "e3e0a4c45749994c55c44d660d63c49be64120a97f22c35a37649ae524dbd39b"]],
  ["0076_super_admin_workspace", [metrics, "c513daa92b4db97d59736bb39ff19100c0c422e1b5e73eaf23f77e7e7b1907cd"]],
  ["0077_super_admin_visibility", [metrics, "f0490f5cc21e50baa5a1b44b36d7e243bf2257106b3bbfd73e228abf8241f3ae"]],
  ["0078_super_admin_reviews", [metrics, "a8a129a3f7cfbda50e89ebd07db220a3b05f120667606c5da1865fdc683a6ecc"]],
  ["0079_super_admin_decisions", [metrics, "cb7348ed374b7f0fed935c792c4af548f891fb33af907caf6aca9400ae3cfbe3"]],
  ["0080_super_admin_moderation", [metrics, "428a68d6992c1de78f3874e587fb5013aad2fbdeb0f99c21b88645fe7adbb98b"]],
  ["0081_super_admin_seeding", [[...metrics,"seed_clients","seed_runs","seed_drafts","seed_editions","seed_sources","seed_receipts","seed_review_events"], "a86a8dc7b490a5266533341fe7abdc47f1a34d893cb47788b4a09da5c21353df"]],
  ["0082_super_admin_seed_identity", [[...metrics,"seed_clients","seed_runs","seed_drafts","seed_editions","seed_sources","seed_receipts","seed_review_events","seed_identities","seed_match_conflicts"], "1b87e4f457f984f6b446fcc3cb80acac6869841f05e5e18c6312e7cd970200a1"]],
  ["0083_super_admin_seed_content", [[...metrics,"seed_clients","seed_runs","seed_drafts","seed_editions","seed_sources","seed_receipts","seed_review_events","seed_identities","seed_match_conflicts","seed_content"], "6721b870689c910bb2b1ce39c8f06b4ee30ed72546753ea2117a53a2dd576aae"]],
  ["0084_super_admin_seed_review", [seedReview, "e383f5d49d7c6ee2492c12cb39b6d2deb38fa881cb3e153429f1b0183214c656"]],
  ["0085_super_admin_content_browsing", [seedReview, "50254152a9609f7135d34b05915064e68cf1c4b73e27ec428de5a6faa0a03842"]],
  ["0086_super_admin_content_history", [contentHistory, "5b90a2dc290aac46ab1bfd3be7d510f0cd8b092ebab33ee5099078d518181a7f"]],
  ["0087_super_admin_content_actions", [contentHistory, "d9419e1d1d074e96f98ed43866ac05af3ff467e29cbc91e201a6173a16916bfd"]],
  ["0088_super_admin_content_publication", [contentHistory, "ed60f27e16001dbfa9ed1267e8c9d247647bae8e97f0563cd5e7daa274fa7630"]],
  ["0089_super_admin_activation_sources", [contentHistory, "8b832b7b992d0ed338f64b20e16eaa97cccbc34ae8aefa603a4b0fd6a9f52342"]],
  ["0090_super_admin_first_guest_publication", [firstGuestPublication, "948e321019eec8386fd0d4dc0d4f1dd0154d8c2dd12b6d0a55cefba065c70372"]],
  ["0091_super_admin_daily_growth", [firstGuestPublication, "782b0a828183b0308f85318183e04c9dda43b45ae0a658b33030d9f2dad809c0"]],
  ["0092_super_admin_support_conversations", [supportConversations, "f9ece94104733f8d235403d59d9ceee27883c88b604b539fecc32ed92a8b20f4"]],
  ["0093_super_admin_growth_series", [supportConversations, "d264cf841d313eeb74e96d7bfe1a4510a72ede3789245299ff8cc2a97cf5d098"]],
  ["0094_super_admin_live_support_associations", [liveSupportAssociations, "576dd1d6f27351c2a84781c03fc4c004da33f9d41870089eebfb3a40a3adaae2"]],
  ["0095_super_admin_support_history", [liveSupportAssociations, "0c3d76a149025a6fd733aac6998a19d98554099f36af99b226a2520e7308c48e"]],
  ["0096_super_admin_retained_activation", [liveSupportAssociations, "f7ab708fb05e90191efeb895d421f6d5d0a16bdfffb084e33e0597d1315e4b7f"]],
  ["0097_super_admin_support_timeline_preview", [liveSupportAssociations, "3155e7e3075b2df8fcecd4cf42dd5731b9a58cab7de13903d94243f72940d306"]],
  ["0098_super_admin_games_rating_actions", [liveSupportAssociations, "32c3b25437f52b6238aab43f8079ade4a7ef60ea9c1390ecf66b0e754aa9f7ef"]],
  ["0099_super_admin_requester_conversation_preview", [liveSupportAssociations, "9bc769d23a5295d01c6b036c1a9032dc63aa4ba021a5ea4358430ea658c0f972"]],
  ["0100_super_admin_requester_ordering_foundation", [requesterOrdering, "e8247f45409720f729d75ed2211fa440fdba323644545d543fcc2a15767395d1"]],
  ["0101_super_admin_live_requester_positions", [requesterOrdering, "355cd195949147ca52133062c7b17c12369cc2aa7d6e688a0dcf5365cdf173d9"]],
  ["0102_super_admin_requester_conversation_pagination", [requesterOrdering, "5b849beba261e908a9fbb9bed5f8abd938f8a21da2da521ba3968c0a845dd693"]],
  ["0103_super_admin_content_creation", [requesterOrdering, "8927944e8632668259ae2774999f8ff663511b6c5bbb8c9d4617b049a9faea6c"]],
  ["0104_super_admin_growth_breakdowns", [requesterOrdering, "e5f0770c16f75c628301e441a96b0278533ed613be347ef5397de99d7411451f"]],
  ["0105_super_admin_founder_draft_publication", [requesterOrdering, "4fefc169fbdc1535a1d9034bf82e7032be315bfd17db401d901674eb265c7381"]],
  ["0106_super_admin_traffic_drilldown", [requesterOrdering, "1d215eb3e22d5104e68c9b72264b9739ef58f15c24203a4d6a593a6fe146c5f7"]],
  ["0107_super_admin_support_chat", [supportChat, "787598ed3531c5976b2507cd96c69975e18f166c1ac70a990b4d5540b420f953"]],
  ["0108_super_admin_support_delivery", [supportDelivery, "9bb4239f54d13dac185c012faa549cd7a432926c774a7d6cd72a4ae1fe4d0e39"]],
  ["0109_super_admin_activation_funnel", [supportDelivery, "c8ed0e8b458d80d9175245fdb32248d7e747e6487706156cf87e062b647d0ec9"]],
  ["0110_super_admin_inbox_operations", [inboxOperations, "3c7dcf3f48d2a29f23ad9c1780691687c435d37607f0525dac8505df973b1d82"]],
  ["0111_super_admin_profile_corrections", [inboxOperations, "73647d30211242c807c71b252eb50d6e0ca2a3c71a04fa0be5402098e428d373"]],
  ["0112_instagram_connections", [inboxOperations, "73647d30211242c807c71b252eb50d6e0ca2a3c71a04fa0be5402098e428d373"]],
  ["0113_super_admin_hosted_seed_grants", [hostedSeed, "bcf8b8744a1b0d287b04c40857718cf7e69b31bf11c170bcaca4970c19e8f9c1"]],
  ["0114_canonical_seed_publication", [hostedSeed, "db2bab883738a9f1ce2c07a30eff78315bdec37b500e1c534e28ad5438347e33"]],
  ["0115_profile_claim_intents", [hostedSeed, "db2bab883738a9f1ce2c07a30eff78315bdec37b500e1c534e28ad5438347e33"]],
  ["0116_founder_seed_pilot", [[...hostedSeed, "seed_pilot_previews", "seed_pilot_source"], "d4737078ddfe37ff55203a38c64a1bee2fdb8f822d11bec2960757b21a537692"]],
  ["0117_hosted_seed_profile_pilot", [hostedSeedProfilePilot, "73c19d7e02bd27478df23978f3a93c3807aa3ad8d7b3db224780dc1cb147bfb4"]],
]);

export function adminTables(marker) {
  return [...(versions.get(marker)?.[0] ?? [])].sort();
}
export function expectedAdminFingerprint(marker) {
  return versions.get(marker)?.[1];
}
export function adminFingerprint(projection) {
  if (!Array.isArray(projection) || !projection.length || !projection.every(Array.isArray)) {
    throw new Error("Missing private schema projection");
  }
  return createHash("sha256").update(JSON.stringify(projection)).digest("hex");
}

// A single statement gives backup, deployment and readiness the same snapshot.
// Use logical definitions, never catalog OIDs or physical order. Privileges and
// ownership are verified separately after provisioning and after a restore.
export const ADMIN_SCHEMA_QUERY = `
WITH objects AS (
  SELECT c.* FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='ops'
), components(entry) AS (
  SELECT jsonb_build_array('relation',relname,relkind,relpersistence,relrowsecurity,relforcerowsecurity,
    CASE WHEN relkind IN ('v','m') THEN pg_get_viewdef(oid,false) END)
  FROM objects
  UNION ALL
  SELECT jsonb_build_array('column',c.relname,a.attnum,a.attname,format_type(a.atttypid,a.atttypmod),
    a.attnotnull,a.attidentity,a.attgenerated,pg_get_expr(d.adbin,d.adrelid),coll.collname)
  FROM objects c JOIN pg_catalog.pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
  LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum
  LEFT JOIN pg_catalog.pg_collation coll ON coll.oid=a.attcollation WHERE c.relkind IN ('r','p','v','m','f')
  UNION ALL
  SELECT jsonb_build_array('constraint',c.relname,k.conname,k.contype,k.convalidated,pg_get_constraintdef(k.oid,false))
  FROM objects c JOIN pg_catalog.pg_constraint k ON k.conrelid=c.oid
  UNION ALL
  SELECT jsonb_build_array('index',c.relname,i.indisvalid,i.indisready,pg_get_indexdef(i.indexrelid))
  FROM objects c JOIN pg_catalog.pg_index i ON i.indexrelid=c.oid
  UNION ALL
  SELECT jsonb_build_array('public_index',t.relname,c.relname,i.indisvalid,i.indisready,pg_get_indexdef(c.oid))
  FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
  JOIN pg_catalog.pg_index i ON i.indexrelid=c.oid JOIN pg_catalog.pg_class t ON t.oid=i.indrelid
  WHERE n.nspname='public' AND (t.relname,c.relname) IN (
    ('auth_user','growth_auth_user_created_at_idx'),
    ('initial_account_bindings','growth_initial_binding_created_at_idx')
  )
  UNION ALL
  SELECT jsonb_build_array('trigger',c.relname,t.tgname,t.tgenabled,pg_get_triggerdef(t.oid,false))
  FROM objects c JOIN pg_catalog.pg_trigger t ON t.tgrelid=c.oid
  -- Internal FK trigger names contain instance-specific OIDs. Surface only deviations.
  WHERE NOT t.tgisinternal OR (t.tgconstraint <> 0 AND t.tgenabled <> 'O')
  UNION ALL
  SELECT jsonb_build_array('public_trigger',c.relname,t.tgname,t.tgenabled,pg_get_triggerdef(t.oid,false))
  FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_class c ON c.oid=t.tgrelid
  JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND (c.relname,t.tgname) IN (
    ('creator_accounts','erase_deleted_content_revisions'),
    ('creator_accounts','record_creator_onboarding'),
    ('recommendations','record_original_recommendation'),
    ('creator_accounts','snapshot_creator_account_publication'),
    ('account_category_settings','snapshot_creator_category_publication'),
    ('account_presentation','snapshot_creator_presentation_publication'),
    ('collections','snapshot_creator_list_publication'),
    ('recommendations','snapshot_creator_recommendation_publication'),
    ('collection_items','snapshot_creator_membership_publication'),
    ('collections','record_creator_list_origin'),
    ('recommendations','record_creator_recommendation_origin'),
    ('collection_items','record_creator_recommendation_parent_origin'),
    ('creator_accounts','erase_deleted_creator_publication_origins')
  )
  UNION ALL
  SELECT jsonb_build_array('public_routine',p.proname,pg_get_function_identity_arguments(p.oid),pg_get_functiondef(p.oid))
  FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON p.pronamespace=n.oid
  WHERE n.nspname='public' AND p.proname='explorers_media_has_revision_hold'
  UNION ALL
  SELECT jsonb_build_array('routine',p.proname,pg_get_function_identity_arguments(p.oid),pg_get_functiondef(p.oid))
  FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON p.pronamespace=n.oid WHERE n.nspname='ops'
  UNION ALL
  SELECT jsonb_build_array('private_view_options',relname,reloptions)
  FROM objects WHERE relkind='v' AND relname='support_conversations'
  UNION ALL
  SELECT jsonb_build_array('guest_view',c.relname,c.reloptions,pg_catalog.pg_get_viewdef(c.oid,false))
  FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND c.relkind='v'
    AND c.relname IN ('guest_creator_accounts','guest_collections','guest_recommendations')
  UNION ALL
  SELECT jsonb_build_array('enum',t.typname,e.enumsortorder,e.enumlabel)
  FROM pg_catalog.pg_type t JOIN pg_catalog.pg_namespace n ON n.oid=t.typnamespace
    JOIN pg_catalog.pg_enum e ON e.enumtypid=t.oid WHERE n.nspname='ops'
  UNION ALL
  SELECT jsonb_build_array('sequence',c.relname,s.seqstart::text,s.seqincrement::text,
    s.seqmax::text,s.seqmin::text,s.seqcache::text,s.seqcycle)
  FROM objects c JOIN pg_catalog.pg_sequence s ON s.seqrelid=c.oid
  UNION ALL
  SELECT jsonb_build_array('policy',c.relname,p.polname,p.polcmd,p.polpermissive,pg_get_expr(p.polqual,c.oid),pg_get_expr(p.polwithcheck,c.oid))
  FROM objects c JOIN pg_catalog.pg_policy p ON p.polrelid=c.oid
)
SELECT jsonb_agg(entry ORDER BY entry::text COLLATE "C") AS admin_projection FROM components`;
