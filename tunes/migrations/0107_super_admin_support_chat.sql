-- Authenticated HTTPS chat for synthetic support UAT.
CREATE TABLE ops.support_chat_threads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text NOT NULL UNIQUE REFERENCES public.auth_user(id) ON DELETE CASCADE,
  state text NOT NULL DEFAULT 'open' CHECK (state IN ('open','closed')),
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  active_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE ops.support_chat_messages (
  id uuid PRIMARY KEY,
  thread_id uuid NOT NULL REFERENCES ops.support_chat_threads(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('requester','reply','note')),
  body_ciphertext bytea NOT NULL,
  received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  version integer NOT NULL DEFAULT 1 CHECK (version>0)
);

CREATE INDEX support_chat_messages_window ON ops.support_chat_messages(thread_id,received_at DESC,id DESC);
CREATE INDEX support_chat_public_window ON ops.support_chat_messages(thread_id,received_at DESC,id DESC) WHERE kind<>'note';
CREATE INDEX support_chat_messages_expiry ON ops.support_chat_messages(received_at,id);

CREATE TABLE ops.support_chat_revisions (
  id uuid PRIMARY KEY,
  message_id uuid NOT NULL REFERENCES ops.support_chat_messages(id) ON DELETE CASCADE,
  version integer NOT NULL CHECK (version>1),
  body_ciphertext bytea NOT NULL,
  editor_grant_id uuid NOT NULL,
  reason text NOT NULL CHECK (reason IN ('accuracy','clarity','privacy')),
  revised_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(message_id,version)
);

CREATE TABLE ops.support_chat_receipts (
  thread_id uuid NOT NULL REFERENCES ops.support_chat_threads(id) ON DELETE CASCADE,
  actor text NOT NULL,
  operation text NOT NULL,
  request_key uuid NOT NULL,
  digest bytea NOT NULL CHECK (octet_length(digest)=32),
  result jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(thread_id,actor,operation,request_key)
);
CREATE INDEX support_chat_receipts_expiry ON ops.support_chat_receipts(created_at,request_key);

-- A visible legacy ticket reply reopens a closed chat in the same transaction.
CREATE FUNCTION ops.reopen_support_chat_from_ticket() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF session_user NOT IN ('ops_support_login','ops_command_login') THEN RETURN NULL; END IF;
  UPDATE ops.support_chat_threads t
    SET state='open',version=t.version+1,active_at=clock_timestamp()
  FROM ops.ticket_contacts c
  WHERE c.ticket_id=NEW.ticket_id AND c.auth_user_id=t.user_id AND t.state='closed';
  RETURN NULL;
END;
$$;

-- Existing contact/association triggers run first in alphabetical order.
CREATE TRIGGER reopen_support_chat_from_ticket
  AFTER INSERT ON ops.ticket_messages FOR EACH ROW
  WHEN (NEW.audience='requester' AND NEW.sender IN ('requester','founder'))
  EXECUTE FUNCTION ops.reopen_support_chat_from_ticket();

CREATE FUNCTION ops.read_support_chat(p_user text,p_founder boolean) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
  WITH thread AS (
    SELECT id,state,version FROM ops.support_chat_threads WHERE user_id=p_user
  ), message_window AS MATERIALIZED (
    SELECT m.* FROM thread t JOIN ops.support_chat_messages m ON m.thread_id=t.id
    WHERE (p_founder OR m.kind<>'note') AND m.received_at>statement_timestamp()-interval '90 days'
    ORDER BY m.received_at DESC,m.id DESC LIMIT 26
  ), page AS (
    SELECT * FROM message_window ORDER BY received_at DESC,id DESC LIMIT 25
  )
  SELECT jsonb_build_object(
    'state',coalesce((SELECT state FROM thread),'open'),
    'messages',coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id',m.id,'kind',m.kind,'at',m.received_at,
        'body',encode(coalesce(r.body_ciphertext,m.body_ciphertext),'hex'),
        'edited',r.id IS NOT NULL,'version',m.version,'envelopeId',coalesce(r.id,m.id)
      ) ORDER BY m.received_at,m.id)
      FROM page m LEFT JOIN ops.support_chat_revisions r ON r.message_id=m.id AND r.version=m.version
    ),'[]'::jsonb),
    'more',(SELECT count(*) FROM message_window)>25
  ) || CASE WHEN p_founder THEN jsonb_build_object(
    'id',(SELECT id FROM thread),
    'version',coalesce((SELECT version FROM thread),1),
    'anchor',(SELECT a.ticket_id FROM ops.ticket_contacts c JOIN ops.support_conversation_tickets a USING(ticket_id)
      WHERE c.auth_user_id=p_user ORDER BY a.ticket_id LIMIT 1),
    'openIssues',(SELECT least(count(*),21) FROM (
      SELECT 1 FROM ops.ticket_contacts c JOIN ops.tickets t ON t.id=c.ticket_id
      WHERE c.auth_user_id=p_user AND t.status<>'resolved' LIMIT 21
    ) issues)
  ) ELSE '{}'::jsonb END;
$$;

-- Only the checked founder and requester dispatchers may call this helper.
CREATE FUNCTION ops.write_support_chat(p_user text,p_grant uuid,p_request uuid,p_op text,p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  chat ops.support_chat_threads%ROWTYPE;
  message ops.support_chat_messages%ROWTYPE;
  receipt ops.support_chat_receipts%ROWTYPE;
  actor_scope text := coalesce('founder:'||p_grant::text,'requester');
  key uuid := (p_data->>'key')::uuid;
  digest bytea := decode(p_data->>'digest','hex');
  envelope uuid := (p_data->>'envelopeId')::uuid;
  ciphertext bytea := decode(p_data->>'body','hex');
  reason text := p_data->>'reason';
  expected integer := (p_data->>'version')::integer;
  outcome jsonb;
  next_state text;
  event_id uuid;
BEGIN
  IF key IS NULL OR octet_length(digest) IS DISTINCT FROM 32 THEN
    RETURN '{"error":"invalid"}';
  END IF;
  IF p_op IN ('message','note','correct') AND
    (envelope IS NULL OR ciphertext IS NULL OR octet_length(ciphertext) NOT BETWEEN 33 AND 16032) THEN
    RETURN '{"error":"invalid"}';
  END IF;
  INSERT INTO ops.support_chat_threads(user_id) VALUES(p_user) ON CONFLICT(user_id) DO NOTHING;
  SELECT * INTO STRICT chat FROM ops.support_chat_threads WHERE user_id=p_user FOR UPDATE;

  SELECT * INTO receipt FROM ops.support_chat_receipts
  WHERE thread_id=chat.id AND actor=actor_scope AND operation=p_op AND request_key=key;
  IF FOUND THEN
    IF receipt.digest IS DISTINCT FROM digest THEN RETURN '{"error":"conflict"}'; END IF;
    RETURN receipt.result;
  END IF;

  IF p_op='correct' THEN
    SELECT * INTO message FROM ops.support_chat_messages
    WHERE thread_id=chat.id AND id=(p_data->>'messageId')::uuid AND kind='reply'
      AND received_at>statement_timestamp()-interval '90 days';
    IF NOT FOUND THEN RETURN '{"error":"missing"}'; END IF;
    IF message.version IS DISTINCT FROM expected THEN RETURN '{"error":"conflict"}'; END IF;
    IF reason IS NULL OR reason NOT IN ('accuracy','clarity','privacy') THEN RETURN '{"error":"invalid"}'; END IF;
    INSERT INTO ops.support_chat_revisions(id,message_id,version,body_ciphertext,editor_grant_id,reason)
      VALUES(envelope,message.id,expected+1,ciphertext,p_grant,reason);
    UPDATE ops.support_chat_messages SET version=expected+1 WHERE id=message.id;
    event_id:=envelope;
    outcome:=jsonb_build_object('ok',true,'id',message.id,'version',expected+1);
  ELSIF p_op IN ('open','close') THEN
    IF chat.version IS DISTINCT FROM expected THEN RETURN '{"error":"conflict"}'; END IF;
    next_state:=CASE WHEN p_op='open' THEN 'open' ELSE 'closed' END;
    UPDATE ops.support_chat_threads SET state=next_state,version=version+1 WHERE id=chat.id;
    outcome:=jsonb_build_object('ok',true,'id',chat.id,'version',chat.version+1);
  ELSE
    INSERT INTO ops.support_chat_messages(id,thread_id,kind,body_ciphertext)
      VALUES(envelope,chat.id,CASE WHEN p_op='note' THEN 'note' WHEN p_grant IS NULL THEN 'requester' ELSE 'reply' END,ciphertext);
    IF p_op='message' THEN
      UPDATE ops.support_chat_threads SET state='open',version=version+CASE WHEN state='closed' THEN 1 ELSE 0 END,
        active_at=clock_timestamp() WHERE id=chat.id;
    END IF;
    event_id:=envelope;
    outcome:=jsonb_build_object('ok',true,'id',envelope,'version',1);
  END IF;

  INSERT INTO ops.audit_events(environment,actor,actor_grant_id,request_id,event_type,target_type,target_ref,
    user_scope_ref,reason_code,outcome_code)
  VALUES ('test',CASE WHEN p_grant IS NULL THEN 'requester' ELSE 'founder' END,p_grant,p_request,
    'support_chat_'||p_op,'support_chat',coalesce(event_id,chat.id)::text,
    sha256(convert_to('user:'||p_user,'UTF8')),CASE WHEN p_op='correct' THEN reason END,'allowed');
  INSERT INTO ops.support_chat_receipts(thread_id,actor,operation,request_key,digest,result)
    VALUES(chat.id,actor_scope,p_op,key,digest,outcome);
  RETURN outcome;
END;
$$;

CREATE FUNCTION ops.requester_chat(p_env text,p_user text,p_session text,p_op text,p_request uuid,p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  gate jsonb;
  answer jsonb;
BEGIN
  IF p_env IS DISTINCT FROM 'test' OR session_user IS DISTINCT FROM 'ops_support_login' OR p_user IS NULL THEN
    RETURN '{"error":"missing"}';
  END IF;
  IF p_request IS NULL OR p_op IS NULL OR p_op NOT IN ('read','message') OR
    jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR octet_length(p_data::text)>33000 THEN
    RETURN '{"error":"invalid"}';
  END IF;
  gate:=ops.requester_thread(p_env,p_user,p_session,'context',p_request,'{}');
  IF gate IS DISTINCT FROM '{"ok":true}'::jsonb THEN RETURN gate; END IF;
  IF p_op='read' THEN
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

CREATE FUNCTION ops.founder_chat(p_grant uuid,p_version bigint,p_session uuid,p_generation bigint,p_token bytea,
  p_env text,p_request uuid,p_op text,p_scope uuid,p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  owner_id text;
  answer jsonb;
  op text:=p_data->>'operation';
BEGIN
  IF p_env IS DISTINCT FROM 'test' OR session_user IS DISTINCT FROM 'ops_command_login' THEN
    RAISE EXCEPTION 'Support chat unavailable' USING ERRCODE='28000';
  END IF;
  PERFORM 1 FROM ops.require_admin_session(p_grant,p_version,p_session,p_generation,p_token,p_env,p_request);
  IF p_op='list' THEN
    IF p_data->>'state' IS NULL OR p_data->>'state' NOT IN ('open','closed') THEN RETURN '{"error":"invalid"}'; END IF;
    WITH active AS MATERIALIZED (
      SELECT id,user_id,active_at FROM ops.support_chat_threads WHERE state=p_data->>'state'
      ORDER BY active_at DESC,id LIMIT 26
    ), page AS (SELECT * FROM active ORDER BY active_at DESC,id LIMIT 25)
    SELECT jsonb_build_object('chats',coalesce(jsonb_agg(jsonb_build_object(
      'id',p.id,'name',u.name,'activeAt',p.active_at
    ) ORDER BY p.active_at DESC,p.id),'[]'::jsonb),'more',(SELECT count(*) FROM active)>25)
    INTO answer FROM page p JOIN public.auth_user u ON u.id=p.user_id;
  ELSE
    IF p_op IN ('read_ticket','write_ticket') THEN
      SELECT c.auth_user_id INTO owner_id FROM ops.ticket_contacts c
      JOIN ops.support_conversation_tickets a USING(ticket_id) WHERE c.ticket_id=p_scope FOR KEY SHARE OF c;
    ELSIF p_op IN ('read','write') THEN
      SELECT user_id INTO owner_id FROM ops.support_chat_threads WHERE id=p_scope;
    END IF;
    IF owner_id IS NULL THEN RETURN '{"error":"missing"}'; END IF;
    IF p_op IN ('read','read_ticket') THEN
      answer:=ops.read_support_chat(owner_id,true);
    ELSIF op IN ('open','close','message','note','correct') THEN
      answer:=ops.write_support_chat(owner_id,p_grant,p_request,op,p_data);
    ELSE
      RETURN '{"error":"invalid"}';
    END IF;
  END IF;
  IF p_op IN ('list','read','read_ticket') THEN
    INSERT INTO ops.audit_events(environment,actor,actor_grant_id,request_id,event_type,
      target_type,target_ref,outcome_code)
    VALUES (p_env,'founder',p_grant,p_request,'support_chat_'||p_op,'support_chat',p_scope::text,'allowed');
  END IF;
  PERFORM 1 FROM ops.require_admin_session(p_grant,p_version,p_session,p_generation,p_token,p_env,p_request);
  RETURN answer;
END;
$$;

CREATE FUNCTION ops.expire_support_chat(p_limit integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  cutoff timestamptz:=statement_timestamp()-interval '90 days';
  changed integer;
  total integer;
BEGIN
  IF session_user IS DISTINCT FROM 'ops_retention_login' OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Support retention unavailable' USING ERRCODE='28000';
  END IF;
  WITH due AS (
    SELECT id FROM ops.support_chat_messages WHERE received_at<=cutoff
    ORDER BY received_at,id LIMIT p_limit FOR UPDATE SKIP LOCKED
  )
  DELETE FROM ops.support_chat_messages m USING due WHERE m.id=due.id;
  GET DIAGNOSTICS total=ROW_COUNT;
  WITH due AS (
    SELECT thread_id,actor,operation,request_key FROM ops.support_chat_receipts WHERE created_at<=cutoff
    ORDER BY created_at,request_key LIMIT p_limit FOR UPDATE SKIP LOCKED
  )
  DELETE FROM ops.support_chat_receipts r USING due d
  WHERE (r.thread_id,r.actor,r.operation,r.request_key)=(d.thread_id,d.actor,d.operation,d.request_key);
  GET DIAGNOSTICS changed=ROW_COUNT;
  RETURN total+changed;
END;
$$;

REVOKE ALL ON TABLE ops.support_chat_threads,ops.support_chat_messages,ops.support_chat_revisions,ops.support_chat_receipts
  FROM PUBLIC,music_runtime;
REVOKE ALL ON FUNCTION ops.reopen_support_chat_from_ticket(),ops.read_support_chat(text,boolean),
  ops.write_support_chat(text,uuid,uuid,text,jsonb),ops.requester_chat(text,text,text,text,uuid,jsonb),
  ops.founder_chat(uuid,bigint,uuid,bigint,bytea,text,uuid,text,uuid,jsonb),ops.expire_support_chat(integer)
  FROM PUBLIC,music_runtime;
