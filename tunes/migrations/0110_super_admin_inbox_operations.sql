-- Founder Support writes remain test-gated until hosted Support acceptance.
CREATE TABLE ops.support_account_notes (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES public.creator_accounts(id) ON DELETE CASCADE,
  ticket_id uuid REFERENCES ops.tickets(id) ON DELETE SET NULL,
  author_grant_id uuid NOT NULL REFERENCES ops.admin_grants(id),
  request_key uuid NOT NULL,
  payload_digest bytea NOT NULL CHECK (octet_length(payload_digest)=32),
  body_ciphertext bytea CHECK (octet_length(body_ciphertext) BETWEEN 33 AND 16032),
  created_at timestamptz NOT NULL,
  erase_after timestamptz NOT NULL CHECK (erase_after>created_at),
  UNIQUE(author_grant_id,request_key)
);
CREATE INDEX support_account_notes_window ON ops.support_account_notes(account_id,created_at DESC,id DESC);
CREATE INDEX support_account_notes_expiry ON ops.support_account_notes(erase_after,id) WHERE body_ciphertext IS NOT NULL;
REVOKE ALL ON ops.support_account_notes FROM PUBLIC;

CREATE FUNCTION ops.erase_deleted_support_account_notes()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $notes$
BEGIN
  DELETE FROM ops.support_account_notes WHERE account_id=NEW.id;
  RETURN NEW;
END $notes$;
CREATE TRIGGER erase_deleted_support_account_notes AFTER UPDATE OF status ON public.creator_accounts
FOR EACH ROW WHEN (NEW.status='deleted' AND OLD.status IS DISTINCT FROM NEW.status)
EXECUTE FUNCTION ops.erase_deleted_support_account_notes();

CREATE FUNCTION ops.expire_support_account_notes(p_limit integer)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE erased integer;
BEGIN
  IF session_user IS DISTINCT FROM 'ops_retention_login' OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 1000 THEN
    RAISE EXCEPTION 'Support note cleanup unavailable' USING ERRCODE='28000';
  END IF;
  WITH batch AS (
    SELECT id FROM ops.support_account_notes WHERE erase_after<=statement_timestamp() AND body_ciphertext IS NOT NULL
    ORDER BY erase_after,id LIMIT p_limit FOR UPDATE SKIP LOCKED
  )
  UPDATE ops.support_account_notes n SET body_ciphertext=NULL FROM batch WHERE n.id=batch.id;
  GET DIAGNOSTICS erased=ROW_COUNT;
  RETURN erased;
END $$;

CREATE FUNCTION ops.founder_inbox_workspace(p_grant uuid,p_version bigint,p_session uuid,p_generation bigint,
  p_token bytea,p_env text,p_request uuid,p_op text,p_scope uuid,p_input jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  clock_at timestamptz;
  requester text;
  conversation uuid;
  anchor_account uuid;
  note ops.support_account_notes%ROWTYPE;
  event ops.ticket_events%ROWTYPE;
  result jsonb;
  command_key uuid := (p_input->>'key')::uuid;
  note_ticket uuid := (p_input->>'ticketId')::uuid;
  row_id uuid := (p_input->>'id')::uuid;
  message_id uuid := (p_input->>'messageId')::uuid;
  digest bytea := decode(p_input->>'digest','hex');
  scope_digest bytea := sha256(uuid_send(p_grant));
  body_cipher bytea := decode(p_input->>'bodyCipher','hex');
  subject_cipher bytea := decode(p_input->>'subjectCipher','hex');
BEGIN
  IF p_env IS DISTINCT FROM 'test' OR session_user IS DISTINCT FROM 'ops_command_login' THEN
    RAISE EXCEPTION 'Founder Inbox workspace unavailable' USING ERRCODE='28000';
  END IF;
  PERFORM ops.require_admin_session(p_grant,p_version,p_session,p_generation,p_token,p_env,p_request);
  clock_at:=clock_timestamp();

  IF p_op IN ('read_notes','write_note') THEN
    IF note_ticket IS NOT NULL THEN
      PERFORM 1 FROM ops.tickets WHERE id=note_ticket FOR SHARE;
      SELECT c.auth_user_id INTO requester FROM ops.ticket_contacts c
      JOIN ops.support_conversation_tickets a USING(ticket_id)
      JOIN ops.tickets t ON t.id=c.ticket_id
      WHERE c.ticket_id=note_ticket AND (c.erase_after IS NULL OR c.erase_after>clock_at)
        AND coalesce(t.submitted_account_id::text,CASE WHEN t.target_type='account' THEN t.target_id END)=p_scope::text
      FOR SHARE OF c,a;
      IF requester IS NULL THEN RETURN '{"error":404}'; END IF;
    END IF;
    PERFORM 1 FROM public.creator_accounts WHERE id=p_scope AND status IN ('active','suspended') FOR SHARE;
    IF NOT FOUND THEN RETURN '{"error":404}'; END IF;
    IF note_ticket IS NOT NULL AND (NOT EXISTS (
      SELECT 1 FROM public.account_memberships m
      WHERE m.account_id=p_scope AND m.user_id=requester FOR SHARE OF m
    ) OR NOT EXISTS (
      SELECT 1 FROM ops.admin_account_state(p_scope) a WHERE a.manager_state='connected' AND a.active
    )) THEN RETURN '{"error":404}'; END IF;

    IF p_op='read_notes' THEN
      WITH candidates AS MATERIALIZED (
        SELECT id,ticket_id,author_grant_id,body_ciphertext,created_at FROM ops.support_account_notes
        WHERE account_id=p_scope AND erase_after>clock_at AND body_ciphertext IS NOT NULL
        ORDER BY created_at DESC,id DESC LIMIT 26
      ), page AS (SELECT * FROM candidates ORDER BY created_at DESC,id DESC LIMIT 25)
      SELECT jsonb_build_object('items',coalesce(jsonb_agg(jsonb_build_object('id',page.id,'ticketId',page.ticket_id,
        'authorId',page.author_grant_id,'body',encode(page.body_ciphertext,'hex'),'at',page.created_at)
        ORDER BY page.created_at DESC,page.id DESC),'[]'::jsonb),'more',(SELECT count(*) FROM candidates)>25)
      INTO result FROM page;
    ELSE
      IF (command_key IS NOT NULL AND row_id IS NOT NULL AND octet_length(digest)=32
        AND octet_length(body_cipher) BETWEEN 33 AND 16032) IS NOT TRUE THEN RETURN '{"error":422}'; END IF;
      PERFORM pg_advisory_xact_lock(74123,hashtext(p_grant::text||':'||command_key::text));
      SELECT n.* INTO note FROM ops.support_account_notes n WHERE n.author_grant_id=p_grant AND n.request_key=command_key;
      IF FOUND THEN
        IF (note.account_id,note.ticket_id,note.payload_digest) IS DISTINCT FROM (p_scope,note_ticket,digest) THEN
          RETURN '{"error":409}';
        END IF;
        result:=jsonb_build_object('id',note.id);
      ELSE
        INSERT INTO ops.support_account_notes(id,account_id,ticket_id,author_grant_id,request_key,payload_digest,
          body_ciphertext,created_at,erase_after)
        VALUES(row_id,p_scope,note_ticket,p_grant,command_key,digest,body_cipher,clock_at,clock_at+interval '90 days');
        result:=jsonb_build_object('id',row_id);
      END IF;
    END IF;
    INSERT INTO ops.audit_events(environment,actor,actor_grant_id,request_id,event_type,target_type,target_ref,
      account_scope_ref,outcome_code)
    VALUES(p_env,'founder',p_grant,p_request,'support_account_'||p_op,'account',p_scope::text,
      sha256(convert_to('account:'||p_scope::text,'UTF8')),'allowed');

  ELSIF p_op='create_ticket' THEN
    IF (command_key IS NOT NULL AND row_id IS NOT NULL AND message_id IS NOT NULL AND octet_length(digest)=32
        AND octet_length(body_cipher) BETWEEN 33 AND 16032 AND octet_length(subject_cipher) BETWEEN 33 AND 672
        AND p_input->>'topic' IN ('account_access','technical','incorrect_content','other')) IS NOT TRUE THEN
      RETURN '{"error":422}';
    END IF;
    PERFORM 1 FROM ops.tickets WHERE id=p_scope FOR SHARE;
    SELECT c.auth_user_id,a.conversation_id INTO requester,conversation
    FROM ops.ticket_contacts c JOIN ops.support_conversation_tickets a USING(ticket_id)
    WHERE c.ticket_id=p_scope AND (c.erase_after IS NULL OR c.erase_after>clock_at) FOR SHARE OF c,a;
    IF requester IS NULL THEN RETURN '{"error":404}'; END IF;
    PERFORM 1 FROM public.auth_user WHERE id=requester FOR KEY SHARE;
    IF NOT FOUND THEN RETURN '{"error":404}'; END IF;
    PERFORM pg_advisory_xact_lock(74123,hashtext(p_grant::text||':'||command_key::text));
    SELECT e.* INTO event FROM ops.ticket_events e WHERE e.actor_grant_id=p_grant AND e.request_key=command_key;
    IF FOUND THEN
      IF event.event_type<>'founder_ticket_created' OR event.payload_digest<>digest
        OR NOT EXISTS(SELECT 1 FROM ops.ticket_contacts c JOIN ops.support_conversation_tickets a USING(ticket_id)
          WHERE c.ticket_id=event.ticket_id AND c.auth_user_id=requester AND a.conversation_id=conversation
          AND (c.erase_after IS NULL OR c.erase_after>clock_at)) THEN RETURN '{"error":409}'; END IF;
      result:=jsonb_build_object('id',event.ticket_id);
    ELSE
      PERFORM pg_advisory_xact_lock(74121,hashtext(requester));
      IF (SELECT count(*) FROM (SELECT 1 FROM ops.support_conversation_tickets
        WHERE conversation_id=conversation LIMIT 20) retained)>=20 THEN RETURN '{"error":409}'; END IF;
      SELECT m.account_id INTO anchor_account
      FROM ops.tickets t JOIN public.account_memberships m ON m.user_id=requester
        AND m.account_id::text=coalesce(t.submitted_account_id::text,CASE WHEN t.target_type='account' THEN t.target_id END)
      WHERE t.id=p_scope AND EXISTS(SELECT 1 FROM ops.admin_account_state(m.account_id) a
        WHERE a.manager_state='connected' AND a.active)
      FOR SHARE OF t,m;
      INSERT INTO ops.tickets(id,source,type,subject_ciphertext,status,last_reviewed_version,target_type,target_id,received_at,
        first_review_due_at,first_reviewed_at,updated_at)
      VALUES(row_id,'manual',p_input->>'topic',subject_cipher,'in_review',1,CASE WHEN anchor_account IS NOT NULL THEN 'account' END,anchor_account::text,
        clock_at,clock_at+interval '24 hours',clock_at,clock_at);
      INSERT INTO ops.ticket_contacts(ticket_id,auth_user_id) VALUES(row_id,requester);
      IF ops.attach_live_support_conversation(row_id) IS DISTINCT FROM conversation THEN
        RAISE EXCEPTION 'Support conversation changed' USING ERRCODE='23514';
      END IF;
      INSERT INTO ops.ticket_messages(id,ticket_id,source,sender,sender_grant_id,audience,body_ciphertext,requester_sequence,opening_intent_digest,
        dedupe_digest,payload_digest,received_at)
      VALUES(message_id,row_id,'manual','founder',p_grant,'requester',body_cipher,1,
        sha256(convert_to('founder-ticket-opening:','UTF8')||scope_digest||uuid_send(command_key)),
        sha256(scope_digest||uuid_send(command_key)),digest,clock_at);
      PERFORM ops.allocate_live_support_requester_position(row_id,message_id);
      INSERT INTO ops.ticket_events(ticket_id,ticket_version,actor,actor_grant_id,actor_scope_digest,request_key,
        payload_digest,event_type,resulting_status,occurred_at)
      VALUES(row_id,1,'founder',p_grant,scope_digest,command_key,digest,'founder_ticket_created','in_review',clock_at);
      INSERT INTO ops.audit_events(environment,actor,actor_grant_id,ticket_id,request_id,event_type,target_type,outcome_code)
      VALUES(p_env,'founder',p_grant,row_id,p_request,'founder_ticket_created','ticket','applied');
      result:=jsonb_build_object('id',row_id);
    END IF;
  ELSE
    RETURN '{"error":422}';
  END IF;
  PERFORM ops.require_admin_session(p_grant,p_version,p_session,p_generation,p_token,p_env,p_request);
  RETURN result;
END $$;

REVOKE ALL ON FUNCTION ops.founder_inbox_workspace(uuid,bigint,uuid,bigint,bytea,text,uuid,text,uuid,jsonb),
  ops.expire_support_account_notes(integer),ops.erase_deleted_support_account_notes() FROM PUBLIC;
