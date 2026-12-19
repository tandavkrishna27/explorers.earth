-- Google entry for the private service. No new login, table access or public route.
-- Each call runs in its own short transaction. Never wait on Google with locks held.
ALTER DEFAULT PRIVILEGES IN SCHEMA ops REVOKE ALL ON FUNCTIONS FROM PUBLIC;

CREATE FUNCTION ops.begin_admin_auth(
  p_env text, p_id uuid, p_state bytea, p_nonce bytea, p_binding bytea, p_verifier bytea,
  p_return text, p_purpose text, p_session uuid, p_generation bigint, p_token bytea,
  p_action uuid, p_preview uuid, p_account uuid, p_inspection bytea
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  g ops.admin_grants%ROWTYPE;
  a ops.actions%ROWTYPE;
  started timestamptz;
BEGIN
  SELECT * INTO g FROM ops.admin_grants
    WHERE environment=p_env AND revoked_at IS NULL AND google_issuer='https://accounts.google.com'
    FOR SHARE;
  IF NOT FOUND OR g.provisioned_at > clock_timestamp() THEN RETURN false; END IF;
  IF p_purpose = 'sign_in' THEN
    IF num_nonnulls(p_session,p_generation,p_token,p_action,p_preview,p_account,p_inspection) <> 0 THEN
      RETURN false;
    END IF;
  ELSE
    PERFORM ops.require_admin_session(g.id,g.version,p_session,p_generation,p_token,p_env,p_id);
    IF p_purpose = 'reauthenticate' THEN
      SELECT * INTO a FROM ops.actions WHERE id=p_action AND preview_id=p_preview
        AND actor_grant_id=g.id AND grant_version=g.version
        AND session_id=p_session AND session_generation=p_generation
        AND receipt_state='previewed' FOR SHARE;
      IF NOT FOUND OR a.preview_expires_at <= clock_timestamp() THEN RETURN false; END IF;
    ELSIF p_purpose IS DISTINCT FROM 'inspection' THEN RETURN false;
    END IF;
  END IF;
  started := clock_timestamp();
  INSERT INTO ops.auth_attempts
    (id,grant_id,grant_version,session_id,session_generation,purpose,inspection_account_id,
     inspection_purpose_digest,action_id,bound_action_type,bound_target_id,bound_preview_id,
     state_digest,nonce_digest,browser_binding_digest,verifier_ciphertext,return_path,created_at,expires_at)
  VALUES (p_id,g.id,g.version,p_session,p_generation,p_purpose,p_account,p_inspection,p_action,
    a.action_type,a.target_id,p_preview,p_state,p_nonce,p_binding,p_verifier,p_return,started,started+interval '5 minutes');
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION ops.begin_admin_auth(text,uuid,bytea,bytea,bytea,bytea,text,text,uuid,bigint,bytea,uuid,uuid,uuid,bytea) FROM PUBLIC;

-- Spend first. Invalid browser bindings, stale sessions and expired challenges
-- lose the verifier as well. Only the winner receives the encrypted exchange data.
CREATE FUNCTION ops.take_admin_auth(
  p_env text, p_state bytea, p_binding bytea, p_session uuid, p_generation bigint, p_token bytea
) RETURNS TABLE (attempt_id uuid, encrypted bytea, nonce_hash bytea, pin_version integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  t ops.auth_attempts%ROWTYPE;
  g ops.admin_grants%ROWTYPE;
  valid boolean;
BEGIN
  SELECT * INTO g FROM ops.admin_grants WHERE environment=p_env AND revoked_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT * INTO t FROM ops.auth_attempts WHERE grant_id=g.id AND state_digest=p_state
    AND consumed_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  valid := t.grant_version=g.version AND t.browser_binding_digest=p_binding
    AND t.session_id IS NOT DISTINCT FROM p_session AND t.session_generation IS NOT DISTINCT FROM p_generation
    AND (t.session_id IS NULL) = (p_token IS NULL);
  IF valid AND t.session_id IS NOT NULL THEN
    PERFORM 1 FROM ops.admin_sessions WHERE id=t.session_id AND generation=t.session_generation
      AND token_digest=p_token AND revoked_at IS NULL AND least(idle_expires_at,expires_at)>clock_timestamp() FOR SHARE;
    valid := FOUND;
  END IF;
  IF valid AND t.expires_at > clock_timestamp() THEN
    BEGIN
      UPDATE ops.auth_attempts SET verifier_ciphertext=NULL,consumed_at=clock_timestamp() WHERE id=t.id;
      IF NOT FOUND THEN RAISE EXCEPTION 'Missing attempt'; END IF;
      RETURN QUERY SELECT t.id,t.verifier_ciphertext,t.nonce_digest,g.pin_key_version;
      RETURN;
    EXCEPTION WHEN check_violation THEN
      -- The trigger rechecks clocks after waiting for session/preview locks.
      NULL;
    END;
  END IF;
  DELETE FROM ops.auth_attempts WHERE id=t.id;
  INSERT INTO ops.audit_events(environment,actor,request_id,event_type,reason_code,outcome_code)
    VALUES (p_env,'unidentified',gen_random_uuid(),'auth_denied','attempt_invalid','denied');
  RETURN;
END;
$$;
REVOKE ALL ON FUNCTION ops.take_admin_auth(text,bytea,bytea,uuid,bigint,bytea) FROM PUBLIC;

-- The server supplies digests only after OIDC verification. Never project
-- grant pins or ciphertext to the command role. Only the pinned subject can
-- close a grant on an address change. Provider failures pass null digests.
CREATE FUNCTION ops.finish_admin_auth(
  p_env text, p_attempt uuid, p_state bytea, p_binding bytea, p_token bytea,
  p_pin_version integer, p_subject bytea, p_email bytea, p_managed boolean
) RETURNS TABLE (grant_id uuid, grant_version bigint, verified_at timestamptz, purpose text,
  return_path text, account_id uuid, purpose_digest bytea, action_id uuid, preview_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  g ops.admin_grants%ROWTYPE;
  t ops.auth_attempts%ROWTYPE;
  outcome text := 'verification_failed';
  checked timestamptz;
  pinned boolean;
  session_deadline timestamptz;
  preview_deadline timestamptz;
BEGIN
  SELECT * INTO g FROM ops.admin_grants WHERE environment=p_env AND revoked_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT * INTO t FROM ops.auth_attempts AS x WHERE x.id=p_attempt AND x.grant_id=g.id
    AND x.grant_version=g.version AND x.state_digest=p_state AND x.browser_binding_digest=p_binding
    AND x.consumed_at IS NOT NULL FOR UPDATE;
  IF NOT FOUND OR EXISTS (SELECT FROM ops.audit_events WHERE id=p_attempt) THEN RETURN; END IF;

  IF t.session_id IS NOT NULL THEN
    SELECT least(s.idle_expires_at,s.expires_at) INTO session_deadline FROM ops.admin_sessions s
      WHERE s.id=t.session_id AND s.generation=t.session_generation
        AND s.token_digest=p_token AND s.revoked_at IS NULL FOR SHARE;
    IF NOT FOUND THEN session_deadline := '-infinity'; END IF;
  END IF;
  IF t.action_id IS NOT NULL THEN
    SELECT a.preview_expires_at INTO preview_deadline FROM ops.actions a
      WHERE a.id=t.action_id AND a.preview_id=t.bound_preview_id AND a.receipt_state='previewed' FOR SHARE;
    IF NOT FOUND THEN preview_deadline := '-infinity'; END IF;
  END IF;

  checked := clock_timestamp();
  -- A stale challenge can never confer access. A verified change to this
  -- live grant's pinned address must still close access on the other devices.
  pinned := g.google_issuer='https://accounts.google.com' AND g.pin_key_version=p_pin_version
    AND g.google_subject_digest=p_subject AND octet_length(p_email)=32;
  IF pinned AND g.verified_email_digest <> p_email THEN
    outcome := 'address_changed';
    UPDATE ops.admin_grants SET revoked_at=checked,version=version+1 WHERE id=g.id;
    UPDATE ops.admin_sessions AS s SET revoked_at=checked WHERE s.grant_id=g.id AND s.revoked_at IS NULL;
    DELETE FROM ops.auth_attempts AS x WHERE x.grant_id=g.id;
  ELSIF t.expires_at <= checked OR session_deadline <= checked OR preview_deadline <= checked THEN
    outcome := 'attempt_expired';
  ELSIF pinned AND p_managed THEN
    outcome := 'identity_verified';
  END IF;

  INSERT INTO ops.audit_events(environment,actor,actor_grant_id,request_id,id,event_type,
    reason_code,outcome_code,occurred_at)
  VALUES (p_env,CASE WHEN outcome='identity_verified' THEN 'founder' ELSE 'unidentified' END,g.id,
    gen_random_uuid(),p_attempt,'google_verification',outcome,
    CASE WHEN outcome='identity_verified' THEN 'allowed' ELSE 'denied' END,checked);
  IF NOT FOUND THEN RAISE EXCEPTION 'Missing audit'; END IF;
  IF outcome='identity_verified' THEN
    RETURN QUERY SELECT g.id,g.version,checked,t.purpose,t.return_path,t.inspection_account_id,
      t.inspection_purpose_digest,t.action_id,t.bound_preview_id;
  ELSE
    DELETE FROM ops.auth_attempts WHERE id=t.id;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION ops.finish_admin_auth(text,uuid,bytea,bytea,bytea,integer,bytea,bytea,boolean) FROM PUBLIC;
