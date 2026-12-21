-- Add founder corrections for connected public profiles. The existing test-only
-- decision modes keep their environment check. The account helper remains
-- private and executes with the privileges of the existing entry point.

CREATE OR REPLACE FUNCTION ops.admin_account_decision(
  p_grant uuid,p_version bigint,p_session uuid,p_generation bigint,p_token bytea,
  p_environment text,p_request uuid,p_mode text,p_input jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  auth record;
  d ops.actions%ROWTYPE;
  a public.creator_accounts%ROWTYPE;
  k uuid := (p_input->>'requestKey')::uuid;
  subject uuid := (p_input#>>'{target,id}')::uuid;
  operation text := p_input->>'action';
  change jsonb := p_input->'change';
  desired text := change->>'handle';
  fingerprint bytea;
  active_verification uuid;
  previous_verification uuid;
  reviewed_revision bigint;
  audit_id uuid;
  lock_key text;
  summary text;
  stamp timestamptz;
BEGIN
  IF p_environment IS NULL OR p_environment NOT IN ('test','production') OR k IS NULL OR
     (p_mode IN ('preview','commit','receipt')) IS NOT TRUE THEN
    RETURN '{"error":"invalid_input"}';
  END IF;
  IF p_environment='production' AND p_mode<>'receipt' AND NOT coalesce(
      operation='edit_profile' AND change->>'type'='edit_profile'
      AND p_input->>'reasonCode' IN ('support','correction')
      AND jsonb_typeof(change)='object'
      AND (change-ARRAY['type','displayName','bio'])='{}'::jsonb, false) THEN
    RETURN '{"error":"invalid_input"}';
  END IF;

  SELECT * INTO STRICT auth FROM ops.require_admin_session(p_grant,p_version,p_session,p_generation,p_token,p_environment,p_request);
  PERFORM pg_advisory_xact_lock(hashtextextended('ops.decision:'||k,0));
  SELECT * INTO d FROM ops.actions WHERE request_key=k FOR UPDATE;
  IF d.id IS NOT NULL AND ((d.actor_grant_id,d.grant_version,d.session_id,d.session_generation)
      IS DISTINCT FROM (p_grant,p_version,p_session,p_generation) OR d.target_type<>'account'
      OR (p_environment='production' AND d.action_type<>'edit_profile')
      OR d.action_type NOT IN ('edit_profile','change_type','change_handle','verify','revoke_verification')) THEN
    RETURN '{"error":"not_found"}';
  END IF;
  IF d.id IS NULL AND p_mode<>'preview' THEN RETURN '{"error":"not_found"}'; END IF;
  IF d.receipt_state='previewed' AND d.preview_expires_at<=clock_timestamp() THEN
    UPDATE ops.actions SET receipt_state='expired',completed_at=clock_timestamp(),
      preview_ciphertext=NULL,outcome_code='expired' WHERE id=d.id RETURNING * INTO STRICT d;
  END IF;

  IF p_mode<>'receipt' THEN
    IF (subject IS NOT NULL AND p_input#>>'{target,type}'='account'
      AND operation IN ('edit_profile','change_type','change_handle','verify','revoke_verification')
      AND change->>'type'=operation AND p_input->>'digest' ~ '^[a-f0-9]{64}$'
      AND p_input->>'reasonCode' IN ('support','correction','moderation','verification')) IS NOT TRUE
      THEN RETURN '{"error":"invalid_input"}'; END IF;
    -- Include the normalized SQL input as well as the server's keyed digest of private fields.
    fingerprint:=sha256(convert_to((p_input-ARRAY['actionId','ciphertext','noteCiphertext','previewId','confirmation'])::text,'UTF8'));
    IF d.id IS NOT NULL AND d.request_digest<>fingerprint THEN RETURN '{"error":"conflict"}'; END IF;
    IF p_mode='commit' AND d.preview_id IS DISTINCT FROM (p_input->>'previewId')::uuid THEN RETURN '{"error":"conflict"}'; END IF;
    IF d.receipt_state='expired' THEN RETURN '{"error":"expired"}'; END IF;
    IF d.receipt_state IS NOT NULL AND d.receipt_state<>'previewed' AND
      (p_mode='preview' OR d.receipt_state<>'applied') THEN RETURN '{"error":"conflict"}'; END IF;
  END IF;

  IF p_mode<>'receipt' AND (d.id IS NULL OR d.receipt_state='previewed') THEN
    SELECT * INTO a FROM public.creator_accounts WHERE id=subject FOR UPDATE;
    IF NOT FOUND THEN RETURN '{"error":"not_found"}'; END IF;
    IF a.revision::text IS DISTINCT FROM p_input#>>'{target,version}' THEN RETURN '{"error":"stale_record"}'; END IF;
    IF a.handle IS NULL OR NOT EXISTS (SELECT FROM ops.admin_account_state(subject)
        WHERE manager_state='connected' AND guest_visible AND active AND ready AND NOT held)
      THEN RETURN '{"error":"conflict"}'; END IF;
    SELECT id,verified_revision INTO previous_verification,reviewed_revision
      FROM ops.account_verifications WHERE account_id=subject AND revoked_at IS NULL FOR UPDATE;
    IF reviewed_revision=a.revision THEN active_verification:=previous_verification; END IF;
    CASE operation
      WHEN 'edit_profile' THEN
        IF (jsonb_typeof(change->'displayName')='string' AND length(btrim(change->>'displayName')) BETWEEN 1 AND 200
           AND jsonb_typeof(change->'bio') IN ('string','null') AND coalesce(length(change->>'bio'),0)<=5000)
           IS NOT TRUE THEN RETURN '{"error":"invalid_input"}'; END IF;
        IF (a.bio_rich IS NOT NULL AND a.bio_plain IS DISTINCT FROM change->>'bio') OR
           (a.display_name,a.bio_plain) IS NOT DISTINCT FROM (change->>'displayName',change->>'bio')
           THEN RETURN '{"error":"conflict"}'; END IF;
        summary:='Update the public profile for @'||a.handle||'.';
      WHEN 'change_type' THEN
        IF (change->>'accountType' IN ('Personal','Creator','Business') AND
          a.account_type IS DISTINCT FROM change->>'accountType') IS NOT TRUE THEN RETURN '{"error":"conflict"}'; END IF;
        summary:='Change @'||a.handle||' to '||(change->>'accountType')||'.';
      WHEN 'change_handle' THEN
        IF desired IS NULL OR desired !~ '^[a-z][a-z0-9-]{1,28}[a-z0-9]$' OR desired LIKE '%--%'
           OR desired=lower(a.handle) THEN RETURN '{"error":"invalid_input"}'; END IF;
        FOR lock_key IN SELECT u FROM unnest(ARRAY[lower(a.handle),desired]) u ORDER BY u COLLATE "C" LOOP
          PERFORM pg_advisory_xact_lock(hashtextextended('explorers-handle:'||lock_key,0));
        END LOOP;
        IF EXISTS(SELECT FROM public.creator_accounts WHERE lower(handle)=desired)
          OR EXISTS(SELECT FROM public.account_handle_holds WHERE
           (handle_key=desired AND account_id<>subject AND held_until>clock_timestamp()) OR
           (account_id=subject AND created_at+interval '30 days'>clock_timestamp()))
           THEN RETURN '{"error":"conflict"}'; END IF;
        summary:='Change @'||a.handle||' to @'||desired||'. The old username will be held for 30 days.';
      WHEN 'verify' THEN
        IF active_verification IS NOT NULL OR (a.account_type IN ('Business','Creator')) IS NOT TRUE
          THEN RETURN '{"error":"conflict"}'; END IF;
        summary:='Mark @'||a.handle||' as verified internally.';
      WHEN 'revoke_verification' THEN
        IF active_verification IS NULL THEN RETURN '{"error":"conflict"}'; END IF;
        summary:='Remove internal verification for @'||a.handle||'.';
    END CASE;
    IF active_verification IS NOT NULL AND operation IN ('change_handle','change_type') THEN
      summary:=summary||' Internal verification will be removed.';
    END IF;
    SELECT * INTO STRICT auth FROM ops.require_admin_session(p_grant,p_version,p_session,p_generation,p_token,p_environment,p_request);
    stamp:=clock_timestamp();
    IF d.preview_expires_at<=stamp THEN
      UPDATE ops.actions SET receipt_state='expired',completed_at=stamp,preview_ciphertext=NULL,outcome_code='expired'
        WHERE id=d.id;
      RETURN '{"error":"expired"}';
    END IF;
    IF operation<>'edit_profile' AND auth.verified_at+interval '5 minutes'<=stamp THEN RETURN '{"error":"verification_required"}'; END IF;
    IF p_mode='preview' THEN
      IF d.id IS NULL THEN
        INSERT INTO ops.actions(id,actor_grant_id,grant_version,session_id,session_generation,request_key,
          digest_version,preview_ciphertext,request_digest,action_type,reason_code,preview_id,preview_expires_at,
          target_type,target_id,expected_target_version,subject_uuid,created_at,explanation_ciphertext,explanation_erase_after)
        VALUES ((p_input->>'actionId')::uuid,p_grant,p_version,p_session,p_generation,k,
          1,decode(p_input->>'ciphertext','hex'),fingerprint,operation,p_input->>'reasonCode',gen_random_uuid(),
          least(stamp+interval '5 minutes',CASE WHEN operation<>'edit_profile' THEN auth.verified_at+interval '5 minutes' END,
                auth.idle_expires_at,auth.expires_at),
          'account',subject::text,a.revision::text,subject,stamp,decode(p_input->>'noteCiphertext','hex'),
          CASE WHEN p_input->>'noteCiphertext' IS NOT NULL THEN stamp+interval '30 days' END) RETURNING * INTO STRICT d;
      END IF;
      RETURN jsonb_build_object('requestKey',k,'previewId',d.preview_id,'expiresAt',d.preview_expires_at,
        'summary',summary,'confirmation',a.handle);
    END IF;
    IF p_input->>'confirmation' IS DISTINCT FROM a.handle THEN RETURN '{"error":"invalid_input"}'; END IF;
    UPDATE ops.actions SET receipt_state='pending',requested_at=stamp,verified_at=auth.verified_at
      WHERE id=d.id RETURNING * INTO STRICT d;
    IF operation='change_handle' THEN
      DELETE FROM public.account_handle_holds WHERE handle_key=desired AND account_id=subject;
      INSERT INTO public.account_handle_holds(handle_key,account_id,held_until,created_at)
        VALUES(lower(a.handle),subject,stamp+interval '30 days',stamp)
        ON CONFLICT(handle_key) DO UPDATE SET account_id=excluded.account_id,held_until=excluded.held_until,created_at=excluded.created_at;
      IF NOT FOUND THEN RAISE EXCEPTION 'Missing username hold'; END IF;
    END IF;
    UPDATE public.creator_accounts SET
      display_name=CASE WHEN operation='edit_profile' THEN change->>'displayName' ELSE display_name END,
      bio_plain=CASE WHEN operation='edit_profile' THEN change->>'bio' ELSE bio_plain END,
      account_type=CASE WHEN operation='change_type' THEN change->>'accountType' ELSE account_type END,
      handle=CASE WHEN operation='change_handle' THEN desired ELSE handle END,
      revision=revision+1,updated_at=stamp WHERE id=subject;
    IF NOT FOUND THEN RAISE EXCEPTION 'Missing account write'; END IF;
    UPDATE ops.actions SET receipt_state='applied',completed_at=clock_timestamp(),preview_ciphertext=NULL,
      outcome_code=operation WHERE id=d.id RETURNING * INTO STRICT d;
    INSERT INTO ops.audit_events(environment,actor,actor_grant_id,action_id,request_id,event_type,
      target_type,target_ref,account_scope_ref,reason_code,outcome_code,occurred_at)
    VALUES(p_environment,'founder',p_grant,d.id,p_request,'decision_applied','account',subject::text,
      sha256(convert_to('account:'||subject::text,'UTF8')),d.reason_code,d.outcome_code,d.completed_at)
    RETURNING id INTO STRICT audit_id;
    IF previous_verification IS NOT NULL THEN
      IF operation='edit_profile' AND active_verification IS NOT NULL THEN
        -- The founder reviewed this exact profile-only edit.
        UPDATE ops.account_verifications SET verified_revision=a.revision+1 WHERE id=active_verification;
      ELSE
        UPDATE ops.account_verifications SET revoked_at=stamp,
          revoked_by_action_id=CASE WHEN operation='revoke_verification' THEN d.id END,
          invalidation_event_ref=CASE WHEN operation<>'revoke_verification' THEN audit_id END
          WHERE id=previous_verification;
      END IF;
      IF NOT FOUND THEN RAISE EXCEPTION 'Missing verification update'; END IF;
    END IF;
    IF operation='verify' THEN
      INSERT INTO ops.account_verifications(account_id,verified_by_action_id,evidence_ref,verified_at,verified_revision)
        VALUES(subject,d.id,audit_id,stamp,a.revision+1);
      IF NOT FOUND THEN RAISE EXCEPTION 'Missing verification'; END IF;
    END IF;
  END IF;
  PERFORM ops.require_admin_session(p_grant,p_version,p_session,p_generation,p_token,p_environment,p_request);
  RETURN jsonb_build_object('requestKey',k,'state',d.receipt_state,
    'receiptId',CASE WHEN d.completed_at IS NOT NULL THEN d.id END,
    'target',jsonb_build_object('type','account','id',d.target_id,'version',d.expected_target_version),
    'at',coalesce(d.completed_at,d.created_at),'outcome',coalesce(d.outcome_code,d.receipt_state));
END;
$$;

CREATE OR REPLACE FUNCTION ops.admin_decision(
  p_grant uuid,p_version bigint,p_session uuid,p_generation bigint,p_token bytea,
  p_environment text,p_request uuid,p_mode text,p_input jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF p_environment='production' AND p_mode IN ('profile_preview','profile_commit','profile_receipt') THEN
    RETURN ops.admin_account_decision(p_grant,p_version,p_session,p_generation,p_token,p_environment,
      p_request,substr(p_mode,9),p_input);
  END IF;
  IF p_environment IS DISTINCT FROM 'test' THEN RETURN '{"error":"invalid_input"}'; END IF;
  PERFORM ops.require_admin_session(p_grant,p_version,p_session,p_generation,p_token,p_environment,p_request);
  IF p_mode='receipt_all' AND EXISTS(SELECT FROM ops.actions WHERE request_key=(p_input->>'requestKey')::uuid
      AND target_type='account') THEN p_mode:='receipt'; END IF;
  IF p_mode IN ('verify_visibility','review_hold','receipt_all') OR
     (p_mode IN ('preview','commit') AND p_input->>'action' IN ('hide','restore')) THEN
    RETURN ops.admin_moderation(p_grant,p_version,p_session,p_generation,p_token,p_environment,p_request,p_mode,p_input);
  END IF;
  RETURN ops.admin_account_decision(p_grant,p_version,p_session,p_generation,p_token,p_environment,p_request,p_mode,p_input);
END;
$$;
