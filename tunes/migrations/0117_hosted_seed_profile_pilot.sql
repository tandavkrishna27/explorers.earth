-- An operator can enroll one public Instagram target against one hosted grant.
-- The resulting proposal is private and independent of the founder publication source.
CREATE OR REPLACE FUNCTION ops.hosted_seed_mcp_scope(p_operation text) RETURNS text
  LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE
    WHEN p_operation IN ('tools/list', 'unknown') THEN 'transport'
    WHEN p_operation IN ('get_profile_schema', 'get_category_schema', 'search_accounts',
      'check_username', 'find_duplicates', 'validate_seed', 'get_seed_status', 'get_seed_run',
      'list_seed_opportunities') THEN 'seed:read'
    WHEN p_operation IN ('create_seed_profile', 'update_seed_profile', 'create_list',
      'add_recommendations', 'update_recommendation', 'create_guide', 'attach_source', 'stage_seed_profile') THEN 'seed:write'
    WHEN p_operation = 'submit_for_review' THEN 'seed:submit'
  END
$$;

CREATE TABLE ops.hosted_seed_profile_target (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  client_id uuid NOT NULL UNIQUE REFERENCES ops.hosted_seed_mcp_grants(client_id),
  enabled boolean NOT NULL DEFAULT false,
  instagram_handle text NOT NULL CHECK (
    instagram_handle ~ '^[a-z0-9._]{1,30}$' AND instagram_handle !~ '^[.]|[.]$|[.][.]'
    AND instagram_handle NOT IN ('about','accounts','api','developer','direct','directory','explore','legal',
      'p','privacy','reel','reels','share','stories','tv','web')
  ),
  instagram_provider_id text CHECK (instagram_provider_id ~ '^[1-9][0-9]{0,30}$'),
  profile_url text GENERATED ALWAYS AS ('https://www.instagram.com/' || instagram_handle || '/') STORED
);

CREATE TRIGGER hosted_seed_profile_target_binding BEFORE UPDATE ON ops.hosted_seed_profile_target
  FOR EACH ROW WHEN (NEW.singleton IS DISTINCT FROM OLD.singleton OR NEW.client_id IS DISTINCT FROM OLD.client_id
    OR NEW.instagram_handle IS DISTINCT FROM OLD.instagram_handle OR NEW.instagram_provider_id IS DISTINCT FROM OLD.instagram_provider_id)
  EXECUTE FUNCTION ops.seed_history_guard();
CREATE TRIGGER hosted_seed_profile_target_no_delete BEFORE DELETE ON ops.hosted_seed_profile_target
  FOR EACH ROW EXECUTE FUNCTION ops.seed_history_guard();

CREATE TABLE ops.hosted_seed_profile_submission (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton) REFERENCES ops.hosted_seed_profile_target(singleton),
  id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  request_key uuid NOT NULL,
  request_digest bytea NOT NULL CHECK (octet_length(request_digest) = 32),
  display_name text NOT NULL CHECK (char_length(display_name)>=1 AND char_length(display_name)<=120
    AND display_name = btrim(display_name) AND display_name !~ '[[:cntrl:]]'),
  account_type text NOT NULL CHECK (account_type IN ('personal', 'creator', 'business')),
  staged_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER hosted_seed_profile_submission_immutable BEFORE UPDATE OR DELETE ON ops.hosted_seed_profile_submission
  FOR EACH ROW EXECUTE FUNCTION ops.seed_history_guard();

CREATE FUNCTION ops.stage_hosted_seed_profile(p_client uuid,p_credential_digest bytea,p_request_key uuid,p_profile jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  forbidden constant jsonb := '{"error":"forbidden"}';
  invalid constant jsonb := '{"error":"invalid_input"}';
  conflict constant jsonb := '{"error":"conflict"}';
  target ops.hosted_seed_profile_target%ROWTYPE;
  grant_row ops.hosted_seed_mcp_grants%ROWTYPE;
  submission ops.hosted_seed_profile_submission%ROWTYPE;
  is_paused boolean;
  input_digest bytea;
  name_input text;
  type_input text;
BEGIN
  IF session_user <> 'ops_seed_mcp_login' OR current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE insufficient_privilege;
  END IF;
  -- Lock in the same order as the hosted grant reservation, then check authority against the current clock.
  SELECT paused INTO is_paused FROM ops.hosted_seed_mcp_settings WHERE singleton FOR SHARE;
  SELECT * INTO grant_row FROM ops.hosted_seed_mcp_grants g WHERE g.client_id = p_client FOR UPDATE;
  SELECT * INTO target FROM ops.hosted_seed_profile_target t WHERE t.singleton AND t.client_id = p_client FOR SHARE;
  IF (is_paused IS FALSE AND target.enabled AND grant_row.credential_digest = p_credential_digest
      AND grant_row.revoked_at IS NULL AND grant_row.expires_at > clock_timestamp()
      AND 'seed:write' = ANY(grant_row.scopes)) IS NOT TRUE THEN RETURN forbidden; END IF;

  IF (p_request_key IS NOT NULL AND jsonb_typeof(p_profile) = 'object' AND octet_length(p_profile::text) <= 4096
    AND (p_profile - ARRAY['platform','handle','profileUrl','providerId','displayName','accountType']) = '{}'::jsonb
    AND p_profile->'platform' = '"instagram"'::jsonb AND jsonb_typeof(p_profile->'handle') = 'string'
    AND jsonb_typeof(p_profile->'profileUrl') = 'string' AND jsonb_typeof(p_profile->'displayName') = 'string'
    AND jsonb_typeof(p_profile->'accountType') = 'string'
    AND (NOT (p_profile ? 'providerId') OR jsonb_typeof(p_profile->'providerId') = 'string')) IS NOT TRUE
    THEN RETURN invalid;
  END IF;
  IF (p_profile->>'handle') IS DISTINCT FROM target.instagram_handle
    OR (p_profile->>'profileUrl') IS DISTINCT FROM target.profile_url
    OR (p_profile ? 'providerId' AND (p_profile->>'providerId') IS DISTINCT FROM target.instagram_provider_id)
    THEN RETURN forbidden;
  END IF;
  name_input := p_profile->>'displayName';
  type_input := p_profile->>'accountType';
  IF char_length(name_input) NOT BETWEEN 1 AND 120 OR name_input IS DISTINCT FROM btrim(name_input)
    OR name_input ~ '[[:cntrl:]]' OR type_input NOT IN ('personal','creator','business') THEN RETURN invalid; END IF;

  input_digest := sha256(convert_to(p_profile::text, 'UTF8'));
  SELECT * INTO submission FROM ops.hosted_seed_profile_submission WHERE singleton;
  IF FOUND THEN
    IF submission.request_key <> p_request_key OR submission.request_digest <> input_digest THEN RETURN conflict; END IF;
  ELSE
    INSERT INTO ops.hosted_seed_profile_submission (request_key,request_digest,display_name,account_type)
      VALUES (p_request_key,input_digest,name_input,type_input) RETURNING * INTO submission;
  END IF;
  RETURN jsonb_build_object('submissionId', submission.id, 'status', 'staged');
END;
$$;

REVOKE ALL ON ops.hosted_seed_profile_target,ops.hosted_seed_profile_submission FROM PUBLIC,music_runtime;
REVOKE ALL ON FUNCTION ops.stage_hosted_seed_profile(uuid,bytea,uuid,jsonb) FROM PUBLIC,music_runtime;
