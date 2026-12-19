-- Expand-only dual writes. Leave requester and founder ticket readers intact.
-- To qualify historical backfill, write authenticated fixtures through the
-- previous schema with the real support login before applying this migration.
-- Do not switch off the live write or simulate its authority in production.
CREATE TABLE ops.support_conversation_message_refs (
  ticket_id uuid NOT NULL REFERENCES ops.support_conversation_tickets(ticket_id) ON DELETE CASCADE,
  message_id uuid NOT NULL REFERENCES ops.ticket_messages(id) ON DELETE CASCADE,
  lane text NOT NULL CHECK (lane IN ('founder','requester')),
  PRIMARY KEY (message_id,lane)
);

CREATE INDEX support_conversation_message_refs_by_ticket
  ON ops.support_conversation_message_refs(ticket_id,lane,message_id);

REVOKE ALL ON ops.support_conversation_message_refs FROM PUBLIC,music_runtime;

CREATE FUNCTION ops.guard_support_conversation_message_ref() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP='UPDATE' THEN
    RAISE EXCEPTION 'Cannot change a support conversation message reference' USING ERRCODE='23514';
  END IF;
  PERFORM 1 FROM ops.ticket_messages m
  WHERE m.id=NEW.message_id AND m.ticket_id=NEW.ticket_id
    AND (NEW.lane='founder' OR m.audience='requester')
  FOR KEY SHARE OF m;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Support conversation message reference conflicts with its source' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER guard_support_conversation_message_ref
  BEFORE INSERT OR UPDATE ON ops.support_conversation_message_refs
  FOR EACH ROW EXECUTE FUNCTION ops.guard_support_conversation_message_ref();

CREATE FUNCTION ops.attach_live_support_conversation(p_ticket uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  owner_id text;
  conversation uuid;
BEGIN
  SELECT c.auth_user_id INTO owner_id FROM ops.ticket_contacts c
  WHERE c.ticket_id=p_ticket FOR KEY SHARE OF c;
  IF owner_id IS NULL THEN RETURN NULL; END IF;

  SELECT a.conversation_id INTO conversation FROM ops.support_conversation_tickets a
  WHERE a.ticket_id=p_ticket;
  IF FOUND THEN RETURN conversation; END IF;

  IF current_setting('transaction_isolation')<>'read committed' THEN
    RAISE EXCEPTION 'Support conversation attachment requires read committed' USING ERRCODE='0A000';
  END IF;
  -- Use the backfill's order: retained contact, authenticated identity, then
  -- conversation. The association guard acquires the conversation lock.
  PERFORM pg_advisory_xact_lock(74121,hashtext(owner_id));
  SELECT a.conversation_id INTO conversation
  FROM ops.ticket_contacts c JOIN ops.support_conversation_tickets a USING (ticket_id)
  WHERE c.auth_user_id=owner_id
  ORDER BY c.ticket_id
  LIMIT 1;

  INSERT INTO ops.support_conversation_tickets(ticket_id,conversation_id)
  VALUES (p_ticket,coalesce(conversation,gen_random_uuid()))
  ON CONFLICT (ticket_id) DO NOTHING;
  SELECT a.conversation_id INTO STRICT conversation FROM ops.support_conversation_tickets a
  WHERE a.ticket_id=p_ticket;
  RETURN conversation;
END;
$$;

CREATE FUNCTION ops.associate_new_support_contact() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  -- The request routine validates this login's requester session before it
  -- writes the immutable auth_user_id. Server or fixture contacts use backfill.
  IF session_user='ops_support_login' THEN
    PERFORM ops.attach_live_support_conversation(NEW.ticket_id);
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER associate_new_support_contact
  AFTER INSERT ON ops.ticket_contacts
  FOR EACH ROW WHEN (NEW.auth_user_id IS NOT NULL)
  EXECUTE FUNCTION ops.associate_new_support_contact();

CREATE FUNCTION ops.reference_new_support_message() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT (
    (session_user='ops_support_login' AND NEW.sender='requester')
    OR (session_user='ops_command_login' AND NEW.sender='founder')
  ) THEN RETURN NULL; END IF;

  -- An old verified ticket can attach on its next reply while historical
  -- backfill is still running. Do not copy any earlier messages here.
  IF ops.attach_live_support_conversation(NEW.ticket_id) IS NULL THEN RETURN NULL; END IF;

  INSERT INTO ops.support_conversation_message_refs(ticket_id,message_id,lane)
  SELECT NEW.ticket_id,NEW.id,viewer.lane
  FROM (VALUES ('founder'),('requester')) viewer(lane)
  WHERE viewer.lane='founder' OR NEW.audience='requester'
  ON CONFLICT (message_id,lane) DO NOTHING;
  RETURN NULL;
END;
$$;

CREATE TRIGGER reference_new_support_message
  AFTER INSERT ON ops.ticket_messages
  FOR EACH ROW EXECUTE FUNCTION ops.reference_new_support_message();

REVOKE ALL ON FUNCTION ops.guard_support_conversation_message_ref(),ops.attach_live_support_conversation(uuid),
  ops.associate_new_support_contact(),ops.reference_new_support_message() FROM PUBLIC,music_runtime;

-- Keep references private and unsequenced until historical references and
-- separate per-audience cursor ordering are qualified. A later reader must
-- join the live retained association and source message, including redaction.
-- Contact erasure cascades through the association and deletes the references.
