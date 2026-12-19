-- Expand retained support conversation associations. Do not run the backfill
-- in the migration transaction or enable a new reader in this increment.
--
-- Authenticated intake established the ticket contact from a verified user
-- session. ops.guard_correspondence keeps that contact's auth_user_id
-- immutable. Use it directly. Ticket targets, linked investigations, account
-- membership, guest cookies and encrypted reply addresses confer no ownership.
--
-- The random conversation ID exists only on retained contact associations.
-- There is no retained user identifier, hash, encrypted content or empty
-- conversation record to clean up after the last contact is erased.

CREATE TABLE ops.support_conversation_tickets (
  ticket_id uuid PRIMARY KEY
    REFERENCES ops.ticket_contacts(ticket_id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL
);

CREATE INDEX support_conversation_tickets_by_conversation
  ON ops.support_conversation_tickets(conversation_id, ticket_id);

CREATE VIEW ops.support_conversations WITH (security_barrier = true) AS
  SELECT association.conversation_id AS id, count(*) AS ticket_count
  FROM ops.support_conversation_tickets association
  JOIN ops.ticket_contacts contact ON contact.ticket_id = association.ticket_id
  WHERE contact.auth_user_id IS NOT NULL
  GROUP BY association.conversation_id;

REVOKE ALL ON TABLE ops.support_conversation_tickets, ops.support_conversations FROM PUBLIC;

CREATE FUNCTION ops.guard_support_conversation_ticket()
RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  owner_id text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'Cannot reassign a support conversation ticket' USING ERRCODE = '23514';
  END IF;
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Support conversation attachment requires read committed' USING ERRCODE = '0A000';
  END IF;

  SELECT contact.auth_user_id INTO owner_id
  FROM ops.ticket_contacts contact
  WHERE contact.ticket_id = NEW.ticket_id
  FOR KEY SHARE OF contact;
  IF owner_id IS NULL THEN
    RAISE EXCEPTION 'Support conversation requires a retained authenticated contact' USING ERRCODE = '23514';
  END IF;

  -- Lock identity first, then the proposed conversation. A hash collision
  -- only serializes unrelated work. These checks always compare actual IDs.
  PERFORM pg_advisory_xact_lock(74121, hashtext(owner_id));
  PERFORM pg_advisory_xact_lock(74122, hashtext(NEW.conversation_id::text));

  IF EXISTS (
    SELECT FROM ops.ticket_contacts contact
    JOIN ops.support_conversation_tickets association USING (ticket_id)
    WHERE contact.auth_user_id = owner_id
      AND association.conversation_id <> NEW.conversation_id
  ) OR EXISTS (
    SELECT FROM ops.support_conversation_tickets association
    JOIN ops.ticket_contacts contact USING (ticket_id)
    WHERE association.conversation_id = NEW.conversation_id
      AND contact.auth_user_id IS DISTINCT FROM owner_id
  ) THEN
    RAISE EXCEPTION 'Support conversation association conflicts' USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION ops.guard_support_conversation_ticket() FROM PUBLIC;

CREATE TRIGGER guard_support_conversation_ticket
  BEFORE INSERT OR UPDATE ON ops.support_conversation_tickets
  FOR EACH ROW EXECUTE FUNCTION ops.guard_support_conversation_ticket();

-- Run this as the ops schema owner at READ COMMITTED in individual committed
-- transactions after schema deployment. Use a bounded statement/lock timeout
-- for the worker. Parallel workers may call it, with one authenticated user
-- attempted per transaction and an upper bound on rows inserted. These
-- calls never lock a legacy ticket or message and never acquire table-level
-- write locks that block normal support traffic.
--
-- Example operator loop:
--   BEGIN;
--   SET LOCAL statement_timeout = '5s';
--   SET LOCAL lock_timeout = '500ms';
--   SELECT * FROM ops.backfill_support_conversation_tickets(NULL, 50);
--   COMMIT;
-- Pass scan_through as the next p_after, keeping one transaction per call.
-- An 'end' result ends this scan, and the next periodic scan starts at NULL.
-- Each call visits at most 250 contact IDs after p_after. Busy or temporarily
-- locked rows can be revisited on the next full scan. Timeouts roll back the
-- batch. The scan cursor is only an operational seek hint and never proves
-- that all lower UUIDs have committed. Retained mappings are the durable
-- checkpoint. Restarting a scan from NULL is safe while legacy writes continue.
CREATE FUNCTION ops.backfill_support_conversation_tickets(p_after uuid DEFAULT NULL, p_limit integer DEFAULT 50)
RETURNS TABLE (outcome text, attached integer, scan_through uuid)
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  owner_id text;
  current_conversation uuid;
  selected_ticket uuid;
  ticket_ids uuid[];
  inserted integer;
BEGIN
  IF current_user IS DISTINCT FROM (
    SELECT pg_get_userbyid(nspowner) FROM pg_namespace WHERE nspname = 'ops'
  ) THEN
    RAISE EXCEPTION 'Support conversation backfill requires schema owner' USING ERRCODE = '42501';
  END IF;
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Support conversation batch must be between 1 and 100' USING ERRCODE = '22023';
  END IF;
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Support conversation backfill requires read committed' USING ERRCODE = '0A000';
  END IF;

  IF p_after IS NULL THEN
    ticket_ids := ARRAY(SELECT contact.ticket_id FROM ops.ticket_contacts contact ORDER BY contact.ticket_id LIMIT 250);
  ELSE
    ticket_ids := ARRAY(
      SELECT contact.ticket_id FROM ops.ticket_contacts contact
      WHERE contact.ticket_id > p_after ORDER BY contact.ticket_id LIMIT 250
    );
  END IF;
  IF cardinality(ticket_ids) = 0 THEN
    RETURN QUERY VALUES ('end'::text, 0, NULL::uuid);
    RETURN;
  END IF;

  SELECT contact.auth_user_id, contact.ticket_id INTO owner_id, selected_ticket
  FROM ops.ticket_contacts contact
  WHERE contact.ticket_id = ANY(ticket_ids) AND contact.auth_user_id IS NOT NULL
    AND NOT EXISTS (
      SELECT FROM ops.support_conversation_tickets association WHERE association.ticket_id = contact.ticket_id
    )
  ORDER BY contact.ticket_id
  LIMIT 1 FOR KEY SHARE OF contact SKIP LOCKED;

  IF NOT FOUND THEN
    RETURN QUERY VALUES ('idle'::text, 0, ticket_ids[cardinality(ticket_ids)]);
    RETURN;
  END IF;
  IF NOT pg_try_advisory_xact_lock(74121, hashtext(owner_id)) THEN
    RETURN QUERY VALUES ('busy'::text, 0, selected_ticket);
    RETURN;
  END IF;

  SELECT association.conversation_id INTO current_conversation
  FROM ops.ticket_contacts contact
  JOIN ops.support_conversation_tickets association USING (ticket_id)
  WHERE contact.auth_user_id = owner_id
  ORDER BY contact.ticket_id
  LIMIT 1;

  current_conversation := coalesce(current_conversation, gen_random_uuid());
  WITH pending AS MATERIALIZED (
    SELECT contact.ticket_id
    FROM ops.ticket_contacts contact
    WHERE contact.ticket_id = ANY(ticket_ids) AND contact.auth_user_id = owner_id
      AND NOT EXISTS (
        SELECT FROM ops.support_conversation_tickets association WHERE association.ticket_id = contact.ticket_id
      )
    ORDER BY contact.ticket_id
    LIMIT p_limit FOR KEY SHARE OF contact SKIP LOCKED
  )
  INSERT INTO ops.support_conversation_tickets(ticket_id, conversation_id)
  SELECT pending.ticket_id, current_conversation FROM pending
  ON CONFLICT (ticket_id) DO NOTHING;

  GET DIAGNOSTICS inserted = ROW_COUNT;
  RETURN QUERY VALUES (
    CASE WHEN inserted > 0 THEN 'attached'::text ELSE 'idle'::text END, inserted, selected_ticket
  );
END;
$$;

REVOKE ALL ON FUNCTION ops.backfill_support_conversation_tickets(uuid, integer) FROM PUBLIC;

-- Legacy subject/message redaction, legal holds, ticket identifiers and
-- requester sequences are unchanged. Future timeline reads must reauthorize
-- through the live verified requester session and current contact, and read
-- redaction from the referenced source messages. Do not expose cursors until
-- per-audience timeline references, dual-write and cutover are qualified.
