-- Private order for retained requester correspondence. This increment positions
-- existing references through an owner-run backfill and leaves live writes and
-- all readers alone. The position is append order, never an event timestamp,
-- a completeness claim, or a public token.
CREATE TABLE ops.support_requester_positions (
  message_id uuid PRIMARY KEY,
  lane text GENERATED ALWAYS AS ('requester'::text) STORED,
  conversation_id uuid NOT NULL,
  position bigint NOT NULL CHECK (position>0),
  FOREIGN KEY (message_id,lane)
    REFERENCES ops.support_conversation_message_refs(message_id,lane) ON DELETE CASCADE,
  UNIQUE (conversation_id,position)
);

-- CACHE 1 is essential. Session-local sequence blocks could otherwise assign
-- an earlier value after another connection committed a later value for the
-- same conversation. Rollback gaps and gaps from other conversations are
-- intentional. The global value must never appear in a requester payload.
CREATE SEQUENCE ops.support_requester_position_seq AS bigint CACHE 1
  OWNED BY ops.support_requester_positions.position;

REVOKE ALL ON TABLE ops.support_requester_positions FROM PUBLIC,music_runtime;
REVOKE ALL ON SEQUENCE ops.support_requester_position_seq FROM PUBLIC,music_runtime;

-- One schema-owner transaction per call at READ COMMITTED. The anchor is a
-- retained ticket ID (not its display reference), so each call can position
-- at most one conversation and the requester-ref index bounds the slice.
-- Continue from scan_through. Restart a sweep at NULL to revisit lower IDs
-- and skipped rows. An end result is the end of this sweep, not completeness.
CREATE FUNCTION ops.backfill_support_requester_positions(
  p_ticket uuid,p_after uuid DEFAULT NULL,p_limit integer DEFAULT 50
) RETURNS TABLE(outcome text,scanned integer,positioned integer,scan_through uuid)
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  scope_id uuid;
  reference_ids uuid[];
  pending_ids uuid[];
  selected_id uuid;
  visited integer;
  changed integer;
  inserted integer:=0;
BEGIN
  IF current_user IS DISTINCT FROM (
    SELECT pg_get_userbyid(nspowner) FROM pg_namespace WHERE nspname='ops'
  ) THEN
    RAISE EXCEPTION 'Support position backfill requires schema owner' USING ERRCODE='42501';
  END IF;
  IF p_ticket IS NULL OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Support position slice needs a ticket and a limit between 1 and 100' USING ERRCODE='22023';
  END IF;
  IF current_setting('transaction_isolation')<>'read committed' THEN
    RAISE EXCEPTION 'Support position backfill requires read committed' USING ERRCODE='0A000';
  END IF;

  SELECT a.conversation_id INTO scope_id
  FROM ops.support_conversation_tickets a
  JOIN ops.ticket_contacts c ON c.ticket_id=a.ticket_id
  WHERE c.ticket_id=p_ticket AND c.auth_user_id IS NOT NULL
  FOR KEY SHARE OF c,a SKIP LOCKED;
  IF NOT FOUND THEN
    RETURN QUERY VALUES ('unavailable'::text,0,0,p_after);
    RETURN;
  END IF;

  IF p_after IS NULL THEN
    reference_ids:=ARRAY(
      SELECT r.message_id FROM ops.support_conversation_message_refs r
      WHERE r.ticket_id=p_ticket AND r.lane='requester'
      ORDER BY r.message_id LIMIT p_limit
    );
  ELSE
    reference_ids:=ARRAY(
      SELECT r.message_id FROM ops.support_conversation_message_refs r
      WHERE r.ticket_id=p_ticket AND r.lane='requester' AND r.message_id>p_after
      ORDER BY r.message_id LIMIT p_limit
    );
  END IF;
  visited:=cardinality(reference_ids);
  IF visited=0 THEN
    RETURN QUERY VALUES ('end'::text,0,0,NULL::uuid);
    RETURN;
  END IF;

  pending_ids:=ARRAY(
    SELECT r.message_id
    FROM ops.support_conversation_message_refs r
    JOIN ops.ticket_messages m ON m.id=r.message_id AND m.ticket_id=r.ticket_id
    WHERE r.ticket_id=p_ticket AND r.lane='requester' AND m.audience='requester'
      AND r.message_id=ANY(reference_ids)
      AND NOT EXISTS (
        SELECT FROM ops.support_requester_positions p WHERE p.message_id=r.message_id
      )
    ORDER BY m.received_at,m.id
    FOR KEY SHARE OF r,m SKIP LOCKED
  );
  IF cardinality(pending_ids)=0 THEN
    RETURN QUERY VALUES ('idle'::text,visited,0,reference_ids[visited]);
    RETURN;
  END IF;

  -- Ordering lock is always after legacy/contact/reference keys, never before
  -- them. A future live allocator must use this same transaction lock before
  -- nextval, and must finish any potentially blocking legacy key acquisition
  -- first. There is no write path from 0095's multi-conversation importer here.
  IF NOT pg_try_advisory_xact_lock(74124,hashtext(scope_id::text)) THEN
    RETURN QUERY VALUES ('busy'::text,0,0,p_after);
    RETURN;
  END IF;

  FOREACH selected_id IN ARRAY pending_ids LOOP
    -- A prior allocator may have committed since we collected pending IDs.
    -- Check again after taking the lock to avoid consuming positions on replay.
    INSERT INTO ops.support_requester_positions(message_id,conversation_id,position)
    SELECT selected_id,scope_id,nextval('ops.support_requester_position_seq'::regclass)
    WHERE NOT EXISTS (
      SELECT FROM ops.support_requester_positions p WHERE p.message_id=selected_id
    )
    ON CONFLICT (message_id) DO NOTHING;
    GET DIAGNOSTICS changed=ROW_COUNT;
    inserted:=inserted+changed;
  END LOOP;

  RETURN QUERY VALUES (
    CASE WHEN inserted>0 THEN 'positioned'::text ELSE 'idle'::text END,
    visited,inserted,reference_ids[visited]
  );
END;
$$;

REVOKE ALL ON FUNCTION ops.backfill_support_requester_positions(uuid,uuid,integer)
  FROM PUBLIC,music_runtime;
