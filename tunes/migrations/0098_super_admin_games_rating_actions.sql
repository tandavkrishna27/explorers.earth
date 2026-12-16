-- The recommendation pilot adds a private writer without changing the 0088
-- collection writer or its publication proof.
ALTER TABLE ops.actions
  DROP CONSTRAINT actions_content_scope_check,
  ADD COLUMN content_recommendation_graph_digest bytea,
  ADD CONSTRAINT actions_content_scope_check CHECK (
    CASE WHEN action_type IN ('content_edit','content_archive','content_undo','content_publish','content_unpublish') THEN
      content_owner_id IS NOT NULL AND subject_uuid IS NOT NULL
      AND (target_type IN ('list','guide')
        OR (target_type='recommendation' AND action_type IN ('content_edit','content_undo')))
      AND content_confirmation_digest IS NOT NULL AND octet_length(content_confirmation_digest)=32
      AND (content_receipt IS NOT NULL)=(receipt_state='applied')
      AND (action_type='content_undo')=(reverses_action_id IS NOT NULL)
    ELSE num_nonnulls(content_owner_id,content_confirmation_digest,content_prepared_xid,content_receipt)=0 END
  ),
  ADD CONSTRAINT actions_content_recommendation_graph_check CHECK (
    (target_type='recommendation' AND action_type IN ('content_edit','content_undo'))
      =(content_recommendation_graph_digest IS NOT NULL)
    AND (content_recommendation_graph_digest IS NULL OR octet_length(content_recommendation_graph_digest)=32)
  );

CREATE INDEX content_revisions_recommendation_target_idx
  ON ops.content_revisions(account_id,target_id,captured_at DESC,id)
  WHERE target_type='recommendation';

CREATE FUNCTION ops.content_game_rating_snapshot(p_target public.recommendations)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object(
    'target',jsonb_build_object('accountId',(p_target).account_id,'id',(p_target).id,'type','recommendation'),
    'revision',(p_target).revision::text,'record',to_jsonb(p_target)-'revision',
    'entity',(SELECT jsonb_build_object('id',e.id,'kind',e.kind,'origin',e.origin,'title',e.title,
      'factsVersion',e.facts_version::text,'gameDetails',to_jsonb(d))
      FROM public.entities e LEFT JOIN public.game_entity_details d ON d.entity_id=e.id
      WHERE e.id=(p_target).entity_id),
    'parents',coalesce((SELECT jsonb_agg(jsonb_build_object('id',c.id,'revision',c.revision::text,
      'position',i.display_order,'slug',c.slug,'category',c.category,'visibility',c.visibility,
      'publication',c.publication_state,'archivedAt',c.archived_at,'isSample',c.is_sample,
      'displayOrder',c.display_order,'pinOrder',c.pin_order,
      'guestVisible',EXISTS(SELECT FROM public.guest_collections g WHERE g.id=c.id AND g.account_id=c.account_id))
      ORDER BY c.id)
      FROM public.collection_items i JOIN public.collections c
        ON (c.id,c.account_id,c.category)=(i.collection_id,i.account_id,i.category)
      WHERE i.recommendation_id=(p_target).id AND i.account_id=(p_target).account_id AND i.category='games'),'[]'::jsonb),
    'categoryPublic',(SELECT s.is_public FROM public.account_category_settings s
      WHERE s.account_id=(p_target).account_id AND s.category='games'),
    'categoryPinRevision',(SELECT p.revision::text FROM public.account_category_pin_state p
      WHERE p.account_id=(p_target).account_id AND p.category='games'),
    'categoryPins',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.position,p.collection_id)
      FROM public.category_recommendation_pins p WHERE p.account_id=(p_target).account_id
        AND p.category='games' AND p.recommendation_id=(p_target).id),'[]'::jsonb),
    'holds',coalesce((SELECT jsonb_agg(jsonb_build_object('id',h.id,'version',h.version::text,
      'type',h.target_type,'target',h.target_id) ORDER BY h.id)
      FROM ops.visibility_holds h WHERE h.owner_account_id=(p_target).account_id AND h.released_at IS NULL
        AND ((h.target_type='profile' AND h.target_id=(p_target).account_id)
          OR (h.target_type='recommendation' AND h.target_id=(p_target).id)
          OR (h.target_type='list' AND EXISTS(SELECT FROM public.collection_items i
            WHERE i.account_id=(p_target).account_id AND i.recommendation_id=(p_target).id
              AND i.collection_id=h.target_id)))),'[]'::jsonb),
    'related',jsonb_build_object(
      'recommendation_display_overrides',coalesce((SELECT jsonb_agg(to_jsonb(o))
        FROM public.recommendation_display_overrides o WHERE o.account_id=(p_target).account_id
          AND o.recommendation_id=(p_target).id),'[]'::jsonb),
      'recommendation_taxonomy',coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.position,t.term_id)
        FROM public.recommendation_taxonomy t WHERE t.account_id=(p_target).account_id
          AND t.recommendation_id=(p_target).id),'[]'::jsonb),
      'recommendation_media',coalesce((SELECT jsonb_agg(to_jsonb(m) ORDER BY m.display_order,m.media_id)
        FROM public.recommendation_media m WHERE m.account_id=(p_target).account_id
          AND m.recommendation_id=(p_target).id),'[]'::jsonb),
      'book_recommendation_context','[]'::jsonb,'movie_recommendation_context','[]'::jsonb,
      'product_recommendation_context','[]'::jsonb,'place_recommendation_context','[]'::jsonb,
      'recommendation_book_covers','[]'::jsonb,'recommendation_movie_media','[]'::jsonb,
      'recommendation_app_screenshots','[]'::jsonb,'recommendation_place_photos','[]'::jsonb,
      'collection_place_pins','[]'::jsonb
    ),
    'mediaOriginals',coalesce((SELECT jsonb_agg(jsonb_build_object('id',a.id,'status',a.status,
      'purpose',a.purpose,'originalHash',encode(o.content_sha256,'hex'),'storageVersion',o.storage_version_id)
      ORDER BY a.id)
      FROM public.recommendation_media m JOIN public.media_assets a ON (a.id,a.account_id)=(m.media_id,m.account_id)
      JOIN public.media_objects o ON o.media_id=a.id AND o.variant='original' AND o.deleted_at IS NULL
      WHERE m.account_id=(p_target).account_id AND m.recommendation_id=(p_target).id),'[]'::jsonb)
  );
$$;

CREATE FUNCTION ops.content_game_rating_value_valid(p_value jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_typeof(p_value)='null' OR (jsonb_typeof(p_value)='number' AND p_value::text ~ '^(10|[1-9])$');
$$;

REVOKE ALL ON FUNCTION ops.content_game_rating_snapshot(public.recommendations),
  ops.content_game_rating_value_valid(jsonb) FROM PUBLIC,music_runtime;

CREATE FUNCTION ops.admin_recommendation_rating_action(
  p_grant uuid,p_version bigint,p_session uuid,p_generation bigint,p_token bytea,
  p_environment text,p_request uuid,p_mode text,p_input jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  auth record;
  owner_account public.creator_accounts%ROWTYPE;
  target public.recommendations%ROWTYPE;
  decision ops.actions%ROWTYPE;
  retained ops.content_revisions%ROWTYPE;
  owner_id uuid;
  subject uuid;
  request_key_input uuid;
  operation text;
  action_name text;
  reason text;
  change jsonb;
  request_digest_input bytea;
  confirmation_digest bytea;
  original_action_id uuid;
  snapshot jsonb;
  graph_digest bytea;
  parent_count bigint;
  media_ids uuid[];
  ready_count bigint;
  target_title text;
  next_rating smallint;
  before_fields jsonb;
  before_digest bytea;
  revision_id uuid;
  preview_id_input uuid;
  stamp timestamptz;
  preview_end timestamptz;
  result jsonb;
  violated_constraint text;
BEGIN
  IF p_environment IS DISTINCT FROM 'test' THEN RETURN '{"error":"not_found"}'; END IF;
  SELECT * INTO STRICT auth FROM ops.require_admin_session(p_grant,p_version,p_session,p_generation,p_token,p_environment,p_request);

  IF p_mode='locate' THEN
    SELECT jsonb_build_object('accountId',a.content_owner_id,'id',a.subject_uuid,'type','recommendation')
    INTO result
    FROM ops.audit_events event JOIN ops.actions a ON (a.id,a.request_key)=(event.action_id,event.request_key)
    JOIN ops.admin_grants g ON g.id=a.actor_grant_id
    JOIN public.guest_recommendations r ON (r.account_id,r.id)=(a.content_owner_id,a.subject_uuid)
      AND r.category='games'
    JOIN public.entities e ON e.id=r.entity_id AND e.origin='manual' AND e.kind='game'
    WHERE event.id=(p_input->>'eventId')::uuid AND event.environment=p_environment AND g.environment=p_environment
      AND event.actor='founder' AND event.event_type='decision_applied' AND a.receipt_state='applied'
      AND a.target_type='recommendation' AND (event.target_type,event.target_ref)=(a.target_type,a.target_id)
      AND a.action_type IN ('content_edit','content_undo') AND a.content_recommendation_graph_digest IS NOT NULL;
    RETURN coalesce(result,'{"error":"not_found"}');
  END IF;

  owner_id:=(p_input->>'accountId')::uuid;
  subject:=(p_input->>'id')::uuid;
  IF (p_mode IN ('status','preview','prepare','apply') AND p_input->>'type'='recommendation'
      AND owner_id IS NOT NULL AND subject IS NOT NULL) IS NOT TRUE THEN
    RETURN '{"error":"invalid_input"}';
  END IF;

  IF p_mode<>'status' THEN
    request_key_input:=(p_input->>'requestKey')::uuid;
    change:=p_input->'change';
    operation:=change->>'type';
    reason:=p_input->>'reason';
    action_name:=CASE operation WHEN 'edit_rating' THEN 'content_edit' WHEN 'undo' THEN 'content_undo' END;
    IF (request_key_input IS NOT NULL AND reason IN ('correction','support','moderation')
      AND action_name IS NOT NULL AND p_input->>'digest' ~ '^[a-f0-9]{64}$'
      AND p_input->>'version' ~ '^[1-9][0-9]{0,15}$') IS NOT TRUE THEN
      RETURN '{"error":"invalid_input"}';
    END IF;
    IF operation='edit_rating' THEN
      IF (change=jsonb_build_object('type','edit_rating','rating',change->'rating')
        AND ops.content_game_rating_value_valid(change->'rating')) IS NOT TRUE THEN
        RETURN '{"error":"invalid_input"}';
      END IF;
      next_rating:=(change->>'rating')::smallint;
    ELSE
      revision_id:=(change->>'revisionId')::uuid;
      IF revision_id IS NULL OR change IS DISTINCT FROM jsonb_build_object('type','undo','revisionId',revision_id) THEN
        RETURN '{"error":"invalid_input"}';
      END IF;
    END IF;

    request_digest_input:=sha256(convert_to(jsonb_build_array(owner_id,subject,'recommendation',p_input->>'version',
      change,reason,p_input->>'digest')::text,'UTF8'));
    PERFORM pg_advisory_xact_lock(hashtextextended('ops.decision:'||request_key_input,0));
    SELECT * INTO decision FROM ops.actions WHERE request_key=request_key_input FOR UPDATE;
    IF decision.id IS NOT NULL AND (
      (decision.actor_grant_id,decision.grant_version,decision.session_id,decision.session_generation,
        decision.content_owner_id,decision.subject_uuid,decision.target_type)
        IS DISTINCT FROM (p_grant,p_version,p_session,p_generation,owner_id,subject,'recommendation'::text)
      OR decision.content_recommendation_graph_digest IS NULL
    ) THEN RETURN '{"error":"not_found"}'; END IF;
    IF decision.id IS NULL AND p_mode<>'preview' THEN RETURN '{"error":"not_found"}'; END IF;
    IF decision.id IS NOT NULL AND (decision.request_digest<>request_digest_input OR decision.action_type<>action_name) THEN
      RETURN '{"error":"conflict"}';
    END IF;
    IF p_mode<>'preview' THEN
      preview_id_input:=(p_input->>'previewId')::uuid;
      IF preview_id_input IS DISTINCT FROM decision.preview_id THEN RETURN '{"error":"conflict"}'; END IF;
      IF sha256(convert_to(p_input->>'confirmation','UTF8')) IS DISTINCT FROM decision.content_confirmation_digest THEN
        RETURN '{"error":"invalid_input"}';
      END IF;
    END IF;
    IF decision.receipt_state='applied' AND p_mode IN ('prepare','apply') THEN
      IF p_mode='prepare' THEN RETURN jsonb_build_object('receipt',decision.content_receipt); END IF;
      RETURN decision.content_receipt;
    END IF;
    IF decision.receipt_state='previewed' AND decision.preview_expires_at<=clock_timestamp() THEN
      UPDATE ops.actions SET receipt_state='expired',completed_at=clock_timestamp(),preview_ciphertext=NULL,
        content_prepared_xid=NULL,outcome_code='expired' WHERE id=decision.id;
      RETURN '{"error":"expired"}';
    END IF;
    IF decision.receipt_state='expired' THEN RETURN '{"error":"expired"}'; END IF;
    IF decision.id IS NOT NULL AND decision.receipt_state<>'previewed' THEN RETURN '{"error":"conflict"}'; END IF;
    IF p_mode='apply' AND decision.content_prepared_xid IS DISTINCT FROM pg_current_xact_id() THEN
      RETURN '{"error":"conflict"}';
    END IF;
  END IF;

  -- Match the creator lock order through the catalog, account and category.
  -- Lock all shared parents and membership edges before the recommendation.
  IF NOT EXISTS (SELECT FROM public.recommendations r
    WHERE r.id=subject AND r.account_id=owner_id AND r.category='games') THEN
    RETURN '{"error":"not_found"}';
  END IF;
  PERFORM public.lock_explorers_taxonomy_catalog('games');
  SELECT * INTO owner_account FROM public.creator_accounts WHERE id=owner_id AND status='active' FOR UPDATE;
  IF NOT FOUND THEN RETURN '{"error":"not_found"}'; END IF;
  PERFORM pg_advisory_xact_lock(44031,hashtext(owner_id::text||':games'));
  SELECT count(*) INTO parent_count FROM (
    SELECT c.id FROM public.collection_items i JOIN public.collections c
      ON (c.id,c.account_id,c.category)=(i.collection_id,i.account_id,i.category)
    WHERE i.account_id=owner_id AND i.category='games' AND i.recommendation_id=subject
    ORDER BY c.id LIMIT 21 FOR UPDATE OF c,i
  ) locked_parents;

  SELECT * INTO target FROM public.recommendations r
  WHERE r.id=subject AND r.account_id=owner_id AND r.category='games' FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (SELECT FROM public.guest_recommendations r
    WHERE r.id=subject AND r.account_id=owner_id) THEN RETURN '{"error":"not_found"}'; END IF;
  IF parent_count>20 THEN RETURN '{"error":"conflict"}'; END IF;

  PERFORM 1 FROM public.entities e WHERE e.id=target.entity_id AND e.kind='game' AND e.origin='manual' FOR SHARE;
  IF NOT FOUND THEN RETURN '{"error":"not_found"}'; END IF;
  PERFORM 1 FROM public.game_entity_details d WHERE d.entity_id=target.entity_id FOR SHARE;
  SELECT coalesce(o.display_values->>'title',e.title) INTO STRICT target_title
  FROM public.entities e LEFT JOIN public.recommendation_display_overrides o
    ON o.recommendation_id=target.id AND o.account_id=owner_id
  WHERE e.id=target.entity_id;
  IF target_title IS NULL OR char_length(target_title)>1000 THEN RETURN '{"error":"conflict"}'; END IF;

  SELECT coalesce(array_agg(media_id ORDER BY media_id),'{}') INTO media_ids FROM (
    SELECT m.media_id FROM public.recommendation_media m
    WHERE m.recommendation_id=subject AND m.account_id=owner_id
    ORDER BY m.display_order,m.media_id LIMIT 21
  ) bounded_media;
  IF cardinality(media_ids)>20 THEN RETURN '{"error":"conflict"}'; END IF;
  SELECT count(*) INTO ready_count FROM (
    SELECT a.id FROM public.media_assets a JOIN public.media_objects o ON o.media_id=a.id
      AND o.variant='original' AND o.deleted_at IS NULL
    WHERE a.account_id=owner_id AND a.id=ANY(media_ids) AND a.status='ready' AND a.purpose='recommendation'
    ORDER BY a.id FOR SHARE OF a,o
  ) ready;
  IF ready_count<>cardinality(media_ids) THEN RETURN '{"error":"conflict"}'; END IF;

  snapshot:=ops.content_game_rating_snapshot(target);
  IF octet_length(snapshot::text)>1048576 THEN RETURN '{"error":"conflict"}'; END IF;
  graph_digest:=sha256(convert_to(snapshot::text,'UTF8'));
  IF decision.id IS NOT NULL AND decision.content_recommendation_graph_digest IS DISTINCT FROM graph_digest THEN
    RETURN '{"error":"conflict"}';
  END IF;

  IF p_mode='status' OR operation='undo' THEN
    SELECT r.* INTO retained FROM ops.content_revisions r JOIN ops.actions d ON d.id=r.action_id
      JOIN ops.admin_grants g ON g.id=d.actor_grant_id
    WHERE r.account_id=owner_id AND r.target_id=subject AND r.target_type='recommendation'
      AND d.content_owner_id=owner_id AND d.subject_uuid=subject AND d.target_type='recommendation'
      AND d.action_type='content_edit' AND d.content_recommendation_graph_digest IS NOT NULL
      AND d.receipt_state='applied' AND g.environment=p_environment AND r.restore_digest IS NOT NULL
      AND (r.id=revision_id OR (p_mode='status' AND d.content_receipt->>'version'=target.revision::text))
    ORDER BY r.captured_at DESC,r.id LIMIT 1 FOR SHARE OF r;
    IF p_mode='status' THEN
      RETURN jsonb_build_object('id',subject,'version',target.revision::text,'archived',false,
        'publication',target.publication_state,'rating',target.user_rating,
        'undo',CASE WHEN retained.expires_at>clock_timestamp() AND retained.applied_graph_digest=graph_digest
          AND NOT EXISTS(SELECT FROM ops.actions d WHERE d.reverses_action_id=retained.action_id
            AND d.action_type='content_undo' AND d.receipt_state='applied')
          THEN jsonb_build_object('revisionId',retained.id,'expiresAt',retained.expires_at) END);
    END IF;
    IF retained.id IS NULL THEN
      IF EXISTS(SELECT FROM ops.actions d JOIN ops.admin_grants g ON g.id=d.actor_grant_id
        WHERE d.content_owner_id=owner_id AND d.subject_uuid=subject AND d.target_type='recommendation'
          AND d.action_type='content_edit' AND d.content_recommendation_graph_digest IS NOT NULL
          AND d.receipt_state='applied' AND g.environment=p_environment AND d.content_receipt->>'revisionId'=revision_id::text)
        THEN RETURN '{"error":"expired"}'; END IF;
      RETURN '{"error":"not_found"}';
    END IF;
    IF retained.expires_at<=clock_timestamp() THEN RETURN '{"error":"expired"}'; END IF;
    original_action_id:=retained.action_id;
    IF retained.applied_graph_digest IS DISTINCT FROM graph_digest
      OR media_ids IS DISTINCT FROM (SELECT coalesce(array_agg(m.media_id ORDER BY m.media_id),'{}')
        FROM ops.content_revision_media m WHERE m.revision_id=retained.id)
      OR EXISTS(SELECT FROM ops.actions d WHERE d.reverses_action_id=original_action_id
        AND d.action_type='content_undo' AND d.receipt_state='applied') THEN RETURN '{"error":"conflict"}'; END IF;
  END IF;

  IF owner_account.handle IS NULL OR target.revision::text IS DISTINCT FROM p_input->>'version' THEN
    RETURN '{"error":"conflict"}';
  END IF;
  confirmation_digest:=sha256(convert_to(owner_account.handle,'UTF8'));
  IF decision.id IS NOT NULL AND decision.content_confirmation_digest IS DISTINCT FROM confirmation_digest THEN
    RETURN '{"error":"conflict"}';
  END IF;
  SELECT * INTO STRICT auth FROM ops.require_admin_session(p_grant,p_version,p_session,p_generation,p_token,p_environment,p_request);
  stamp:=clock_timestamp();
  IF decision.preview_expires_at<=stamp THEN RETURN '{"error":"expired"}'; END IF;
  IF auth.verified_at+interval '5 minutes'<=stamp THEN RETURN '{"error":"verification_required"}'; END IF;

  IF p_mode='preview' THEN
    IF decision.id IS NULL THEN
      IF ((p_input->>'actionId')::uuid IS NOT NULL AND p_input->>'ciphertext' ~ '^[a-f0-9]+$'
        AND length(p_input->>'ciphertext') BETWEEN 66 AND 65536 AND length(p_input->>'ciphertext')%2=0) IS NOT TRUE THEN
        RETURN '{"error":"invalid_input"}';
      END IF;
      IF EXISTS(SELECT FROM ops.audit_events WHERE request_key=request_key_input) THEN RETURN '{"error":"conflict"}'; END IF;
      preview_end:=least(stamp+interval '5 minutes',auth.verified_at+interval '5 minutes',
        auth.idle_expires_at,auth.expires_at,retained.expires_at);
      IF preview_end<=stamp THEN RETURN '{"error":"expired"}'; END IF;
      INSERT INTO ops.actions(id,actor_grant_id,grant_version,session_id,session_generation,request_key,
        digest_version,preview_ciphertext,request_digest,action_type,reason_code,preview_id,preview_expires_at,
        target_type,target_id,expected_target_version,subject_uuid,content_owner_id,content_confirmation_digest,
        content_recommendation_graph_digest,reverses_action_id,created_at)
      VALUES((p_input->>'actionId')::uuid,p_grant,p_version,p_session,p_generation,request_key_input,
        1,decode(p_input->>'ciphertext','hex'),request_digest_input,action_name,reason,
        gen_random_uuid(),preview_end,'recommendation',subject::text,target.revision::text,subject,owner_id,
        confirmation_digest,graph_digest,original_action_id,stamp) RETURNING * INTO STRICT decision;
    END IF;
    RETURN jsonb_build_object('requestKey',request_key_input,'actionId',decision.id,'previewId',decision.preview_id,
      'expiresAt',decision.preview_expires_at,'confirmation',owner_account.handle,'targetTitle',target_title,
      'rating',target.user_rating,'summary',CASE operation
        WHEN 'edit_rating' THEN 'Change the rating on this Game recommendation everywhere it appears.'
        ELSE 'Restore the previous rating on this Game recommendation everywhere it appears.' END);
  END IF;

  IF p_mode='prepare' THEN
    UPDATE ops.actions SET content_prepared_xid=pg_current_xact_id() WHERE id=decision.id;
    RETURN jsonb_build_object('actionId',decision.id,'capturedAt',transaction_timestamp(),
      'snapshot',CASE WHEN operation='edit_rating' THEN snapshot END)
      || CASE WHEN operation='undo' THEN jsonb_build_object('undoCiphertext',encode(retained.before_ciphertext,'hex'))
        ELSE '{}'::jsonb END;
  END IF;

  IF operation='undo' THEN
    before_fields:=p_input->'before';
    IF (before_fields=jsonb_build_object('user_rating',before_fields->'user_rating')
      AND ops.content_game_rating_value_valid(before_fields->'user_rating')
      AND retained.restore_digest=sha256(convert_to(before_fields::text,'UTF8'))) IS NOT TRUE THEN
      RETURN '{"error":"invalid_input"}';
    END IF;
    next_rating:=(before_fields->>'user_rating')::smallint;
  ELSE
    revision_id:=(p_input->>'revisionId')::uuid;
    IF (revision_id IS NOT NULL AND p_input->>'beforeCiphertext' ~ '^[a-f0-9]+$'
      AND length(p_input->>'beforeCiphertext') BETWEEN 66 AND 2200000
      AND length(p_input->>'beforeCiphertext')%2=0) IS NOT TRUE THEN RETURN '{"error":"invalid_input"}'; END IF;
    before_fields:=jsonb_build_object('user_rating',target.user_rating);
    before_digest:=sha256(convert_to(before_fields::text,'UTF8'));
  END IF;

  SELECT * INTO STRICT auth FROM ops.require_admin_session(p_grant,p_version,p_session,p_generation,p_token,p_environment,p_request);
  stamp:=clock_timestamp();
  IF decision.preview_expires_at<=stamp OR (operation='undo' AND retained.expires_at<=stamp) THEN
    RETURN '{"error":"expired"}';
  END IF;
  IF auth.verified_at+interval '5 minutes'<=stamp THEN RETURN '{"error":"verification_required"}'; END IF;

  UPDATE ops.actions SET receipt_state='pending',requested_at=stamp,verified_at=auth.verified_at WHERE id=decision.id;
  UPDATE public.recommendations r SET user_rating=next_rating,revision=r.revision+1,updated_at=stamp
    WHERE r.id=subject AND r.account_id=owner_id AND r.category='games' RETURNING r.* INTO STRICT target;
  -- Run the deferred recommendation guards before returning to the restricted caller.
  SET CONSTRAINTS
    public.recommendation_entity_kind_guard,
    public.recommendations_app_screenshot_guard,
    public.recommendations_book_context_category_guard,
    public.recommendations_place_context_kind_guard,
    public.recommendations_place_photo_guard IMMEDIATE;
  SET CONSTRAINTS
    public.recommendation_entity_kind_guard,
    public.recommendations_app_screenshot_guard,
    public.recommendations_book_context_category_guard,
    public.recommendations_place_context_kind_guard,
    public.recommendations_place_photo_guard DEFERRED;
  IF NOT EXISTS(SELECT FROM public.guest_recommendations r WHERE r.id=subject AND r.account_id=owner_id) THEN
    RAISE SQLSTATE 'P0098' USING MESSAGE='Game recommendation is no longer public';
  END IF;
  IF operation='edit_rating' THEN
    INSERT INTO ops.content_revisions(id,account_id,action_id,target_type,target_id,target_version,before_ciphertext,
      captured_at,expires_at,restore_digest,applied_graph_digest)
    VALUES(revision_id,owner_id,decision.id,'recommendation',subject,decision.expected_target_version,
      decode(p_input->>'beforeCiphertext','hex'),transaction_timestamp(),transaction_timestamp()+interval '720 hours',
      before_digest,sha256(convert_to(ops.content_game_rating_snapshot(target)::text,'UTF8')));
    INSERT INTO ops.content_revision_media(revision_id,account_id,media_id)
    SELECT revision_id,owner_id,media FROM unnest(media_ids) AS m(media) ORDER BY media;
  END IF;
  result:=jsonb_build_object('requestKey',request_key_input,'actionId',decision.id,'state','applied',
    'version',target.revision::text,'archived',false,'publication',target.publication_state,'rating',target.user_rating);
  IF operation='edit_rating' THEN result:=result||jsonb_build_object('revisionId',revision_id); END IF;
  UPDATE ops.actions SET receipt_state='applied',completed_at=clock_timestamp(),preview_ciphertext=NULL,
    content_prepared_xid=NULL,content_receipt=result,outcome_code='applied' WHERE id=decision.id;
  INSERT INTO ops.audit_events(environment,actor,actor_grant_id,action_id,request_id,request_key,event_type,target_type,
    target_ref,account_scope_ref,reason_code,outcome_code,prior_state_code,resulting_state_code)
  VALUES(p_environment,'founder',p_grant,decision.id,p_request,request_key_input,'decision_applied','recommendation',
    subject::text,sha256(convert_to('account:'||owner_id::text,'UTF8')),reason,'applied','active','active');
  RETURN result;
EXCEPTION
  WHEN SQLSTATE 'P0098' THEN RETURN '{"error":"conflict"}';
  WHEN invalid_text_representation OR invalid_parameter_value OR numeric_value_out_of_range THEN
    RETURN '{"error":"invalid_input"}';
  WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS violated_constraint = CONSTRAINT_NAME;
    IF violated_constraint IN ('actions_request_key_key','actions_pkey','content_revisions_pkey',
      'one_applied_content_undo','audit_events_request_key_key') THEN RETURN '{"error":"conflict"}'; END IF;
    RAISE;
END;
$$;

-- Provision only the exact command role through the reviewed role map.
REVOKE ALL ON FUNCTION ops.admin_recommendation_rating_action(uuid,bigint,uuid,bigint,bytea,text,uuid,text,jsonb)
  FROM PUBLIC,music_runtime;
