-- Private, empty collection drafts for the test founder. Undo uses the same
-- retention store and exact applied graph proof as the collection action pilot.
ALTER TABLE ops.actions DROP CONSTRAINT actions_action_type_check;
ALTER TABLE ops.actions ADD CONSTRAINT actions_action_type_check CHECK (action_type IN (
  'revoke_sessions','connect','disconnect','reconnect','replace_login','hide','restore','edit_profile',
  'change_type','change_handle','deactivate_account','reactivate_account','schedule_account_deletion',
  'cancel_account_deletion','suspend','reinstate','create_draft','archive_draft','review_unclaimed',
  'publish_unclaimed','unpublish_unclaimed','correct_unclaimed','remove_unclaimed','verify',
  'revoke_verification','content_edit','content_archive','content_undo','content_publish','content_unpublish','content_create'
));
ALTER TABLE ops.actions DROP CONSTRAINT actions_content_scope_check;
ALTER TABLE ops.actions ADD CONSTRAINT actions_content_scope_check CHECK (
  CASE WHEN action_type IN ('content_edit','content_archive','content_undo','content_publish','content_unpublish','content_create') THEN
    content_owner_id IS NOT NULL AND subject_uuid IS NOT NULL
    AND (target_type IN ('list','guide')
      OR (target_type='recommendation' AND action_type IN ('content_edit','content_undo')))
    AND content_confirmation_digest IS NOT NULL AND octet_length(content_confirmation_digest)=32
    AND (content_receipt IS NOT NULL)=(receipt_state='applied')
    AND (action_type='content_undo')=(reverses_action_id IS NOT NULL)
  ELSE num_nonnulls(content_owner_id,content_confirmation_digest,content_prepared_xid,content_receipt)=0 END
);

CREATE FUNCTION ops.admin_content_creation(
  p_grant uuid,p_version bigint,p_session uuid,p_generation bigint,p_token bytea,
  p_environment text,p_request uuid,p_mode text,p_input jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  auth record;
  owner_account public.creator_accounts%ROWTYPE;
  target public.collections%ROWTYPE;
  decision ops.actions%ROWTYPE;
  creation ops.actions%ROWTYPE;
  retained ops.content_revisions%ROWTYPE;
  owner_id uuid;
  subject uuid;
  kind text;
  category_name text;
  slug_name text;
  action_key uuid;
  change jsonb;
  operation text;
  reason text;
  scope_version text;
  fingerprint bytea;
  handle_digest bytea;
  graph_digest bytea;
  undo_available boolean:=false;
  stamp timestamptz;
  deadline timestamptz;
  result jsonb;
  constraint_name_input text;
BEGIN
  IF p_environment IS DISTINCT FROM 'test' THEN RETURN '{"error":"not_found"}'; END IF;
  SELECT * INTO STRICT auth FROM ops.require_admin_session(p_grant,p_version,p_session,p_generation,p_token,p_environment,p_request);
  IF p_mode='locate' THEN
    SELECT jsonb_build_object('accountId',a.content_owner_id,'id',a.subject_uuid,'type',a.target_type) INTO result
    FROM ops.audit_events e JOIN ops.actions a ON (a.id,a.request_key)=(e.action_id,e.request_key)
    JOIN public.creator_accounts o ON o.id=a.content_owner_id AND o.status<>'deleted'
    JOIN public.collections c ON (c.id,c.account_id)=(a.subject_uuid,a.content_owner_id)
    WHERE e.id=(p_input->>'eventId')::uuid AND e.environment=p_environment
      AND a.receipt_state='applied' AND a.action_type='content_create' AND e.actor='founder'
      AND e.event_type='decision_applied' AND (e.target_type,e.target_ref)=(a.target_type,a.target_id)
      AND (c.category='guides')=(a.target_type='guide');
    RETURN coalesce(result,'{"error":"not_found"}');
  END IF;
  owner_id:=(p_input->>'accountId')::uuid;
  subject:=(p_input->>'id')::uuid;
  kind:=p_input->>'type';
  IF (p_mode IN ('status','preview','prepare','apply') AND kind IN ('list','guide')
    AND owner_id IS NOT NULL AND subject IS NOT NULL) IS NOT TRUE THEN RETURN '{"error":"invalid_input"}'; END IF;

  IF p_mode<>'status' THEN
    change:=p_input->'change';
    operation:=change->>'type';
    reason:=p_input->>'reason';
    scope_version:=p_input->>'version';
    action_key:=(p_input->>'requestKey')::uuid;
    IF (action_key IS NOT NULL AND reason IN ('correction','support','moderation')
      AND operation IN ('create','undo_create') AND p_input->>'digest' ~ '^[a-f0-9]{64}$'
      AND scope_version ~ '^[1-9][0-9]{0,18}$') IS NOT TRUE THEN RETURN '{"error":"invalid_input"}'; END IF;
    IF operation='create' THEN
      category_name:=change->>'category';
      slug_name:=change->>'slug';
      IF (change-'type'-'category'-'slug'-'title'-'description'='{}'::jsonb
        AND category_name IN ('places','guides','movies','books','games','apps','products','people')
        AND (category_name='guides')=(kind='guide')
        AND jsonb_typeof(change->'slug')='string' AND length(slug_name)<=200
        AND slug_name ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND NOT (category_name='places' AND slug_name='map')
        AND jsonb_typeof(change->'title')='string' AND length(btrim(change->>'title')) BETWEEN 1 AND 200
        AND length(change->>'title')<=200 AND (jsonb_typeof(change->'description')='null' OR
          (jsonb_typeof(change->'description')='string' AND length(change->>'description')<=5000))) IS NOT TRUE
        THEN RETURN '{"error":"invalid_input"}'; END IF;
    ELSIF (change-'type'-'revisionId'='{}'::jsonb AND (change->>'revisionId')::uuid IS NOT NULL) IS NOT TRUE THEN
      RETURN '{"error":"invalid_input"}';
    END IF;
    fingerprint:=sha256(convert_to(jsonb_build_array(owner_id,subject,kind,scope_version,change,reason,p_input->>'digest')::text,'UTF8'));
    PERFORM pg_advisory_xact_lock(hashtextextended('ops.decision:'||action_key,0));
    SELECT * INTO decision FROM ops.actions WHERE request_key=action_key FOR UPDATE;
    IF decision.id IS NOT NULL AND
      ((decision.actor_grant_id,decision.grant_version,decision.session_id,decision.session_generation)
        IS DISTINCT FROM (p_grant,p_version,p_session,p_generation)
        OR (operation='create' AND decision.action_type<>'content_create')
        OR (operation='undo_create' AND NOT EXISTS(SELECT FROM ops.actions a
          WHERE a.id=decision.reverses_action_id AND a.action_type='content_create'))) THEN RETURN '{"error":"not_found"}'; END IF;
    IF decision.id IS NULL AND p_mode<>'preview' THEN RETURN '{"error":"not_found"}'; END IF;
    IF decision.id IS NOT NULL AND decision.request_digest<>fingerprint THEN RETURN '{"error":"conflict"}'; END IF;
    IF p_mode<>'preview' THEN
      IF (p_input->>'previewId')::uuid IS DISTINCT FROM decision.preview_id THEN RETURN '{"error":"conflict"}'; END IF;
      IF sha256(convert_to(p_input->>'confirmation','UTF8')) IS DISTINCT FROM decision.content_confirmation_digest
        THEN RETURN '{"error":"invalid_input"}'; END IF;
      IF decision.receipt_state='applied' THEN
        RETURN CASE WHEN p_mode='prepare' THEN jsonb_build_object('receipt',decision.content_receipt) ELSE decision.content_receipt END;
      END IF;
    END IF;
    IF decision.receipt_state='expired' OR decision.preview_expires_at<=clock_timestamp() THEN RETURN '{"error":"expired"}'; END IF;
    IF decision.id IS NOT NULL AND decision.receipt_state<>'previewed' THEN RETURN '{"error":"conflict"}'; END IF;
    IF p_mode='apply' AND decision.content_prepared_xid IS DISTINCT FROM pg_current_xact_id() THEN RETURN '{"error":"conflict"}'; END IF;
  END IF;

  SELECT * INTO owner_account FROM public.creator_accounts WHERE id=owner_id AND status<>'deleted' FOR UPDATE;
  IF NOT FOUND THEN RETURN '{"error":"not_found"}'; END IF;
  IF operation='create' THEN
    IF owner_account.status<>'active' OR owner_account.handle IS NULL THEN RETURN '{"error":"not_found"}'; END IF;
    IF owner_account.revision::text<>scope_version THEN RETURN '{"error":"conflict"}'; END IF;
    -- Match creator creation's account -> category -> aggregate lock order.
    PERFORM pg_advisory_xact_lock(44031,hashtext(owner_id::text||':'||category_name));
    IF EXISTS(SELECT FROM public.collections c WHERE c.id=subject OR
      (c.account_id=owner_id AND c.category=category_name AND c.slug=slug_name AND c.archived_at IS NULL))
      OR EXISTS(SELECT FROM public.collection_slug_redirects r
        WHERE r.account_id=owner_id AND r.category=category_name AND r.old_slug=slug_name)
      THEN RETURN '{"error":"conflict"}'; END IF;
  ELSE
    SELECT a.* INTO creation FROM ops.actions a JOIN ops.admin_grants g ON g.id=a.actor_grant_id
    WHERE a.subject_uuid=subject AND a.content_owner_id=owner_id AND a.target_type=kind AND a.target_id=subject::text
      AND a.action_type='content_create' AND a.receipt_state='applied' AND g.environment=p_environment
    ORDER BY a.completed_at DESC,a.id LIMIT 1;
    IF NOT FOUND THEN RETURN '{"error":"not_found"}'; END IF;
    SELECT c.category INTO category_name FROM public.collections c WHERE c.id=subject AND c.account_id=owner_id
      AND (c.category='guides')=(kind='guide');
    IF NOT FOUND THEN RETURN '{"error":"not_found"}'; END IF;
    PERFORM pg_advisory_xact_lock(44031,hashtext(owner_id::text||':'||category_name));
    SELECT * INTO target FROM public.collections c WHERE c.id=subject AND c.account_id=owner_id
      AND c.category=category_name FOR UPDATE;
    IF NOT FOUND THEN RETURN '{"error":"conflict"}'; END IF;
    SELECT * INTO retained FROM ops.content_revisions r WHERE r.action_id=creation.id
      AND r.account_id=owner_id AND r.target_id=subject AND r.target_type=kind FOR SHARE;
    IF retained.id IS NOT NULL AND owner_account.status='active' AND owner_account.revision::text=creation.expected_target_version
      AND owner_account.handle IS NOT NULL AND target.archived_at IS NULL
      AND target.publication_state='draft' AND target.visibility='private'
      AND NOT EXISTS(SELECT FROM ops.actions a WHERE a.reverses_action_id=creation.id AND a.action_type='content_undo' AND a.receipt_state='applied')
      AND NOT EXISTS(SELECT FROM public.place_pin_drafts d WHERE d.account_id=owner_id AND d.collection_id=subject)
      AND NOT EXISTS(SELECT FROM ops.visibility_holds h WHERE h.owner_account_id=owner_id AND h.released_at IS NULL
        AND ((h.target_type=kind AND h.target_id=subject) OR (h.target_type='profile' AND h.target_id=owner_id))) THEN
      graph_digest:=sha256(convert_to((ops.content_action_snapshot(target,kind)-'categoryPinRevision')::text,'UTF8'));
      undo_available:=retained.applied_graph_digest=graph_digest;
    END IF;
    IF p_mode='status' THEN
      RETURN jsonb_build_object('id',subject,'version',target.revision::text,'archived',target.archived_at IS NOT NULL,
        'publication',target.publication_state,'canPublish',false,'canUnpublish',false,'undo',CASE
          WHEN undo_available AND retained.expires_at>clock_timestamp() THEN
            jsonb_build_object('revisionId',retained.id,'expiresAt',retained.expires_at,'creation',true) END);
    END IF;
    IF change->>'revisionId' IS DISTINCT FROM creation.content_receipt->>'revisionId' THEN RETURN '{"error":"not_found"}'; END IF;
    IF retained.id IS NULL OR retained.expires_at<=clock_timestamp() THEN RETURN '{"error":"expired"}'; END IF;
    IF undo_available IS NOT TRUE OR target.revision::text<>scope_version THEN RETURN '{"error":"conflict"}'; END IF;
    slug_name:=target.slug;
  END IF;

  handle_digest:=sha256(convert_to(owner_account.handle,'UTF8'));
  IF decision.id IS NOT NULL AND decision.content_confirmation_digest IS DISTINCT FROM handle_digest THEN RETURN '{"error":"conflict"}'; END IF;
  SELECT * INTO STRICT auth FROM ops.require_admin_session(p_grant,p_version,p_session,p_generation,p_token,p_environment,p_request);
  stamp:=clock_timestamp();
  IF decision.preview_expires_at<=stamp OR retained.expires_at<=stamp THEN RETURN '{"error":"expired"}'; END IF;
  IF auth.verified_at+interval '5 minutes'<=stamp THEN RETURN '{"error":"verification_required"}'; END IF;
  IF p_mode='preview' THEN
    IF decision.id IS NULL THEN
      IF ((p_input->>'actionId')::uuid IS NOT NULL AND p_input->>'ciphertext' ~ '^(?:[a-f0-9]{2})+$'
        AND length(p_input->>'ciphertext') BETWEEN 66 AND 65536) IS NOT TRUE THEN RETURN '{"error":"invalid_input"}'; END IF;
      IF EXISTS(SELECT FROM ops.audit_events WHERE request_key=action_key) THEN RETURN '{"error":"conflict"}'; END IF;
      deadline:=least(stamp+interval '5 minutes',auth.verified_at+interval '5 minutes',auth.idle_expires_at,auth.expires_at,retained.expires_at);
      INSERT INTO ops.actions(id,actor_grant_id,grant_version,session_id,session_generation,request_key,
        digest_version,preview_ciphertext,request_digest,action_type,reason_code,preview_id,preview_expires_at,
        target_type,target_id,expected_target_version,subject_uuid,content_owner_id,content_confirmation_digest,reverses_action_id,created_at)
      VALUES((p_input->>'actionId')::uuid,p_grant,p_version,p_session,p_generation,action_key,1,decode(p_input->>'ciphertext','hex'),
        fingerprint,CASE WHEN operation='create' THEN 'content_create' ELSE 'content_undo' END,reason,gen_random_uuid(),
        deadline,kind,subject::text,scope_version,subject,owner_id,handle_digest,creation.id,stamp) RETURNING * INTO STRICT decision;
    END IF;
    RETURN jsonb_build_object('requestKey',action_key,'previewId',decision.preview_id,'expiresAt',decision.preview_expires_at,
      'confirmation',owner_account.handle,'targetTitle',coalesce(target.title,change->>'title'),'targetSlug',slug_name,'targetCategory',category_name,
      'summary',CASE WHEN operation='create' THEN 'Create an empty private '||kind||' draft for this account.'
        ELSE 'Archive this private '||kind||' draft and release its URL slug.' END);
  END IF;
  IF p_mode='prepare' THEN
    UPDATE ops.actions SET content_prepared_xid=pg_current_xact_id() WHERE id=decision.id;
    RETURN jsonb_build_object('actionId',decision.id,'capturedAt',transaction_timestamp());
  END IF;
  IF operation='create' AND ((p_input->>'revisionId')::uuid IS NOT NULL
    AND p_input->>'beforeCiphertext' ~ '^(?:[a-f0-9]{2})+$' AND length(p_input->>'beforeCiphertext') BETWEEN 66 AND 4096)
    IS NOT TRUE THEN RETURN '{"error":"invalid_input"}'; END IF;

  UPDATE ops.actions SET receipt_state='pending',requested_at=stamp,verified_at=auth.verified_at WHERE id=decision.id;
  IF operation='create' THEN
    INSERT INTO public.collections(id,account_id,category,title,slug,description,visibility,publication_state,display_order)
    SELECT subject,owner_id,category_name,change->>'title',slug_name,change->>'description','private','draft',
      coalesce(max(c.display_order)+1,0) FROM public.collections c WHERE c.account_id=owner_id AND c.category=category_name
    RETURNING * INTO STRICT target;
    IF category_name='places' THEN
      INSERT INTO public.place_collection_details(collection_id,account_id,location_snapshot) VALUES(subject,owner_id,'{}');
      -- Run the location guard before returning to the restricted caller.
      SET CONSTRAINTS public.place_collection_details_guard IMMEDIATE;
      SET CONSTRAINTS public.place_collection_details_guard DEFERRED;
    ELSIF category_name='guides' THEN
      INSERT INTO public.guide_collection_details(collection_id,account_id) VALUES(subject,owner_id);
    END IF;
    graph_digest:=sha256(convert_to((ops.content_action_snapshot(target,kind)-'categoryPinRevision')::text,'UTF8'));
    INSERT INTO ops.content_revisions(id,account_id,action_id,target_type,target_id,target_version,before_ciphertext,
      captured_at,expires_at,restore_digest,applied_graph_digest)
    VALUES((p_input->>'revisionId')::uuid,owner_id,decision.id,kind,subject,target.revision::text,decode(p_input->>'beforeCiphertext','hex'),
      transaction_timestamp(),transaction_timestamp()+interval '720 hours',sha256(convert_to('absent','UTF8')),graph_digest);
  ELSE
    UPDATE public.collections c SET archived_at=stamp,revision=c.revision+1,updated_at=stamp
    WHERE c.id=subject AND c.account_id=owner_id RETURNING * INTO STRICT target;
  END IF;
  result:=jsonb_build_object('requestKey',action_key,'actionId',decision.id,'state','applied','id',subject,'version',target.revision::text,
    'archived',target.archived_at IS NOT NULL,'publication',target.publication_state);
  IF operation='create' THEN result:=result||jsonb_build_object('revisionId',(p_input->>'revisionId')::uuid); END IF;
  UPDATE ops.actions SET receipt_state='applied',completed_at=clock_timestamp(),preview_ciphertext=NULL,
    content_prepared_xid=NULL,content_receipt=result,outcome_code='applied' WHERE id=decision.id;
  INSERT INTO ops.audit_events(environment,actor,actor_grant_id,action_id,request_id,request_key,event_type,target_type,target_ref,
    account_scope_ref,reason_code,outcome_code,prior_state_code,resulting_state_code)
  VALUES(p_environment,'founder',p_grant,decision.id,p_request,action_key,'decision_applied',kind,subject::text,
    sha256(convert_to('account:'||owner_id::text,'UTF8')),reason,'applied',CASE WHEN operation='create' THEN 'absent' ELSE 'draft' END,
    CASE WHEN operation='create' THEN 'draft' ELSE 'archived' END);
  RETURN result;
EXCEPTION
  WHEN invalid_text_representation OR invalid_parameter_value THEN RETURN '{"error":"invalid_input"}';
  WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS constraint_name_input = CONSTRAINT_NAME;
    IF constraint_name_input IN ('collections_live_slug_uq','collections_pkey','actions_request_key_key','actions_pkey',
      'content_revisions_pkey','one_applied_content_undo','audit_events_request_key_key') THEN RETURN '{"error":"conflict"}'; END IF;
    RAISE;
END;
$$;
REVOKE ALL ON FUNCTION ops.admin_content_creation(uuid,bigint,uuid,bigint,bytea,text,uuid,text,jsonb) FROM PUBLIC,music_runtime;
