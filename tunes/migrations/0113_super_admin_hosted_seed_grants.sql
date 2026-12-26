-- Hosted grants are separate from the disposable fixture grants and start paused.
CREATE TABLE ops.hosted_seed_mcp_settings (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  paused boolean NOT NULL DEFAULT true
);
INSERT INTO ops.hosted_seed_mcp_settings DEFAULT VALUES;

CREATE TABLE ops.hosted_seed_mcp_grants (
  client_id uuid PRIMARY KEY,
  credential_digest bytea NOT NULL UNIQUE CHECK (octet_length(credential_digest) = 32),
  scopes text[] NOT NULL CHECK (
    array_ndims(scopes) = 1 AND cardinality(scopes) BETWEEN 1 AND 3
    AND scopes <@ ARRAY['seed:read', 'seed:write', 'seed:submit']
  ),
  limit_per_minute integer NOT NULL DEFAULT 60 CHECK (limit_per_minute BETWEEN 1 AND 60),
  issued_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK (isfinite(issued_at)),
  expires_at timestamptz NOT NULL CHECK (isfinite(expires_at) AND expires_at > issued_at),
  revoked_at timestamptz CHECK (isfinite(revoked_at) AND revoked_at >= issued_at)
);

CREATE FUNCTION ops.hosted_seed_mcp_scope(p_operation text) RETURNS text
  LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE
    WHEN p_operation IN ('tools/list', 'unknown') THEN 'transport'
    WHEN p_operation IN ('get_profile_schema', 'get_category_schema', 'search_accounts',
      'check_username', 'find_duplicates', 'validate_seed', 'get_seed_status', 'get_seed_run',
      'list_seed_opportunities') THEN 'seed:read'
    WHEN p_operation IN ('create_seed_profile', 'update_seed_profile', 'create_list',
      'add_recommendations', 'update_recommendation', 'create_guide', 'attach_source') THEN 'seed:write'
    WHEN p_operation = 'submit_for_review' THEN 'seed:submit'
  END
$$;

CREATE TABLE ops.hosted_seed_mcp_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid REFERENCES ops.hosted_seed_mcp_grants,
  operation text NOT NULL CHECK (operation = 'connect' OR ops.hosted_seed_mcp_scope(operation) IS NOT NULL),
  outcome text NOT NULL CHECK (outcome IN ('denied', 'limited', 'attempt', 'success', 'error')),
  scope_denied boolean NOT NULL DEFAULT false CHECK (NOT scope_denied OR outcome = 'denied'),
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (CASE WHEN operation = 'connect' THEN outcome = 'denied' ELSE client_id IS NOT NULL END)
);
CREATE INDEX hosted_seed_mcp_quota ON ops.hosted_seed_mcp_audit (client_id, occurred_at)
  WHERE outcome = 'attempt' OR scope_denied;
CREATE TRIGGER hosted_seed_mcp_audit_immutable BEFORE UPDATE OR DELETE ON ops.hosted_seed_mcp_audit
  FOR EACH ROW EXECUTE FUNCTION ops.seed_history_guard();

CREATE FUNCTION ops.lookup_hosted_seed_mcp_grant(p_digest bytea)
  RETURNS TABLE (client_id uuid, scopes text[], expires_at timestamptz)
  LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT g.client_id, g.scopes, g.expires_at
  FROM ops.hosted_seed_mcp_grants g CROSS JOIN ops.hosted_seed_mcp_settings s
  WHERE session_user = 'ops_seed_mcp_login' AND s.singleton AND NOT s.paused
    AND g.credential_digest = p_digest AND g.revoked_at IS NULL AND g.expires_at > clock_timestamp()
$$;

CREATE FUNCTION ops.reserve_hosted_seed_mcp_call(p_digest bytea, p_client uuid, p_operation text, p_scope text)
  RETURNS TABLE (outcome text, scopes text[])
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  grant_row ops.hosted_seed_mcp_grants%ROWTYPE;
  is_paused boolean;
  reserved_at timestamptz;
  expected_scope text := ops.hosted_seed_mcp_scope(p_operation);
  wrong_scope boolean := false;
BEGIN
  -- Separate statements under READ COMMITTED see the reservations committed by the prior lock holder.
  IF session_user <> 'ops_seed_mcp_login' OR current_setting('transaction_isolation') <> 'read committed'
    OR expected_scope IS NULL THEN
    RAISE EXCEPTION 'Hosted seed reservation denied' USING ERRCODE = '28000';
  END IF;

  SELECT s.paused INTO is_paused FROM ops.hosted_seed_mcp_settings s WHERE s.singleton FOR SHARE;
  SELECT g.* INTO grant_row FROM ops.hosted_seed_mcp_grants g WHERE g.client_id = p_client FOR UPDATE;
  reserved_at := clock_timestamp();
  outcome := 'denied';
  IF is_paused IS FALSE AND grant_row.credential_digest = p_digest
    AND grant_row.revoked_at IS NULL AND grant_row.expires_at > reserved_at THEN
    IF (SELECT count(*) FROM ops.hosted_seed_mcp_audit a
        WHERE a.client_id = p_client AND a.occurred_at > reserved_at - interval '1 minute'
          AND (a.outcome = 'attempt' OR a.scope_denied)) >= grant_row.limit_per_minute THEN
      outcome := 'limited';
    ELSIF p_operation = 'unknown'
      OR (expected_scope = 'transport' AND p_scope IS NOT NULL)
      OR (expected_scope <> 'transport'
        AND (expected_scope IS DISTINCT FROM p_scope OR NOT expected_scope = ANY(grant_row.scopes))) THEN
      wrong_scope := true;
    ELSE
      outcome := 'attempt';
      scopes := grant_row.scopes;
    END IF;
  END IF;

  IF grant_row.client_id IS NOT NULL THEN
    INSERT INTO ops.hosted_seed_mcp_audit (client_id, operation, outcome, scope_denied, occurred_at)
      VALUES (p_client, p_operation, outcome, wrong_scope, reserved_at);
  END IF;
  RETURN NEXT;
END;
$$;

CREATE FUNCTION ops.audit_hosted_seed_mcp_call(p_client uuid, p_operation text, p_outcome text)
  RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF session_user <> 'ops_seed_mcp_login' OR (
    (p_operation = 'connect' AND p_outcome = 'denied')
    OR (ops.hosted_seed_mcp_scope(p_operation) IS NOT NULL AND p_outcome IN ('success', 'error'))
  ) IS NOT TRUE THEN
    RAISE EXCEPTION 'Hosted seed audit denied' USING ERRCODE = '28000';
  END IF;
  INSERT INTO ops.hosted_seed_mcp_audit (client_id, operation, outcome)
    VALUES (p_client, p_operation, p_outcome);
END;
$$;

REVOKE ALL ON ops.hosted_seed_mcp_settings, ops.hosted_seed_mcp_grants, ops.hosted_seed_mcp_audit FROM PUBLIC;
REVOKE ALL ON FUNCTION ops.hosted_seed_mcp_scope(text), ops.lookup_hosted_seed_mcp_grant(bytea),
  ops.reserve_hosted_seed_mcp_call(bytea,uuid,text,text), ops.audit_hosted_seed_mcp_call(uuid,text,text) FROM PUBLIC;
