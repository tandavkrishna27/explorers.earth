-- Allocate only for newly inserted test requester-visible messages.
-- Keep private positions separate from legacy sequences and all responses.
CREATE FUNCTION ops.allocate_live_support_requester_position(p_ticket uuid,p_message uuid)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  scope_id uuid;
BEGIN
  IF current_user IS DISTINCT FROM (
    SELECT pg_get_userbyid(nspowner) FROM pg_namespace WHERE nspname='ops'
  ) THEN
    RAISE EXCEPTION 'Support position allocation requires schema owner' USING ERRCODE='42501';
  END IF;
  IF current_setting('transaction_isolation')<>'read committed' THEN
    RAISE EXCEPTION 'Support position allocation requires read committed' USING ERRCODE='0A000';
  END IF;

  -- Take the same legacy key locks as backfill before the ordering lock.
  SELECT a.conversation_id INTO scope_id
  FROM ops.ticket_contacts c JOIN ops.support_conversation_tickets a ON a.ticket_id=c.ticket_id
  WHERE c.ticket_id=p_ticket AND c.auth_user_id IS NOT NULL
  FOR KEY SHARE OF c,a;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Live requester position requires a retained conversation' USING ERRCODE='23514';
  END IF;

  PERFORM 1 FROM ops.support_conversation_message_refs r
  JOIN ops.ticket_messages m ON m.id=r.message_id AND m.ticket_id=r.ticket_id
  WHERE r.ticket_id=p_ticket AND r.message_id=p_message AND r.lane='requester' AND m.audience='requester'
  FOR KEY SHARE OF r,m;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Live requester position requires its requester message reference' USING ERRCODE='23514';
  END IF;

  PERFORM pg_advisory_xact_lock(74124,hashtext(scope_id::text));
  INSERT INTO ops.support_requester_positions(message_id,conversation_id,position)
  SELECT p_message,scope_id,nextval('ops.support_requester_position_seq'::regclass)
  WHERE NOT EXISTS (
    SELECT FROM ops.support_requester_positions p WHERE p.message_id=p_message
  )
  ON CONFLICT (message_id) DO NOTHING;
END;
$$;
REVOKE ALL ON FUNCTION ops.allocate_live_support_requester_position(uuid,uuid)
  FROM PUBLIC,music_runtime;

CREATE OR REPLACE FUNCTION ops.requester_thread(
  p_env text,p_user text,p_session text,p_op text,p_request uuid,p_data jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  checked timestamptz;
  valid_until timestamptz;
  thread ops.tickets%ROWTYPE;
  prior ops.ticket_messages%ROWTYPE;
  event_name text;
  reference_id uuid;
  delivery uuid;
  actor_ref bytea;
  message_id uuid;
  payload bytea;
  dedupe bytea;
  intent bytea;
  source_name text;
  version_seen bigint;
  latest bigint;
  before_status text;
  result jsonb;
  skip_rows integer;
  write_event boolean := false;
BEGIN
  IF p_env IS NULL OR p_env NOT IN ('test','production') OR p_request IS NULL
    OR jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR octet_length(p_data::text)>32768
    OR p_op IS NULL OR p_op NOT IN ('context','submit','list','read','reply','ack') THEN
    RAISE EXCEPTION 'Invalid support request' USING ERRCODE='22023';
  END IF;
  IF p_user IS NOT NULL THEN
    SELECT s.expires_at AT TIME ZONE 'UTC' INTO valid_until
    FROM public.auth_session s JOIN public.auth_user u ON u.id=s.user_id
      JOIN public.user_security_state sec ON sec.user_id=s.user_id AND sec.session_version=s.session_version
    WHERE s.user_id=p_user AND sha256(convert_to(s.token,'UTF8'))=decode(p_session,'hex')
      AND sec.blocked_at IS NULL AND u.email_verified
      AND EXISTS(SELECT 1 FROM public.auth_account a WHERE a.user_id=u.id AND a.provider_id='google')
    FOR SHARE OF s,u,sec;
    IF NOT FOUND OR valid_until<=clock_timestamp() THEN RETURN '{"error":"signed_out"}'::jsonb; END IF;
  ELSIF p_op<>'submit' OR p_session IS NOT NULL THEN RETURN '{"error":"missing"}'::jsonb;
  END IF;
  IF p_op='context' THEN RETURN '{"ok":true}'::jsonb; END IF;
  IF p_op IN ('submit','reply') THEN
    delivery := (p_data->>'requestKey')::uuid;
    actor_ref := decode(p_data->>'actor','hex');
    payload := decode(p_data->>'payload','hex');
    dedupe := decode(p_data->>'dedupe','hex');
    message_id := (p_data->>'messageId')::uuid;
    IF num_nonnulls(delivery,actor_ref,payload,dedupe,message_id)<>5 OR octet_length(actor_ref)<>32
        OR octet_length(payload)<>32 OR octet_length(dedupe)<>32 THEN
      RAISE EXCEPTION 'Invalid support binding' USING ERRCODE='22023';
    END IF;
    -- Different intent with the same key and different key on the same
    -- intent must serialize. Fixed namespaces keep lock order consistent.
    PERFORM pg_advisory_xact_lock(74031,hashtext(p_data->>'dedupe'));
  END IF;
  IF p_op='submit' THEN
    source_name := p_data->>'source';
    intent := decode(p_data->>'intent','hex');
    IF (source_name IN ('contact','dashboard') AND (source_name='contact' OR p_user IS NOT NULL)
      AND octet_length(intent)=32) IS NOT TRUE THEN RETURN '{"error":"invalid"}'::jsonb; END IF;
    PERFORM pg_advisory_xact_lock(74032,hashtext(p_data->>'intent'));
    SELECT * INTO prior FROM ops.ticket_messages m
      WHERE m.dedupe_digest=dedupe OR m.opening_intent_digest=intent;
    IF FOUND THEN
      IF prior.payload_digest<>payload OR prior.dedupe_digest<>dedupe OR prior.opening_intent_digest IS DISTINCT FROM intent
          OR prior.source<>source_name OR NOT EXISTS (
            SELECT 1 FROM ops.ticket_contacts c WHERE c.ticket_id=prior.ticket_id AND c.auth_user_id IS NOT DISTINCT FROM p_user)
      THEN RETURN '{"error":"conflict"}'::jsonb; END IF;
      SELECT * INTO STRICT thread FROM ops.tickets t WHERE t.id=prior.ticket_id;
      event_name := 'ticket_receipt_replayed';
    ELSE
      checked := clock_timestamp();
      IF (to_timestamp((p_data->>'expires')::double precision/1000)>checked) IS NOT TRUE THEN
        RETURN '{"error":"signed_out"}'::jsonb;
      END IF;
      INSERT INTO ops.tickets(id,source,type,subject_ciphertext,last_requester_at,priority,received_at,
        first_review_due_at,next_review_at,updated_at)
      VALUES ((p_data->>'ticketId')::uuid,source_name,p_data->>'topic',decode(p_data->>'subject','hex'),checked,
        p_data->>'priority',checked,checked+CASE WHEN p_data->>'priority'='urgent' THEN interval '4 hours' ELSE interval '24 hours' END,
        checked+CASE WHEN p_data->>'priority'='urgent' THEN interval '4 hours' ELSE interval '24 hours' END,checked)
      RETURNING * INTO STRICT thread;
      INSERT INTO ops.ticket_contacts(ticket_id,auth_user_id,guest_name_ciphertext,reply_address_ciphertext)
        VALUES (thread.id,p_user,CASE WHEN p_user IS NULL THEN decode(p_data->>'name','hex') END,
          CASE WHEN p_user IS NULL THEN decode(p_data->>'email','hex') END);
      IF NOT FOUND THEN RAISE EXCEPTION 'Support contact unavailable'; END IF;
      event_name := 'ticket_opened';
      latest := 0;
      write_event := true;
    END IF;
    result := jsonb_build_object('reference',thread.reference,'receivedAt',thread.received_at);
  ELSIF p_op='list' THEN
    skip_rows := coalesce((p_data->>'cursor')::integer,0);
    WITH owned AS (
      SELECT t.id,t.received_at FROM ops.ticket_contacts c JOIN ops.tickets t ON t.id=c.ticket_id
      WHERE c.auth_user_id=p_user ORDER BY t.received_at DESC,t.id LIMIT 26 OFFSET skip_rows
    ), numbered AS (
      SELECT o.id,row_number() OVER (ORDER BY o.received_at DESC,o.id) idx FROM owned o
    )
    SELECT jsonb_build_object('items',coalesce(jsonb_agg(ops.requester_ticket(n.id,NULL) ORDER BY n.idx)
      FILTER(WHERE n.idx<=25),'[]'::jsonb),'next',CASE WHEN count(*)>25 THEN (skip_rows+25)::text END)
      INTO result FROM numbered n;
    event_name := 'requester_tickets_read';
  ELSE
    reference_id := (p_data->>'reference')::uuid;
    SELECT t.* INTO thread FROM ops.tickets t JOIN ops.ticket_contacts c ON c.ticket_id=t.id
      WHERE t.reference=reference_id AND c.auth_user_id=p_user FOR UPDATE OF t,c;
    IF NOT FOUND THEN RETURN '{"error":"missing"}'::jsonb; END IF;
    IF p_op='ack' THEN
      version_seen := (p_data->>'sequence')::bigint;
      IF NOT EXISTS (SELECT 1 FROM ops.ticket_messages m WHERE m.ticket_id=thread.id
        AND m.audience='requester' AND m.requester_sequence=version_seen)
      THEN RETURN '{"error":"invalid"}'::jsonb; END IF;
      UPDATE ops.ticket_contacts SET acknowledged_sequence=greatest(acknowledged_sequence,version_seen)
        WHERE ticket_id=thread.id AND auth_user_id=p_user;
      event_name := 'requester_acknowledged';
      result := '{"ok":true}'::jsonb;
    ELSIF p_op='reply' THEN
      SELECT * INTO prior FROM ops.ticket_messages m WHERE m.dedupe_digest=dedupe;
      IF FOUND THEN
        IF prior.ticket_id<>thread.id OR prior.sender<>'requester' OR prior.payload_digest<>payload
          THEN RETURN '{"error":"conflict"}'::jsonb; END IF;
        event_name := 'ticket_reply_replayed';
      ELSE
        SELECT max(m.requester_sequence) INTO latest FROM ops.ticket_messages m
          WHERE m.ticket_id=thread.id AND m.audience='requester';
        version_seen := (p_data->>'version')::bigint;
        IF version_seen IS NULL OR version_seen<1 OR version_seen>latest OR
          (version_seen<>latest AND (thread.status NOT IN ('waiting','resolved') OR EXISTS (
            SELECT 1 FROM ops.ticket_messages m WHERE m.ticket_id=thread.id AND m.sender='requester'
              AND m.requester_sequence>version_seen))) THEN RETURN '{"error":"conflict"}'::jsonb; END IF;
        checked := clock_timestamp();
        before_status := thread.status;
        source_name := 'dashboard';
        UPDATE ops.tickets SET version=version+1,last_requester_at=checked,updated_at=checked,
          status=CASE WHEN status IN ('waiting','resolved') THEN 'in_review' ELSE status END,
          next_review_at=CASE WHEN status IN ('waiting','resolved') THEN checked+
            CASE WHEN priority='urgent' THEN interval '4 hours' ELSE interval '24 hours' END
            ELSE least(next_review_at,checked+CASE WHEN priority='urgent' THEN interval '4 hours' ELSE interval '24 hours' END) END,
          resolution_code=NULL,resolved_at=NULL WHERE id=thread.id RETURNING * INTO STRICT thread;
        IF before_status='resolved' THEN
          UPDATE ops.ticket_contacts SET erase_after=NULL WHERE ticket_id=thread.id;
          UPDATE ops.ticket_messages SET erase_after=NULL WHERE ticket_id=thread.id AND erase_after IS NOT NULL;
        END IF;
        event_name := CASE WHEN (p_data->>'appeal')::boolean THEN 'ticket_appealed' ELSE 'requester_replied' END;
        write_event := true;
      END IF;
    ELSE event_name := 'requester_thread_read';
    END IF;
  END IF;
  IF write_event THEN
    INSERT INTO ops.ticket_messages(id,ticket_id,source,sender,audience,body_ciphertext,opening_intent_digest,
      requester_sequence,dedupe_digest,payload_digest,received_at)
      VALUES (message_id,thread.id,source_name,'requester','requester',decode(p_data->>'body','hex'),intent,
        latest+1,dedupe,payload,checked);
    IF NOT FOUND THEN RAISE EXCEPTION 'Support message unavailable'; END IF;
    INSERT INTO ops.ticket_events(ticket_id,ticket_version,actor,actor_scope_digest,request_key,payload_digest,
      event_type,previous_status,resulting_status,review_due_at,occurred_at)
      VALUES (thread.id,thread.version,'requester',actor_ref,delivery,payload,event_name,before_status,
        thread.status,thread.next_review_at,checked);
    IF NOT FOUND THEN RAISE EXCEPTION 'Support event unavailable'; END IF;
  END IF;
  IF p_op IN ('reply','read') THEN
    result := ops.requester_ticket(thread.id,coalesce((p_data->>'cursor')::integer,0));
  END IF;
  INSERT INTO ops.audit_events(environment,actor,request_id,event_type,ticket_id,target_type,user_scope_ref,outcome_code)
    VALUES(p_env,'requester',p_request,event_name,thread.id,'ticket',sha256(convert_to('user:'||p_user,'UTF8')),'allowed');
  IF NOT FOUND OR result IS NULL THEN RAISE EXCEPTION 'Support audit unavailable'; END IF;
  IF write_event AND p_user IS NOT NULL AND p_env='test' AND session_user='ops_support_login' THEN
    PERFORM ops.allocate_live_support_requester_position(thread.id,message_id);
  END IF;
  IF valid_until<=clock_timestamp() THEN RAISE EXCEPTION 'Session expired' USING ERRCODE='28000'; END IF;
  RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION ops.founder_support(p_grant uuid,p_version bigint,p_session uuid,p_generation bigint,
  p_token bytea,p_env text,p_request uuid,p_op text,p_id uuid,p_input jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  now_at timestamptz;
  t ops.tickets%ROWTYPE;
  previous ops.ticket_events%ROWTYPE;
  primary_id uuid:=(p_input->>'primaryId')::uuid;
  op text:=p_input->>'operation';
  next_state text;
  resolved boolean;
  visible boolean;
  inserted_message_id uuid;
  answer jsonb;
  requested text:=coalesce(p_input->>'status','all');
  receipt uuid:=(p_input->>'key')::uuid;
  payload bytea:=decode(p_input->>'digest','hex');
  scope bytea:=sha256(convert_to(p_env||':founder:'||p_grant::text,'UTF8'));
BEGIN
  PERFORM ops.require_admin_session(p_grant,p_version,p_session,p_generation,p_token,p_env,p_request);
  now_at:=clock_timestamp();
  IF p_op='queue' THEN
    WITH eligible AS (
      SELECT t0.*,coalesce(t0.primary_ticket_id,t0.id) AS parent,
        (t0.status<>'resolved' AND (t0.status='new' OR t0.last_reviewed_version<t0.version OR t0.priority='urgent'
          OR coalesce(t0.next_review_at,'infinity')<=now_at)) AS pending,
        (t0.type='appeal' OR EXISTS(SELECT FROM ops.ticket_events te WHERE te.ticket_id=t0.id
          AND te.event_type='ticket_appealed')) AS appealed,
        ((p_input->>'userId' IS NULL OR c.auth_user_id=p_input->>'userId' OR
        (t0.target_type='user' AND t0.target_id=p_input->>'userId'))
        AND (p_input->>'accountId' IS NULL OR t0.submitted_account_id::text=p_input->>'accountId'
          OR (t0.target_type='account' AND t0.target_id=p_input->>'accountId'))) IS TRUE AS targeted
      FROM ops.tickets t0 LEFT JOIN ops.ticket_contacts c ON c.ticket_id=t0.id
    ), groups AS (
      SELECT parent,count(*) AS n,bool_or(pending) AS needs,
        bool_or(status<>'resolved' AND priority='urgent') AS urgent,
        min(least(CASE WHEN first_reviewed_at IS NULL THEN first_review_due_at END,next_review_at))
          FILTER(WHERE status<>'resolved') AS due,min(received_at) AS received,
        bool_or(targeted) AS matches,bool_or(targeted) AND bool_or(CASE requested WHEN 'all' THEN true WHEN 'needs_review' THEN pending WHEN 'open' THEN status<>'resolved'
          WHEN 'appeals' THEN appealed ELSE status=requested END) AS included,
        (array_agg(id ORDER BY targeted DESC,
          (CASE requested WHEN 'all' THEN true WHEN 'needs_review' THEN pending WHEN 'open' THEN status<>'resolved'
            WHEN 'appeals' THEN appealed ELSE status=requested END) DESC,
          pending DESC,(status<>'resolved' AND priority='urgent') DESC,received_at,id))[1] AS selected
      FROM eligible GROUP BY parent
    ), ranked AS (
      SELECT *,row_number() OVER (ORDER BY urgent DESC,coalesce(due<=now_at,false) DESC,received,parent) AS rn
        FROM groups WHERE included
    ), page AS (
      SELECT * FROM ranked WHERE rn>coalesce((SELECT rn FROM ranked WHERE parent=(p_input->>'cursor')::uuid),0)
        ORDER BY rn LIMIT 26
    )
    SELECT jsonb_build_object('asOf',now_at,'coverage','complete','needsReviewCount',(SELECT count(*) FROM groups WHERE matches AND needs),
      'items',coalesce((SELECT jsonb_agg(ops.inbox_card(selected)||jsonb_build_object('needsReview',needs,
        'priority',CASE WHEN urgent THEN 'urgent' ELSE 'routine' END,'threadCount',n,
        'firstReviewDueAt',coalesce(due,(SELECT first_review_due_at FROM ops.tickets WHERE id=selected))) ORDER BY rn)
        FROM (SELECT * FROM page ORDER BY rn LIMIT 25) batch),'[]'::jsonb),
      'next',CASE WHEN (SELECT count(*) FROM page)>25 THEN (SELECT parent FROM page ORDER BY rn OFFSET 24 LIMIT 1) END)
      INTO answer;
  ELSIF p_op='detail' THEN
    SELECT * INTO t FROM ops.tickets WHERE id=p_id FOR SHARE;
    IF NOT FOUND THEN RETURN '{"error":404}'::jsonb; END IF;
    SELECT ops.inbox_card(p_id)||jsonb_build_object(
      'related',coalesce((SELECT jsonb_agg(jsonb_build_object('id',s.id,'subject',encode(s.subject_ciphertext,'hex'))
         ORDER BY s.received_at,s.id) FROM ops.tickets s WHERE s.id<>p_id
         AND coalesce(s.primary_ticket_id,s.id)=coalesce(t.primary_ticket_id,t.id)),'[]'::jsonb),
      'messages',coalesce((SELECT jsonb_agg(jsonb_build_object('id',m.id,'body',encode(m.body_ciphertext,'hex'),
        'at',m.received_at,'kind',CASE WHEN m.sender='requester' THEN 'requester' WHEN m.sender='system' THEN 'system'
        WHEN m.audience='internal' THEN 'note' ELSE 'reply' END) ORDER BY m.received_at,m.id)
        FROM ops.ticket_messages m WHERE m.ticket_id=p_id),'[]'::jsonb)) INTO answer;
  ELSIF p_op='update' THEN
    PERFORM 1 FROM ops.tickets WHERE id=p_id OR id=primary_id ORDER BY id FOR UPDATE;
    SELECT * INTO t FROM ops.tickets WHERE id=p_id;
    IF NOT FOUND THEN RETURN '{"error":404}'::jsonb; END IF;
    now_at:=clock_timestamp();
    SELECT * INTO previous FROM ops.ticket_events WHERE actor_grant_id=p_grant AND request_key=receipt;
    IF FOUND THEN
      IF previous.ticket_id=p_id AND previous.payload_digest=payload THEN
        PERFORM ops.require_admin_session(p_grant,p_version,p_session,p_generation,p_token,p_env,p_request);
        RETURN '{"ok":true}'::jsonb;
      END IF;
      RETURN '{"error":409}'::jsonb;
    END IF;
    IF t.version::text IS DISTINCT FROM p_input->>'version' OR op IS NULL OR
      op NOT IN ('acknowledge','note','reply','in_review','waiting','resolved','reopen','link','unlink')
      OR (op='reopen')<>(t.status='resolved') OR (op='link' AND (primary_id IS NULL OR p_id=primary_id
        OR t.primary_ticket_id IS NOT NULL OR EXISTS(SELECT FROM ops.tickets WHERE primary_ticket_id=t.id)
        OR NOT EXISTS(SELECT FROM ops.tickets WHERE id=primary_id AND primary_ticket_id IS NULL)))
      OR (op='unlink' AND t.primary_ticket_id IS NULL)
      OR (op='waiting' AND coalesce((p_input->>'nextReviewAt')::timestamptz,'-infinity')<=now_at)
      OR (op='reopen' AND t.subject_ciphertext IS NULL) THEN RETURN '{"error":409}'::jsonb; END IF;
    visible:=op IN ('reply','resolved') AND EXISTS(SELECT FROM ops.ticket_contacts WHERE ticket_id=t.id AND auth_user_id IS NOT NULL);
    IF op='reply' AND NOT visible THEN RETURN '{"error":409}'::jsonb; END IF;
    -- Serialize with moderation dispatch and rechecks by the same ticket.
    -- Replaying a completed ticket update above is still idempotent.
    IF op='resolved' AND EXISTS(
      SELECT FROM ops.actions d WHERE d.ticket_id=t.id AND d.action_type IN ('hide','restore')
        AND (d.receipt_state='pending' OR (d.receipt_state='applied' AND
          (SELECT e.outcome_code FROM ops.audit_events e WHERE e.action_id=d.id
            AND e.event_type='visibility_verified' ORDER BY e.occurred_at DESC,e.id DESC LIMIT 1)
            IS DISTINCT FROM 'verified'))
    ) THEN RETURN '{"error":409}'::jsonb; END IF;

    resolved:=op='resolved';
    next_state:=CASE WHEN resolved THEN 'resolved' WHEN op='waiting' THEN 'waiting'
      WHEN op IN ('link','unlink','note') THEN t.status
      WHEN op IN ('reopen','in_review') OR t.status='new' THEN 'in_review' ELSE t.status END;
    IF p_input->>'cipher' IS NOT NULL THEN
      INSERT INTO ops.ticket_messages(id,ticket_id,source,sender,sender_grant_id,audience,body_ciphertext,
        requester_sequence,dedupe_digest,payload_digest,received_at)
        VALUES((p_input->>'messageId')::uuid,t.id,'manual','founder',p_grant,
          CASE WHEN visible THEN 'requester' ELSE 'internal' END,decode(p_input->>'cipher','hex'),
          CASE WHEN visible THEN (SELECT coalesce(max(requester_sequence),0)+1 FROM ops.ticket_messages WHERE ticket_id=t.id) END,
          sha256(scope||uuid_send(receipt)),payload,now_at) RETURNING id INTO inserted_message_id;
    END IF;
    UPDATE ops.tickets SET version=t.version+1,last_reviewed_version=CASE
      WHEN op IN ('link','unlink','note') AND t.last_reviewed_version<t.version THEN t.last_reviewed_version ELSE t.version+1 END,
      updated_at=now_at,first_reviewed_at=CASE WHEN op IN ('link','unlink','note') THEN t.first_reviewed_at
      ELSE coalesce(t.first_reviewed_at,now_at) END,status=next_state,
      primary_ticket_id=CASE op WHEN 'link' THEN primary_id WHEN 'unlink' THEN NULL ELSE t.primary_ticket_id END,
      next_review_at=CASE WHEN op='waiting' THEN (p_input->>'nextReviewAt')::timestamptz
        WHEN op IN ('link','unlink','note') OR next_state='waiting' OR (t.escalated AND NOT resolved) THEN t.next_review_at END,
      escalated=t.escalated AND NOT resolved,resolved_at=CASE WHEN resolved THEN now_at END,
      resolution_code=CASE WHEN resolved THEN p_input->>'resolution' END WHERE id=t.id;
    INSERT INTO ops.ticket_events(ticket_id,ticket_version,actor,actor_grant_id,actor_scope_digest,
      request_key,payload_digest,event_type,previous_status,resulting_status,reason_code,occurred_at)
      VALUES(t.id,t.version+1,'founder',p_grant,scope,receipt,payload,op,t.status,next_state,
        coalesce(p_input->>'responsible',p_input->>'resolution'),now_at);
    IF resolved OR op='reopen' THEN
      UPDATE ops.ticket_contacts SET erase_after=CASE WHEN resolved THEN now_at+interval '30 days' END WHERE ticket_id=t.id;
      UPDATE ops.ticket_messages SET erase_after=CASE WHEN resolved THEN now_at+interval '30 days' END WHERE ticket_id=t.id;
    END IF;
    answer:='{"ok":true}'::jsonb;
  ELSE RETURN '{"error":422}'::jsonb;
  END IF;
  INSERT INTO ops.audit_events(environment,actor,actor_grant_id,ticket_id,request_id,event_type,reason_code,outcome_code,occurred_at)
    VALUES(p_env,'founder',p_grant,p_id,p_request,'ticket_'||p_op,op,CASE WHEN p_op='update' THEN 'applied' ELSE 'allowed' END,now_at);
  IF visible AND inserted_message_id IS NOT NULL AND p_env='test' AND session_user='ops_command_login' THEN
    PERFORM ops.allocate_live_support_requester_position(t.id,inserted_message_id);
  END IF;
  PERFORM ops.require_admin_session(p_grant,p_version,p_session,p_generation,p_token,p_env,p_request);
  RETURN answer;
END $$;
