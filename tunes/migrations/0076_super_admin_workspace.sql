-- Founder workspace. Neither creator roles nor the anonymous public get access.
-- Exchange an allowed Google audit receipt exactly once. All previous rows
-- are read again under locks, independent of what an HTTP client supplied.
CREATE FUNCTION ops.issue_admin_session(
  p_env text, p_attempt uuid, p_grant uuid, p_version bigint, p_purpose text,
  p_session uuid, p_generation bigint, p_token bytea, p_account uuid, p_digest bytea,
  p_action uuid, p_preview uuid, p_new bytea, p_device text, p_browser text, p_request uuid
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  t ops.auth_attempts%ROWTYPE;
  s ops.admin_sessions%ROWTYPE;
  checked timestamptz;
  verified timestamptz;
  deadline timestamptz;
BEGIN
  PERFORM 1 FROM ops.admin_grants WHERE environment=p_env AND id=p_grant AND version=p_version
    AND revoked_at IS NULL AND provisioned_at <= clock_timestamp() FOR UPDATE;
  IF NOT FOUND OR p_new IS NULL OR octet_length(p_new)<>32 OR p_request IS NULL THEN RETURN false; END IF;
  SELECT a.* INTO t FROM ops.auth_attempts a WHERE a.id=p_attempt AND a.grant_id=p_grant
    AND a.grant_version=p_version AND a.purpose=p_purpose AND a.consumed_at IS NOT NULL
    AND (a.session_id,a.session_generation,a.inspection_account_id,a.inspection_purpose_digest,a.action_id,a.bound_preview_id)
      IS NOT DISTINCT FROM (p_session,p_generation,p_account,p_digest,p_action,p_preview) FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT occurred_at INTO verified FROM ops.audit_events WHERE id=t.id AND environment=p_env
    AND actor='founder' AND actor_grant_id=t.grant_id AND event_type='google_verification'
    AND reason_code='identity_verified' AND outcome_code='allowed' AND occurred_at>=t.consumed_at;
  IF NOT FOUND THEN RETURN false; END IF;
  deadline:=t.expires_at;
  IF p_purpose<>'sign_in' THEN
    SELECT * INTO s FROM ops.admin_sessions WHERE id=p_session AND token_digest=p_token
      AND generation=p_generation AND grant_id=p_grant AND grant_version=p_version AND revoked_at IS NULL FOR UPDATE;
    IF NOT FOUND OR s.verified_at>verified THEN RETURN false; END IF;
    deadline:=least(deadline,s.expires_at,s.idle_expires_at);
  ELSIF p_token IS NOT NULL THEN RETURN false;
  END IF;
  checked:=clock_timestamp();
  IF verified>checked OR deadline<=checked THEN RETURN false; END IF;
  IF p_purpose='sign_in' THEN
    INSERT INTO ops.admin_sessions(grant_id,grant_version,token_digest,device_class,browser_family,started_at,
      last_activity_at,verified_at,idle_expires_at,expires_at)
      VALUES(p_grant,p_version,p_new,p_device,p_browser,checked,checked,verified,
        checked+interval '15 minutes',checked+interval '8 hours') RETURNING * INTO s;
  ELSE
    SET CONSTRAINTS ALL DEFERRED;
    UPDATE ops.admin_sessions SET token_digest=p_new,generation=generation+1,verified_at=verified,
      last_activity_at=checked,idle_expires_at=least(expires_at,checked+interval '15 minutes')
      WHERE id=p_session RETURNING * INTO s;
    IF p_purpose='reauthenticate' THEN
      UPDATE ops.actions SET session_generation=s.generation,verified_at=verified,reauth_ref=t.id
        WHERE id=p_action AND preview_id=p_preview AND session_id=p_session AND session_generation=p_generation
          AND receipt_state='previewed' AND preview_expires_at>clock_timestamp() RETURNING least(deadline,preview_expires_at) INTO deadline;
      IF NOT FOUND THEN RAISE EXCEPTION 'Preview no longer current' USING ERRCODE='28000'; END IF;
    ELSIF p_purpose='inspection' THEN
      INSERT INTO ops.audit_events(environment,actor,actor_grant_id,request_id,event_type,target_type,target_ref,
        account_scope_ref,user_scope_ref,outcome_code,occurred_at)
        VALUES(p_env,'founder',p_grant,p_request,'verified_inspection','account',p_account::text,p_digest,
          sha256(convert_to(s.id::text||':'||s.generation::text,'UTF8')),'allowed',verified);
    END IF;
    UPDATE ops.actions SET receipt_state='cancelled',preview_ciphertext=NULL,completed_at=clock_timestamp() WHERE session_id=p_session
      AND session_generation=p_generation AND receipt_state='previewed';
  END IF;
  DELETE FROM ops.auth_attempts WHERE id=p_attempt OR (session_id=p_session AND session_generation=p_generation);
  INSERT INTO ops.audit_events(environment,actor,actor_grant_id,request_id,event_type,reason_code,outcome_code,occurred_at)
    VALUES(p_env,'founder',p_grant,p_request,CASE WHEN p_purpose='sign_in' THEN 'session_started' ELSE 'session_rotated' END,
      p_purpose,'allowed',checked);
  IF deadline<=clock_timestamp() THEN RAISE EXCEPTION 'Authorization expired' USING ERRCODE='28000'; END IF;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION ops.issue_admin_session(text,uuid,uuid,bigint,text,uuid,bigint,bytea,uuid,bytea,uuid,uuid,bytea,text,text,uuid) FROM PUBLIC;

CREATE FUNCTION ops.workspace_session(p_env text,p_token bytea,p_operation text,p_other uuid,p_request uuid)
RETURNS TABLE(session_id uuid,generation bigint,grant_id uuid,grant_version bigint,
              verified_at timestamptz,idle_expires_at timestamptz,expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  g ops.admin_grants%ROWTYPE;
  s ops.admin_sessions%ROWTYPE;
  checked timestamptz;
  target uuid;
BEGIN
  IF p_request IS NULL OR p_operation IS NULL OR p_operation NOT IN ('read','activity','logout','revoke')
    OR (p_other IS NOT NULL)<>(p_operation='revoke') THEN RETURN; END IF;
  IF p_operation='read' THEN
    SELECT * INTO g FROM ops.admin_grants WHERE environment=p_env AND revoked_at IS NULL FOR SHARE;
  ELSE
    SELECT * INTO g FROM ops.admin_grants WHERE environment=p_env AND revoked_at IS NULL FOR UPDATE;
  END IF;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT a.* INTO s FROM ops.admin_sessions a WHERE a.grant_id=g.id AND a.grant_version=g.version
    AND a.token_digest=p_token AND a.revoked_at IS NULL AND a.started_at>=g.provisioned_at FOR SHARE;
  checked:=clock_timestamp();
  IF NOT FOUND OR s.last_activity_at>checked OR least(s.idle_expires_at,s.expires_at)<=checked THEN RETURN; END IF;
  IF p_operation='activity' THEN
    UPDATE ops.admin_sessions a SET last_activity_at=checked,idle_expires_at=least(a.expires_at,checked+interval '15 minutes')
      WHERE a.id=s.id RETURNING * INTO s;
  ELSIF p_operation IN ('logout','revoke') THEN
    IF p_other=s.id THEN RETURN; END IF;
    target:=coalesce(p_other,s.id);
    UPDATE ops.admin_sessions a SET revoked_at=checked WHERE a.id=target AND a.grant_id=g.id AND a.grant_version=g.version
      AND a.revoked_at IS NULL;
    IF NOT FOUND THEN RETURN; END IF;
    -- An initial OAuth exchange has no session yet. Never let a pre-lock callback sign the founder back in.
    DELETE FROM ops.auth_attempts a WHERE a.session_id=target OR
      (a.grant_id=g.id AND a.purpose='sign_in' AND p_operation='logout');
    UPDATE ops.actions a SET receipt_state='cancelled',preview_ciphertext=NULL,completed_at=clock_timestamp() WHERE a.session_id=target AND a.receipt_state='previewed';
    INSERT INTO ops.audit_events(environment,actor,actor_grant_id,request_id,event_type,reason_code,outcome_code,occurred_at)
      VALUES(p_env,'founder',g.id,p_request,'session_revoked',p_operation,'applied',checked);
  END IF;
  IF least(s.idle_expires_at,s.expires_at)<=clock_timestamp() THEN
    RAISE EXCEPTION 'Session expired' USING ERRCODE='28000';
  END IF;
  RETURN QUERY SELECT s.id,s.generation,g.id,g.version,s.verified_at,s.idle_expires_at,s.expires_at;
END $$;
REVOKE ALL ON FUNCTION ops.workspace_session(text,bytea,text,uuid,uuid) FROM PUBLIC;

-- The reader receives only the verified address envelope for its current grant.
CREATE FUNCTION ops.workspace_access(p_grant uuid,p_version bigint,p_session uuid,p_generation bigint,
  p_token bytea,p_env text,p_request uuid)
RETURNS TABLE(id uuid,verified_email_ciphertext bytea,verified_email_digest bytea,pin_key_version integer,
  approved_at timestamptz,last_sign_in_at timestamptz,sessions jsonb,history jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM ops.require_admin_session(p_grant,p_version,p_session,p_generation,p_token,p_env,p_request);
  INSERT INTO ops.audit_events(environment,actor,actor_grant_id,request_id,event_type,outcome_code)
    VALUES(p_env,'founder',p_grant,p_request,'settings_viewed','allowed');
  RETURN QUERY SELECT g.id,g.verified_email_ciphertext,g.verified_email_digest,g.pin_key_version,g.provisioned_at,
    (SELECT max(s.started_at) FROM ops.admin_sessions s WHERE s.grant_id=g.id),
    (SELECT jsonb_agg(jsonb_build_object('id',s.id,'current',s.id=p_session,
       'device',coalesce(s.device_class,'Unknown device'),'browser',coalesce(s.browser_family,'Unknown browser'),
       'startedAt',s.started_at,'lastActivityAt',s.last_activity_at,'expiresAt',s.expires_at)
       ORDER BY (s.id=p_session) DESC,s.last_activity_at DESC,s.id)
      FROM ops.admin_sessions s WHERE s.grant_id=g.id AND s.grant_version=g.version
        AND s.revoked_at IS NULL AND least(s.idle_expires_at,s.expires_at)>clock_timestamp()),
    coalesce((SELECT jsonb_agg(h) FROM
      (SELECT a.event_type AS event,a.occurred_at AS at,a.outcome_code AS outcome FROM ops.audit_events a
       WHERE a.environment=p_env AND a.actor_grant_id=g.id AND a.event_type IN
        ('session_started','session_revoked','session_rotated','google_verification')
       ORDER BY a.occurred_at DESC,a.id DESC LIMIT 25) h),'[]'::jsonb)
    FROM ops.admin_grants g WHERE g.id=p_grant AND g.version=p_version;
END $$;
REVOKE ALL ON FUNCTION ops.workspace_access(uuid,bigint,uuid,bigint,bytea,text,uuid) FROM PUBLIC;

CREATE FUNCTION ops.workspace_audit(p_grant uuid,p_version bigint,p_session uuid,p_generation bigint,
  p_token bytea,p_env text,p_request uuid,p_filter text,p_cursor uuid,p_fields jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  batch jsonb;
  valid_cursor boolean;
BEGIN
  PERFORM ops.require_admin_session(p_grant,p_version,p_session,p_generation,p_token,p_env,p_request);
  -- A grant replacement must not erase audit history. Only sanitized columns
  -- from this deployment qualify. Even a cursor must belong to this filter.
  WITH visible AS (
    SELECT e.id,e.occurred_at AS at,e.event_type AS event,e.outcome_code AS outcome,e.actor,
      e.reason_code AS reason,e.target_type AS target,e.target_ref AS "targetId",e.environment,
      e.request_id AS "requestId",e.prior_state_code AS "priorState",e.resulting_state_code AS "nextState",
      e.ticket_id AS "ticketId",a.action_type AS action,a.reverses_action_id AS "reversesActionId"
    FROM ops.audit_events e LEFT JOIN ops.actions a ON a.id=e.action_id
    WHERE e.environment=p_env AND (p_filter='all' OR (p_filter='actions' AND e.action_id IS NOT NULL)
      OR (p_filter='support' AND e.ticket_id IS NOT NULL)
      OR (p_filter='access' AND e.event_type IN ('session_started','session_rotated','session_revoked',
        'google_verification','auth_denied','settings_viewed','verified_inspection','grant_provisioned','grant_revoked',
        'inspection_opened','inspection_closed','private_item_read','private_profile_read','workspace_disabled')))
    UNION ALL
    SELECT a.id,a.requested_at,'decision_pending','pending','founder',a.reason_code,a.target_type,a.target_id,
      g.environment,NULL::uuid,NULL::text,NULL::text,a.ticket_id,a.action_type,a.reverses_action_id
    FROM ops.actions a JOIN ops.admin_grants g ON g.id=a.actor_grant_id
    WHERE g.environment=p_env AND p_filter='pending' AND a.receipt_state='pending'
  ), matched AS NOT MATERIALIZED (
    SELECT * FROM visible v WHERE
      (p_fields->>'from' IS NULL OR v.at>=(p_fields->>'from')::timestamptz) AND
      (p_fields->>'to' IS NULL OR v.at<(p_fields->>'to')::timestamptz) AND
      (p_fields->>'target' IS NULL OR v.target=p_fields->>'target' OR v."targetId"=p_fields->>'target') AND
      (p_fields->>'ticket' IS NULL OR v."ticketId"=(p_fields->>'ticket')::uuid) AND
      (p_fields->>'outcome' IS NULL OR v.outcome=p_fields->>'outcome') AND
      (p_fields->>'action' IS NULL OR v.action=p_fields->>'action' OR v.event=p_fields->>'action')
  ), anchor AS (SELECT at FROM matched WHERE id=p_cursor), page AS (
    SELECT m.* FROM matched m WHERE p_cursor IS NULL OR (m.at,m.id)<((SELECT at FROM anchor),p_cursor)
    ORDER BY m.at DESC,m.id DESC LIMIT 26
  )
  SELECT coalesce(jsonb_agg(page ORDER BY page.at DESC,page.id DESC),'[]'::jsonb),
    p_cursor IS NULL OR EXISTS(SELECT FROM anchor) INTO batch,valid_cursor FROM page;
  IF NOT valid_cursor THEN RETURN '{"stale":true}'::jsonb; END IF;
  INSERT INTO ops.audit_events(environment,actor,actor_grant_id,request_id,event_type,outcome_code)
    VALUES(p_env,'founder',p_grant,p_request,'audit_viewed','allowed');
  RETURN jsonb_build_object('items',batch-25,'asOf',clock_timestamp(),'coverage','complete',
    'next',CASE WHEN jsonb_array_length(batch)>25 THEN batch->24->>'id' END);
END $$;
REVOKE ALL ON FUNCTION ops.workspace_audit(uuid,bigint,uuid,bigint,bytea,text,uuid,text,uuid,jsonb) FROM PUBLIC;

-- The following invoker helpers are private to the migration owner. A single
-- checked reader below authorizes and logs the response before disclosure.
CREATE FUNCTION ops.admin_account_state(p_account uuid)
RETURNS TABLE(account_id uuid, manager_state text, active boolean, ready boolean, held boolean, guest_visible boolean)
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RETURN QUERY
    WITH members AS (
      SELECT m.account_id, count(*) n, bool_or(EXISTS (
        SELECT 1 FROM public.account_memberships other
        WHERE other.user_id=m.user_id AND other.account_id<>m.account_id)) conflict
      FROM public.account_memberships m WHERE p_account IS NULL OR m.account_id=p_account GROUP BY m.account_id
    ), facts AS (
      SELECT a.id, a.public_profile, a.handle, a.onboarding_status, m.n, (m.conflict OR EXISTS(
          SELECT FROM public.account_memberships mm WHERE mm.account_id=a.id AND NOT EXISTS
          (SELECT FROM public.initial_account_bindings b WHERE b.account_id=a.id AND b.user_id=mm.user_id))) conflict,
        a.status='active' AND NOT EXISTS (SELECT 1 FROM ops.account_suspensions x
          WHERE x.account_id=a.id AND x.reinstated_at IS NULL)
          AND coalesce((SELECT l.transition='reactivate_account' FROM ops.account_lifecycle_reviews l
            WHERE l.account_id=a.id ORDER BY l.occurred_at DESC,l.id DESC LIMIT 1),true) live,
        EXISTS (SELECT 1 FROM public.account_presentation p WHERE p.account_id=a.id) presentation,
        EXISTS (SELECT 1 FROM ops.visibility_holds h WHERE h.owner_account_id=a.id
          AND h.target_type='profile' AND h.released_at IS NULL) blocked,
        EXISTS (SELECT 1 FROM ops.creator_milestones ms WHERE ms.account_id=a.id
          AND ms.milestone='first_ownership') OR EXISTS (
          SELECT 1 FROM ops.account_history ah WHERE ah.account_scope_ref=sha256(convert_to('account:'||a.id::text,'UTF8'))
          AND ah.event_type IN ('member_removed','ownership_changed','claim_completed','member_added')) formerly_owned,
        (SELECT pp.event_type FROM ops.profile_provenance pp
          WHERE pp.account_id=a.id ORDER BY pp.occurred_at DESC,pp.id DESC LIMIT 1) publication
      FROM public.creator_accounts a LEFT JOIN members m ON m.account_id=a.id
      WHERE p_account IS NULL OR a.id=p_account
    ), evaluated AS (
      SELECT f.*, CASE
        WHEN f.n>1 OR f.conflict THEN 'conflict'
        WHEN f.n=1 THEN 'connected'
        WHEN f.formerly_owned THEN 'disconnected'
        WHEN f.publication='publish_unclaimed' THEN 'unclaimed'
        ELSE 'unknown' END state,
        f.onboarding_status='complete' AND f.handle IS NOT NULL AND f.presentation
          AND (f.publication IS NULL OR f.publication IN ('claim_completed','publish_unclaimed')) prepared
      FROM facts f
    )
    SELECT e.id,e.state,e.live,e.prepared,e.blocked,e.live AND e.prepared AND NOT e.blocked AND e.public_profile
    FROM evaluated e;
END;
$$;
REVOKE ALL ON FUNCTION ops.admin_account_state(uuid) FROM PUBLIC;

CREATE FUNCTION ops.admin_content_state(p_account uuid)
RETURNS TABLE(account_id uuid, category text, kind text, item_id uuid, sample boolean, held boolean,
              guest_visible boolean, eligible_parents uuid[])
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RETURN QUERY
    WITH eligible_categories AS (
      SELECT s.account_id,s.category FROM ops.admin_account_state(p_account) a
        JOIN public.account_category_settings s ON s.account_id=a.account_id AND s.is_public
      WHERE a.guest_visible
    ), collections AS (
      SELECT c.account_id,c.category,CASE WHEN c.category='guides' THEN 'guide' ELSE 'list' END kind,
        c.id,c.is_sample,h.id IS NOT NULL held,
        s.account_id IS NOT NULL AND c.visibility='public' AND c.publication_state='published'
          AND c.archived_at IS NULL AND NOT c.is_sample AND h.id IS NULL
          AND NOT (c.category='places' AND c.slug='map') visible
      FROM public.collections c LEFT JOIN eligible_categories s ON (s.account_id,s.category)=(c.account_id,c.category)
      LEFT JOIN ops.visibility_holds h ON h.target_id=c.id AND h.owner_account_id=c.account_id
        AND h.target_type=CASE WHEN c.category='guides' THEN 'guide' ELSE 'list' END AND h.released_at IS NULL
      WHERE p_account IS NULL OR c.account_id=p_account
    ), parents AS (
      SELECT ci.recommendation_id,ci.account_id,array_agg(c.id ORDER BY c.id) ids
      FROM public.collection_items ci JOIN collections c
        ON (c.id,c.account_id,c.category)=(ci.collection_id,ci.account_id,ci.category) AND c.visible
      GROUP BY ci.recommendation_id,ci.account_id
    )
    SELECT c.account_id,c.category,c.kind,c.id,c.is_sample,c.held,c.visible,'{}'::uuid[] FROM collections c
    UNION ALL
    SELECT r.account_id,r.category,'recommendation',r.id,r.is_sample,h.id IS NOT NULL,
      p.ids IS NOT NULL AND r.archived_at IS NULL AND r.publication_state='published' AND NOT r.is_sample
        AND pd.suppressed_at IS NULL AND h.id IS NULL,coalesce(p.ids,'{}'::uuid[])
    FROM public.recommendations r LEFT JOIN parents p ON (p.recommendation_id,p.account_id)=(r.id,r.account_id)
    LEFT JOIN public.person_entity_details pd ON pd.entity_id=r.entity_id
    LEFT JOIN ops.visibility_holds h ON h.owner_account_id=r.account_id AND h.target_type='recommendation'
      AND h.target_id=r.id AND h.released_at IS NULL
    WHERE p_account IS NULL OR r.account_id=p_account;
END;
$$;
REVOKE ALL ON FUNCTION ops.admin_content_state(uuid) FROM PUBLIC;

CREATE FUNCTION ops.admin_results(p_items jsonb,p_total bigint,p_skip integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RETURN jsonb_build_object('items',coalesce(p_items,'[]'::jsonb),'total',p_total,
    'next',CASE WHEN p_total>p_skip+25 THEN (p_skip+25)::text END,
    'asOf',statement_timestamp(),'coverage','complete');
END;
$$;
REVOKE ALL ON FUNCTION ops.admin_results(jsonb,bigint,integer) FROM PUBLIC;

-- Resolve aliases only during the hold. A currently occupied handle wins
-- and is never evidence for the prior owner.
CREATE FUNCTION ops.admin_handle_match(p_handle text,p_account uuid,p_current text)
RETURNS text LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF p_current=p_handle THEN RETURN 'handle'; END IF;
  IF p_handle IS NOT NULL AND EXISTS (SELECT 1 FROM public.account_handle_holds h WHERE h.handle_key=p_handle
     AND h.account_id=p_account AND h.held_until>statement_timestamp())
     AND NOT EXISTS (SELECT 1 FROM public.creator_accounts a WHERE a.handle_key=p_handle)
  THEN RETURN 'prior_handle'; END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION ops.admin_handle_match(text,uuid,text) FROM PUBLIC;

CREATE FUNCTION ops.admin_directory(p_filter jsonb)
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
      'verified',EXISTS(SELECT 1 FROM ops.account_verifications v WHERE v.account_id=a.id AND v.revoked_at IS NULL),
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


-- Scope is fixed when the event is written. In particular, no membership
-- joins may put a prior manager's sign-ins on the current manager's page.
CREATE FUNCTION ops.admin_activity(p_environment text,p_kind text,p_id text,p_filter jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  subject bytea := sha256(convert_to(p_kind||':'||p_id,'UTF8'));
  oldest boolean := coalesce(p_filter->>'order'='oldest',false);
  skip_rows integer := coalesce((p_filter->>'cursor')::integer,0);
  result jsonb;
BEGIN
  WITH facts AS (
    SELECT h.id,'history' source,h.event_type event,h.actor,coalesce(h.recovery_outcome,'recorded') outcome,
      h.occurred_at at_time,NULL::text reason
    FROM ops.account_history h
    WHERE h.erase_after>statement_timestamp() AND (
      (p_kind='account' AND h.account_scope_ref=subject) OR
      (p_kind='user' AND subject IN (h.user_scope_ref,h.previous_member_ref,h.next_member_ref)))
    UNION ALL
    SELECT e.id,'audit',e.event_type,e.actor,e.outcome_code,e.occurred_at,
      CASE WHEN e.reason_code ~ '^[a-z][a-z_0-9]{0,63}$' THEN e.reason_code END
    FROM ops.audit_events e WHERE e.environment=p_environment AND (
      (p_kind='account' AND e.account_scope_ref=subject) OR (p_kind='user' AND e.user_scope_ref=subject))
      AND e.event_type IN ('inspection_opened','inspection_closed','private_profile_read','private_item_read',
        'private_media_read','decision_applied','decision_rejected','hold_reviewed','support_updated')
      AND e.outcome_code ~ '^[a-z][a-z_0-9]{0,63}$'
  ), matching AS (
    SELECT f.*,row_number() OVER (ORDER BY CASE WHEN oldest THEN f.at_time END,
      CASE WHEN NOT oldest THEN f.at_time END DESC,f.source,f.id) seq
    FROM facts f
    WHERE (NOT p_filter?'actor' OR f.actor=p_filter->>'actor')
      AND (NOT p_filter?'outcome' OR f.outcome=p_filter->>'outcome')
      AND (NOT p_filter?'event' OR f.event=p_filter->>'event')
      AND (NOT p_filter?'from' OR f.at_time>=(p_filter->>'from')::timestamptz)
      AND (NOT p_filter?'to' OR f.at_time<(p_filter->>'to')::timestamptz)
      AND (NOT p_filter?'query' OR strpos(lower(concat_ws(' ',f.id,replace(f.event,'_',' '),f.event,f.actor,f.outcome)),
        lower(p_filter->>'query'))>0)
  )
  SELECT ops.admin_results(jsonb_agg(jsonb_build_object('id',m.id,'source',m.source,'event',m.event,
      'actor',m.actor,'outcome',m.outcome,'reason',m.reason,'at',m.at_time) ORDER BY m.seq)
    FILTER (WHERE m.seq>skip_rows AND m.seq<=skip_rows+25), count(*),skip_rows)
    || jsonb_build_object('coverage','partial','coverageStart',(SELECT min(f.at_time) FROM facts f))
  INTO result FROM matching m;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION ops.admin_activity(text,text,text,jsonb) FROM PUBLIC;

CREATE FUNCTION ops.admin_record(p_environment text,p_kind text,p_id text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  base jsonb;
  extra jsonb;
  subject bytea := sha256(convert_to(p_kind||':'||p_id,'UTF8'));
BEGIN
  base := ops.admin_directory(jsonb_build_object('search',p_id))->(p_kind||'s')->'items'->0;
  IF base->>'id' IS DISTINCT FROM p_id THEN RETURN NULL; END IF;
  IF p_kind='account' THEN
    SELECT jsonb_build_object(
      'bio',CASE WHEN (base->>'guestVisible')::boolean THEN a.bio_plain END,'locale',a.locale,
      'categories',coalesce((SELECT jsonb_agg(jsonb_build_object('category',cs.category,'isPublic',cs.is_public)
        ORDER BY cs.display_order) FROM public.account_category_settings cs
        WHERE cs.account_id=a.id AND cs.category<>'music'),'[]'::jsonb),
      'counts',jsonb_build_object(
        'lists',(SELECT count(*) FROM public.collections c WHERE c.account_id=a.id AND c.category<>'guides'),
        'guides',(SELECT count(*) FROM public.collections c WHERE c.account_id=a.id AND c.category='guides'),
        'recommendations',(SELECT count(*) FROM public.recommendations r WHERE r.account_id=a.id)),
      'handleChangeAllowedAt',CASE WHEN a.handle IS NOT NULL THEN
        (SELECT max(h.created_at)+interval '30 days' FROM public.account_handle_holds h
         WHERE h.account_id=a.id HAVING max(h.created_at)+interval '30 days'>statement_timestamp()) END,
      'managerEvidence',jsonb_build_object(
        'binding', CASE
          WHEN NOT EXISTS(SELECT FROM public.account_memberships m WHERE m.account_id=a.id) THEN 'unknown'
          WHEN NOT EXISTS(SELECT FROM public.initial_account_bindings b WHERE b.account_id=a.id) THEN 'missing'
          WHEN base->>'managerState'='connected' THEN 'matched' ELSE 'conflict' END,
        'provider',ARRAY(SELECT DISTINCT aa.provider_id FROM public.auth_account aa
          JOIN public.account_memberships m ON m.user_id=aa.user_id WHERE m.account_id=a.id
          AND base->>'managerState'='connected' ORDER BY aa.provider_id),
        'suspended',EXISTS(SELECT FROM ops.account_suspensions x WHERE x.account_id=a.id AND x.reinstated_at IS NULL),
        'deactivated',coalesce((SELECT l.transition<>'reactivate_account' FROM ops.account_lifecycle_reviews l
          WHERE l.account_id=a.id ORDER BY l.occurred_at DESC,l.id DESC LIMIT 1),false),
        'formerEndedAt',coalesce((SELECT jsonb_object_agg(ended.user_id,ended.ended_at) FROM (
          SELECT u.id AS user_id,max(h.occurred_at) AS ended_at
          FROM ops.account_history h JOIN public.auth_user u ON h.previous_member_ref=sha256(convert_to('user:'||u.id,'UTF8'))
          WHERE h.account_scope_ref=subject AND h.erase_after>statement_timestamp() AND h.previous_member_ref IS DISTINCT FROM h.next_member_ref
            AND NOT EXISTS (SELECT FROM public.account_memberships m WHERE m.account_id=a.id AND m.user_id=u.id)
          GROUP BY u.id) ended),'{}'::jsonb)
      ),
      'formerManagers',coalesce((SELECT jsonb_agg(jsonb_build_object('id',u.id,'name',u.name,
          'email',u.email,'verified',u.email_verified) ORDER BY u.id)
        FROM public.auth_user u WHERE EXISTS (SELECT 1 FROM ops.account_history h
          WHERE h.account_scope_ref=subject AND h.previous_member_ref=sha256(convert_to('user:'||u.id,'UTF8'))
            AND h.erase_after>statement_timestamp() AND h.previous_member_ref IS DISTINCT FROM h.next_member_ref)
        AND NOT EXISTS (SELECT 1 FROM public.account_memberships m WHERE m.account_id=a.id AND m.user_id=u.id)),'[]'::jsonb)
    ) INTO extra FROM public.creator_accounts a WHERE a.id=p_id::uuid;
  ELSE
    SELECT jsonb_build_object(
      'activeSessions',(SELECT count(*) FROM public.auth_session s WHERE s.user_id=p_id
        AND s.expires_at AT TIME ZONE 'UTC'>statement_timestamp() AND s.session_version=ss.session_version
        AND ss.blocked_at IS NULL),
      'lastActivity',(SELECT max(s.updated_at) AT TIME ZONE 'UTC' FROM public.auth_session s WHERE s.user_id=p_id),
      'formerAccounts',coalesce((SELECT jsonb_agg(jsonb_build_object('id',a.id,'name',coalesce(a.display_name,a.handle,
          'Unnamed account'),'handle',a.handle,'type',a.account_type) ORDER BY a.id)
        FROM public.creator_accounts a WHERE EXISTS (SELECT 1 FROM ops.account_history h
          WHERE h.account_scope_ref=sha256(convert_to('account:'||a.id::text,'UTF8')) AND h.previous_member_ref=subject
            AND h.erase_after>statement_timestamp() AND h.previous_member_ref IS DISTINCT FROM h.next_member_ref)
        AND NOT EXISTS (SELECT 1 FROM public.account_memberships m WHERE m.account_id=a.id AND m.user_id=p_id)),'[]'::jsonb)
    ) INTO extra FROM public.auth_user u LEFT JOIN public.user_security_state ss ON ss.user_id=u.id WHERE u.id=p_id;
  END IF;
  RETURN base || extra || jsonb_build_object('activity',ops.admin_activity(p_environment,p_kind,p_id,'{}'));
END;
$$;
REVOKE ALL ON FUNCTION ops.admin_record(text,text,text) FROM PUBLIC;

CREATE FUNCTION ops.admin_private_profile(p_account uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RETURN (SELECT jsonb_build_object('name',a.display_name,'handle',a.handle,'bio',a.bio_plain,'bioRich',a.bio_rich,
    'mobileNumber',a.mobile_number,'mobileVisible',a.mobile_number_visible,'address',a.primary_address,
    'additionalAddresses',a.additional_addresses,'publicAddress',a.public_address,'place',a.profile_place_details,
    'automaticPins',a.auto_pinning,'language',a.locale,'business',p.business_details,'social',p.social_links,
    'appearance',p.theme_settings,'media',coalesce((SELECT jsonb_agg(jsonb_build_object('id',pm.media_id,'slot',pm.slot)
      ORDER BY pm.slot) FROM public.profile_media pm WHERE pm.account_id=a.id),'[]'::jsonb),
    'feed',coalesce((SELECT jsonb_agg(jsonb_build_object('id',f.id,'caption',f.caption,'type',f.media_type,
      'mediaId',f.media_id,'source',f.source) ORDER BY f.display_order) FROM public.profile_feed_items f
      WHERE f.account_id=a.id),'[]'::jsonb))
    FROM public.creator_accounts a LEFT JOIN public.account_presentation p ON p.account_id=a.id WHERE a.id=p_account);
END;
$$;
REVOKE ALL ON FUNCTION ops.admin_private_profile(uuid) FROM PUBLIC;


-- Only guest-eligible rows participate in unscoped text matching, sorting
-- and result counts. Hidden inventory is a separate account-level count,
-- independent of the supplied text, ID or slug.
CREATE FUNCTION ops.admin_content(p_filter jsonb,p_private boolean)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  owner_id uuid := (p_filter->>'accountId')::uuid;
  term text := p_filter->>'search';
  skip_rows integer := coalesce((p_filter->>'cursor')::int,0);
  ordering text := coalesce(p_filter->>'sort','updated');
  result jsonb;
BEGIN
  IF p_private AND owner_id IS NULL THEN RAISE EXCEPTION 'Missing owner' USING ERRCODE='28000'; END IF;
  WITH inventory AS (
    SELECT s.* FROM ops.admin_content_state(owner_id) s
  ), eligible AS (
    SELECT i.* FROM inventory i WHERE (p_private OR i.guest_visible)
      AND (NOT p_filter?'id' OR i.item_id::text=p_filter->>'id')
      AND (NOT p_filter?'type' OR i.kind=p_filter->>'type')
      AND (NOT p_filter?'category' OR i.category=p_filter->>'category')
      AND (NOT p_filter?'routeCategory' OR i.category=p_filter->>'routeCategory')
      AND (NOT p_filter?'held' OR i.held=(p_filter->>'held')::boolean)
      AND (NOT p_filter?'guestVisible' OR i.guest_visible=(p_filter->>'guestVisible')::boolean)
  ), joined AS (
    SELECT e.*,a.handle_key,jsonb_build_object('id',a.id,'name',coalesce(a.display_name,a.handle,'Unnamed account'),
      'type',a.account_type,'handle',a.handle) owner_link,
      coalesce(c.title,nullif(d.display_values->>'title',''),en.title) title,c.slug,
      coalesce(c.revision,r.revision)::text revision,coalesce(c.archived_at,r.archived_at) IS NOT NULL archived,
      coalesce(c.publication_state,r.publication_state) publication,
      coalesce(c.created_at,r.created_at) created_at,coalesce(c.updated_at,r.updated_at) updated_at
    FROM eligible e JOIN public.creator_accounts a ON a.id=e.account_id
    LEFT JOIN public.collections c ON e.kind<>'recommendation' AND c.id=e.item_id AND c.account_id=e.account_id
    LEFT JOIN public.recommendations r ON e.kind='recommendation' AND r.id=e.item_id AND r.account_id=e.account_id
    LEFT JOIN public.entities en ON en.id=r.entity_id
    LEFT JOIN public.recommendation_display_overrides d ON d.recommendation_id=r.id AND d.account_id=r.account_id
  ), matches AS (
    SELECT j.*,CASE j.kind
      WHEN 'recommendation' THEN CASE WHEN p_private THEN (SELECT count(*) FROM public.collection_items ci
        WHERE ci.recommendation_id=j.item_id) ELSE cardinality(j.eligible_parents) END
      WHEN 'guide' THEN (SELECT count(*) FROM public.guide_sections gs
        WHERE gs.collection_id=j.item_id AND (p_private OR gs.archived_at IS NULL))
      ELSE (SELECT count(*) FROM public.collection_items ci JOIN inventory rec ON rec.item_id=ci.recommendation_id
        AND rec.kind='recommendation' WHERE ci.collection_id=j.item_id AND (p_private OR rec.guest_visible))
      END item_count
    FROM joined j WHERE
      (term='' OR lower(term)=j.item_id::text OR
        (length(term)>=3 AND (strpos(lower(j.title),lower(term))>0 OR j.category=lower(term)))
        OR ops.admin_handle_match(coalesce(p_filter->>'handle',lower(term)),j.account_id,j.handle_key) IS NOT NULL)
      AND (NOT p_filter?'slug' OR j.slug=p_filter->>'slug' OR (j.kind<>'recommendation' AND EXISTS (
        SELECT 1 FROM public.collection_slug_redirects sr WHERE sr.account_id=j.account_id
          AND sr.category=j.category AND sr.old_slug=p_filter->>'slug' AND sr.collection_id=j.item_id)))
      AND (NOT p_filter?'publication' OR j.publication=p_filter->>'publication')
      AND (NOT p_filter?'from' OR j.updated_at>=(p_filter->>'from')::timestamptz)
      AND (NOT p_filter?'to' OR j.updated_at<(p_filter->>'to')::timestamptz)
  ), ranked AS (
    SELECT m.*,row_number() OVER (ORDER BY
      CASE WHEN ordering='title' THEN lower(m.title) END,
      CASE WHEN ordering='size' THEN m.item_count END DESC,
      CASE WHEN ordering='created' THEN m.created_at WHEN ordering='updated' THEN m.updated_at END DESC,
      m.item_id,m.kind) seq FROM matches m
  )
  SELECT ops.admin_results(jsonb_agg(jsonb_build_object(
    'id',r.item_id,'type',r.kind,'version',r.revision,'title',r.title,'owner',r.owner_link,'category',r.category,
    'size',r.item_count,'archived',r.archived,'publication',r.publication,'held',r.held,'guestVisible',r.guest_visible,
    'sample',r.sample,'createdAt',r.created_at,'updatedAt',r.updated_at) ORDER BY r.seq)
    FILTER (WHERE r.seq>skip_rows AND r.seq<=skip_rows+25),count(*),skip_rows)
    || jsonb_build_object('restrictedCount',CASE WHEN owner_id IS NOT NULL THEN
      (SELECT count(*) FROM inventory i WHERE NOT i.guest_visible) END)
  INTO result FROM ranked r;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION ops.admin_content(jsonb,boolean) FROM PUBLIC;

-- The detail allowlist intentionally excludes provider credentials, media
-- object keys and raw storage links. Saved notes and private profile fields
-- are not part of ordinary guest previews.
CREATE FUNCTION ops.admin_content_detail(p_filter jsonb,p_private boolean)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  row_data jsonb;
  item uuid := (p_filter->>'id')::uuid;
  owner_id uuid;
  parents jsonb := '[]'::jsonb;
  description text;
  details jsonb := '{}'::jsonb;
BEGIN
  row_data := ops.admin_content(p_filter||jsonb_build_object('search','','cursor','0'),p_private)->'items'->0;
  IF row_data IS NULL THEN RETURN NULL; END IF;
  IF row_data->>'version' IS DISTINCT FROM p_filter->>'version' THEN RETURN '{"error":"stale_record"}'::jsonb; END IF;
  owner_id := (row_data#>>'{owner,id}')::uuid;
  IF row_data->>'type'='recommendation' THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('id',c.id,'title',c.title) ORDER BY c.id),'[]'::jsonb)
    INTO parents FROM public.collection_items ci JOIN public.collections c ON c.id=ci.collection_id
    JOIN ops.admin_content_state(owner_id) s ON s.item_id=c.id AND s.kind='list'
    WHERE ci.recommendation_id=item AND ci.account_id=owner_id AND (p_private OR s.guest_visible);
    IF p_private THEN
      SELECT jsonb_strip_nulls(jsonb_build_object(
        'subject',e.title,'kind',e.kind,'rating',r.user_rating,'note',r.note,'display',d.display_values,
        'genres',coalesce(mv.genres,gm.genres),'year',coalesce(mv.year_text,b.year_text),
        'authors',b.authors,'subjects',b.subjects,'isbn',coalesce(b.isbn_13,b.isbn_10),
        'platforms',coalesce(gm.platforms,ap.platforms),'application',ap.app_url,'developer',ap.developer,
        'product',pr.product_url,'brand',pr.brand,'offer',offer.buy_url,'price',offer.price,'currency',offer.currency_code,
        'person',pd.username_handle,'headline',pd.headline,'suppressedAt',pd.suppressed_at,
        'latitude',pl.latitude,'longitude',pl.longitude,'address',pl.formatted_address,
        'contact',pc.contact_name,'contactVisibility',pc.contact_visibility,'phone',pc.contact_number,
        'terms',ARRAY(SELECT t.slug FROM public.recommendation_taxonomy rt JOIN public.taxonomy_terms t ON t.id=rt.term_id
          WHERE rt.recommendation_id=r.id AND rt.account_id=owner_id ORDER BY rt.position),
        'media',ARRAY(SELECT m.media_id FROM public.recommendation_media m WHERE m.recommendation_id=r.id AND m.account_id=owner_id
          UNION SELECT m.media_id FROM public.recommendation_book_covers m WHERE m.recommendation_id=r.id AND m.account_id=owner_id
          UNION SELECT m.media_id FROM public.recommendation_movie_media m WHERE m.recommendation_id=r.id AND m.account_id=owner_id
          UNION SELECT m.media_id FROM public.recommendation_place_photos m WHERE m.recommendation_id=r.id AND m.account_id=owner_id
          ORDER BY media_id),
        'screenshots',ARRAY(SELECT ss.media_id FROM public.recommendation_app_screenshots ss
          WHERE ss.recommendation_id=r.id AND ss.account_id=owner_id ORDER BY ss.slot_index)
      )) INTO details FROM public.recommendations r JOIN public.entities e ON e.id=r.entity_id
        LEFT JOIN public.recommendation_display_overrides d ON d.recommendation_id=r.id AND d.account_id=r.account_id
        LEFT JOIN public.movie_entity_details mv ON mv.entity_id=e.id
        LEFT JOIN public.book_entity_details b ON b.entity_id=e.id
        LEFT JOIN public.game_entity_details gm ON gm.entity_id=e.id
        LEFT JOIN public.app_entity_details ap ON ap.entity_id=e.id
        LEFT JOIN public.product_entity_details pr ON pr.entity_id=e.id
        LEFT JOIN public.product_recommendation_context offer ON offer.recommendation_id=r.id AND offer.account_id=r.account_id
        LEFT JOIN public.person_entity_details pd ON pd.entity_id=e.id
        LEFT JOIN public.place_entity_details pl ON pl.entity_id=e.id
        LEFT JOIN public.place_recommendation_context pc ON pc.recommendation_id=r.id AND pc.account_id=r.account_id
        WHERE r.id=item AND r.account_id=owner_id;
    END IF;
  ELSE
    SELECT c.description INTO description FROM public.collections c WHERE c.id=item AND c.account_id=owner_id;
    IF p_private THEN
      SELECT jsonb_strip_nulls(jsonb_build_object(
        'heading',c.heading,'descriptionRich',c.description_rich,'cover',cm.media_id,
        'type',g.guide_type,'days',g.number_of_days,'budget',g.estimated_budget,'currency',g.budget_currency,
        'tips',g.tips_notes,'location',g.place_snapshot,
        'sections',(SELECT jsonb_agg(jsonb_build_object('id',gs.id,'title',gs.title,'description',gs.description,
          'blocks',gs.blocks,'archived',gs.archived_at IS NOT NULL) ORDER BY gs.display_order)
          FROM public.guide_sections gs WHERE gs.collection_id=c.id AND gs.account_id=c.account_id),
        'recommendations',ARRAY(SELECT ci.recommendation_id FROM public.collection_items ci
          WHERE ci.collection_id=c.id AND ci.account_id=c.account_id ORDER BY ci.display_order),
        'linkedLists',ARRAY(SELECT cl.linked_collection_id FROM public.collection_list_links cl
          WHERE cl.host_collection_id=c.id AND cl.account_id=c.account_id ORDER BY cl.display_order)
      )) INTO details FROM public.collections c
        LEFT JOIN public.collection_media cm ON cm.collection_id=c.id AND cm.account_id=c.account_id
        LEFT JOIN public.guide_collection_details g ON g.collection_id=c.id AND g.account_id=c.account_id
        WHERE c.id=item AND c.account_id=owner_id;
    END IF;
  END IF;
  RETURN row_data||jsonb_build_object('description',description,'details',details,'parents',parents);
END;
$$;
REVOKE ALL ON FUNCTION ops.admin_content_detail(jsonb,boolean) FROM PUBLIC;


CREATE FUNCTION ops.admin_guest_view(p_target jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  item uuid := (p_target->>'id')::uuid;
  kind text := p_target->>'type';
  section text := p_target->>'category';
  profile record;
  content record;
  owner_id uuid;
  visible boolean;
  selected_category boolean;
  route text;
  title text;
  body text;
  parents uuid[] := '{}';
  checks jsonb;
BEGIN
  IF kind='account' THEN
    owner_id := item;
  ELSIF kind='recommendation' THEN
    SELECT r.account_id INTO owner_id FROM public.recommendations r WHERE r.id=item;
  ELSIF kind IN ('list','guide') THEN
    SELECT c.account_id INTO owner_id FROM public.collections c
      WHERE c.id=item AND (kind='guide')=(c.category='guides');
  END IF;
  IF owner_id IS NULL THEN RETURN NULL; END IF;
  SELECT a.handle,a.display_name,a.bio_plain,a.revision,a.public_profile,s.active,s.ready,s.held,s.guest_visible
    INTO profile FROM public.creator_accounts a JOIN ops.admin_account_state(owner_id) s ON s.account_id=a.id
    WHERE a.id=owner_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF kind='account' THEN
    IF profile.revision::text IS DISTINCT FROM p_target->>'version' THEN RETURN '{"error":"stale_record"}'::jsonb; END IF;
    visible := profile.guest_visible;
    title := profile.display_name;
    body := profile.bio_plain;
    route := '/'||profile.handle;
    IF section IS NOT NULL THEN route := route||'/'||section; END IF;
    checks := jsonb_build_object('sample','inapplicable','publication','inapplicable','archive','inapplicable',
      'visibility','inapplicable','parents','inapplicable','suppression','inapplicable','hold','inapplicable');
  ELSE
    SELECT s.category,s.guest_visible,s.held,s.sample,s.eligible_parents,c.slug,c.description,c.visibility,
      coalesce(c.title,nullif(d.display_values->>'title',''),e.title) label,
      coalesce(c.publication_state,r.publication_state) publication,coalesce(c.revision,r.revision)::text revision,
      coalesce(c.archived_at,r.archived_at) archived_at,pd.suppressed_at,e.kind subject
    INTO content FROM ops.admin_content_state(owner_id) s
      LEFT JOIN public.collections c ON s.kind<>'recommendation' AND c.id=s.item_id
      LEFT JOIN public.recommendations r ON s.kind='recommendation' AND r.id=s.item_id
      LEFT JOIN public.entities e ON e.id=r.entity_id
      LEFT JOIN public.recommendation_display_overrides d ON d.recommendation_id=r.id AND d.account_id=r.account_id
      LEFT JOIN public.person_entity_details pd ON pd.entity_id=r.entity_id
    WHERE s.item_id=item AND s.kind=p_target->>'type';
    IF NOT FOUND THEN RETURN NULL; END IF;
    IF content.revision IS DISTINCT FROM p_target->>'version' OR (section IS NOT NULL AND content.category<>section)
    THEN RETURN '{"error":"stale_record"}'::jsonb; END IF;
    section := content.category;
    visible := content.guest_visible;
    IF visible THEN
      title := content.label;
      body := content.description;
      parents := content.eligible_parents;
      IF kind='recommendation' THEN
        SELECT '/'||profile.handle||'/'||section||'/'||c.slug INTO route
          FROM public.collections c WHERE c.id=parents[1] AND c.account_id=owner_id AND c.category=section;
      ELSE
        route := '/'||profile.handle||'/'||section||'/'||content.slug;
      END IF;
    END IF;
    checks := jsonb_build_object(
      'sample',CASE WHEN content.sample THEN 'blocked' ELSE 'passed' END,
      'publication',CASE WHEN content.publication='published' THEN 'passed' ELSE 'blocked' END,
      'archive',CASE WHEN content.archived_at IS NULL THEN 'passed' ELSE 'blocked' END,
      'visibility',CASE WHEN kind='recommendation' THEN 'inapplicable' WHEN content.visibility='public' THEN 'passed' ELSE 'blocked' END,
      'parents',CASE WHEN kind<>'recommendation' THEN 'inapplicable' WHEN cardinality(content.eligible_parents)>0 THEN 'passed' ELSE 'blocked' END,
      'suppression',CASE WHEN content.subject IS DISTINCT FROM 'person' THEN 'inapplicable' WHEN content.suppressed_at IS NULL THEN 'passed' ELSE 'blocked' END,
      'hold',CASE WHEN content.held THEN 'blocked' ELSE 'passed' END);
  END IF;
  IF section IS NOT NULL THEN
    SELECT cs.is_public INTO selected_category FROM public.account_category_settings cs
      WHERE cs.account_id=owner_id AND cs.category=section;
    visible := visible AND coalesce(selected_category,false);
  END IF;
  checks := checks || jsonb_build_object(
    'lifecycle',CASE WHEN profile.active THEN 'passed' ELSE 'blocked' END,
    'onboarding',CASE WHEN profile.ready THEN 'passed' ELSE 'blocked' END,
    'profile',CASE WHEN profile.public_profile THEN 'passed' ELSE 'blocked' END,
    'profile_hold',CASE WHEN profile.held THEN 'blocked' ELSE 'passed' END,
    'category',CASE WHEN section IS NULL THEN 'inapplicable' WHEN selected_category IS NULL THEN 'unknown'
      WHEN selected_category THEN 'passed' ELSE 'blocked' END);
  visible := visible AND route IS NOT NULL;
  RETURN jsonb_build_object('guestVisible',visible,'path',CASE WHEN visible THEN route END,
    'observedAt',statement_timestamp(),'eligibleParents',parents,
    'checks',(SELECT jsonb_agg(jsonb_build_object('key',k,'result',v) ORDER BY k) FROM jsonb_each_text(checks) AS c(k,v)),
    'preview',CASE WHEN visible THEN jsonb_build_object('title',title,'description',body) END);
END;
$$;
REVOKE ALL ON FUNCTION ops.admin_guest_view(jsonb) FROM PUBLIC;


CREATE FUNCTION ops.admin_media_metadata(p_account uuid,p_media uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RETURN (SELECT jsonb_build_object('environment',o.storage_environment,'type',o.mime_type,
      'bytes',o.byte_size,'digest',encode(o.content_sha256,'hex'))
    FROM public.media_assets a JOIN public.media_objects o ON o.media_id=a.id AND o.variant='original'
    WHERE a.id=p_media AND a.account_id=p_account AND a.status='ready' AND a.purpose<>'claim-evidence'
      AND o.deleted_at IS NULL AND o.byte_size BETWEEN 1 AND 10485760 AND o.byte_size=a.byte_size
      AND o.content_sha256=a.content_sha256 AND o.mime_type=a.mime_type
      AND o.mime_type IN ('image/png','image/jpeg','image/webp','image/avif')
      AND o.object_key=o.storage_environment||'/'||p_account::text||'/'||p_media::text
      AND (EXISTS(SELECT 1 FROM public.profile_media m WHERE m.account_id=p_account AND m.media_id=p_media)
        OR EXISTS(SELECT 1 FROM public.profile_feed_items m WHERE m.account_id=p_account AND m.media_id=p_media)
        OR EXISTS(SELECT 1 FROM public.collection_media m WHERE m.account_id=p_account AND m.media_id=p_media)
        OR EXISTS(SELECT 1 FROM public.recommendation_media m WHERE m.account_id=p_account AND m.media_id=p_media)
        OR EXISTS(SELECT 1 FROM public.recommendation_book_covers m WHERE m.account_id=p_account AND m.media_id=p_media)
        OR EXISTS(SELECT 1 FROM public.recommendation_place_photos m WHERE m.account_id=p_account AND m.media_id=p_media)
        OR EXISTS(SELECT 1 FROM public.recommendation_movie_media m WHERE m.account_id=p_account AND m.media_id=p_media)
        OR EXISTS(SELECT 1 FROM public.recommendation_app_screenshots m WHERE m.account_id=p_account AND m.media_id=p_media)
        OR EXISTS(SELECT 1 FROM public.guide_section_photos m WHERE m.account_id=p_account AND m.media_id=p_media)));
END;
$$;
REVOKE ALL ON FUNCTION ops.admin_media_metadata(uuid,uuid) FROM PUBLIC;

-- Only this entry point receives EXECUTE. It revalidates the application
-- session, binds the inspection to its account, purpose and generation, and
-- records the observations in the same transaction as the returned rows.
CREATE FUNCTION ops.read_admin_records(
  p_grant uuid,p_version bigint,p_session uuid,p_generation bigint,p_token bytea,
  p_environment text,p_request uuid,p_operation text,p_filter jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  session_window record;
  expiry timestamptz;
  subject uuid;
  login text;
  event_name text;
  target text;
  reference text;
  purpose text;
  scope_ref bytea;
  account_ref bytea;
  session_ref bytea;
  private_read boolean := p_filter?'scope';
  result jsonb;
  disclosed jsonb;
BEGIN
  SELECT * INTO STRICT session_window FROM ops.require_admin_session(
    p_grant,p_version,p_session,p_generation,p_token,p_environment,p_request);
  IF jsonb_typeof(p_filter) IS DISTINCT FROM 'object' OR octet_length(p_filter::text)>16384 THEN
    RAISE EXCEPTION 'Invalid read input' USING ERRCODE='22023';
  END IF;
  expiry := least(session_window.verified_at+interval '5 minutes',session_window.expires_at,session_window.idle_expires_at);
  IF p_operation IN ('open','close','profile','media_authorize','media_read') AND NOT private_read THEN
    RAISE EXCEPTION 'Missing inspection scope' USING ERRCODE='28000';
  END IF;
  IF private_read THEN
    subject := (p_filter->>'accountId')::uuid;
    purpose := p_filter->>'purpose';
    IF (purpose IN ('support','moderation','diagnosis') AND p_filter->>'scope' ~ '^[a-f0-9]{64}$'
        AND p_operation IN ('open','close','profile','media_authorize','media_read','content','detail')) IS NOT TRUE
      OR subject IS NULL THEN
      RAISE EXCEPTION 'Invalid inspection scope' USING ERRCODE='28000';
    END IF;
    IF p_operation<>'close' AND clock_timestamp()>=expiry THEN RETURN '{"error":"verification_required"}'::jsonb; END IF;
    session_ref := sha256(convert_to(p_session::text||':'||p_generation::text,'UTF8'));
    scope_ref := sha256(session_ref||convert_to(p_filter->>'scope','UTF8'));
    IF EXISTS (SELECT 1 FROM ops.audit_events e WHERE e.environment=p_environment AND e.actor_grant_id=p_grant
        AND e.event_type='verified_inspection' AND e.user_scope_ref=session_ref AND
        (e.target_type IS DISTINCT FROM 'account' OR e.target_ref IS DISTINCT FROM subject::text
         OR e.account_scope_ref IS DISTINCT FROM sha256(convert_to(purpose,'UTF8')))) THEN
      RETURN '{"error":"verification_required"}'::jsonb;
    END IF;
    IF p_operation<>'open' AND NOT EXISTS (
      SELECT 1 FROM ops.audit_events e WHERE e.environment=p_environment AND e.actor_grant_id=p_grant
        AND e.event_type='inspection_opened' AND e.user_scope_ref=scope_ref AND e.reason_code=purpose
        AND e.target_ref=subject::text AND e.occurred_at>=session_window.verified_at
        AND NOT EXISTS (SELECT 1 FROM ops.audit_events ended WHERE ended.environment=p_environment
          AND ended.actor_grant_id=p_grant AND ended.event_type='inspection_closed' AND ended.user_scope_ref=scope_ref)
    ) THEN RAISE EXCEPTION 'Inspection unavailable' USING ERRCODE='28000'; END IF;
  END IF;

  CASE p_operation
    WHEN 'lookup' THEN
      event_name := 'directory_read'; target := 'directory';
      result := ops.admin_directory(p_filter)||jsonb_build_object('content',
        ops.admin_content((p_filter-'type'-'held')||jsonb_build_object('cursor',p_filter->>'contentCursor'),false));
    WHEN 'account','account_history' THEN
      subject := (p_filter->>'id')::uuid;
      target := 'account'; reference := subject::text;
      event_name := CASE WHEN p_operation='account' THEN 'account_read' ELSE 'history_read' END;
      IF EXISTS (SELECT 1 FROM public.creator_accounts a WHERE a.id=subject) THEN
        result := CASE WHEN p_operation='account' THEN ops.admin_record(p_environment,target,reference)
          ELSE ops.admin_activity(p_environment,target,reference,p_filter) END;
      END IF;
    WHEN 'user','user_history' THEN
      login := p_filter->>'id';
      target := 'user';
      event_name := CASE WHEN p_operation='user' THEN 'user_read' ELSE 'history_read' END;
      IF EXISTS (SELECT 1 FROM public.auth_user u WHERE u.id=login) THEN
        result := CASE WHEN p_operation='user' THEN ops.admin_record(p_environment,target,login)
          ELSE ops.admin_activity(p_environment,target,login,p_filter) END;
      END IF;
    WHEN 'open','close','profile' THEN
      target := 'account'; reference := subject::text;
      event_name := CASE p_operation WHEN 'open' THEN 'inspection_opened'
        WHEN 'close' THEN 'inspection_closed' ELSE 'private_profile_read' END;
      IF EXISTS (SELECT 1 FROM public.creator_accounts a WHERE a.id=subject AND a.status<>'deleted') THEN
        IF p_operation='profile' THEN
          result := ops.admin_private_profile(subject);
        ELSE
          result := jsonb_build_object('expiresAt',expiry);
        END IF;
      END IF;
    WHEN 'avatar_authorize','avatar_read' THEN
      event_name := p_operation;
      subject := (p_filter->>'accountId')::uuid;
      target := 'media'; reference := (p_filter->>'mediaId')::uuid::text;
      SELECT ops.admin_media_metadata(subject,reference::uuid) INTO result
        FROM public.profile_media m JOIN ops.admin_account_state(subject) a ON a.account_id=m.account_id
        WHERE m.account_id=subject AND m.media_id=reference::uuid AND m.slot='profile' AND a.guest_visible;
    WHEN 'media_authorize','media_read' THEN
      event_name := CASE WHEN p_operation='media_read' THEN 'private_media_read' ELSE 'private_media_authorized' END;
      target := 'media'; reference := (p_filter->>'mediaId')::uuid::text;
      result := ops.admin_media_metadata(subject,reference::uuid);
    WHEN 'content' THEN
      subject := (p_filter->>'accountId')::uuid;
      target := 'content'; reference := subject::text;
      event_name := 'content_read';
      result := ops.admin_content(p_filter,private_read);
    WHEN 'detail','public' THEN
      target := p_filter->>'type';
      IF target IS NULL OR target NOT IN ('account','list','guide','recommendation') THEN
        RAISE EXCEPTION 'Invalid read target' USING ERRCODE='22023';
      END IF;
      reference := (p_filter->>'id')::uuid::text;
      IF p_operation='public' THEN
        event_name := 'guest_preview';
        result := ops.admin_guest_view(p_filter);
      ELSE
        event_name := CASE WHEN private_read THEN 'private_item_read' ELSE 'content_detail' END;
        result := ops.admin_content_detail(p_filter,private_read);
        IF NOT private_read THEN subject := (result#>>'{owner,id}')::uuid; END IF;
      END IF;
    ELSE RAISE EXCEPTION 'Unsupported read operation' USING ERRCODE='22023';
  END CASE;

  IF result IS NULL THEN RETURN '{"error":"not_found"}'::jsonb; END IF;
  IF result?'error' THEN RETURN result; END IF;
  IF octet_length(result::text)>4194304 THEN RETURN '{"error":"response_too_large"}'::jsonb; END IF;
  account_ref := sha256(convert_to('account:'||subject::text,'UTF8'));
  INSERT INTO ops.audit_events
    (environment,actor,actor_grant_id,request_id,event_type,target_type,target_ref,
     account_scope_ref,user_scope_ref,reason_code,outcome_code,occurred_at)
  VALUES (p_environment,'founder',p_grant,p_request,event_name,target,reference,
    account_ref,coalesce(scope_ref,sha256(convert_to('user:'||login,'UTF8'))),coalesce(purpose,'record_access'),
    'allowed',clock_timestamp());
  IF NOT FOUND THEN RAISE EXCEPTION 'Read audit unavailable'; END IF;

  -- Every exposed private row, including child labels and profile feed
  -- entries, has an individual event. A skipped insert cancels the read.
  IF private_read THEN
    FOR disclosed IN
      SELECT value FROM jsonb_array_elements(result->'items')
      UNION ALL SELECT jsonb_build_object('id',value->>'id','type','list') FROM jsonb_array_elements(result->'parents')
      UNION ALL SELECT jsonb_build_object('id',value->>'id','type','guide_section') FROM jsonb_array_elements(result#>'{details,sections}')
      UNION ALL SELECT jsonb_build_object('id',value->>'id','type','feed') FROM jsonb_array_elements(result->'feed')
    LOOP
      INSERT INTO ops.audit_events
        (environment,actor,actor_grant_id,request_id,event_type,target_type,target_ref,
         account_scope_ref,user_scope_ref,reason_code,outcome_code,occurred_at)
      VALUES (p_environment,'founder',p_grant,p_request,'private_item_read',disclosed->>'type',
        (disclosed->>'id')::uuid::text,account_ref,scope_ref,purpose,'allowed',clock_timestamp());
      IF NOT FOUND THEN RAISE EXCEPTION 'Item audit unavailable'; END IF;
    END LOOP;
    IF p_operation<>'close' AND clock_timestamp()>=expiry THEN
      RAISE EXCEPTION 'Inspection expired' USING ERRCODE='28000';
    END IF;
  END IF;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION ops.read_admin_records(uuid,bigint,uuid,bigint,bytea,text,uuid,text,jsonb) FROM PUBLIC;

-- Private aggregate readers. Only admin_report is executable by the reader.
-- Inner routines use the caller's restricted search path and have no grants.
CREATE FUNCTION ops.report_inventory() RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE result jsonb;
BEGIN
  WITH profiles AS MATERIALIZED (
    SELECT s.manager_state FROM ops.admin_account_state(NULL) s WHERE s.guest_visible
  ), visible AS MATERIALIZED (
    SELECT DISTINCT item_id,account_id,kind,category FROM ops.admin_content_state(NULL)
    WHERE guest_visible AND NOT sample
  ), people AS (
    SELECT r.entity_id,r.account_id FROM visible v JOIN public.recommendations r ON r.id=v.item_id
    WHERE v.kind='recommendation' AND v.category='people'
  ), categories AS (
    SELECT category,count(*) FILTER (WHERE kind IN ('list','guide')) AS collections,
      count(*) FILTER (WHERE kind='recommendation') AS recommendations FROM visible GROUP BY category
  )
  SELECT jsonb_build_object(
    'publicProfiles',(SELECT count(*) FROM profiles),
    'owned',(SELECT count(*) FROM profiles WHERE manager_state='connected'),
    'unclaimed',(SELECT count(*) FROM profiles WHERE manager_state='unclaimed'),
    'lists',count(*) FILTER (WHERE kind='list'),
    'guides',count(*) FILTER (WHERE kind='guide'),
    'recommendations',count(*) FILTER (WHERE kind='recommendation'),
    'people',(SELECT count(DISTINCT entity_id) FROM people),
    'endorsements',(SELECT count(*) FROM people),
    'authors',(SELECT count(DISTINCT account_id) FROM people),
    'categories',coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY category) FROM categories c),'[]'::jsonb)
  ) INTO result FROM visible;
  RETURN result;
END;
$$;

CREATE FUNCTION ops.report_growth(p_start timestamptz,p_end timestamptz,p_asof timestamptz) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE result jsonb;
BEGIN
  -- Initial binding is recorded atomically with signup. Never infer signup
  -- from a current manager or infer a historical completion from a row today.
  WITH facts AS (
    SELECT account_id,min(occurred_at) FILTER (WHERE milestone='first_ownership') AS first_owned,
      min(occurred_at) FILTER (WHERE milestone='onboarding_complete') AS setup_at,
      min(occurred_at) FILTER (WHERE milestone='first_original_save') AS save_at,
      min(occurred_at) FILTER (WHERE milestone='first_publication') AS published_at
    FROM ops.creator_milestones GROUP BY account_id
  ), origins AS (
    SELECT account_id,bool_or(event_type='create_draft') AS seeded,
      min(occurred_at) FILTER (WHERE event_type='claim_completed') AS claimed
    FROM ops.profile_provenance GROUP BY account_id
  ), accounts AS (
    SELECT a.created_at>=p_start AND a.created_at<p_end AS created,
      a.onboarding_status='complete' AS complete,a.status,
      CASE WHEN o.seeded THEN 'seeded' WHEN b.account_id IS NOT NULL THEN 'organic' ELSE 'unknown' END AS origin,
      least(f.first_owned,b.created_at,o.claimed) AS started, o.claimed,f.setup_at,f.save_at,f.published_at
    FROM public.creator_accounts a LEFT JOIN public.initial_account_bindings b ON b.account_id=a.id
    LEFT JOIN facts f ON f.account_id=a.id LEFT JOIN origins o ON o.account_id=a.id
  ), cohort AS (
    SELECT *,started>=p_start AND started<p_end AND status<>'deleted' AS owned,
      started+interval '168 hours' AS deadline FROM accounts
  )
  SELECT jsonb_build_object(
    'users',(SELECT count(*) FROM public.auth_user WHERE created_at >= (p_start AT TIME ZONE 'UTC')
      AND created_at < (p_end AT TIME ZONE 'UTC')),
    'accounts',count(*) FILTER (WHERE created),
    'organicCreated',count(*) FILTER (WHERE created AND origin='organic'),
    'seededCreated',count(*) FILTER (WHERE created AND origin='seeded'),
    'unknownOrigin',count(*) FILTER (WHERE created AND origin='unknown'),
    'firstOwned',count(*) FILTER (WHERE owned),
    'complete',count(*) FILTER (WHERE owned AND complete),
    'handovers',count(*) FILTER (WHERE owned AND claimed=started),
    'handoverComplete',count(*) FILTER (WHERE owned AND claimed=started AND complete),
    'organicOwned',count(*) FILTER (WHERE owned AND origin='organic'),
    'organicComplete',count(*) FILTER (WHERE owned AND origin='organic' AND complete),
    'mature',count(*) FILTER (WHERE owned AND deadline<=p_asof),
    'activated',count(*) FILTER (WHERE owned AND deadline<=p_asof AND started<=setup_at
      AND setup_at<=save_at AND save_at<=published_at AND published_at<=deadline)
  ) INTO result FROM cohort;
  RETURN result;
END;
$$;

-- Keep free-form campaign tags and arbitrary referring hosts private.
-- Recognized alpha-2 regions only. Reserved codes contribute to the unknown count.
CREATE FUNCTION ops.report_alpha2(p_code text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN p_code='UK' THEN 'GB' WHEN p_code=ANY(string_to_array('AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW',' ')) THEN p_code END;
$$;
REVOKE ALL ON FUNCTION ops.report_alpha2(text) FROM PUBLIC;

CREATE FUNCTION ops.report_events(p_start timestamptz,p_end timestamptz,p_category text)
RETURNS TABLE(day date,account uuid,collection uuid,kind text,qr boolean,country text,source text)
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  -- analytics_events UNIQUE(account_id,client_event_id) is the acceptance boundary.
  RETURN QUERY
  SELECT (e.occurred_at AT TIME ZONE 'UTC')::date,e.account_id,e.collection_id,e.event_type,
    coalesce(e.event_type='view' AND e.utm->>'utm_source'='qr_code_scan' AND e.utm->>'utm_medium'='qr_code',false),
    ops.report_alpha2(upper(e.country_code)),
    CASE
      WHEN lower(trim(e.utm->>'utm_source')) IN ('qr_code_scan','instagram','facebook','google','youtube','linkedin','newsletter','whatsapp')
        THEN lower(trim(e.utm->>'utm_source'))
      WHEN nullif(trim(e.utm->>'utm_source'),'') IS NOT NULL THEN 'campaign'
      WHEN nullif(trim(e.referrer_origin),'') IS NULL THEN 'direct'
      WHEN lower(e.referrer_origin) ~ '^https?://(www[.])?(instagram|facebook|google|youtube|linkedin|whatsapp)[.]com/?$'
        THEN split_part(regexp_replace(lower(e.referrer_origin),'^https?://(www[.])?',''),'.',1)
      ELSE 'referral'
    END
  FROM public.analytics_events e
  WHERE e.occurred_at>=greatest(p_start,statement_timestamp()-interval '366 days') AND e.occurred_at<p_end AND (p_category IS NULL OR e.category=p_category);
END;
$$;

-- Suppress before returning to the web process. If a single named
-- small group remains, fold the next smallest group into Other too.
CREATE FUNCTION ops.report_buckets(p_rows jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE result jsonb;
BEGIN
  WITH rows AS (
    SELECT value AS row,value->>'name' AS name,(value->>'count')::bigint AS n
    FROM jsonb_array_elements(p_rows)
  ), named AS (
    SELECT *,row_number() OVER (ORDER BY n,name) AS rank,count(*) FILTER (WHERE n<5) OVER () AS tiny
    FROM rows WHERE name IS NOT NULL
  ), visible AS (
    SELECT row FROM named WHERE n>=5 AND NOT (tiny=1 AND rank=2)
    UNION ALL
    SELECT jsonb_build_object('name','Other','count',sum(n)) FROM named
    WHERE n<5 OR (tiny=1 AND rank=2) HAVING count(*)>0
    UNION ALL
    SELECT jsonb_build_object('name','Unknown','count',n) FROM rows WHERE name IS NULL
  )
  SELECT coalesce(jsonb_agg(row ORDER BY (row->>'count')::bigint DESC,row->>'name'),'[]'::jsonb)
  INTO result FROM visible;
  RETURN result;
END;
$$;

CREATE FUNCTION ops.report_traffic(p_start timestamptz,p_end timestamptz,p_category text,p_source text,p_details boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE result jsonb;
BEGIN
  WITH raw AS MATERIALIZED (SELECT * FROM ops.report_events(p_start,p_end,p_category)),
  buckets AS (
    SELECT source AS name,count(*) AS count FROM raw WHERE kind='view' GROUP BY source
  ), sources AS (
    SELECT ops.report_buckets(jsonb_agg(to_jsonb(b))) AS rows FROM buckets b
  ), events AS MATERIALIZED (
    SELECT * FROM raw WHERE p_source IS NULL OR source=p_source
  ), days AS (
    SELECT day,count(*) FILTER (WHERE kind='view') AS views,count(*) FILTER (WHERE qr) AS qr,
      count(*) FILTER (WHERE kind='click') AS clicks,count(*) FILTER (WHERE kind='interaction') AS interactions
    FROM events GROUP BY day
  ), creators AS (
    SELECT a.handle AS name,count(*) AS count FROM events e
    JOIN ops.admin_account_state(NULL) s ON s.account_id=e.account AND s.guest_visible
    JOIN public.creator_accounts a ON a.id=e.account
    WHERE p_details AND e.kind='view' GROUP BY a.id,a.handle HAVING count(*)>=5
    ORDER BY count(*) DESC,a.handle LIMIT 10
  ), lists AS (
    SELECT c.title AS name,a.handle AS creator,count(*) AS count FROM events e
    JOIN ops.admin_content_state(NULL) s ON s.item_id=e.collection AND s.kind IN ('list','guide')
      AND s.guest_visible AND NOT s.sample AND s.account_id=e.account
    JOIN public.collections c ON c.id=e.collection JOIN public.creator_accounts a ON a.id=e.account
    WHERE p_details AND e.kind='view' GROUP BY c.id,c.title,a.handle HAVING count(*)>=5
    ORDER BY count(*) DESC,c.title,c.id LIMIT 10
  )
  SELECT CASE WHEN p_source IS NOT NULL AND NOT EXISTS (
      SELECT FROM jsonb_array_elements((SELECT rows FROM sources)) v WHERE v->>'name'=p_source
    ) THEN jsonb_build_object('views',NULL,'qr',NULL,'clicks',NULL,'interactions',NULL,
        'daily','[]'::jsonb,'creators','[]'::jsonb,'listsRanked','[]'::jsonb,'sources',(SELECT rows FROM sources))
  ELSE jsonb_build_object(
    'views',count(*) FILTER (WHERE kind='view'),'qr',count(*) FILTER (WHERE qr),
    'clicks',count(*) FILTER (WHERE kind='click'),'interactions',count(*) FILTER (WHERE kind='interaction'),
    'daily',coalesce((SELECT jsonb_agg(to_jsonb(d) ORDER BY day) FROM days d),'[]'::jsonb),
    'creators',coalesce((SELECT jsonb_agg(to_jsonb(c)) FROM creators c),'[]'::jsonb),
    'listsRanked',coalesce((SELECT jsonb_agg(to_jsonb(l)) FROM lists l),'[]'::jsonb),
    'sources',(SELECT rows FROM sources))
  END INTO result FROM events;
  RETURN result;
END;
$$;

-- Normalize only the public country component. Never serialize address text.
-- This English dictionary mirrors the creator analytics country mapping.
CREATE FUNCTION ops.report_country(p_country text) RETURNS text
LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE value text := lower(trim(p_country));
BEGIN
  IF value='uk' THEN RETURN 'GB'; END IF;
  IF value ~ '^[a-z]{2}$' THEN RETURN ops.report_alpha2(upper(value)); END IF;
  RETURN '{
  "united states": "US",
  "india": "IN",
  "united kingdom": "GB",
  "canada": "CA",
  "australia": "AU",
  "germany": "DE",
  "france": "FR",
  "italy": "IT",
  "spain": "ES",
  "brazil": "BR",
  "mexico": "MX",
  "japan": "JP",
  "china": "CN",
  "russia": "RU",
  "south korea": "KR",
  "netherlands": "NL",
  "sweden": "SE",
  "norway": "NO",
  "denmark": "DK",
  "finland": "FI",
  "switzerland": "CH",
  "austria": "AT",
  "belgium": "BE",
  "poland": "PL",
  "czech republic": "CZ",
  "hungary": "HU",
  "romania": "RO",
  "bulgaria": "BG",
  "greece": "GR",
  "portugal": "PT",
  "ireland": "IE",
  "iceland": "IS",
  "luxembourg": "LU",
  "malta": "MT",
  "cyprus": "CY",
  "estonia": "EE",
  "latvia": "LV",
  "lithuania": "LT",
  "slovenia": "SI",
  "slovakia": "SK",
  "croatia": "HR",
  "bosnia and herzegovina": "BA",
  "serbia": "RS",
  "montenegro": "ME",
  "north macedonia": "MK",
  "albania": "AL",
  "kosovo": "XK",
  "moldova": "MD",
  "ukraine": "UA",
  "belarus": "BY",
  "georgia": "GE",
  "armenia": "AM",
  "azerbaijan": "AZ",
  "kazakhstan": "KZ",
  "uzbekistan": "UZ",
  "kyrgyzstan": "KG",
  "tajikistan": "TJ",
  "turkmenistan": "TM",
  "afghanistan": "AF",
  "pakistan": "PK",
  "bangladesh": "BD",
  "sri lanka": "LK",
  "maldives": "MV",
  "nepal": "NP",
  "bhutan": "BT",
  "myanmar": "MM",
  "thailand": "TH",
  "laos": "LA",
  "cambodia": "KH",
  "vietnam": "VN",
  "malaysia": "MY",
  "singapore": "SG",
  "brunei": "BN",
  "indonesia": "ID",
  "philippines": "PH",
  "east timor": "TL",
  "mongolia": "MN",
  "north korea": "KP",
  "taiwan": "TW",
  "hong kong": "HK",
  "macau": "MO",
  "saudi arabia": "SA",
  "united arab emirates": "AE",
  "qatar": "QA",
  "kuwait": "KW",
  "bahrain": "BH",
  "oman": "OM",
  "yemen": "YE",
  "iraq": "IQ",
  "iran": "IR",
  "syria": "SY",
  "lebanon": "LB",
  "jordan": "JO",
  "israel": "IL",
  "palestine": "PS",
  "turkey": "TR",
  "egypt": "EG",
  "libya": "LY",
  "tunisia": "TN",
  "algeria": "DZ",
  "morocco": "MA",
  "sudan": "SD",
  "south sudan": "SS",
  "ethiopia": "ET",
  "eritrea": "ER",
  "djibouti": "DJ",
  "somalia": "SO",
  "kenya": "KE",
  "uganda": "UG",
  "tanzania": "TZ",
  "rwanda": "RW",
  "burundi": "BI",
  "malawi": "MW",
  "zambia": "ZM",
  "zimbabwe": "ZW",
  "botswana": "BW",
  "namibia": "NA",
  "south africa": "ZA",
  "lesotho": "LS",
  "eswatini": "SZ",
  "madagascar": "MG",
  "mauritius": "MU",
  "seychelles": "SC",
  "comoros": "KM",
  "mozambique": "MZ",
  "angola": "AO",
  "democratic republic of the congo": "CD",
  "republic of the congo": "CG",
  "central african republic": "CF",
  "chad": "TD",
  "cameroon": "CM",
  "nigeria": "NG",
  "niger": "NE",
  "mali": "ML",
  "burkina faso": "BF",
  "ivory coast": "CI",
  "ghana": "GH",
  "togo": "TG",
  "benin": "BJ",
  "senegal": "SN",
  "gambia": "GM",
  "guinea-bissau": "GW",
  "guinea": "GN",
  "sierra leone": "SL",
  "liberia": "LR",
  "mauritania": "MR",
  "cape verde": "CV",
  "são tomé and príncipe": "ST",
  "equatorial guinea": "GQ",
  "gabon": "GA",
  "argentina": "AR",
  "bolivia": "BO",
  "chile": "CL",
  "colombia": "CO",
  "ecuador": "EC",
  "falkland islands": "FK",
  "french guiana": "GF",
  "guyana": "GY",
  "paraguay": "PY",
  "peru": "PE",
  "suriname": "SR",
  "uruguay": "UY",
  "venezuela": "VE",
  "cuba": "CU",
  "jamaica": "JM",
  "haiti": "HT",
  "dominican republic": "DO",
  "puerto rico": "PR",
  "trinidad and tobago": "TT",
  "barbados": "BB",
  "saint lucia": "LC",
  "saint vincent and the grenadines": "VC",
  "grenada": "GD",
  "antigua and barbuda": "AG",
  "saint kitts and nevis": "KN",
  "dominica": "DM",
  "bahamas": "BS",
  "belize": "BZ",
  "guatemala": "GT",
  "el salvador": "SV",
  "honduras": "HN",
  "nicaragua": "NI",
  "costa rica": "CR",
  "panama": "PA",
  "new zealand": "NZ",
  "fiji": "FJ",
  "papua new guinea": "PG",
  "solomon islands": "SB",
  "vanuatu": "VU",
  "new caledonia": "NC",
  "french polynesia": "PF",
  "samoa": "WS",
  "tonga": "TO",
  "kiribati": "KI",
  "tuvalu": "TV",
  "nauru": "NR",
  "palau": "PW",
  "micronesia": "FM",
  "marshall islands": "MH",
  "greenland": "GL",
  "western sahara": "EH",
  "antarctica": "AQ",
  "french southern territories": "TF",
  "united states of america": "US",
  "usa": "US",
  "great britain": "GB",
  "england": "GB",
  "russian federation": "RU",
  "czechia": "CZ",
  "viet nam": "VN"
}'::jsonb ->> value;
END;
$$;

CREATE FUNCTION ops.report_geo(p_start timestamptz,p_end timestamptz,p_layer text,p_dimension text,p_source text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE result jsonb;
BEGIN
  IF p_layer IN ('views','qr') THEN
    WITH raw AS MATERIALIZED (
      SELECT * FROM ops.report_events(p_start,p_end,p_dimension) WHERE kind='view'
    ), sources AS (
      SELECT ops.report_buckets(jsonb_agg(to_jsonb(b))) AS rows
      FROM (SELECT source AS name,count(*) AS count FROM raw GROUP BY source) b
    ), filtered AS MATERIALIZED (
      SELECT country,day FROM raw WHERE (p_layer='qr' AND qr)
        OR (p_layer='views' AND (p_source IS NULL OR source=p_source))
    ), totals AS (
      SELECT country,day,count(*) AS n FROM filtered GROUP BY country,day
    ), countries AS (
      SELECT country AS name,sum(n) AS count,
        CASE WHEN min(n)>=5 THEN jsonb_agg(jsonb_build_object('day',day,'count',n) ORDER BY day) END AS trend
      FROM totals GROUP BY country
    )
    SELECT jsonb_build_object('rows',ops.report_buckets(jsonb_agg(to_jsonb(c))),
      'total',coalesce(sum(count),0),'known',coalesce(sum(count) FILTER (WHERE name IS NOT NULL),0),
      'comparable',(SELECT count(*) FROM raw),'sources',(SELECT rows FROM sources))
    INTO result FROM countries c;
    IF p_layer='views' AND p_source IS NOT NULL AND NOT EXISTS (
       SELECT FROM jsonb_array_elements(result->'sources') v WHERE v->>'name'=p_source
    ) THEN
      RETURN jsonb_build_object('rows','[]'::jsonb,'total',NULL,'known',NULL,'sources',result->'sources');
    END IF;
  ELSIF p_layer='profiles' THEN
    WITH profiles AS (
      SELECT ops.report_country(coalesce(nullif(a.public_address->>'countryCode',''),
        nullif(a.public_address->>'country_code',''),a.public_address->>'country')) AS name
      FROM ops.admin_account_state(NULL) s JOIN public.creator_accounts a ON a.id=s.account_id
      WHERE s.guest_visible AND (p_dimension IS NULL OR a.account_type=p_dimension)
    ), countries AS (SELECT name,count(*) AS count FROM profiles GROUP BY name)
    SELECT jsonb_build_object('rows',ops.report_buckets(jsonb_agg(to_jsonb(c))),
      'total',coalesce(sum(count),0),'known',coalesce(sum(count) FILTER (WHERE name IS NOT NULL),0))
    INTO result FROM countries c;
  ELSE
    WITH places AS MATERIALIZED (
      SELECT DISTINCT r.id,r.entity_id,r.account_id,loc.name
      FROM ops.admin_content_state(NULL) v
      JOIN public.recommendations r ON r.id=v.item_id
      JOIN public.entities e ON e.id=r.entity_id AND e.kind='place'
      LEFT JOIN public.place_entity_details d ON d.entity_id=e.id
      LEFT JOIN LATERAL (
        SELECT CASE WHEN count(DISTINCT code)=1 THEN min(code) END AS name FROM (
          SELECT ops.report_country(coalesce(c->>'short_name',c->>'shortText',c->>'long_name',c->>'longText')) AS code
          FROM jsonb_array_elements(d.address_components) c WHERE c->'types' ? 'country'
        ) components
      ) loc ON true
      WHERE v.category='places' AND v.kind='recommendation' AND v.guest_visible AND NOT v.sample
    ), countries AS (
      SELECT name,count(DISTINCT entity_id) AS count,count(*) AS recommendations,
        CASE WHEN count(DISTINCT account_id)>=5 THEN count(DISTINCT account_id) END AS authors
      FROM places GROUP BY name
    )
    SELECT jsonb_build_object('rows',ops.report_buckets(jsonb_agg(to_jsonb(c))),
      'total',coalesce(sum(count),0),'known',coalesce(sum(count) FILTER (WHERE name IS NOT NULL),0),
      'authors',(SELECT count(DISTINCT account_id) FROM places),'recommendations',(SELECT count(*) FROM places))
    INTO result FROM countries c;
  END IF;
  RETURN result;
END;
$$;

-- Only the latest transition can be an unresolved exception. Preserve the
-- deletion authority's 30-day wait and a further hour for normal processing.
CREATE FUNCTION ops.report_lifecycle() RETURNS TABLE (
  account uuid, reference uuid, kind text, state text, first_seen timestamptz, eligible timestamptz,
  changed timestamptz, overdue boolean, issue boolean, code text, initiator text
) LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RETURN QUERY
  WITH latest AS (
    SELECT DISTINCT ON (o.account_id) o.account_id,o.id,o.kind,o.state,o.created_at,o.updated_at,o.failure_code
    FROM public.account_lifecycle_operations o ORDER BY o.account_id,o.created_at DESC,o.updated_at DESC,o.id DESC
  ), candidates AS (
    SELECT a.id AS acct,l.*,a.deletion_requested_at,
      CASE WHEN a.status='pending_deletion' THEN a.deletion_requested_at+interval '720 hours' END AS due,
      a.status='pending_deletion' AND (l.kind IS DISTINCT FROM 'delete' OR l.state NOT IN ('pending','running','failed')) AS missing
    FROM public.creator_accounts a LEFT JOIN latest l ON l.account_id=a.id
    WHERE a.status='pending_deletion' OR (a.status<>'deleted' AND l.state IN ('pending','running','failed'))
  )
  SELECT c.acct,c.id,coalesce(c.kind,'delete'),CASE WHEN c.missing THEN 'missing' ELSE c.state END,
    coalesce(c.created_at,c.deletion_requested_at),c.due,coalesce(c.updated_at,c.deletion_requested_at),
    coalesce(c.due+interval '1 hour'<=statement_timestamp(),false),
    c.missing OR c.state='failed' OR c.failure_code IS NOT NULL OR coalesce(c.due+interval '1 hour'<=statement_timestamp(),false),
    CASE WHEN c.missing THEN 'MISSING_TRANSITION' WHEN c.failure_code IN
      ('MEDIA_UPLOAD_IN_FLIGHT','MUSIC_BOUNDARY_PENDING','MEDIA_DELETE_FAILED') THEN c.failure_code
      WHEN c.failure_code IS NOT NULL OR c.state='failed' THEN 'MAINTENANCE_FAILED' END,
    CASE WHEN c.missing THEN 'unknown' WHEN EXISTS (
      SELECT FROM ops.account_lifecycle_reviews r WHERE r.operation_ref=c.id AND r.action_id IS NOT NULL
    ) THEN 'founder' ELSE 'owner' END
  FROM candidates c;
END;
$$;

CREATE FUNCTION ops.report_operations(p_environment text) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE result jsonb;
  store text := CASE p_environment WHEN 'production' THEN 'prod' WHEN 'development' THEN 'local'
    WHEN 'staging' THEN 'qa' ELSE p_environment END;
BEGIN
  WITH runs AS (
    SELECT DISTINCT ON (j.job_key) j.job_key AS key,j.state,j.started_at AS "startedAt",j.finished_at AS "finishedAt",
      max(j.finished_at) FILTER (WHERE j.state='succeeded') OVER (PARTITION BY j.job_key) AS "successAt",
      j.processed_count AS processed,j.failed_count AS failed,j.skipped_count AS skipped,j.reference,
      CASE WHEN j.error_code IN ('MEDIA_UPLOAD_IN_FLIGHT','MUSIC_BOUNDARY_PENDING','BATCH_FAILED','DB_UNAVAILABLE')
        THEN j.error_code WHEN j.error_code IS NOT NULL THEN 'MAINTENANCE_FAILED' END AS code
    FROM ops.job_runs j WHERE j.environment=p_environment AND j.job_key IN ('lifecycle','media','analytics','reporting')
    ORDER BY j.job_key,j.started_at DESC,j.id DESC
  ), media AS (
    SELECT m.status,m.account_id,coalesce(m.delete_requested_at,
      m.created_at+CASE WHEN m.status='uploading' THEN interval '10 minutes'
        WHEN m.status='ready' THEN interval '24 hours' ELSE interval '0 seconds' END) AS eligible
    FROM public.media_assets m JOIN public.media_objects o ON o.media_id=m.id AND o.variant='original'
    WHERE o.storage_environment=store AND (m.status='pending_delete'
      OR (m.status='uploading' AND m.created_at<statement_timestamp()-interval '10 minutes')
      OR (m.status='ready' AND m.created_at<statement_timestamp()-interval '24 hours'
        AND NOT EXISTS (SELECT FROM public.profile_media WHERE media_id=m.id)
        AND NOT EXISTS (SELECT FROM public.profile_feed_items WHERE media_id=m.id)
        AND NOT EXISTS (SELECT FROM public.collection_media WHERE media_id=m.id)
        AND NOT EXISTS (SELECT FROM public.guide_section_photos WHERE media_id=m.id)
        AND NOT EXISTS (SELECT FROM public.recommendation_media WHERE media_id=m.id)
        AND NOT EXISTS (SELECT FROM public.recommendation_book_covers WHERE media_id=m.id)
        AND NOT EXISTS (SELECT FROM public.recommendation_movie_media WHERE media_id=m.id)
        AND NOT EXISTS (SELECT FROM public.recommendation_app_screenshots WHERE media_id=m.id)
        AND NOT EXISTS (SELECT FROM public.recommendation_place_photos WHERE media_id=m.id)))
  ), lifecycle AS MATERIALIZED (SELECT * FROM ops.report_lifecycle())
  SELECT jsonb_build_object(
    'jobs',coalesce((SELECT jsonb_agg(to_jsonb(r)) FROM runs r),'[]'::jsonb),
    'media',CASE WHEN store IN ('local','qa','prod') THEN (SELECT jsonb_build_object(
      'pending',count(*) FILTER (WHERE status='pending_delete'),'uploads',count(*) FILTER (WHERE status='uploading'),
      'unreferenced',count(*) FILTER (WHERE status='ready'),'oldest',min(eligible),'accounts',count(DISTINCT account_id)
    ) FROM media) END,
    'pending',count(*) FILTER (WHERE eligible IS NOT NULL),'overdue',count(*) FILTER (WHERE overdue),
    'exceptions',count(*) FILTER (WHERE issue),
    'lifecycle',coalesce((SELECT jsonb_agg(to_jsonb(l)) FROM
      (SELECT * FROM lifecycle ORDER BY issue DESC,eligible,account LIMIT 25) l),'[]'::jsonb),
    'latestSnapshot',(SELECT max(captured_at) FROM ops.daily_snapshots WHERE coverage='complete' AND definition_version=1)
  ) INTO result FROM lifecycle;
  RETURN result;
END;
$$;

CREATE FUNCTION ops.report_today(p_environment text) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE result jsonb;
BEGIN
  WITH issues AS MATERIALIZED (
    SELECT 'hold' AS kind,h.owner_account_id AS account,h.imposed_at AS at,h.review_due_at AS due
    FROM ops.visibility_holds h WHERE h.released_at IS NULL AND h.review_due_at<=statement_timestamp()
    UNION ALL
    SELECT 'pending',NULL::uuid,a.requested_at,NULL::timestamptz FROM ops.actions a
    JOIN ops.admin_grants g ON g.id=a.actor_grant_id WHERE g.environment=p_environment AND a.receipt_state='pending'
    UNION ALL
    SELECT 'conflict',s.account_id,a.updated_at,NULL::timestamptz FROM ops.admin_account_state(NULL) s
      JOIN public.creator_accounts a ON a.id=s.account_id
      WHERE a.status<>'deleted' AND s.manager_state IN ('disconnected','conflict')
    UNION ALL
    SELECT 'operation',l.account,l.first_seen,l.eligible FROM ops.report_lifecycle() l WHERE l.issue
  ), decisions AS (
    SELECT a.action_type AS action,a.completed_at AS at,a.receipt_state AS outcome,
      CASE WHEN a.target_type IN ('user','account','profile','list','guide','recommendation','person','media','operation')
        THEN a.target_type ELSE 'record' END AS target
    FROM ops.actions a JOIN ops.admin_grants g ON g.id=a.actor_grant_id
    WHERE g.environment=p_environment AND a.receipt_state IN ('applied','rejected','cancelled')
    ORDER BY a.completed_at DESC,a.id LIMIT 5
  )
  SELECT jsonb_build_object('pendingActions',count(*) FILTER (WHERE kind='pending'),
    'dueHolds',count(*) FILTER (WHERE kind='hold'),'conflicts',count(*) FILTER (WHERE kind='conflict'),
    'exceptions',count(*) FILTER (WHERE kind='operation'),
    'issues',coalesce((SELECT jsonb_agg(to_jsonb(i)) FROM
      (SELECT * FROM issues ORDER BY due NULLS LAST,at,kind,account LIMIT 10) i),'[]'::jsonb),
    'decisions',coalesce((SELECT jsonb_agg(to_jsonb(d)) FROM decisions d),'[]'::jsonb),
    'support',NULL) INTO result FROM issues;
  RETURN result;
END;
$$;

CREATE FUNCTION ops.admin_report(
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
        'verified',(SELECT count(*) FROM ops.account_verifications WHERE revoked_at IS NULL),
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

-- One environment per database. A missed close stays unavailable, never
-- backfilled from later visibility. Retries leave the original record intact.
CREATE FUNCTION ops.capture_metrics(p_environment text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE captured timestamptz := statement_timestamp();
  day date := (captured AT TIME ZONE 'UTC')::date-1;
  current_close boolean := captured < ((day+1)::timestamp AT TIME ZONE 'UTC')+interval '5 minutes';
  metrics jsonb;
  amount integer;
BEGIN
  IF p_environment IS NULL OR p_environment !~ '^[a-z][a-z0-9_-]{0,31}$'
    OR NOT EXISTS (SELECT FROM ops.admin_grants WHERE environment=p_environment)
    THEN RAISE EXCEPTION 'Invalid environment'; END IF;
  IF NOT pg_try_advisory_xact_lock(44076,1) THEN RETURN 0; END IF;
  IF current_close THEN
    metrics := ops.report_inventory() || (ops.report_operations(p_environment) - 'lifecycle' - 'jobs');
  END IF;
  INSERT INTO ops.daily_snapshots(snapshot_day,definition_version,metric,value,coverage,captured_at)
    SELECT day,1,metric,(metrics->>metric)::bigint,
      CASE WHEN metrics->>metric IS NULL THEN 'unavailable' ELSE 'complete' END,captured
    FROM unnest(ARRAY['publicProfiles','lists','guides','recommendations','pending','overdue','exceptions']) metric
    ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS amount=ROW_COUNT;
  IF amount>0 THEN
    INSERT INTO ops.job_runs(environment,job_key,state,started_at,finished_at,processed_count,failed_count,skipped_count)
      VALUES(p_environment,'reporting',CASE WHEN current_close THEN 'succeeded' ELSE 'partial' END,
        captured,clock_timestamp(),CASE WHEN current_close THEN amount ELSE 0 END,0,CASE WHEN current_close THEN 0 ELSE amount END);
  END IF;
  RETURN amount;
END;
$$;
REVOKE ALL ON FUNCTION ops.capture_metrics(text) FROM PUBLIC;

-- No implicit retention policy for correspondence. Only rows with an
-- explicitly assigned expiry qualify. Serialize with reopening and holds.
CREATE FUNCTION ops.expire_metrics() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE amount integer := 0; changed integer;
BEGIN
  IF NOT pg_try_advisory_xact_lock(44076,2) THEN RETURN 0; END IF;
  -- Lock the authority row before each class of erasure. Missing or
  -- cancelled deadlines preserve data even if the thread is closed.
  WITH due AS (
    SELECT t.id FROM ops.tickets t WHERE t.status='resolved' AND t.subject_ciphertext IS NOT NULL
      AND t.resolved_at<=statement_timestamp()-interval '720 hours'
      AND (t.preservation_ref IS NULL OR t.preservation_released_at IS NOT NULL)
      AND NOT EXISTS (SELECT FROM ops.visibility_holds h WHERE h.ticket_id=t.id AND h.released_at IS NULL)
      AND EXISTS (SELECT FROM ops.ticket_messages m WHERE m.ticket_id=t.id
        AND m.erase_after<=statement_timestamp() AND m.erase_after>=t.resolved_at)
      AND NOT EXISTS (SELECT FROM ops.ticket_messages m WHERE m.ticket_id=t.id
        AND (m.erase_after IS NULL OR m.erase_after>statement_timestamp() OR m.erase_after<t.resolved_at))
    ORDER BY t.id LIMIT 100 FOR UPDATE SKIP LOCKED
  )
  UPDATE ops.tickets SET subject_ciphertext=NULL WHERE id IN (SELECT id FROM due);
  GET DIAGNOSTICS amount=ROW_COUNT;
  WITH due AS MATERIALIZED (
    SELECT t.id FROM ops.tickets t WHERE t.status='resolved' AND t.resolved_at<=statement_timestamp()-interval '720 hours'
      AND (t.preservation_ref IS NULL OR t.preservation_released_at IS NOT NULL)
      AND NOT EXISTS (SELECT FROM ops.visibility_holds h WHERE h.ticket_id=t.id AND h.released_at IS NULL)
      AND EXISTS (SELECT FROM ops.ticket_messages m WHERE m.ticket_id=t.id
        AND m.redacted_at IS NULL AND m.erase_after<=statement_timestamp() AND m.erase_after>=t.resolved_at)
      ORDER BY t.id LIMIT 100 FOR UPDATE SKIP LOCKED
  ), messages AS (
    SELECT m.id FROM ops.ticket_messages m JOIN due t ON t.id=m.ticket_id
    JOIN ops.tickets k ON k.id=t.id
    WHERE m.redacted_at IS NULL AND m.erase_after<=statement_timestamp() AND m.erase_after>=k.resolved_at
    ORDER BY m.erase_after,m.id LIMIT 100 FOR UPDATE OF m SKIP LOCKED
  )
  UPDATE ops.ticket_messages SET body_ciphertext=NULL,redacted_at=statement_timestamp() WHERE id IN (SELECT id FROM messages);
  GET DIAGNOSTICS changed=ROW_COUNT;
  amount := amount + changed;
  WITH due AS (
    SELECT t.id FROM ops.tickets t JOIN ops.ticket_contacts c ON c.ticket_id=t.id
    WHERE t.status='resolved' AND t.resolved_at<=statement_timestamp()-interval '720 hours'
      AND (t.preservation_ref IS NULL OR t.preservation_released_at IS NOT NULL)
      AND c.erase_after<=statement_timestamp() AND c.erase_after>=t.resolved_at
      AND NOT EXISTS (SELECT FROM ops.visibility_holds h WHERE h.ticket_id=t.id AND h.released_at IS NULL)
    ORDER BY c.erase_after,t.id LIMIT 100 FOR UPDATE OF t,c SKIP LOCKED
  )
  DELETE FROM ops.ticket_contacts WHERE ticket_id IN (SELECT id FROM due);
  GET DIAGNOSTICS changed=ROW_COUNT;
  amount := amount + changed;
  WITH due AS (
    SELECT id FROM ops.actions WHERE explanation_erase_after<=statement_timestamp() AND completed_at IS NOT NULL
      AND ticket_id IS NULL ORDER BY explanation_erase_after,id LIMIT 100 FOR UPDATE SKIP LOCKED
  )
  UPDATE ops.actions SET explanation_ciphertext=NULL,explanation_erase_after=NULL WHERE id IN (SELECT id FROM due);
  GET DIAGNOSTICS changed=ROW_COUNT;
  amount := amount + changed;
  WITH due AS (
    SELECT id FROM ops.account_history WHERE erase_after<=statement_timestamp()
    ORDER BY erase_after,id LIMIT 100 FOR UPDATE SKIP LOCKED
  )
  DELETE FROM ops.account_history WHERE id IN (SELECT id FROM due);
  GET DIAGNOSTICS changed=ROW_COUNT;
  amount := amount + changed;
  WITH due AS (
    SELECT id FROM ops.job_runs WHERE finished_at<=statement_timestamp()-interval '720 hours'
      AND state IN ('succeeded','failed','partial')
    ORDER BY finished_at,id LIMIT 100 FOR UPDATE SKIP LOCKED
  )
  DELETE FROM ops.job_runs WHERE id IN (SELECT id FROM due);
  GET DIAGNOSTICS changed=ROW_COUNT;
  amount := amount + changed;
  WITH due AS (
    SELECT s.id FROM ops.admin_sessions s
    WHERE least(s.revoked_at,s.idle_expires_at,s.expires_at)<=statement_timestamp()-interval '720 hours'
      AND NOT EXISTS (SELECT FROM ops.auth_attempts a WHERE a.session_id=s.id)
    ORDER BY s.expires_at,s.id LIMIT 100 FOR UPDATE OF s SKIP LOCKED
  )
  DELETE FROM ops.admin_sessions WHERE id IN (SELECT id FROM due);
  GET DIAGNOSTICS changed=ROW_COUNT;
  amount := amount + changed;
  WITH due AS (
    SELECT m.account_id,m.milestone FROM ops.creator_milestones m
    JOIN public.creator_accounts a ON a.id=m.account_id
    WHERE a.status='deleted' ORDER BY m.account_id,m.milestone LIMIT 100 FOR UPDATE OF m SKIP LOCKED
  )
  DELETE FROM ops.creator_milestones WHERE (account_id,milestone) IN (SELECT account_id,milestone FROM due);
  GET DIAGNOSTICS changed=ROW_COUNT;
  RETURN amount + changed;
END;
$$;
REVOKE ALL ON FUNCTION ops.expire_metrics() FROM PUBLIC;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ops FROM PUBLIC;
-- Called only by the checked requester command. Neither the support login
-- nor the public runtime can run this projection directly.
CREATE FUNCTION ops.requester_ticket(p_id uuid,p_before integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  result jsonb;
  messages jsonb;
  oldest bigint;
BEGIN
  SELECT jsonb_build_object('id',t.id,'reference',t.reference,'subject',encode(t.subject_ciphertext,'hex'),
    'status',t.status,'updatedAt',greatest(t.received_at,v.latest,
      (SELECT max(e.occurred_at) FROM ops.ticket_events e WHERE e.ticket_id=t.id
        AND e.resulting_status IS DISTINCT FROM e.previous_status)),
    'version',v.latest_sequence,'unread',coalesce(v.replied,0)>coalesce(c.acknowledged_sequence,0))
  INTO result FROM ops.tickets t JOIN ops.ticket_contacts c ON c.ticket_id=t.id
  CROSS JOIN LATERAL (
    SELECT max(m.requester_sequence) latest_sequence,max(m.received_at) latest,
      max(m.requester_sequence) FILTER(WHERE m.sender<>'requester') replied
    FROM ops.ticket_messages m WHERE m.ticket_id=t.id AND m.audience='requester'
  ) v WHERE t.id=p_id AND c.auth_user_id IS NOT NULL;
  IF p_before IS NULL OR result IS NULL THEN RETURN result; END IF;
  SELECT jsonb_agg(jsonb_build_object('id',m.id,'sender',m.sender,'sequence',m.requester_sequence,
    'body',encode(m.body_ciphertext,'hex'),'at',m.received_at) ORDER BY m.requester_sequence),min(m.requester_sequence)
    INTO messages,oldest FROM (
      SELECT x.id,x.sender,x.requester_sequence,x.body_ciphertext,x.received_at FROM ops.ticket_messages x
      WHERE x.ticket_id=p_id AND x.audience='requester' AND (p_before=0 OR x.requester_sequence<p_before)
      ORDER BY x.requester_sequence DESC LIMIT 25
    ) m;
  RETURN result||jsonb_build_object('messages',coalesce(messages,'[]'::jsonb),
    'next',CASE WHEN oldest>1 THEN oldest::text END);
END;
$$;
REVOKE ALL ON FUNCTION ops.requester_ticket(uuid,integer) FROM PUBLIC;

-- Scoped public support. No founder credentials or owner membership are
-- accepted here. The server sends only sealed fields and keyed digests.
CREATE FUNCTION ops.requester_support(
  p_env text,p_user text,p_session text,p_op text,p_request uuid,p_data jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  checked timestamptz;
  valid_until timestamptz;
  thread ops.tickets%ROWTYPE;
  prior ops.ticket_messages%ROWTYPE;
  event_name text;
  reference_id uuid;
  delivery uuid;
  actor_ref bytea;
  message_id uuid;
  payload bytea;
  dedupe bytea;
  intent bytea;
  source_name text;
  version_seen bigint;
  latest bigint;
  before_status text;
  result jsonb;
  skip_rows integer;
  write_event boolean := false;
BEGIN
  IF p_env IS NULL OR p_env NOT IN ('test','production') OR p_request IS NULL
    OR jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR octet_length(p_data::text)>32768
    OR p_op IS NULL OR p_op NOT IN ('context','submit','list','read','reply','ack') THEN
    RAISE EXCEPTION 'Invalid support request' USING ERRCODE='22023';
  END IF;
  IF p_user IS NOT NULL THEN
    SELECT s.expires_at AT TIME ZONE 'UTC' INTO valid_until
    FROM public.auth_session s JOIN public.auth_user u ON u.id=s.user_id
      JOIN public.user_security_state sec ON sec.user_id=s.user_id AND sec.session_version=s.session_version
    WHERE s.user_id=p_user AND sha256(convert_to(s.token,'UTF8'))=decode(p_session,'hex')
      AND sec.blocked_at IS NULL AND u.email_verified
      AND EXISTS(SELECT 1 FROM public.auth_account a WHERE a.user_id=u.id AND a.provider_id='google')
    FOR SHARE OF s,u,sec;
    IF NOT FOUND OR valid_until<=clock_timestamp() THEN RETURN '{"error":"signed_out"}'::jsonb; END IF;
  ELSIF p_op<>'submit' OR p_session IS NOT NULL THEN RETURN '{"error":"missing"}'::jsonb;
  END IF;
  IF p_op='context' THEN RETURN '{"ok":true}'::jsonb; END IF;
  IF p_op IN ('submit','reply') THEN
    delivery := (p_data->>'requestKey')::uuid;
    actor_ref := decode(p_data->>'actor','hex');
    payload := decode(p_data->>'payload','hex');
    dedupe := decode(p_data->>'dedupe','hex');
    message_id := (p_data->>'messageId')::uuid;
    IF num_nonnulls(delivery,actor_ref,payload,dedupe,message_id)<>5 OR octet_length(actor_ref)<>32
        OR octet_length(payload)<>32 OR octet_length(dedupe)<>32 THEN
      RAISE EXCEPTION 'Invalid support binding' USING ERRCODE='22023';
    END IF;
    -- Different intent with the same key and different key on the same
    -- intent must serialize. Fixed namespaces keep lock order consistent.
    PERFORM pg_advisory_xact_lock(74031,hashtext(p_data->>'dedupe'));
  END IF;
  IF p_op='submit' THEN
    source_name := p_data->>'source';
    intent := decode(p_data->>'intent','hex');
    IF (source_name IN ('contact','dashboard') AND (source_name='contact' OR p_user IS NOT NULL)
      AND octet_length(intent)=32) IS NOT TRUE THEN RETURN '{"error":"invalid"}'::jsonb; END IF;
    PERFORM pg_advisory_xact_lock(74032,hashtext(p_data->>'intent'));
    SELECT * INTO prior FROM ops.ticket_messages m
      WHERE m.dedupe_digest=dedupe OR m.opening_intent_digest=intent;
    IF FOUND THEN
      IF prior.payload_digest<>payload OR prior.dedupe_digest<>dedupe OR prior.opening_intent_digest IS DISTINCT FROM intent
          OR prior.source<>source_name OR NOT EXISTS (
            SELECT 1 FROM ops.ticket_contacts c WHERE c.ticket_id=prior.ticket_id AND c.auth_user_id IS NOT DISTINCT FROM p_user)
      THEN RETURN '{"error":"conflict"}'::jsonb; END IF;
      SELECT * INTO STRICT thread FROM ops.tickets t WHERE t.id=prior.ticket_id;
      event_name := 'ticket_receipt_replayed';
    ELSE
      checked := clock_timestamp();
      IF (to_timestamp((p_data->>'expires')::double precision/1000)>checked) IS NOT TRUE THEN
        RETURN '{"error":"signed_out"}'::jsonb;
      END IF;
      INSERT INTO ops.tickets(id,source,type,subject_ciphertext,last_requester_at,priority,received_at,
        first_review_due_at,next_review_at,updated_at)
      VALUES ((p_data->>'ticketId')::uuid,source_name,p_data->>'topic',decode(p_data->>'subject','hex'),checked,
        p_data->>'priority',checked,checked+CASE WHEN p_data->>'priority'='urgent' THEN interval '4 hours' ELSE interval '24 hours' END,
        checked+CASE WHEN p_data->>'priority'='urgent' THEN interval '4 hours' ELSE interval '24 hours' END,checked)
      RETURNING * INTO STRICT thread;
      INSERT INTO ops.ticket_contacts(ticket_id,auth_user_id,guest_name_ciphertext,reply_address_ciphertext)
        VALUES (thread.id,p_user,CASE WHEN p_user IS NULL THEN decode(p_data->>'name','hex') END,
          CASE WHEN p_user IS NULL THEN decode(p_data->>'email','hex') END);
      IF NOT FOUND THEN RAISE EXCEPTION 'Support contact unavailable'; END IF;
      event_name := 'ticket_opened';
      latest := 0;
      write_event := true;
    END IF;
    result := jsonb_build_object('reference',thread.reference,'receivedAt',thread.received_at);
  ELSIF p_op='list' THEN
    skip_rows := coalesce((p_data->>'cursor')::integer,0);
    WITH owned AS (
      SELECT t.id,t.received_at FROM ops.ticket_contacts c JOIN ops.tickets t ON t.id=c.ticket_id
      WHERE c.auth_user_id=p_user ORDER BY t.received_at DESC,t.id LIMIT 26 OFFSET skip_rows
    ), numbered AS (
      SELECT o.id,row_number() OVER (ORDER BY o.received_at DESC,o.id) idx FROM owned o
    )
    SELECT jsonb_build_object('items',coalesce(jsonb_agg(ops.requester_ticket(n.id,NULL) ORDER BY n.idx)
      FILTER(WHERE n.idx<=25),'[]'::jsonb),'next',CASE WHEN count(*)>25 THEN (skip_rows+25)::text END)
      INTO result FROM numbered n;
    event_name := 'requester_tickets_read';
  ELSE
    reference_id := (p_data->>'reference')::uuid;
    SELECT t.* INTO thread FROM ops.tickets t JOIN ops.ticket_contacts c ON c.ticket_id=t.id
      WHERE t.reference=reference_id AND c.auth_user_id=p_user FOR UPDATE OF t,c;
    IF NOT FOUND THEN RETURN '{"error":"missing"}'::jsonb; END IF;
    IF p_op='ack' THEN
      version_seen := (p_data->>'sequence')::bigint;
      IF NOT EXISTS (SELECT 1 FROM ops.ticket_messages m WHERE m.ticket_id=thread.id
        AND m.audience='requester' AND m.requester_sequence=version_seen)
      THEN RETURN '{"error":"invalid"}'::jsonb; END IF;
      UPDATE ops.ticket_contacts SET acknowledged_sequence=greatest(acknowledged_sequence,version_seen)
        WHERE ticket_id=thread.id AND auth_user_id=p_user;
      event_name := 'requester_acknowledged';
      result := '{"ok":true}'::jsonb;
    ELSIF p_op='reply' THEN
      SELECT * INTO prior FROM ops.ticket_messages m WHERE m.dedupe_digest=dedupe;
      IF FOUND THEN
        IF prior.ticket_id<>thread.id OR prior.sender<>'requester' OR prior.payload_digest<>payload
          THEN RETURN '{"error":"conflict"}'::jsonb; END IF;
        event_name := 'ticket_reply_replayed';
      ELSE
        SELECT max(m.requester_sequence) INTO latest FROM ops.ticket_messages m
          WHERE m.ticket_id=thread.id AND m.audience='requester';
        version_seen := (p_data->>'version')::bigint;
        IF version_seen IS NULL OR version_seen<1 OR version_seen>latest OR
          (version_seen<>latest AND (thread.status NOT IN ('waiting','resolved') OR EXISTS (
            SELECT 1 FROM ops.ticket_messages m WHERE m.ticket_id=thread.id AND m.sender='requester'
              AND m.requester_sequence>version_seen))) THEN RETURN '{"error":"conflict"}'::jsonb; END IF;
        checked := clock_timestamp();
        before_status := thread.status;
        source_name := 'dashboard';
        UPDATE ops.tickets SET version=version+1,last_requester_at=checked,updated_at=checked,
          status=CASE WHEN status IN ('waiting','resolved') THEN 'in_review' ELSE status END,
          next_review_at=CASE WHEN status IN ('waiting','resolved') THEN checked+
            CASE WHEN priority='urgent' THEN interval '4 hours' ELSE interval '24 hours' END
            ELSE least(next_review_at,checked+CASE WHEN priority='urgent' THEN interval '4 hours' ELSE interval '24 hours' END) END,
          resolution_code=NULL,resolved_at=NULL WHERE id=thread.id RETURNING * INTO STRICT thread;
        IF before_status='resolved' THEN
          UPDATE ops.ticket_contacts SET erase_after=NULL WHERE ticket_id=thread.id;
          UPDATE ops.ticket_messages SET erase_after=NULL WHERE ticket_id=thread.id AND erase_after IS NOT NULL;
        END IF;
        event_name := CASE WHEN (p_data->>'appeal')::boolean THEN 'ticket_appealed' ELSE 'requester_replied' END;
        write_event := true;
      END IF;
    ELSE event_name := 'requester_thread_read';
    END IF;
  END IF;
  IF write_event THEN
    INSERT INTO ops.ticket_messages(id,ticket_id,source,sender,audience,body_ciphertext,opening_intent_digest,
      requester_sequence,dedupe_digest,payload_digest,received_at)
      VALUES (message_id,thread.id,source_name,'requester','requester',decode(p_data->>'body','hex'),intent,
        latest+1,dedupe,payload,checked);
    IF NOT FOUND THEN RAISE EXCEPTION 'Support message unavailable'; END IF;
    INSERT INTO ops.ticket_events(ticket_id,ticket_version,actor,actor_scope_digest,request_key,payload_digest,
      event_type,previous_status,resulting_status,review_due_at,occurred_at)
      VALUES (thread.id,thread.version,'requester',actor_ref,delivery,payload,event_name,before_status,
        thread.status,thread.next_review_at,checked);
    IF NOT FOUND THEN RAISE EXCEPTION 'Support event unavailable'; END IF;
  END IF;
  IF p_op IN ('reply','read') THEN
    result := ops.requester_ticket(thread.id,coalesce((p_data->>'cursor')::integer,0));
  END IF;
  INSERT INTO ops.audit_events(environment,actor,request_id,event_type,ticket_id,target_type,user_scope_ref,outcome_code)
    VALUES(p_env,'requester',p_request,event_name,thread.id,'ticket',sha256(convert_to('user:'||p_user,'UTF8')),'allowed');
  IF NOT FOUND OR result IS NULL THEN RAISE EXCEPTION 'Support audit unavailable'; END IF;
  IF valid_until<=clock_timestamp() THEN RAISE EXCEPTION 'Session expired' USING ERRCODE='28000'; END IF;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION ops.requester_support(text,text,text,text,uuid,jsonb) FROM PUBLIC;


-- Founder correspondence. Linked tickets share priority but never contacts,
-- requester sequences, messages, authorship or mutation authority.
CREATE FUNCTION ops.inbox_card(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RETURN (SELECT jsonb_build_object('id',t.id,'reference',t.reference,
    'subject',encode(t.subject_ciphertext,'hex'),'status',t.status,'type',t.type,'source',t.source,
    'priority',t.priority,'receivedAt',t.received_at,'updatedAt',t.updated_at,'version',t.version::text,
    'firstReviewDueAt',t.first_review_due_at,'nextReviewAt',t.next_review_at,'userId',c.auth_user_id,
    'accountId',coalesce(t.submitted_account_id::text,CASE WHEN t.target_type='account' THEN t.target_id END),
    'name',u.name,'email',u.email,'guestName',encode(c.guest_name_ciphertext,'hex'),
    'guestAddress',encode(c.reply_address_ciphertext,'hex'),
    'needsReview',t.status<>'resolved' AND (t.status='new' OR t.last_reviewed_version<t.version
      OR t.priority='urgent' OR coalesce(t.next_review_at,'infinity')<=clock_timestamp()))
    FROM ops.tickets t LEFT JOIN ops.ticket_contacts c ON c.ticket_id=t.id
      LEFT JOIN public.auth_user u ON u.id=c.auth_user_id WHERE t.id=p_id);
END $$;
REVOKE ALL ON FUNCTION ops.inbox_card(uuid) FROM PUBLIC;

CREATE FUNCTION ops.founder_support(p_grant uuid,p_version bigint,p_session uuid,p_generation bigint,
  p_token bytea,p_env text,p_request uuid,p_op text,p_id uuid,p_input jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  now_at timestamptz;
  t ops.tickets%ROWTYPE;
  previous ops.ticket_events%ROWTYPE;
  primary_id uuid:=(p_input->>'primaryId')::uuid;
  op text:=p_input->>'operation';
  next_state text;
  resolved boolean;
  visible boolean;
  answer jsonb;
  requested text:=coalesce(p_input->>'status','all');
  receipt uuid:=(p_input->>'key')::uuid;
  payload bytea:=decode(p_input->>'digest','hex');
  scope bytea:=sha256(convert_to(p_env||':founder:'||p_grant::text,'UTF8'));
BEGIN
  PERFORM ops.require_admin_session(p_grant,p_version,p_session,p_generation,p_token,p_env,p_request);
  now_at:=clock_timestamp();
  IF p_op='queue' THEN
    WITH eligible AS (
      SELECT t0.*,coalesce(t0.primary_ticket_id,t0.id) AS parent,
        (t0.status<>'resolved' AND (t0.status='new' OR t0.last_reviewed_version<t0.version OR t0.priority='urgent'
          OR coalesce(t0.next_review_at,'infinity')<=now_at)) AS pending,
        (t0.type='appeal' OR EXISTS(SELECT FROM ops.ticket_events te WHERE te.ticket_id=t0.id
          AND te.event_type='ticket_appealed')) AS appealed,
        ((p_input->>'userId' IS NULL OR c.auth_user_id=p_input->>'userId' OR
        (t0.target_type='user' AND t0.target_id=p_input->>'userId'))
        AND (p_input->>'accountId' IS NULL OR t0.submitted_account_id::text=p_input->>'accountId'
          OR (t0.target_type='account' AND t0.target_id=p_input->>'accountId'))) IS TRUE AS targeted
      FROM ops.tickets t0 LEFT JOIN ops.ticket_contacts c ON c.ticket_id=t0.id
    ), groups AS (
      SELECT parent,count(*) AS n,bool_or(pending) AS needs,
        bool_or(status<>'resolved' AND priority='urgent') AS urgent,
        min(least(CASE WHEN first_reviewed_at IS NULL THEN first_review_due_at END,next_review_at))
          FILTER(WHERE status<>'resolved') AS due,min(received_at) AS received,
        bool_or(targeted) AS matches,bool_or(targeted) AND bool_or(CASE requested WHEN 'all' THEN true WHEN 'needs_review' THEN pending WHEN 'open' THEN status<>'resolved'
          WHEN 'appeals' THEN appealed ELSE status=requested END) AS included,
        (array_agg(id ORDER BY targeted DESC,
          (CASE requested WHEN 'all' THEN true WHEN 'needs_review' THEN pending WHEN 'open' THEN status<>'resolved'
            WHEN 'appeals' THEN appealed ELSE status=requested END) DESC,
          pending DESC,(status<>'resolved' AND priority='urgent') DESC,received_at,id))[1] AS selected
      FROM eligible GROUP BY parent
    ), ranked AS (
      SELECT *,row_number() OVER (ORDER BY urgent DESC,coalesce(due<=now_at,false) DESC,received,parent) AS rn
        FROM groups WHERE included
    ), page AS (
      SELECT * FROM ranked WHERE rn>coalesce((SELECT rn FROM ranked WHERE parent=(p_input->>'cursor')::uuid),0)
        ORDER BY rn LIMIT 26
    )
    SELECT jsonb_build_object('asOf',now_at,'coverage','complete','needsReviewCount',(SELECT count(*) FROM groups WHERE matches AND needs),
      'items',coalesce((SELECT jsonb_agg(ops.inbox_card(selected)||jsonb_build_object('needsReview',needs,
        'priority',CASE WHEN urgent THEN 'urgent' ELSE 'routine' END,'threadCount',n,
        'firstReviewDueAt',coalesce(due,(SELECT first_review_due_at FROM ops.tickets WHERE id=selected))) ORDER BY rn)
        FROM (SELECT * FROM page ORDER BY rn LIMIT 25) batch),'[]'::jsonb),
      'next',CASE WHEN (SELECT count(*) FROM page)>25 THEN (SELECT parent FROM page ORDER BY rn OFFSET 24 LIMIT 1) END)
      INTO answer;
  ELSIF p_op='detail' THEN
    SELECT * INTO t FROM ops.tickets WHERE id=p_id FOR SHARE;
    IF NOT FOUND THEN RETURN '{"error":404}'::jsonb; END IF;
    SELECT ops.inbox_card(p_id)||jsonb_build_object(
      'related',coalesce((SELECT jsonb_agg(jsonb_build_object('id',s.id,'subject',encode(s.subject_ciphertext,'hex'))
         ORDER BY s.received_at,s.id) FROM ops.tickets s WHERE s.id<>p_id
         AND coalesce(s.primary_ticket_id,s.id)=coalesce(t.primary_ticket_id,t.id)),'[]'::jsonb),
      'messages',coalesce((SELECT jsonb_agg(jsonb_build_object('id',m.id,'body',encode(m.body_ciphertext,'hex'),
        'at',m.received_at,'kind',CASE WHEN m.sender='requester' THEN 'requester' WHEN m.sender='system' THEN 'system'
        WHEN m.audience='internal' THEN 'note' ELSE 'reply' END) ORDER BY m.received_at,m.id)
        FROM ops.ticket_messages m WHERE m.ticket_id=p_id),'[]'::jsonb)) INTO answer;
  ELSIF p_op='update' THEN
    PERFORM 1 FROM ops.tickets WHERE id=p_id OR id=primary_id ORDER BY id FOR UPDATE;
    SELECT * INTO t FROM ops.tickets WHERE id=p_id;
    IF NOT FOUND THEN RETURN '{"error":404}'::jsonb; END IF;
    now_at:=clock_timestamp();
    SELECT * INTO previous FROM ops.ticket_events WHERE actor_grant_id=p_grant AND request_key=receipt;
    IF FOUND THEN
      IF previous.ticket_id=p_id AND previous.payload_digest=payload THEN
        PERFORM ops.require_admin_session(p_grant,p_version,p_session,p_generation,p_token,p_env,p_request);
        RETURN '{"ok":true}'::jsonb;
      END IF;
      RETURN '{"error":409}'::jsonb;
    END IF;
    IF t.version::text IS DISTINCT FROM p_input->>'version' OR op IS NULL OR
      op NOT IN ('acknowledge','note','reply','in_review','waiting','resolved','reopen','link','unlink')
      OR (op='reopen')<>(t.status='resolved') OR (op='link' AND (primary_id IS NULL OR p_id=primary_id
        OR t.primary_ticket_id IS NOT NULL OR EXISTS(SELECT FROM ops.tickets WHERE primary_ticket_id=t.id)
        OR NOT EXISTS(SELECT FROM ops.tickets WHERE id=primary_id AND primary_ticket_id IS NULL)))
      OR (op='unlink' AND t.primary_ticket_id IS NULL)
      OR (op='waiting' AND coalesce((p_input->>'nextReviewAt')::timestamptz,'-infinity')<=now_at)
      OR (op='reopen' AND t.subject_ciphertext IS NULL) THEN RETURN '{"error":409}'::jsonb; END IF;
    visible:=op IN ('reply','resolved') AND EXISTS(SELECT FROM ops.ticket_contacts WHERE ticket_id=t.id AND auth_user_id IS NOT NULL);
    IF op='reply' AND NOT visible THEN RETURN '{"error":409}'::jsonb; END IF;
    resolved:=op='resolved';
    next_state:=CASE WHEN resolved THEN 'resolved' WHEN op='waiting' THEN 'waiting'
      WHEN op IN ('link','unlink','note') THEN t.status
      WHEN op IN ('reopen','in_review') OR t.status='new' THEN 'in_review' ELSE t.status END;
    IF p_input->>'cipher' IS NOT NULL THEN
      INSERT INTO ops.ticket_messages(id,ticket_id,source,sender,sender_grant_id,audience,body_ciphertext,
        requester_sequence,dedupe_digest,payload_digest,received_at)
        VALUES((p_input->>'messageId')::uuid,t.id,'manual','founder',p_grant,
          CASE WHEN visible THEN 'requester' ELSE 'internal' END,decode(p_input->>'cipher','hex'),
          CASE WHEN visible THEN (SELECT coalesce(max(requester_sequence),0)+1 FROM ops.ticket_messages WHERE ticket_id=t.id) END,
          sha256(scope||uuid_send(receipt)),payload,now_at);
    END IF;
    UPDATE ops.tickets SET version=t.version+1,last_reviewed_version=CASE
      WHEN op IN ('link','unlink','note') AND t.last_reviewed_version<t.version THEN t.last_reviewed_version ELSE t.version+1 END,
      updated_at=now_at,first_reviewed_at=CASE WHEN op IN ('link','unlink','note') THEN t.first_reviewed_at
      ELSE coalesce(t.first_reviewed_at,now_at) END,status=next_state,
      primary_ticket_id=CASE op WHEN 'link' THEN primary_id WHEN 'unlink' THEN NULL ELSE t.primary_ticket_id END,
      next_review_at=CASE WHEN op='waiting' THEN (p_input->>'nextReviewAt')::timestamptz
        WHEN op IN ('link','unlink','note') OR next_state='waiting' OR (t.escalated AND NOT resolved) THEN t.next_review_at END,
      escalated=t.escalated AND NOT resolved,resolved_at=CASE WHEN resolved THEN now_at END,
      resolution_code=CASE WHEN resolved THEN p_input->>'resolution' END WHERE id=t.id;
    INSERT INTO ops.ticket_events(ticket_id,ticket_version,actor,actor_grant_id,actor_scope_digest,
      request_key,payload_digest,event_type,previous_status,resulting_status,reason_code,occurred_at)
      VALUES(t.id,t.version+1,'founder',p_grant,scope,receipt,payload,op,t.status,next_state,
        coalesce(p_input->>'responsible',p_input->>'resolution'),now_at);
    IF resolved OR op='reopen' THEN
      UPDATE ops.ticket_contacts SET erase_after=CASE WHEN resolved THEN now_at+interval '30 days' END WHERE ticket_id=t.id;
      UPDATE ops.ticket_messages SET erase_after=CASE WHEN resolved THEN now_at+interval '30 days' END WHERE ticket_id=t.id;
    END IF;
    answer:='{"ok":true}'::jsonb;
  ELSE RETURN '{"error":422}'::jsonb;
  END IF;
  INSERT INTO ops.audit_events(environment,actor,actor_grant_id,ticket_id,request_id,event_type,reason_code,outcome_code,occurred_at)
    VALUES(p_env,'founder',p_grant,p_id,p_request,'ticket_'||p_op,op,CASE WHEN p_op='update' THEN 'applied' ELSE 'allowed' END,now_at);
  PERFORM ops.require_admin_session(p_grant,p_version,p_session,p_generation,p_token,p_env,p_request);
  RETURN answer;
END $$;
REVOKE ALL ON FUNCTION ops.founder_support(uuid,bigint,uuid,bigint,bytea,text,uuid,text,uuid,jsonb) FROM PUBLIC;

-- The private process can end workspace access without receiving owner credentials.
CREATE FUNCTION ops.shutdown_workspace(p_env text)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE g uuid; n integer;
BEGIN
  SELECT id INTO g FROM ops.admin_grants WHERE environment=p_env AND revoked_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN 0; END IF;
  DELETE FROM ops.auth_attempts WHERE grant_id=g;
  UPDATE ops.admin_sessions SET revoked_at=clock_timestamp() WHERE grant_id=g AND revoked_at IS NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  UPDATE ops.actions SET receipt_state='cancelled',preview_ciphertext=NULL,completed_at=clock_timestamp() WHERE actor_grant_id=g AND receipt_state='previewed';
  INSERT INTO ops.audit_events(environment,actor,actor_grant_id,request_id,event_type,outcome_code)
    VALUES(p_env,'system',g,gen_random_uuid(),'workspace_disabled','applied');
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION ops.shutdown_workspace(text) FROM PUBLIC;
