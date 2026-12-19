-- Bounded test requester preview. Preserve dispatcher signature and grants.
-- Legacy support operations and acknowledgements remain authoritative.
CREATE INDEX support_requester_messages_preview_window
  ON ops.ticket_messages(ticket_id,received_at DESC,id DESC)
  WHERE audience='requester';


CREATE OR REPLACE FUNCTION ops.requester_support(p_env text,p_user text,p_session text,p_op text,p_request uuid,p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  gate jsonb;
  result jsonb;
BEGIN
  IF p_op='conversation' THEN
    IF p_env IS DISTINCT FROM 'test' OR session_user IS DISTINCT FROM 'ops_support_login' OR p_user IS NULL THEN
      RETURN '{"error":"missing"}';
    END IF;
    IF p_request IS NULL OR p_data IS DISTINCT FROM '{}'::jsonb THEN
      RETURN '{"error":"invalid"}';
    END IF;
    IF p_session IS NULL OR p_session !~ '^[a-f0-9]{64}$' THEN
      RETURN '{"error":"signed_out"}';
    END IF;

    gate:=ops.requester_thread(p_env,p_user,p_session,'context',p_request,'{}');
    IF gate IS DISTINCT FROM '{"ok":true}'::jsonb THEN RETURN gate; END IF;

    WITH retained AS MATERIALIZED (
      -- Check the exact auth identity on every ticket and hold selected
      -- contacts against erasure through the response audit.
      SELECT c.ticket_id,a.conversation_id
      FROM ops.ticket_contacts c
      LEFT JOIN ops.support_conversation_tickets a ON a.ticket_id=c.ticket_id
      WHERE c.auth_user_id=p_user
      LIMIT 21
      FOR KEY SHARE OF c
    ), limits AS MATERIALIZED (
      SELECT count(*)>20 AS overflow,count(DISTINCT conversation_id)>1 AS mismatch,
        count(*) FILTER (WHERE conversation_id IS NULL)>0 AS pending_association
      FROM retained
    ), ticket_scope AS MATERIALIZED (
      SELECT t.id,t.reference
      FROM retained r
      JOIN ops.tickets t ON t.id=r.ticket_id
      CROSS JOIN limits l
      WHERE r.conversation_id IS NOT NULL AND NOT (l.overflow OR l.mismatch)
    ), ticket_cards AS MATERIALIZED (
      -- The legacy projection uses requester sequences and real status
      -- transitions. Raw ticket updated_at and version change for a note.
      SELECT t.id,ops.requester_ticket(t.id,NULL) AS card
      FROM ticket_scope t
    ), newest_public AS MATERIALIZED (
      -- Limit requester source before joining refs, including the lookahead.
      -- The global top 26 can only come from each ticket's top 26.
      SELECT t.reference,m.id,m.ticket_id,m.sender,m.requester_sequence,m.received_at,m.body_ciphertext
      FROM ticket_scope t
      CROSS JOIN LATERAL (
        SELECT m.id,m.ticket_id,m.sender,m.requester_sequence,m.received_at,m.body_ciphertext
        FROM ops.ticket_messages m
        WHERE m.ticket_id=t.id AND m.audience='requester'
        ORDER BY m.received_at DESC,m.id DESC
        LIMIT 26
      ) m
      ORDER BY m.received_at DESC,m.id DESC
      LIMIT 26
    ), referenced AS MATERIALIZED (
      SELECT m.*,r.message_id IS NOT NULL AS has_reference
      FROM newest_public m
      LEFT JOIN ops.support_conversation_message_refs r
        ON (r.ticket_id,r.message_id,r.lane)=(m.ticket_id,m.id,'requester')
    ), preview AS (
      SELECT * FROM referenced ORDER BY received_at DESC,id DESC LIMIT 25
    )
    SELECT CASE WHEN l.overflow OR l.mismatch THEN '{"error":"conflict"}'::jsonb
      ELSE jsonb_build_object(
        'items',coalesce((
          SELECT jsonb_agg(jsonb_build_object(
            'id',m.id,'ticketReference',m.reference,'sender',m.sender,
            'sequence',m.requester_sequence,'at',m.received_at,
            'body',encode(m.body_ciphertext,'hex')
          ) ORDER BY m.received_at,m.id)
          FROM preview m WHERE m.has_reference
        ),'[]'::jsonb),
        'tickets',coalesce((
          SELECT jsonb_agg(t.card ORDER BY (t.card->>'updatedAt')::timestamptz DESC,t.id)
          FROM ticket_cards t
        ),'[]'::jsonb),
        'next',NULL,
        'unread',coalesce((SELECT bool_or((t.card->>'unread')::boolean) FROM ticket_cards t),false),
        'more',(SELECT count(*)>25 FROM newest_public),
        -- Complete covers the bounded window and its public lookahead.
        'coverage',CASE WHEN l.pending_association OR EXISTS (SELECT FROM referenced WHERE NOT has_reference)
          THEN 'partial' ELSE 'complete' END
      )
    END INTO result FROM limits l;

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
REVOKE ALL ON FUNCTION ops.requester_support(text,text,text,text,uuid,jsonb) FROM PUBLIC,music_runtime;
