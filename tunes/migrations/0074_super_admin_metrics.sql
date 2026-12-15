-- Private reporting. No public event source, outreach or dispatch grants.
ALTER DEFAULT PRIVILEGES IN SCHEMA ops REVOKE ALL ON TABLES FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA ops REVOKE ALL ON SEQUENCES FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA ops REVOKE ALL ON FUNCTIONS FROM PUBLIC;

CREATE TABLE ops.creator_milestones (
  account_id uuid NOT NULL,
  milestone text NOT NULL,
  occurred_at timestamptz NOT NULL,
  coverage_start timestamptz NOT NULL,
  observed_at timestamptz NOT NULL DEFAULT (now()),
  CHECK (milestone IN ('first_ownership','onboarding_complete','first_original_save','first_publication')),
  CHECK (coverage_start <= occurred_at AND occurred_at <= observed_at),
  PRIMARY KEY (account_id, milestone)
);

CREATE TABLE ops.daily_snapshots (
  snapshot_day date NOT NULL,
  definition_version integer NOT NULL,
  metric text NOT NULL,
  dimension text NOT NULL DEFAULT 'total',
  bucket text NOT NULL DEFAULT 'all',
  value bigint,
  coverage text NOT NULL,
  captured_at timestamptz NOT NULL,
  CHECK (definition_version > 0 AND value >= 0),
  CHECK (coverage IN ('complete','partial','unavailable')),
  CHECK ((coverage = 'unavailable') = (value IS NULL)),
  CHECK ((dimension = 'total') = (bucket = 'all')),
  CHECK (captured_at >= ((snapshot_day + 1)::timestamp AT TIME ZONE 'UTC')),
  PRIMARY KEY (snapshot_day, definition_version, metric, dimension, bucket)
);

CREATE INDEX ON ops.creator_milestones (milestone, occurred_at);

CREATE INDEX ON ops.daily_snapshots (metric, definition_version, snapshot_day);

REVOKE ALL ON ALL TABLES IN SCHEMA ops FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA ops FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ops FROM PUBLIC;

-- Audited private calls.
-- No application role gets direct access to these tables or to the shared check.
-- Acquire shared row locks before evaluating the live clock. Revocation and
-- generation changes must serialize with the audited transaction.
CREATE FUNCTION ops.require_admin_session(
  p_grant uuid, p_version bigint, p_session uuid, p_generation bigint,
  p_token_digest bytea, p_environment text, p_request uuid
) RETURNS TABLE (verified_at timestamptz, idle_expires_at timestamptz, expires_at timestamptz)
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  checked_at timestamptz;
  started timestamptz;
  last_activity timestamptz;
BEGIN
  SELECT s.verified_at, s.idle_expires_at, s.expires_at, s.started_at, s.last_activity_at
    INTO verified_at, idle_expires_at, expires_at, started, last_activity
  FROM ops.admin_grants AS g JOIN ops.admin_sessions AS s
    ON (s.grant_id, s.grant_version) = (g.id, g.version)
  WHERE g.id = p_grant AND g.version = p_version AND g.environment = p_environment
    AND s.id = p_session AND s.generation = p_generation AND s.token_digest = p_token_digest
    AND g.revoked_at IS NULL AND s.revoked_at IS NULL AND g.provisioned_at <= s.started_at
  FOR SHARE OF g, s;

  checked_at := pg_catalog.clock_timestamp();
  IF NOT FOUND OR p_request IS NULL OR started > checked_at OR last_activity > checked_at
     OR verified_at > checked_at OR idle_expires_at <= checked_at OR expires_at <= checked_at THEN
    RAISE EXCEPTION 'Admin session unavailable' USING ERRCODE = '28000';
  END IF;
  RETURN NEXT;
END;
$$;
REVOKE ALL ON FUNCTION ops.require_admin_session(uuid,bigint,uuid,bigint,bytea,text,uuid) FROM PUBLIC;

CREATE FUNCTION ops.admin_session_projection(
  p_grant uuid, p_version bigint, p_session uuid, p_generation bigint,
  p_token_digest bytea, p_environment text, p_request uuid
) RETURNS TABLE (verified_at timestamptz, idle_expires_at timestamptz, expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  SELECT s.verified_at, s.idle_expires_at, s.expires_at
    INTO STRICT verified_at, idle_expires_at, expires_at
  FROM ops.require_admin_session(p_grant,p_version,p_session,p_generation,p_token_digest,p_environment,p_request) AS s;
  INSERT INTO ops.audit_events
    (environment,actor,actor_grant_id,request_id,event_type,target_type,target_ref,reason_code,outcome_code,occurred_at)
  VALUES (p_environment,'founder',p_grant,p_request,'session_read','session',p_session::text,
          'session_check','allowed',pg_catalog.clock_timestamp());
  IF NOT FOUND THEN RAISE EXCEPTION 'Admin audit unavailable'; END IF;
  RETURN NEXT;
END;
$$;
REVOKE ALL ON FUNCTION ops.admin_session_projection(uuid,bigint,uuid,bigint,bytea,text,uuid) FROM PUBLIC;

-- Only application-level outcomes. The web service cannot assert that a
-- decision was applied or report a different principal as the actor.
CREATE FUNCTION ops.append_admin_audit(
  p_grant uuid, p_version bigint, p_session uuid, p_generation bigint,
  p_token_digest bytea, p_environment text, p_request uuid,
  p_event text, p_reason text, p_outcome text
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM 1 FROM ops.require_admin_session(p_grant,p_version,p_session,p_generation,p_token_digest,p_environment,p_request);
  IF ((p_event,p_reason,p_outcome) IN (
     ('access_denied','scope_required','denied'),
     ('access_denied','verification_required','denied'),
     ('workspace_opened','workspace_entry','allowed')
  )) IS NOT TRUE THEN
    RAISE EXCEPTION 'Unsupported admin event' USING ERRCODE = '22023';
  END IF;
  INSERT INTO ops.audit_events
    (environment,actor,actor_grant_id,request_id,event_type,target_type,target_ref,reason_code,outcome_code,occurred_at)
  VALUES (p_environment,'founder',p_grant,p_request,p_event,'session',p_session::text,
          p_reason,p_outcome,pg_catalog.clock_timestamp());
  IF NOT FOUND THEN RAISE EXCEPTION 'Admin audit unavailable'; END IF;
END;
$$;
REVOKE ALL ON FUNCTION ops.append_admin_audit(uuid,bigint,uuid,bigint,bytea,text,uuid,text,text,text) FROM PUBLIC;

-- Use one statement cutoff and separate limits so neither queue can starve
-- the other. Return the total rows changed (up to 100 attempts + 100 previews).
-- Never expire a pending dispatch. Its payload is needed for reconciliation.
CREATE FUNCTION ops.expire_admin_attempts() RETURNS integer
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  WITH expired AS (
    SELECT a.id FROM ops.auth_attempts AS a
    WHERE a.expires_at <= pg_catalog.statement_timestamp()
    ORDER BY a.expires_at,a.id LIMIT 100 FOR UPDATE SKIP LOCKED
  ), erased AS (
    DELETE FROM ops.auth_attempts AS a USING expired WHERE a.id = expired.id RETURNING a.id
  ), abandoned AS (
    SELECT a.id FROM ops.actions AS a
    WHERE a.receipt_state = 'previewed' AND a.preview_expires_at <= pg_catalog.statement_timestamp()
    ORDER BY a.preview_expires_at,a.id LIMIT 100 FOR UPDATE SKIP LOCKED
  ), cleared AS (
    UPDATE ops.actions AS a
      SET receipt_state='expired', preview_ciphertext=NULL, completed_at=pg_catalog.statement_timestamp()
      FROM abandoned WHERE a.id = abandoned.id AND a.receipt_state = 'previewed'
      RETURNING a.id
  )
  SELECT ((SELECT pg_catalog.count(*) FROM erased) + (SELECT pg_catalog.count(*) FROM cleared))::integer;
$$;
REVOKE ALL ON FUNCTION ops.expire_admin_attempts() FROM PUBLIC;
