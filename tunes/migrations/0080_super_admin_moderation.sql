-- Only the disposable founder workspace enables these commands. The creator
-- relations remain unchanged. A review is independent of ticket lifecycle.
ALTER TABLE ops.actions ADD COLUMN moderation_scope bytea
  CHECK (moderation_scope IS NULL OR (action_type IN ('hide','restore') AND octet_length(moderation_scope)=32));

CREATE FUNCTION ops.admin_moderation(
  p_grant uuid,p_version bigint,p_session uuid,p_generation bigint,p_token bytea,
  p_environment text,p_request uuid,p_mode text,p_input jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  auth record;
  d ops.actions%ROWTYPE;
  h ops.visibility_holds%ROWTYPE;
  event ops.audit_events%ROWTYPE;
  a public.creator_accounts%ROWTYPE;
  k uuid := (p_input->>'requestKey')::uuid;
  operation text := p_input->>'action';
  change jsonb := p_input->'change';
  subject uuid := (p_input#>>'{target,id}')::uuid;
  kind text := p_input#>>'{target,type}';
  owner_id uuid := (change->>'accountId')::uuid;
  ticket_id_input uuid:=(p_input#>>'{ticket,id}')::uuid;
  ticket_revision bigint:=(p_input#>>'{ticket,version}')::bigint;
  current_revision text;
  manager text;
  signature bytea;
  scope_digest bytea;
  scope_rows jsonb;
  parent_ids uuid[];
  path text;
  affected bigint;
  others bigint;
  before_visible boolean;
  after_visible boolean;
  passed boolean;
  summary text;
  stamp timestamptz;
  due timestamptz;
  projection jsonb;
BEGIN
  IF p_environment IS DISTINCT FROM 'test' THEN RETURN '{"error":"not_found"}'; END IF;
  SELECT * INTO STRICT auth FROM ops.require_admin_session(p_grant,p_version,p_session,p_generation,p_token,p_environment,p_request);

  IF p_mode='verify_visibility' THEN
    SELECT * INTO d FROM ops.actions WHERE id=(p_input->>'actionId')::uuid AND receipt_state='applied'
      AND actor_grant_id=p_grant AND grant_version=p_version AND action_type IN ('hide','restore')
      AND moderation_scope IS NOT NULL;
    IF NOT FOUND THEN RETURN '{"error":"not_found"}'; END IF;
    IF d.ticket_id IS NOT NULL THEN PERFORM 1 FROM ops.tickets WHERE id=d.ticket_id FOR UPDATE; END IF;
    SELECT * INTO STRICT h FROM ops.visibility_holds WHERE imposed_by_action_id=d.id OR released_by_action_id=d.id FOR SHARE;
    SELECT * INTO STRICT event FROM ops.audit_events WHERE action_id=d.id AND event_type='decision_applied';
    -- Read the actual guest projection independently of the commit response.
    CASE h.target_type
      WHEN 'profile' THEN SELECT EXISTS(SELECT FROM public.guest_creator_accounts WHERE id=h.target_id) INTO after_visible;
      WHEN 'recommendation' THEN SELECT EXISTS(SELECT FROM public.guest_recommendations
        WHERE account_id=h.owner_account_id AND id=h.target_id) INTO after_visible;
      ELSE SELECT EXISTS(SELECT FROM public.guest_collections WHERE account_id=h.owner_account_id
        AND id=h.target_id AND (category='guides')=(h.target_type='guide')) INTO after_visible;
    END CASE;
    passed:=(event.resulting_state_code='visible')=after_visible
      AND (d.action_type='hide')=(h.released_at IS NULL);
    INSERT INTO ops.audit_events(environment,actor,actor_grant_id,action_id,request_id,event_type,target_type,
        target_ref,account_scope_ref,outcome_code,occurred_at)
      VALUES(p_environment,'founder',p_grant,d.id,p_request,'visibility_verified',h.target_type,h.target_id::text,
        sha256(convert_to('account:'||h.owner_account_id::text,'UTF8')),
        CASE WHEN passed THEN 'verified' ELSE 'failed' END,clock_timestamp());
    IF NOT FOUND THEN RAISE EXCEPTION 'Missing verification audit'; END IF;
    PERFORM ops.require_admin_session(p_grant,p_version,p_session,p_generation,p_token,p_environment,p_request);
    RETURN jsonb_build_object('actionId',d.id,'verified',passed,'guestVisible',after_visible);
  END IF;

  IF k IS NULL THEN RETURN '{"error":"invalid_input"}'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('ops.decision:'||k,0));
  IF p_mode='review_hold' THEN
    IF p_input->>'reasonCode' IS DISTINCT FROM 'moderation' THEN RETURN '{"error":"invalid_input"}'; END IF;
    IF EXISTS(SELECT FROM ops.actions WHERE request_key=k) THEN RETURN '{"error":"conflict"}'; END IF;
    signature:=sha256(convert_to(p_input::text||':'||p_session::text||':'||p_generation::text,'UTF8'));
    SELECT * INTO event FROM ops.audit_events WHERE request_key=k;
    IF FOUND THEN
      IF event.actor_grant_id IS DISTINCT FROM p_grant OR event.payload_digest IS DISTINCT FROM signature
        THEN RETURN '{"error":"conflict"}'; END IF;
      RETURN jsonb_build_object('id',event.hold_id,'version',(event.hold_version+1)::text,'reviewDueAt',event.review_due_at);
    END IF;
    SELECT * INTO h FROM ops.visibility_holds WHERE id=(p_input->>'id')::uuid FOR UPDATE;
    IF NOT FOUND THEN RETURN '{"error":"not_found"}'; END IF;
    IF h.released_at IS NOT NULL OR h.version::text IS DISTINCT FROM p_input->>'version'
      THEN RETURN '{"error":"stale_record"}'; END IF;
    SELECT * INTO STRICT auth FROM ops.require_admin_session(p_grant,p_version,p_session,p_generation,p_token,p_environment,p_request);
    stamp:=clock_timestamp();
    IF auth.verified_at+interval '5 minutes'<=stamp THEN RETURN '{"error":"verification_required"}'; END IF;
    due:=stamp+interval '7 days';
    IF due<=h.review_due_at THEN RETURN '{"error":"conflict"}'; END IF;
    -- The existing apply_hold_review trigger advances exactly this version.
    INSERT INTO ops.audit_events(environment,actor,actor_grant_id,request_id,event_type,target_type,
      target_ref,account_scope_ref,reason_code,outcome_code,request_key,payload_digest,hold_id,hold_version,review_due_at,occurred_at)
    VALUES(p_environment,'founder',p_grant,p_request,'hold_reviewed',h.target_type,h.target_id::text,
      sha256(convert_to('account:'||h.owner_account_id::text,'UTF8')),'moderation','renewed',k,signature,h.id,h.version,due,stamp)
    RETURNING * INTO STRICT event;
    IF NOT EXISTS (SELECT FROM ops.visibility_holds WHERE id=h.id AND review_event_id=event.id AND version=h.version+1)
      THEN RAISE EXCEPTION 'Missing hold review'; END IF;
    RETURN jsonb_build_object('id',h.id,'version',(h.version+1)::text,'reviewDueAt',due);
  END IF;

  SELECT * INTO d FROM ops.actions WHERE request_key=k FOR UPDATE;
  IF d.id IS NOT NULL AND ((d.actor_grant_id,d.grant_version,d.session_id,d.session_generation)
       IS DISTINCT FROM (p_grant,p_version,p_session,p_generation) OR d.moderation_scope IS NULL)
    THEN RETURN '{"error":"not_found"}'; END IF;
  IF d.id IS NULL AND p_mode<>'preview' THEN RETURN '{"error":"not_found"}'; END IF;
  IF d.receipt_state='previewed' AND d.preview_expires_at<=clock_timestamp() THEN
    UPDATE ops.actions SET receipt_state='expired',completed_at=clock_timestamp(),preview_ciphertext=NULL,
      outcome_code='expired' WHERE id=d.id RETURNING * INTO STRICT d;
  END IF;
  IF p_mode<>'receipt_all' THEN
    IF (p_mode IN ('preview','commit') AND operation IN ('hide','restore') AND change->>'type'=operation
      AND kind IN ('profile','list','guide','recommendation') AND subject IS NOT NULL AND owner_id IS NOT NULL
      AND p_input->>'reasonCode'='moderation' AND p_input->>'digest' ~ '^[a-f0-9]{64}$'
      AND (operation='restore' OR change->>'notice'='under_review')) IS NOT TRUE
      THEN RETURN '{"error":"invalid_input"}'; END IF;
    IF EXISTS(SELECT FROM ops.audit_events WHERE request_key=k) THEN RETURN '{"error":"conflict"}'; END IF;
    signature:=sha256(convert_to((p_input-ARRAY['actionId','ciphertext','noteCiphertext','previewId','confirmation'])::text,'UTF8'));
    IF d.id IS NOT NULL AND d.request_digest<>signature THEN RETURN '{"error":"conflict"}'; END IF;
    IF p_mode='commit' AND d.preview_id IS DISTINCT FROM (p_input->>'previewId')::uuid THEN RETURN '{"error":"conflict"}'; END IF;
    IF d.receipt_state='expired' THEN RETURN '{"error":"expired"}'; END IF;
    IF d.receipt_state IS NOT NULL AND d.receipt_state<>'previewed' AND
       (p_mode='preview' OR d.receipt_state<>'applied') THEN RETURN '{"error":"conflict"}'; END IF;
  END IF;

  IF p_mode<>'receipt_all' AND (d.id IS NULL OR d.receipt_state='previewed') THEN
    IF p_input?'ticket' THEN
      PERFORM 1 FROM ops.tickets t WHERE t.id=ticket_id_input AND t.version=ticket_revision
        AND t.status IN ('new','in_review','waiting')
        AND ((t.target_type='account' AND t.target_id=owner_id::text)
          OR (t.target_type=kind AND t.target_id=subject::text)) FOR UPDATE;
      IF NOT FOUND THEN RETURN '{"error":"stale_record"}'; END IF;
    END IF;
    SELECT * INTO a FROM public.creator_accounts WHERE id=owner_id FOR UPDATE;
    IF NOT FOUND OR a.handle IS NULL OR a.status='deleted' THEN RETURN '{"error":"not_found"}'; END IF;
    SELECT user_id INTO manager FROM public.account_memberships WHERE account_id=owner_id FOR SHARE;
    IF manager IS NULL OR NOT EXISTS(SELECT FROM ops.admin_account_state(owner_id) WHERE manager_state='connected')
      THEN RETURN '{"error":"conflict"}'; END IF;
    IF kind='profile' THEN
      IF subject<>owner_id THEN RETURN '{"error":"not_found"}'; END IF;
      current_revision:=a.revision::text;
    ELSIF kind='recommendation' THEN
      SELECT revision::text INTO current_revision FROM public.recommendations WHERE id=subject AND account_id=owner_id FOR UPDATE;
    ELSE
      SELECT revision::text INTO current_revision FROM public.collections WHERE id=subject AND account_id=owner_id
        AND (category='guides')=(kind='guide') FOR UPDATE;
    END IF;
    IF current_revision IS NULL THEN RETURN '{"error":"not_found"}'; END IF;
    IF current_revision IS DISTINCT FROM p_input#>>'{target,version}' THEN RETURN '{"error":"stale_record"}'; END IF;
    IF operation='restore' THEN
      SELECT * INTO h FROM ops.visibility_holds WHERE id=(change->>'holdId')::uuid
        AND target_id=subject AND target_type=kind AND owner_account_id=owner_id FOR UPDATE;
      IF NOT FOUND OR h.released_at IS NOT NULL OR h.version::text IS DISTINCT FROM change->>'holdVersion'
        THEN RETURN '{"error":"stale_record"}'; END IF;
    END IF;
    projection:=jsonb_build_object('type',CASE WHEN kind='profile' THEN 'account' ELSE kind END,
      'id',subject,'version',current_revision);
    SELECT (v->>'guestVisible')::boolean,v->>'path' INTO before_visible,path
      FROM ops.admin_guest_view(projection) v;
    IF before_visible IS NULL OR (operation='hide' AND NOT before_visible) THEN RETURN '{"error":"conflict"}'; END IF;

    -- Freeze the target's ownership and impact, without exposing private titles.
    SELECT count(*) INTO others FROM ops.visibility_holds WHERE owner_account_id=owner_id
      AND released_at IS NULL AND id IS DISTINCT FROM h.id;
    SELECT count(*),coalesce(jsonb_agg(jsonb_build_array(i.collection_id,i.recommendation_id)
      ORDER BY i.collection_id,i.recommendation_id),'[]') INTO affected,scope_rows
      FROM public.collection_items i WHERE i.account_id=owner_id AND
        (kind='profile' OR (kind='recommendation' AND i.recommendation_id=subject)
          OR (kind IN ('list','guide') AND i.collection_id=subject));
    IF kind='profile' THEN
      SELECT array_agg(id ORDER BY id) INTO parent_ids FROM public.collections WHERE account_id=owner_id;
    END IF;
    scope_digest:=sha256(convert_to(jsonb_build_array(manager,a.revision,a.handle,before_visible,path,scope_rows,parent_ids,
      (SELECT jsonb_agg(id ORDER BY id) FROM ops.visibility_holds WHERE owner_account_id=owner_id AND released_at IS NULL))::text,'UTF8'));
    IF d.id IS NOT NULL AND d.moderation_scope IS DISTINCT FROM scope_digest THEN RETURN '{"error":"stale_record"}'; END IF;
    SELECT * INTO STRICT auth FROM ops.require_admin_session(p_grant,p_version,p_session,p_generation,p_token,p_environment,p_request);
    stamp:=clock_timestamp();
    IF d.preview_expires_at<=stamp THEN
      UPDATE ops.actions SET receipt_state='expired',completed_at=stamp,preview_ciphertext=NULL,outcome_code='expired' WHERE id=d.id;
      RETURN '{"error":"expired"}';
    END IF;
    IF auth.verified_at+interval '5 minutes'<=stamp THEN RETURN '{"error":"verification_required"}'; END IF;
    IF p_mode='preview' THEN
      summary:=CASE WHEN operation='hide' THEN 'Hide this '||kind||' from guests. Review in seven days. '
        ELSE 'Release only this restriction. Other visibility rules still apply. ' END ||
        CASE WHEN kind='profile' THEN coalesce(cardinality(parent_ids),0)||' lists and guides. ' ELSE '' END ||
        affected||' recommendation placements in scope. '||others||' other restrictions on this account. '||
        'Other authors and original content stay unchanged.'||coalesce(' Public path '||path,'');
      IF d.id IS NULL THEN
        INSERT INTO ops.actions(id,actor_grant_id,grant_version,session_id,session_generation,request_key,
          digest_version,preview_ciphertext,request_digest,action_type,reason_code,preview_id,preview_expires_at,
          target_type,target_id,expected_target_version,subject_uuid,created_at,explanation_ciphertext,explanation_erase_after,
          selected_hold_id,selected_hold_version,reverses_action_id,moderation_scope,ticket_id,expected_ticket_version)
        VALUES((p_input->>'actionId')::uuid,p_grant,p_version,p_session,p_generation,k,
          1,decode(p_input->>'ciphertext','hex'),signature,operation,'moderation',gen_random_uuid(),
          least(stamp+interval '5 minutes',auth.verified_at+interval '5 minutes',auth.idle_expires_at,auth.expires_at),
          kind,subject::text,current_revision,subject,stamp,decode(p_input->>'noteCiphertext','hex'),
          CASE WHEN p_input->>'noteCiphertext' IS NOT NULL THEN stamp+interval '30 days' END,
          h.id,h.version,h.imposed_by_action_id,scope_digest,ticket_id_input,ticket_revision) RETURNING * INTO STRICT d;
      END IF;
      RETURN jsonb_build_object('requestKey',k,'previewId',d.preview_id,'expiresAt',d.preview_expires_at,
        'summary',summary,'confirmation',a.handle);
    END IF;
    IF p_input->>'confirmation' IS DISTINCT FROM a.handle THEN RETURN '{"error":"invalid_input"}'; END IF;
    UPDATE ops.actions SET receipt_state='pending',requested_at=stamp,verified_at=auth.verified_at
      WHERE id=d.id RETURNING * INTO STRICT d;
    UPDATE ops.actions SET receipt_state='applied',completed_at=clock_timestamp(),preview_ciphertext=NULL,outcome_code='applied'
      WHERE id=d.id RETURNING * INTO STRICT d;
    IF operation='hide' THEN
      INSERT INTO ops.visibility_holds(target_type,target_id,owner_account_id,imposed_by_action_id,
        reason_code,owner_notice_code,imposed_at,review_due_at,ticket_id)
      VALUES(kind,subject,owner_id,d.id,'moderation','under_review',stamp,stamp+interval '7 days',d.ticket_id)
      RETURNING * INTO STRICT h;
    ELSE
      UPDATE ops.visibility_holds SET released_at=stamp,released_by_action_id=d.id
        WHERE id=h.id AND version=h.version AND released_at IS NULL RETURNING * INTO STRICT h;
    END IF;
    SELECT (ops.admin_guest_view(projection)->>'guestVisible')::boolean INTO after_visible;
    IF after_visible IS NULL OR (operation='hide' AND after_visible) THEN RAISE EXCEPTION 'Unexpected visibility'; END IF;
    INSERT INTO ops.audit_events(environment,actor,actor_grant_id,action_id,request_id,event_type,target_type,target_ref,
      account_scope_ref,reason_code,outcome_code,prior_state_code,resulting_state_code,occurred_at,ticket_id)
    VALUES(p_environment,'founder',p_grant,d.id,p_request,'decision_applied',kind,subject::text,
      sha256(convert_to('account:'||owner_id::text,'UTF8')),d.reason_code,d.outcome_code,
      CASE WHEN before_visible THEN 'visible' ELSE 'hidden' END,
      CASE WHEN after_visible THEN 'visible' ELSE 'hidden' END,d.completed_at,d.ticket_id);
    IF NOT FOUND THEN RAISE EXCEPTION 'Missing decision audit'; END IF;
  END IF;
  PERFORM ops.require_admin_session(p_grant,p_version,p_session,p_generation,p_token,p_environment,p_request);
  RETURN jsonb_build_object('requestKey',k,'state',d.receipt_state,
    'receiptId',CASE WHEN d.completed_at IS NOT NULL THEN d.id END,
    'target',jsonb_build_object('type',d.target_type,'id',d.target_id,'version',d.expected_target_version),
    'at',coalesce(d.completed_at,d.created_at),'outcome',coalesce(d.outcome_code,d.receipt_state));
END;
$$;
REVOKE ALL ON FUNCTION ops.admin_moderation(uuid,bigint,uuid,bigint,bytea,text,uuid,text,jsonb) FROM PUBLIC;

-- Preserve the existing account implementation without creating a second
-- privileged entry point. Carry forward only the provisioned command grant.
ALTER FUNCTION ops.admin_decision(uuid,bigint,uuid,bigint,bytea,text,uuid,text,jsonb) RENAME TO admin_account_decision;
ALTER FUNCTION ops.admin_account_decision(uuid,bigint,uuid,bigint,bytea,text,uuid,text,jsonb) SECURITY INVOKER;

CREATE FUNCTION ops.admin_decision(
  p_grant uuid,p_version bigint,p_session uuid,p_generation bigint,p_token bytea,
  p_environment text,p_request uuid,p_mode text,p_input jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF p_environment IS DISTINCT FROM 'test' THEN RETURN '{"error":"invalid_input"}'; END IF;
  PERFORM ops.require_admin_session(p_grant,p_version,p_session,p_generation,p_token,p_environment,p_request);
  IF p_mode='receipt_all' AND EXISTS(SELECT FROM ops.actions WHERE request_key=(p_input->>'requestKey')::uuid
      AND target_type='account') THEN p_mode:='receipt'; END IF;
  IF p_mode IN ('verify_visibility','review_hold','receipt_all') OR
     (p_mode IN ('preview','commit') AND p_input->>'action' IN ('hide','restore')) THEN
    RETURN ops.admin_moderation(p_grant,p_version,p_session,p_generation,p_token,p_environment,p_request,p_mode,p_input);
  END IF;
  RETURN ops.admin_account_decision(p_grant,p_version,p_session,p_generation,p_token,p_environment,p_request,p_mode,p_input);
END;
$$;
REVOKE ALL ON FUNCTION ops.admin_decision(uuid,bigint,uuid,bigint,bytea,text,uuid,text,jsonb) FROM PUBLIC;
DO $move$
BEGIN
  IF EXISTS(SELECT FROM pg_catalog.pg_proc p CROSS JOIN LATERAL pg_catalog.aclexplode(p.proacl) acl
      JOIN pg_catalog.pg_roles r ON r.oid=acl.grantee
      WHERE p.oid='ops.admin_account_decision(uuid,bigint,uuid,bigint,bytea,text,uuid,text,jsonb)'::regprocedure
        AND r.rolname='ops_command' AND acl.privilege_type='EXECUTE') THEN
    REVOKE EXECUTE ON FUNCTION ops.admin_account_decision(uuid,bigint,uuid,bigint,bytea,text,uuid,text,jsonb) FROM ops_command;
    GRANT EXECUTE ON FUNCTION ops.admin_decision(uuid,bigint,uuid,bigint,bytea,text,uuid,text,jsonb) TO ops_command;
  END IF;
END $move$;

-- Guard notices with the same verified creator session as personal support.
-- Keep the existing requester contract and privileges on the public entry.
ALTER FUNCTION ops.requester_support(text,text,text,text,uuid,jsonb) RENAME TO requester_thread;
ALTER FUNCTION ops.requester_thread(text,text,text,text,uuid,jsonb) SECURITY INVOKER;
CREATE FUNCTION ops.requester_support(p_env text,p_user text,p_session text,p_op text,p_request uuid,p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  gate jsonb;
  result jsonb;
BEGIN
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
REVOKE ALL ON FUNCTION ops.requester_support(text,text,text,text,uuid,jsonb) FROM PUBLIC;
DO $move$
BEGIN
  IF EXISTS(SELECT FROM pg_catalog.pg_proc p CROSS JOIN LATERAL pg_catalog.aclexplode(p.proacl) acl
      JOIN pg_catalog.pg_roles r ON r.oid=acl.grantee
      WHERE p.oid='ops.requester_thread(text,text,text,text,uuid,jsonb)'::regprocedure
        AND r.rolname='ops_support' AND acl.privilege_type='EXECUTE') THEN
    REVOKE EXECUTE ON FUNCTION ops.requester_thread(text,text,text,text,uuid,jsonb) FROM ops_support;
    GRANT EXECUTE ON FUNCTION ops.requester_support(text,text,text,text,uuid,jsonb) TO ops_support;
  END IF;
END $move$;

-- Same ticket routine as 0076, enforcing latest verification before resolution.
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
          sha256(scope||uuid_send(receipt)),payload,now_at);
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
  PERFORM ops.require_admin_session(p_grant,p_version,p_session,p_generation,p_token,p_env,p_request);
  RETURN answer;
END $$;
REVOKE ALL ON FUNCTION ops.founder_support(uuid,bigint,uuid,bigint,bytea,text,uuid,text,uuid,jsonb) FROM PUBLIC;


-- The review queue counts decisions, including overlapping restrictions and
-- targets that have since disappeared. Only the page of matching holds joins
-- the directory. Content titles and private inspection data stay out of this read.
CREATE OR REPLACE FUNCTION ops.admin_hold_page(p_filter jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  owner_id uuid := (p_filter->>'accountId')::uuid;
  wanted_id uuid := (p_filter->>'targetId')::uuid;
  kind text := p_filter->>'type';
  due_only boolean := coalesce(p_filter->>'status','active')='due';
  observed timestamptz := statement_timestamp();
  anchor_id uuid := split_part(p_filter->>'cursor','.',1)::uuid;
  anchor_version text := split_part(p_filter->>'cursor','.',2);
  anchor_due timestamptz;
  result jsonb;
BEGIN
  IF p_filter - ARRAY['status','type','accountId','targetId','cursor'] <> '{}'::jsonb
    OR EXISTS (SELECT FROM jsonb_each(p_filter) WHERE jsonb_typeof(value)<>'string')
    OR p_filter->>'status' NOT IN ('active','due')
    OR kind NOT IN ('profile','list','guide','recommendation')
    OR (anchor_id IS NOT NULL AND (anchor_version !~ '^[1-9][0-9]{0,18}$'
      OR lower(p_filter->>'cursor') <> anchor_id::text||'.'||anchor_version))
    OR (wanted_id IS NOT NULL AND (owner_id IS NULL OR kind IS NULL)) THEN
    RAISE EXCEPTION 'Invalid hold filters' USING ERRCODE='22023';
  END IF;

  -- A decision can be released between requests. Its deadline still anchors
  -- the next page, without including the released decision in the total.
  -- A renewal moves the boundary. Require a restart before showing more rows.
  IF anchor_id IS NOT NULL THEN
    SELECT h.review_due_at INTO anchor_due FROM ops.visibility_holds h
    WHERE h.id=anchor_id AND h.version::text=anchor_version AND (NOT due_only OR h.review_due_at<=observed)
      AND (owner_id IS NULL OR h.owner_account_id=owner_id)
      AND (kind IS NULL OR h.target_type=kind)
      AND (wanted_id IS NULL OR h.target_id=wanted_id);
    IF NOT FOUND THEN RETURN '{"error":"stale_record"}'::jsonb; END IF;
  END IF;

  WITH matching AS NOT MATERIALIZED (
    SELECT h.id,h.target_type,h.target_id,h.owner_account_id,h.version,h.review_due_at,h.imposed_at
    FROM ops.visibility_holds h
    WHERE h.released_at IS NULL AND (NOT due_only OR h.review_due_at<=observed)
      AND (owner_id IS NULL OR h.owner_account_id=owner_id)
      AND (kind IS NULL OR h.target_type=kind)
      AND (wanted_id IS NULL OR h.target_id=wanted_id)
  ), page AS MATERIALIZED (
    SELECT * FROM matching
    WHERE anchor_id IS NULL OR (review_due_at,id)>(anchor_due,anchor_id)
    ORDER BY review_due_at,id LIMIT 26
  ), rows AS (
    SELECT h.review_due_at,h.id,jsonb_build_object(
      'id',h.id,'version',h.version::text,'type',h.target_type,'targetId',h.target_id,
      'targetVersion',CASE WHEN h.target_type='profile' AND a.id=h.target_id THEN a.revision::text ELSE coalesce(c.revision,r.revision)::text END,
      'imposedAt',h.imposed_at,'reviewDueAt',h.review_due_at,'due',h.review_due_at<=observed,
      'account',CASE WHEN a.id IS NOT NULL THEN jsonb_build_object(
        'id',a.id,'name',coalesce(a.display_name,a.handle,'Unnamed account'),
        'type',a.account_type,'handle',a.handle) END,
      'available',CASE h.target_type WHEN 'profile' THEN a.id IS NOT NULL AND a.id=h.target_id
        WHEN 'recommendation' THEN r.id IS NOT NULL ELSE c.id IS NOT NULL END,
      'category',coalesce(c.category,r.category)) AS item
    FROM (SELECT * FROM page ORDER BY review_due_at,id LIMIT 25) h
    LEFT JOIN public.creator_accounts a ON a.id=h.owner_account_id AND a.status<>'deleted'
    LEFT JOIN public.collections c ON h.target_type IN ('list','guide')
      AND c.id=h.target_id AND c.account_id=a.id AND (c.category='guides')=(h.target_type='guide')
    LEFT JOIN public.recommendations r ON h.target_type='recommendation'
      AND r.id=h.target_id AND r.account_id=a.id
  )
  SELECT jsonb_build_object('asOf',observed,'coverage','complete',
    'total',(SELECT count(*) FROM matching),
    'items',coalesce(jsonb_agg(item ORDER BY review_due_at,id),'[]'::jsonb),
    'next',CASE WHEN (SELECT count(*) FROM page)>25
      THEN (SELECT id::text||'.'||version::text FROM page ORDER BY review_due_at,id OFFSET 24 LIMIT 1) END)
  INTO result FROM rows;
  -- Resume an interrupted check only on the exact record, including after release.
  -- Never include action references in the general review queue.
  IF wanted_id IS NOT NULL AND NOT due_only AND anchor_id IS NULL THEN
    result:=result || coalesce((SELECT jsonb_build_object('unverifiedActionId',d.id)
    FROM ops.actions d
      JOIN ops.visibility_holds h ON h.owner_account_id=owner_id AND h.target_type=kind AND h.target_id=wanted_id
        AND d.id=coalesce(h.released_by_action_id,h.imposed_by_action_id)
    WHERE d.receipt_state='applied' AND d.moderation_scope IS NOT NULL
      AND (SELECT e.outcome_code FROM ops.audit_events e WHERE e.action_id=d.id
        AND e.event_type='visibility_verified' ORDER BY e.occurred_at DESC,e.id DESC LIMIT 1)
        IS DISTINCT FROM 'verified'
    ORDER BY d.completed_at DESC,d.id DESC LIMIT 1),'{}'::jsonb);
  END IF;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION ops.admin_hold_page(jsonb) FROM PUBLIC;
