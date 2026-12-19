-- The review queue counts decisions, including overlapping restrictions and
-- targets that have since disappeared. Only the page of matching holds joins
-- the directory. Content titles and private inspection data stay out of this read.
CREATE FUNCTION ops.admin_hold_page(p_filter jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  owner_id uuid := (p_filter->>'accountId')::uuid;
  wanted_id uuid := (p_filter->>'targetId')::uuid;
  kind text := p_filter->>'type';
  due_only boolean := coalesce(p_filter->>'status','active')='due';
  observed timestamptz := statement_timestamp();
  anchor_id uuid := split_part(p_filter->>'cursor','.',1)::uuid;
  anchor_version text := split_part(p_filter->>'cursor','.',2);
  anchor_due timestamptz;
  result jsonb;
BEGIN
  IF p_filter - ARRAY['status','type','accountId','targetId','cursor'] <> '{}'::jsonb
    OR EXISTS (SELECT FROM jsonb_each(p_filter) WHERE jsonb_typeof(value)<>'string')
    OR p_filter->>'status' NOT IN ('active','due')
    OR kind NOT IN ('profile','list','guide','recommendation')
    OR (anchor_id IS NOT NULL AND (anchor_version !~ '^[1-9][0-9]{0,18}$'
      OR lower(p_filter->>'cursor') <> anchor_id::text||'.'||anchor_version))
    OR (wanted_id IS NOT NULL AND (owner_id IS NULL OR kind IS NULL)) THEN
    RAISE EXCEPTION 'Invalid hold filters' USING ERRCODE='22023';
  END IF;

  -- A decision can be released between requests. Its deadline still anchors
  -- the next page, without including the released decision in the total.
  -- A renewal moves the boundary. Require a restart before showing more rows.
  IF anchor_id IS NOT NULL THEN
    SELECT h.review_due_at INTO anchor_due FROM ops.visibility_holds h
    WHERE h.id=anchor_id AND h.version::text=anchor_version AND (NOT due_only OR h.review_due_at<=observed)
      AND (owner_id IS NULL OR h.owner_account_id=owner_id)
      AND (kind IS NULL OR h.target_type=kind)
      AND (wanted_id IS NULL OR h.target_id=wanted_id);
    IF NOT FOUND THEN RETURN '{"error":"stale_record"}'::jsonb; END IF;
  END IF;

  WITH matching AS NOT MATERIALIZED (
    SELECT h.id,h.target_type,h.target_id,h.owner_account_id,h.version,h.review_due_at,h.imposed_at
    FROM ops.visibility_holds h
    WHERE h.released_at IS NULL AND (NOT due_only OR h.review_due_at<=observed)
      AND (owner_id IS NULL OR h.owner_account_id=owner_id)
      AND (kind IS NULL OR h.target_type=kind)
      AND (wanted_id IS NULL OR h.target_id=wanted_id)
  ), page AS MATERIALIZED (
    SELECT * FROM matching
    WHERE anchor_id IS NULL OR (review_due_at,id)>(anchor_due,anchor_id)
    ORDER BY review_due_at,id LIMIT 26
  ), rows AS (
    SELECT h.review_due_at,h.id,jsonb_build_object(
      'id',h.id,'version',h.version::text,'type',h.target_type,'targetId',h.target_id,
      'imposedAt',h.imposed_at,'reviewDueAt',h.review_due_at,'due',h.review_due_at<=observed,
      'account',CASE WHEN a.id IS NOT NULL THEN jsonb_build_object(
        'id',a.id,'name',coalesce(a.display_name,a.handle,'Unnamed account'),
        'type',a.account_type,'handle',a.handle) END,
      'available',CASE h.target_type WHEN 'profile' THEN a.id IS NOT NULL AND a.id=h.target_id
        WHEN 'recommendation' THEN r.id IS NOT NULL ELSE c.id IS NOT NULL END,
      'category',coalesce(c.category,r.category)) AS item
    FROM (SELECT * FROM page ORDER BY review_due_at,id LIMIT 25) h
    LEFT JOIN public.creator_accounts a ON a.id=h.owner_account_id AND a.status<>'deleted'
    LEFT JOIN public.collections c ON h.target_type IN ('list','guide')
      AND c.id=h.target_id AND c.account_id=a.id AND (c.category='guides')=(h.target_type='guide')
    LEFT JOIN public.recommendations r ON h.target_type='recommendation'
      AND r.id=h.target_id AND r.account_id=a.id
  )
  SELECT jsonb_build_object('asOf',observed,'coverage','complete',
    'total',(SELECT count(*) FROM matching),
    'items',coalesce(jsonb_agg(item ORDER BY review_due_at,id),'[]'::jsonb),
    'next',CASE WHEN (SELECT count(*) FROM page)>25
      THEN (SELECT id::text||'.'||version::text FROM page ORDER BY review_due_at,id OFFSET 24 LIMIT 1) END)
  INTO result FROM rows;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION ops.admin_hold_page(jsonb) FROM PUBLIC;

-- Extend the 0076 reader with one operation. Preserve its grant, session
-- checks, inspection allow-list, size limits and transactional read audit.
CREATE OR REPLACE FUNCTION ops.read_admin_records(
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
    WHEN 'holds' THEN
      subject := (p_filter->>'accountId')::uuid;
      target := 'content'; reference := subject::text;
      event_name := 'content_read';
      result := ops.admin_hold_page(p_filter);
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
