-- Backfill references after live dual writes are installed. The operator
-- runs each slice in a separate committed READ COMMITTED transaction:
--
--   BEGIN;
--   SET LOCAL statement_timeout = '5s';
--   SET LOCAL lock_timeout = '500ms';
--   SELECT * FROM ops.backfill_support_conversation_messages(NULL, 50);
--   COMMIT;
--
-- Pass scan_through to continue this sweep. Retry a busy slice at the same
-- cursor. An end result finishes the sweep, then later sweeps start at NULL.
-- The UUID cursor is a seek hint, never a completeness claim: lower UUIDs
-- can appear later, locked source rows can be skipped, and more contacts
-- can be associated as the ticket backfill runs. Durable refs are the only
-- checkpoint. Nothing in this migration changes legacy ticket readers.
CREATE FUNCTION ops.backfill_support_conversation_messages(
  p_after uuid DEFAULT NULL,p_limit integer DEFAULT 50
) RETURNS TABLE(outcome text,scanned integer,referenced integer,scan_through uuid)
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  message_ids uuid[];
  visited integer;
  inserted integer;
BEGIN
  IF current_user IS DISTINCT FROM (
    SELECT pg_get_userbyid(nspowner) FROM pg_namespace WHERE nspname='ops'
  ) THEN
    RAISE EXCEPTION 'Support message reference backfill requires schema owner' USING ERRCODE='42501';
  END IF;
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Support message slice must be between 1 and 100' USING ERRCODE='22023';
  END IF;
  IF current_setting('transaction_isolation')<>'read committed' THEN
    RAISE EXCEPTION 'Support message backfill requires read committed' USING ERRCODE='0A000';
  END IF;
  -- One historical slice at a time. This lock is separate from the 0092
  -- identity/conversation locks and is never acquired by live support.
  IF NOT pg_try_advisory_xact_lock(74123,1) THEN
    RETURN QUERY VALUES ('busy'::text,0,0,p_after);
    RETURN;
  END IF;

  IF p_after IS NULL THEN
    message_ids:=ARRAY(SELECT m.id FROM ops.ticket_messages m ORDER BY m.id LIMIT p_limit);
  ELSE
    message_ids:=ARRAY(SELECT m.id FROM ops.ticket_messages m WHERE m.id>p_after ORDER BY m.id LIMIT p_limit);
  END IF;
  visited:=cardinality(message_ids);
  IF visited=0 THEN
    RETURN QUERY VALUES ('end'::text,0,0,NULL::uuid);
    RETURN;
  END IF;

  -- A retained contact and its exact association are required. Key-share
  -- locks exclude concurrent deletion while allowing non-key body redaction.
  -- Old ticket acknowledgements and replies keep their own sequences.
  WITH eligible AS MATERIALIZED (
    SELECT m.id,m.ticket_id,m.audience
    FROM ops.ticket_messages m
    JOIN ops.support_conversation_tickets a ON a.ticket_id=m.ticket_id
    JOIN ops.ticket_contacts c ON c.ticket_id=a.ticket_id
    WHERE m.id=ANY(message_ids) AND c.auth_user_id IS NOT NULL
      AND (NOT EXISTS (SELECT FROM ops.support_conversation_message_refs r
        WHERE r.message_id=m.id AND r.lane='founder')
      OR (m.audience='requester' AND NOT EXISTS (SELECT FROM ops.support_conversation_message_refs r
        WHERE r.message_id=m.id AND r.lane='requester')))
    ORDER BY m.id
    FOR KEY SHARE OF c,a,m SKIP LOCKED
  )
  INSERT INTO ops.support_conversation_message_refs(ticket_id,message_id,lane)
  SELECT e.ticket_id,e.id,viewer.lane
  FROM eligible e CROSS JOIN (VALUES ('founder'),('requester')) viewer(lane)
  WHERE viewer.lane='founder' OR e.audience='requester'
  ON CONFLICT (message_id,lane) DO NOTHING;

  GET DIAGNOSTICS inserted=ROW_COUNT;
  RETURN QUERY VALUES (
    CASE WHEN inserted>0 THEN 'referenced'::text ELSE 'idle'::text END,
    visited,inserted,message_ids[visited]
  );
END;
$$;

REVOKE ALL ON FUNCTION ops.backfill_support_conversation_messages(uuid,integer) FROM PUBLIC,music_runtime;
