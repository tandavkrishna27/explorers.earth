-- Verification applies to a reviewed account revision. Ordinary creator writes
-- remain entirely independent of ops. On a revision mismatch both reads fail
-- closed until a founder reviews the new version.
ALTER TABLE ops.account_verifications ADD COLUMN verified_revision bigint CHECK (verified_revision>0);

-- Synthetic founder pilot only. No membership, login or public sign-in changes.
CREATE FUNCTION ops.admin_decision(
  p_grant uuid,p_version bigint,p_session uuid,p_generation bigint,p_token bytea,
  p_environment text,p_request uuid,p_mode text,p_input jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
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
  IF p_environment IS DISTINCT FROM 'test' OR k IS NULL OR
     (p_mode IN ('preview','commit','receipt')) IS NOT TRUE THEN
    RETURN '{"error":"invalid_input"}';
  END IF;
  SELECT * INTO STRICT auth FROM ops.require_admin_session(p_grant,p_version,p_session,p_generation,p_token,p_environment,p_request);
  PERFORM pg_advisory_xact_lock(hashtextextended('ops.decision:'||k,0));
  SELECT * INTO d FROM ops.actions WHERE request_key=k FOR UPDATE;
  IF d.id IS NOT NULL AND ((d.actor_grant_id,d.grant_version,d.session_id,d.session_generation)
      IS DISTINCT FROM (p_grant,p_version,p_session,p_generation) OR d.target_type<>'account'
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
REVOKE ALL ON FUNCTION ops.admin_decision(uuid,bigint,uuid,bigint,bytea,text,uuid,text,jsonb) FROM PUBLIC;


-- Same private projections as 0076 with version-bound verification.
CREATE OR REPLACE FUNCTION ops.admin_directory(p_filter jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  term text := p_filter->>'search';
  address text := p_filter->>'email';
  wanted text := coalesce(p_filter->>'handle',lower(term));
  a_skip integer := coalesce((p_filter->>'accountCursor')::int,0);
  u_skip integer := coalesce((p_filter->>'userCursor')::int,0);
  result jsonb;
BEGIN
  WITH users AS (
    SELECT u.id,u.name,u.email,u.email_verified,u.created_at AT TIME ZONE 'UTC' created,
      ss.blocked_at IS NOT NULL blocked,
      CASE WHEN term=u.id THEN 'id' WHEN address=lower(u.email) THEN 'email'
        WHEN length(term)>=3 AND strpos(lower(u.name),lower(term))>0 THEN 'name'
        WHEN term='' THEN 'all' END direct,
      jsonb_build_object('id',u.id,'name',u.name,'email',u.email,'verified',u.email_verified) link
    FROM public.auth_user u LEFT JOIN public.user_security_state ss ON ss.user_id=u.id
  ), profiles AS (
    SELECT a.id,a.handle,a.display_name,a.account_type,a.revision,a.created_at,a.updated_at,a.status,a.onboarding_status,
      st.held,st.manager_state,st.guest_visible,
      CASE WHEN lower(term)=a.id::text THEN 'id'
           WHEN wanted IS NOT NULL AND ops.admin_handle_match(wanted,a.id,a.handle_key) IS NOT NULL
             THEN ops.admin_handle_match(wanted,a.id,a.handle_key)
           WHEN length(term)>=3 AND strpos(lower(a.display_name),lower(term))>0 THEN 'name'
           WHEN term='' THEN 'all' END direct,
      jsonb_build_object('id',a.id,'name',coalesce(a.display_name,a.handle,'Unnamed account'),
        'handle',a.handle,'type',a.account_type,'avatarId',CASE WHEN st.guest_visible THEN
          (SELECT m.media_id FROM public.profile_media m JOIN public.media_assets ma ON ma.id=m.media_id
            WHERE m.account_id=a.id AND m.slot='profile' AND ma.account_id=a.id AND ma.status='ready') END) link
    FROM public.creator_accounts a JOIN ops.admin_account_state(NULL) st ON st.account_id=a.id
  ), links AS (
    SELECT m.account_id,m.user_id,u.link login,u.direct user_match,a.link profile,a.direct profile_match
    FROM public.account_memberships m JOIN users u ON u.id=m.user_id JOIN profiles a ON a.id=m.account_id
  ), former AS (
    SELECT DISTINCT ah.account_scope_ref,ah.previous_member_ref
    FROM ops.account_history ah WHERE ah.previous_member_ref IS NOT NULL AND ah.erase_after>statement_timestamp()
      AND ah.previous_member_ref IS DISTINCT FROM ah.next_member_ref
  ), account_matches AS (
    SELECT a.*,CASE WHEN a.direct IN ('id','handle','prior_handle') THEN a.direct
        WHEN EXISTS (SELECT 1 FROM links l WHERE l.account_id=a.id AND l.user_match IN ('id','email')) THEN 'manager'
        WHEN a.direct IS NOT NULL THEN a.direct
        WHEN EXISTS (SELECT 1 FROM links l WHERE l.account_id=a.id AND l.user_match='name') THEN 'manager'
        WHEN EXISTS (SELECT 1 FROM former f JOIN users u ON f.previous_member_ref=sha256(convert_to('user:'||u.id,'UTF8'))
          WHERE f.account_scope_ref=sha256(convert_to('account:'||a.id::text,'UTF8')) AND u.direct IN ('email','id')) THEN 'former_manager'
      END matched
    FROM profiles a WHERE (NOT p_filter?'type' OR a.account_type=p_filter->>'type')
      AND (NOT p_filter?'managerState' OR a.manager_state=p_filter->>'managerState')
      AND (NOT p_filter?'onboarding' OR a.onboarding_status=p_filter->>'onboarding')
      AND (NOT p_filter?'status' OR a.status=p_filter->>'status')
      AND (NOT p_filter?'held' OR a.held=(p_filter->>'held')::boolean)
      AND (NOT p_filter?'from' OR a.created_at>=(p_filter->>'from')::timestamptz)
      AND (NOT p_filter?'to' OR a.created_at<(p_filter->>'to')::timestamptz)
  ), user_matches AS (
    SELECT u.*,coalesce(u.direct,CASE WHEN EXISTS (SELECT 1 FROM links l
      WHERE l.user_id=u.id AND l.profile_match IS NOT NULL) THEN 'account' END) matched
    FROM users u WHERE (NOT p_filter?'linked' OR (p_filter->>'linked')::boolean=EXISTS (SELECT 1 FROM links l WHERE l.user_id=u.id))
      AND (NOT p_filter?'blocked' OR u.blocked=(p_filter->>'blocked')::boolean)
      AND (NOT p_filter?'from' OR u.created>=(p_filter->>'from')::timestamptz)
      AND (NOT p_filter?'to' OR u.created<(p_filter->>'to')::timestamptz)
  ), accounts AS (
    SELECT a.*,CASE a.matched WHEN 'id' THEN 1 WHEN 'handle' THEN 2 WHEN 'prior_handle' THEN 3
      WHEN 'manager' THEN 4 WHEN 'former_manager' THEN 5 ELSE 6 END relevance
    FROM account_matches a WHERE a.matched IS NOT NULL
  ), logins AS (
    SELECT u.*,CASE u.matched WHEN 'id' THEN 1 WHEN 'email' THEN 2 WHEN 'account' THEN 3 ELSE 4 END relevance
    FROM user_matches u WHERE u.matched IS NOT NULL
  )
  SELECT jsonb_build_object(
    'accounts',ops.admin_results((SELECT jsonb_agg(a.link || jsonb_build_object(
      'manager',CASE WHEN a.manager_state='connected' THEN (SELECT l.login FROM links l WHERE l.account_id=a.id) END,
      'managerState',a.manager_state,'guestVisible',a.guest_visible,'status',a.status,'version',a.revision::text,
      'verified',EXISTS(SELECT 1 FROM ops.account_verifications v WHERE v.account_id=a.id AND v.revoked_at IS NULL AND v.verified_revision=a.revision),
      'held',a.held,'onboarding',a.onboarding_status,'createdAt',a.created_at,'updatedAt',a.updated_at,'matchedBy',a.matched
      ) ORDER BY a.relevance,a.id) FROM (SELECT * FROM accounts ORDER BY relevance,id LIMIT 25 OFFSET a_skip) a),
      (SELECT count(*) FROM accounts),a_skip),
    'users',ops.admin_results((SELECT jsonb_agg(u.link || jsonb_build_object(
      'avatarId',(SELECT l.profile->>'avatarId' FROM links l WHERE l.user_id=u.id ORDER BY l.account_id LIMIT 1),
      'avatarAccountId',(SELECT l.profile->>'id' FROM links l WHERE l.user_id=u.id
        AND l.profile->>'avatarId' IS NOT NULL ORDER BY l.account_id LIMIT 1),
      'accounts',coalesce((SELECT jsonb_agg(l.profile ORDER BY l.account_id) FROM links l WHERE l.user_id=u.id),'[]'::jsonb),
      'providers',ARRAY(SELECT DISTINCT aa.provider_id FROM public.auth_account aa WHERE aa.user_id=u.id ORDER BY aa.provider_id),
      'createdAt',u.created,'blocked',u.blocked,'matchedBy',u.matched
      ) ORDER BY u.relevance,u.id) FROM (SELECT * FROM logins ORDER BY relevance,id LIMIT 25 OFFSET u_skip) u),
      (SELECT count(*) FROM logins),u_skip)
  ) INTO result;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION ops.admin_directory(jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION ops.admin_report(
  p_grant uuid,p_version bigint,p_session uuid,p_generation bigint,p_token_digest bytea,
  p_environment text,p_request uuid,p_report text,p_start timestamptz,p_end timestamptz,
  p_layer text,p_dimension text,p_source text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE result jsonb;
  checked timestamptz := statement_timestamp();
  midnight timestamptz := date_trunc('day',checked,'UTC');
  previous_start timestamptz;
  previous_end timestamptz;
BEGIN
  PERFORM 1 FROM ops.require_admin_session(p_grant,p_version,p_session,p_generation,p_token_digest,p_environment,p_request);
  IF p_report IS NULL OR p_report NOT IN ('today','operations','analytics','geo')
    OR (p_report='geo' AND (p_layer IS NULL OR p_layer NOT IN ('views','qr','profiles','places')))
    OR (p_report<>'geo' AND p_layer IS NOT NULL)
    OR (p_dimension IS NOT NULL AND NOT CASE WHEN p_layer='profiles'
      THEN p_dimension IN ('Personal','Business','Creator')
      ELSE p_dimension IN ('places','guides','books','movies','games','apps','products','people','music') END)
    OR (p_source IS NOT NULL AND (p_source NOT IN
      ('direct','referral','campaign','instagram','facebook','google','youtube','linkedin','newsletter','whatsapp','qr_code_scan')
      OR p_layer IN ('qr','places','profiles')))
    OR p_start IS NULL OR p_end IS NULL OR NOT isfinite(p_start) OR NOT isfinite(p_end)
    OR p_start<>date_trunc('day',p_start,'UTC') OR p_end<p_start OR p_end>checked
    OR p_end-p_start>interval '2160 hours'
    OR (p_start<>midnight AND (p_start=p_end OR p_end<>date_trunc('day',p_end,'UTC')))
  THEN RAISE EXCEPTION 'Unsupported report' USING ERRCODE='22023'; END IF;
  INSERT INTO ops.audit_events
    (environment,actor,actor_grant_id,request_id,event_type,target_type,target_ref,reason_code,outcome_code)
    VALUES (p_environment,'founder',p_grant,p_request,'report_read','report',p_report,'dashboard','allowed');
  IF NOT FOUND THEN RAISE EXCEPTION 'Report audit unavailable'; END IF;
  CASE p_report
    WHEN 'today' THEN result := ops.report_today(p_environment);
    WHEN 'operations' THEN result := ops.report_operations(p_environment);
    WHEN 'geo' THEN result := ops.report_geo(p_start,p_end,p_layer,p_dimension,p_source);
    WHEN 'analytics' THEN
      previous_start := CASE WHEN p_start=midnight THEN p_start-interval '24 hours' ELSE p_start-(p_end-p_start) END;
      previous_end := CASE WHEN p_start=midnight THEN p_end-interval '24 hours' ELSE p_start END;
      result := jsonb_build_object(
        'current',ops.report_inventory() || ops.report_growth(p_start,p_end,checked)
          || ops.report_traffic(p_start,p_end,p_dimension,p_source,true),
        'previous',ops.report_growth(previous_start,previous_end,checked)
          || ops.report_traffic(previous_start,previous_end,p_dimension,p_source,false),
        'support',NULL,
        'verified',(SELECT count(*) FROM ops.account_verifications v JOIN public.creator_accounts a ON a.id=v.account_id AND v.verified_revision=a.revision WHERE v.revoked_at IS NULL),
        'sessions',(SELECT count(*) FROM ops.admin_sessions s JOIN ops.admin_grants g
          ON g.id=s.grant_id AND g.version=s.grant_version WHERE g.environment=p_environment AND g.revoked_at IS NULL
          AND s.revoked_at IS NULL AND s.idle_expires_at>checked AND s.expires_at>checked),
        'signIns',(SELECT count(*) FROM ops.audit_events WHERE environment=p_environment
          AND event_type='google_verification' AND outcome_code='allowed' AND occurred_at>=p_start AND occurred_at<p_end),
        'activeHolds',(SELECT count(*) FROM ops.visibility_holds WHERE released_at IS NULL),
        'inspections',(SELECT count(*) FROM ops.audit_events WHERE environment=p_environment
          AND event_type IN ('private_profile_read','private_item_read') AND occurred_at>=p_start AND occurred_at<p_end),
        'snapshots',coalesce((SELECT jsonb_agg(jsonb_build_object('day',snapshot_day,'value',value,
          'coverage',coverage,'capturedAt',captured_at) ORDER BY snapshot_day)
          FROM ops.daily_snapshots WHERE definition_version=1 AND metric='publicProfiles'
          AND dimension='total' AND snapshot_day>=(p_start AT TIME ZONE 'UTC')::date
          AND snapshot_day<(p_end AT TIME ZONE 'UTC')::date),'[]'::jsonb)
      );
  END CASE;
  RETURN result || jsonb_build_object('asOf',checked,'version',1,'coverage','partial');
END;
$$;
REVOKE ALL ON FUNCTION ops.admin_report(uuid,bigint,uuid,bigint,bytea,text,uuid,text,timestamptz,timestamptz,text,text,text) FROM PUBLIC;
