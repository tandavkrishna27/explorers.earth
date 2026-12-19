-- Test requester backward pagination over private committed positions.
-- Keep the existing dispatcher OID and ACL. The trusted app encrypts next
-- before releasing bytes. No new grant, index or legacy reader is required.
CREATE OR REPLACE FUNCTION ops.requester_support(p_env text,p_user text,p_session text,p_op text,p_request uuid,p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  gate jsonb;
  result jsonb;
  expected_scope uuid;
  before_position bigint;
BEGIN
  IF p_op='conversation' THEN
    IF p_env IS DISTINCT FROM 'test' OR session_user IS DISTINCT FROM 'ops_support_login' OR p_user IS NULL THEN
      RETURN '{"error":"missing"}';
    END IF;
    IF p_request IS NULL OR jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR octet_length(p_data::text)>128 THEN
      RETURN '{"error":"invalid"}';
    END IF;
    IF p_data<>'{}'::jsonb THEN
      IF (p_data-ARRAY['scope','before']::text[])<>'{}'::jsonb
        OR jsonb_typeof(p_data->'scope') IS DISTINCT FROM 'string'
        OR jsonb_typeof(p_data->'before') IS DISTINCT FROM 'string'
        OR p_data->>'scope' !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
        OR p_data->>'before' !~ '^[1-9][0-9]{0,18}$' THEN
        RETURN '{"error":"invalid"}';
      END IF;
      IF (p_data->>'before')::numeric>9223372036854775807 THEN
        RETURN '{"error":"invalid"}';
      END IF;
      expected_scope:=(p_data->>'scope')::uuid;
      before_position:=(p_data->>'before')::bigint;
    END IF;
    IF p_session IS NULL OR p_session !~ '^[a-f0-9]{64}$' THEN
      RETURN '{"error":"signed_out"}';
    END IF;

    gate:=ops.requester_thread(p_env,p_user,p_session,'context',p_request,'{}');
    IF gate IS DISTINCT FROM '{"ok":true}'::jsonb THEN RETURN gate; END IF;

    WITH retained AS MATERIALIZED (
      -- Hold live contacts against erasure through the audit. The cursor
      -- provides a boundary for a verified scope, never authority to read it.
      SELECT c.ticket_id,a.conversation_id
      FROM ops.ticket_contacts c
      LEFT JOIN ops.support_conversation_tickets a ON a.ticket_id=c.ticket_id
      WHERE c.auth_user_id=p_user
      LIMIT 21
      FOR KEY SHARE OF c
    ), limits AS MATERIALIZED (
      SELECT count(*)>20 AS overflow,count(DISTINCT r.conversation_id)>1 AS mismatch,
        count(*) FILTER (WHERE r.conversation_id IS NULL)>0 AS pending_association,
        (SELECT s.conversation_id FROM retained s WHERE s.conversation_id IS NOT NULL LIMIT 1) AS scope_id
      FROM retained r
    ), ticket_scope AS MATERIALIZED (
      SELECT t.id,t.reference,r.conversation_id
      FROM retained r
      JOIN ops.tickets t ON t.id=r.ticket_id
      CROSS JOIN limits l
      WHERE r.conversation_id=l.scope_id AND NOT (l.overflow OR l.mismatch)
        AND (expected_scope IS NULL OR expected_scope=l.scope_id)
    ), ticket_cards AS MATERIALIZED (
      SELECT t.id,ops.requester_ticket(t.id,NULL) AS card
      FROM ticket_scope t
    ), positions AS MATERIALIZED (
      -- Constrain the existing (conversation_id,position) index on every
      -- page. The initial inclusive ceiling covers the full bigint domain.
      -- An erased boundary row still leaves a valid numeric boundary.
      SELECT page.*
      FROM limits l
      CROSS JOIN LATERAL (
        SELECT p.position,t.reference,m.id,m.sender,m.requester_sequence,m.received_at,m.body_ciphertext
        FROM ops.support_requester_positions p
        JOIN ops.support_conversation_message_refs r ON (r.message_id,r.lane)=(p.message_id,p.lane)
        JOIN ticket_scope t ON (t.id,t.conversation_id)=(r.ticket_id,p.conversation_id)
        JOIN ops.ticket_messages m ON (m.id,m.ticket_id)=(r.message_id,r.ticket_id)
        WHERE p.conversation_id=l.scope_id
          AND p.position<=coalesce(before_position-1,9223372036854775807::bigint)
          AND r.lane='requester' AND m.audience='requester'
        ORDER BY p.position DESC LIMIT 26
      ) page
      WHERE NOT (l.overflow OR l.mismatch) AND (expected_scope IS NULL OR expected_scope=l.scope_id)
    ), page_window AS MATERIALIZED (
      SELECT * FROM positions ORDER BY position DESC LIMIT 25
    ), newest_source AS MATERIALIZED (
      -- Coverage remains a separate bounded check over the newest requester
      -- source messages and their lookahead. Positions alone cannot detect
      -- public history waiting for reference or position backfill.
      SELECT t.conversation_id,m.id,m.ticket_id,m.received_at
      FROM ticket_scope t
      CROSS JOIN LATERAL (
        SELECT m.id,m.ticket_id,m.received_at
        FROM ops.ticket_messages m
        WHERE m.ticket_id=t.id AND m.audience='requester'
        ORDER BY m.received_at DESC,m.id DESC LIMIT 26
      ) m
      ORDER BY m.received_at DESC,m.id DESC LIMIT 26
    ), missing_positions AS (
      SELECT EXISTS (
        SELECT FROM newest_source m
        LEFT JOIN ops.support_conversation_message_refs r
          ON (r.ticket_id,r.message_id,r.lane)=(m.ticket_id,m.id,'requester')
        LEFT JOIN ops.support_requester_positions p
          ON (p.message_id,p.lane,p.conversation_id)=(r.message_id,r.lane,m.conversation_id)
        WHERE p.message_id IS NULL
      ) AS incomplete
    ), has_more AS (
      SELECT count(*)>25 AS value FROM positions
    )
    SELECT CASE
      WHEN l.overflow OR l.mismatch THEN '{"error":"conflict"}'::jsonb
      WHEN expected_scope IS NOT NULL AND l.scope_id IS DISTINCT FROM expected_scope THEN '{"error":"missing"}'::jsonb
      ELSE jsonb_build_object(
        'items',coalesce((
          SELECT jsonb_agg(jsonb_build_object(
            'id',m.id,'ticketReference',m.reference,'sender',m.sender,
            'sequence',m.requester_sequence,'at',m.received_at,
            'body',encode(m.body_ciphertext,'hex')
          ) ORDER BY m.position)
          FROM page_window m
        ),'[]'::jsonb),
        'tickets',coalesce((
          SELECT jsonb_agg(t.card ORDER BY (t.card->>'updatedAt')::timestamptz DESC,t.id)
          FROM ticket_cards t
        ),'[]'::jsonb),
        'next',CASE WHEN h.value THEN jsonb_build_object(
          'scope',l.scope_id,'before',(SELECT min(m.position)::text FROM page_window m)
        ) END,
        'unread',coalesce((SELECT bool_or((t.card->>'unread')::boolean) FROM ticket_cards t),false),
        'more',h.value,
        'coverage',CASE WHEN l.pending_association OR u.incomplete THEN 'partial' ELSE 'complete' END
      )
    END INTO result FROM limits l CROSS JOIN missing_positions u CROSS JOIN has_more h;

    IF result?'error' THEN RETURN result; END IF;
    gate:=ops.requester_thread(p_env,p_user,p_session,'context',p_request,'{}');
    IF gate IS DISTINCT FROM '{"ok":true}'::jsonb THEN RETURN gate; END IF;
    INSERT INTO ops.audit_events(environment,actor,request_id,event_type,user_scope_ref,outcome_code)
      VALUES(p_env,'requester',p_request,'requester_conversation_preview',
        sha256(convert_to('user:'||p_user,'UTF8')),'allowed');
    IF NOT FOUND THEN RAISE EXCEPTION 'Support audit unavailable'; END IF;
    RETURN result;
  END IF;

  IF p_op IS DISTINCT FROM 'notices' THEN
    RETURN ops.requester_thread(p_env,p_user,p_session,p_op,p_request,p_data);
  END IF;
  IF p_env IS DISTINCT FROM 'test' OR p_user IS NULL OR p_data IS DISTINCT FROM '{}'::jsonb THEN
    RETURN '{"error":"missing"}';
  END IF;
  gate:=ops.requester_thread(p_env,p_user,p_session,'context',p_request,'{}');
  IF gate IS DISTINCT FROM '{"ok":true}'::jsonb THEN RETURN gate; END IF;
  WITH owned AS MATERIALIZED (
    SELECT m.account_id FROM public.account_memberships m WHERE m.user_id=p_user
      AND EXISTS(SELECT FROM ops.admin_account_state(m.account_id) s WHERE s.manager_state='connected' AND s.active)
    FOR SHARE OF m
  ), notices AS MATERIALIZED (
    SELECT h.id,h.target_type,h.owner_notice_code,h.imposed_at
    FROM owned m JOIN ops.visibility_holds h ON h.owner_account_id=m.account_id
      JOIN ops.actions d ON d.id=h.imposed_by_action_id
      JOIN ops.admin_grants g ON g.id=d.actor_grant_id AND g.environment=p_env
    WHERE h.released_at IS NULL AND h.owner_notice_code='under_review' AND d.moderation_scope IS NOT NULL
    ORDER BY h.imposed_at DESC,h.id LIMIT 26
  )
  SELECT jsonb_build_object('items',coalesce(jsonb_agg(jsonb_build_object(
      'id',id,'type',target_type,'notice',owner_notice_code,'imposedAt',imposed_at)
      ORDER BY imposed_at DESC,id),'[]'::jsonb),'more',(SELECT count(*)>25 FROM notices))
    INTO result FROM (SELECT * FROM notices ORDER BY imposed_at DESC,id LIMIT 25) n;
  gate:=ops.requester_thread(p_env,p_user,p_session,'context',p_request,'{}');
  IF gate IS DISTINCT FROM '{"ok":true}'::jsonb THEN RETURN gate; END IF;
  RETURN result;
END;
$$;
