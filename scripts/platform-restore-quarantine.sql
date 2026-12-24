-- Run only inside a transaction on an isolated restored copy as its owner.
-- SET LOCAL explorers.restore_environment to 'production' or 'test' first.
-- Never replay a pending dispatch or transfer a prior browser's authority.
DO $quarantine$
DECLARE
  scope text := pg_catalog.current_setting('explorers.restore_environment', true);
BEGIN
  IF (current_database() <> 'explorers_restored' AND current_database() !~ '^explorers_restore_drill_[0-9a-f]{8}$')
     OR NOT EXISTS (SELECT FROM pg_catalog.pg_database
       WHERE datname = current_database() AND pg_catalog.pg_get_userbyid(datdba) = current_user)
  THEN RAISE EXCEPTION 'invalid private restore target';
  END IF;
  LOCK TABLE ops.admin_grants, ops.admin_sessions, ops.auth_attempts, ops.actions,
    ops.audit_events, ops.job_runs IN SHARE ROW EXCLUSIVE MODE;
  IF scope IS NULL OR scope NOT IN ('production','test')
     OR EXISTS (SELECT FROM ops.admin_grants WHERE environment <> scope)
     OR EXISTS (SELECT FROM ops.audit_events WHERE environment <> scope)
     OR EXISTS (SELECT FROM ops.job_runs WHERE environment <> scope)
  THEN RAISE EXCEPTION 'private restore environment mismatch';
  END IF;

  UPDATE ops.admin_sessions SET revoked_at = clock_timestamp() WHERE revoked_at IS NULL;
  DELETE FROM ops.auth_attempts;
  UPDATE ops.actions SET receipt_state = 'expired', preview_ciphertext = NULL,
    completed_at = greatest(created_at, clock_timestamp()) WHERE receipt_state = 'previewed';
  IF to_regclass('ops.hosted_seed_mcp_grants') IS NOT NULL THEN
    UPDATE ops.hosted_seed_mcp_settings SET paused = true;
    UPDATE ops.hosted_seed_mcp_grants SET revoked_at = greatest(issued_at, clock_timestamp()) WHERE revoked_at IS NULL;
  END IF;
  IF to_regclass('ops.seed_pilot_source') IS NOT NULL THEN
    UPDATE ops.seed_pilot_source SET paused = true WHERE NOT paused;
  END IF;
  IF to_regclass('ops.hosted_seed_profile_target') IS NOT NULL THEN
    UPDATE ops.hosted_seed_profile_target SET enabled = false WHERE enabled;
  END IF;
  IF to_regclass('public.profile_claim_intents') IS NOT NULL THEN
    DELETE FROM public.profile_claim_intents;
  END IF;
  IF to_regclass('public.instagram_oauth_states') IS NOT NULL THEN
    DELETE FROM public.instagram_oauth_states;
  END IF;
END
$quarantine$;
