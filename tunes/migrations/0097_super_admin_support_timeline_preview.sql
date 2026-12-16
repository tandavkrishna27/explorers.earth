-- Founder-only bounded preview. Legacy ticket routes and requester reads
-- remain authoritative for browsing, replies, acknowledgements and status.
CREATE INDEX support_ticket_messages_timeline_window
  ON ops.ticket_messages(ticket_id,received_at DESC,id DESC);

CREATE FUNCTION ops.support_conversation_preview(
  p_grant uuid,p_version bigint,p_session uuid,p_generation bigint,p_token_digest bytea,
  p_environment text,p_request uuid,p_ticket uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  result jsonb;
BEGIN
  IF p_environment IS DISTINCT FROM 'test' THEN
    RAISE EXCEPTION 'Support conversation preview unavailable' USING ERRCODE='28000';
  END IF;
  PERFORM 1 FROM ops.require_admin_session(
    p_grant,p_version,p_session,p_generation,p_token_digest,p_environment,p_request);

  WITH anchor AS MATERIALIZED (
    SELECT c.auth_user_id,a.conversation_id
    FROM ops.tickets t
    JOIN ops.ticket_contacts c ON c.ticket_id=t.id
    JOIN ops.support_conversation_tickets a ON a.ticket_id=c.ticket_id
    WHERE t.id=p_ticket AND c.auth_user_id IS NOT NULL
  ), retained AS MATERIALIZED (
    -- Take one extra contact to detect overflow. At or below the cap this
    -- includes the anchor and every retained contact for its verified user.
    SELECT c.ticket_id,a.conversation_id
    FROM anchor h
    JOIN ops.ticket_contacts c ON c.auth_user_id=h.auth_user_id
    LEFT JOIN ops.support_conversation_tickets a ON a.ticket_id=c.ticket_id
    LIMIT 21
  ), ticket_scope AS MATERIALIZED (
    SELECT t.id,t.reference,t.subject_ciphertext,t.status,t.updated_at
    FROM retained r
    JOIN anchor h ON h.conversation_id=r.conversation_id
    JOIN ops.tickets t ON t.id=r.ticket_id
    WHERE (SELECT count(*) FROM retained)<=20
  ), newest_source AS MATERIALIZED (
    -- Every member of the global top 26 must also be in its own ticket's
    -- top 26. Limit before merging to keep the ticket-history scan bounded.
    SELECT m.id,m.ticket_id,m.body_ciphertext,m.sender,m.audience,m.received_at
    FROM ticket_scope t
    CROSS JOIN LATERAL (
      SELECT m.id,m.ticket_id,m.body_ciphertext,m.sender,m.audience,m.received_at
      FROM ops.ticket_messages m
      WHERE m.ticket_id=t.id
      ORDER BY m.received_at DESC,m.id DESC
      LIMIT 26
    ) m
    ORDER BY m.received_at DESC,m.id DESC
    LIMIT 26
  ), newest_with_references AS MATERIALIZED (
    SELECT m.*,r.message_id IS NOT NULL AS has_reference
    FROM newest_source m
    LEFT JOIN ops.support_conversation_message_refs r
      ON (r.ticket_id,r.message_id,r.lane)=(m.ticket_id,m.id,'founder')
  ), preview_window AS (
    SELECT * FROM newest_with_references
    ORDER BY received_at DESC,id DESC
    LIMIT 25
  ), bounds AS (
    SELECT (SELECT count(*) FROM retained)>20 AS exceeded_ticket_limit,
      EXISTS (SELECT FROM retained r CROSS JOIN anchor h
        WHERE r.conversation_id IS DISTINCT FROM h.conversation_id) AS pending_ticket_associations,
      (SELECT count(*) FROM newest_source)>25 AS more_messages,
      EXISTS (SELECT FROM newest_with_references WHERE NOT has_reference) AS missing_references
  )
  SELECT CASE
    WHEN NOT EXISTS (SELECT FROM anchor) THEN '{"error":404}'::jsonb
    WHEN b.exceeded_ticket_limit THEN '{"error":409}'::jsonb
    ELSE jsonb_build_object(
      'tickets',coalesce((
        SELECT jsonb_agg(jsonb_build_object(
          'id',t.id,'reference',t.reference,'subject',encode(t.subject_ciphertext,'hex'),
          'status',t.status,'updatedAt',t.updated_at
        ) ORDER BY t.updated_at DESC,t.id)
        FROM ticket_scope t
      ),'[]'::jsonb),
      'messages',coalesce((
        SELECT jsonb_agg(jsonb_build_object(
          'ticketId',m.ticket_id,'id',m.id,'body',encode(m.body_ciphertext,'hex'),
          'kind',CASE WHEN m.sender='requester' THEN 'requester' WHEN m.sender='system' THEN 'system'
            WHEN m.audience='internal' THEN 'note' ELSE 'reply' END,
          'at',m.received_at
        ) ORDER BY m.received_at,m.id)
        FROM preview_window m WHERE m.has_reference
      ),'[]'::jsonb),
      'moreTickets',b.pending_ticket_associations,'moreMessages',b.more_messages,
      'coverage',CASE WHEN b.pending_ticket_associations OR b.missing_references THEN 'partial' ELSE 'complete' END
    )
  END INTO result FROM bounds b;

  IF result?'error' THEN RETURN result; END IF;
  INSERT INTO ops.audit_events
    (environment,actor,actor_grant_id,request_id,event_type,ticket_id,target_type,reason_code,outcome_code)
  VALUES (p_environment,'founder',p_grant,p_request,'ticket_conversation_preview',p_ticket,
    'ticket','conversation_preview','allowed');
  IF NOT FOUND THEN RAISE EXCEPTION 'Support conversation preview audit unavailable'; END IF;
  PERFORM 1 FROM ops.require_admin_session(
    p_grant,p_version,p_session,p_generation,p_token_digest,p_environment,p_request);
  RETURN result;
END;
$$;

-- Provision only ops_reader through the reviewed private-role map.
REVOKE ALL ON FUNCTION ops.support_conversation_preview(uuid,bigint,uuid,bigint,bytea,text,uuid,uuid)
  FROM PUBLIC,music_runtime;
