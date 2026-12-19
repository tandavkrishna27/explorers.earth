-- The requester stream advances only for committed, requester-visible chat changes.
ALTER TABLE ops.support_chat_threads ADD COLUMN delivery_position bigint NOT NULL DEFAULT 0;

CREATE TABLE ops.support_chat_delivery (
  thread_id uuid NOT NULL REFERENCES ops.support_chat_threads(id) ON DELETE CASCADE,
  position bigint NOT NULL CHECK (position>0),
  message_id uuid,
  PRIMARY KEY(thread_id,position)
);

CREATE FUNCTION ops.record_support_chat_delivery(p_thread uuid,p_message uuid) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  boundary bigint;
BEGIN
  -- The thread row serializes publication and is already locked on chat writes.
  UPDATE ops.support_chat_threads SET delivery_position=delivery_position+1
    WHERE id=p_thread RETURNING delivery_position INTO STRICT boundary;
  INSERT INTO ops.support_chat_delivery(thread_id,position,message_id) VALUES(p_thread,boundary,p_message);
  DELETE FROM ops.support_chat_delivery WHERE thread_id=p_thread AND position<=boundary-256;
END;
$$;

CREATE FUNCTION ops.capture_support_chat_delivery() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME='support_chat_threads' THEN
    PERFORM ops.record_support_chat_delivery(NEW.id,NULL);
  ELSIF NEW.kind<>'note' THEN
    PERFORM ops.record_support_chat_delivery(NEW.thread_id,NEW.id);
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER support_chat_message_delivery
  AFTER INSERT OR UPDATE OF version ON ops.support_chat_messages
  FOR EACH ROW EXECUTE FUNCTION ops.capture_support_chat_delivery();

CREATE TRIGGER support_chat_state_delivery
  AFTER UPDATE OF state ON ops.support_chat_threads FOR EACH ROW
  WHEN (OLD.state IS DISTINCT FROM NEW.state)
  EXECUTE FUNCTION ops.capture_support_chat_delivery();

CREATE FUNCTION ops.read_support_chat_delivery(p_user text,p_after bigint) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
  WITH scope AS (
    SELECT t.id,coalesce(t.state,'open') AS state,coalesce(t.delivery_position,0) AS position
    FROM (VALUES (p_user)) u(id) LEFT JOIN ops.support_chat_threads t ON t.user_id=u.id
  ), bounds AS (
    SELECT *,p_after IS NULL OR p_after<0 OR p_after>position OR p_after<position-256 AS snapshot FROM scope
  ), page AS MATERIALIZED (
    SELECT e.position,e.message_id FROM bounds b JOIN ops.support_chat_delivery e ON e.thread_id=b.id
    WHERE NOT b.snapshot AND e.position>p_after ORDER BY e.position LIMIT 25
  ), next_position AS (
    SELECT coalesce(max(page.position),p_after) AS value FROM page
  ), changed AS (
    SELECT DISTINCT message_id FROM page WHERE message_id IS NOT NULL
  )
  SELECT CASE WHEN b.snapshot THEN
    ops.read_support_chat(p_user,false) || jsonb_build_object(
      'position',b.position::text,'snapshot',true,'pending',false)
  ELSE jsonb_build_object(
    'state',b.state,
    'messages',coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id',m.id,'kind',m.kind,'at',m.received_at,
        'body',encode(coalesce(r.body_ciphertext,m.body_ciphertext),'hex'),
        'edited',r.id IS NOT NULL,'version',m.version,'envelopeId',coalesce(r.id,m.id)
      ) ORDER BY m.received_at,m.id)
      FROM changed c JOIN ops.support_chat_messages m ON m.id=c.message_id AND m.thread_id=b.id
      LEFT JOIN ops.support_chat_revisions r ON r.message_id=m.id AND r.version=m.version
      WHERE m.kind<>'note' AND m.received_at>statement_timestamp()-interval '90 days'
    ),'[]'::jsonb),
    'more',EXISTS(SELECT 1 FROM ops.support_chat_messages m WHERE m.thread_id=b.id AND m.kind<>'note'
      AND m.received_at>statement_timestamp()-interval '90 days' OFFSET 25),
    'position',n.value::text,'snapshot',false,'pending',n.value<b.position)
  END || jsonb_build_object('retainedAfter',statement_timestamp()-interval '90 days')
  FROM bounds b CROSS JOIN next_position n;
$$;

CREATE OR REPLACE FUNCTION ops.requester_chat(p_env text,p_user text,p_session text,p_op text,p_request uuid,p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  gate jsonb;
  answer jsonb;
  after_position bigint;
BEGIN
  IF p_env IS DISTINCT FROM 'test' OR session_user IS DISTINCT FROM 'ops_support_login' OR p_user IS NULL THEN
    RETURN '{"error":"missing"}';
  END IF;
  IF p_request IS NULL OR p_op IS NULL OR p_op NOT IN ('read','message','sync') OR
    jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR octet_length(p_data::text)>33000 THEN
    RETURN '{"error":"invalid"}';
  END IF;
  gate:=ops.requester_thread(p_env,p_user,p_session,'context',p_request,'{}');
  IF gate IS DISTINCT FROM '{"ok":true}'::jsonb THEN RETURN gate; END IF;
  IF p_op='sync' THEN
    IF p_data ? 'after' THEN
      IF p_data->>'after' IS NULL OR p_data->>'after' !~ '^(0|[1-9][0-9]{0,18})$' THEN
        RETURN '{"error":"invalid"}';
      END IF;
      IF (p_data->>'after')::numeric>9223372036854775807 THEN RETURN '{"error":"invalid"}'; END IF;
      after_position:=(p_data->>'after')::bigint;
    END IF;
    answer:=ops.read_support_chat_delivery(p_user,after_position);
    IF after_position IS DISTINCT FROM (answer->>'position')::bigint OR (answer->>'snapshot')::boolean THEN
      INSERT INTO ops.audit_events(environment,actor,request_id,event_type,user_scope_ref,outcome_code)
        VALUES(p_env,'requester',p_request,'support_chat_read',sha256(convert_to('user:'||p_user,'UTF8')),'allowed');
    END IF;
  ELSIF p_op='read' THEN
    answer:=ops.read_support_chat(p_user,false);
    INSERT INTO ops.audit_events(environment,actor,request_id,event_type,user_scope_ref,outcome_code)
      VALUES(p_env,'requester',p_request,'support_chat_read',sha256(convert_to('user:'||p_user,'UTF8')),'allowed');
  ELSE
    answer:=ops.write_support_chat(p_user,NULL,p_request,p_op,p_data);
  END IF;
  gate:=ops.requester_thread(p_env,p_user,p_session,'context',p_request,'{}');
  IF gate IS DISTINCT FROM '{"ok":true}'::jsonb THEN
    RAISE EXCEPTION 'Requester session expired' USING ERRCODE='28000';
  END IF;
  RETURN answer;
END;
$$;

REVOKE ALL ON TABLE ops.support_chat_delivery FROM PUBLIC,music_runtime;
REVOKE ALL ON FUNCTION ops.record_support_chat_delivery(uuid,uuid),ops.capture_support_chat_delivery(),
  ops.read_support_chat_delivery(text,bigint) FROM PUBLIC,music_runtime;
