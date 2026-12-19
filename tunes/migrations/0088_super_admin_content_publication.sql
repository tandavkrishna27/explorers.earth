-- Extend the test founder command to withdraw a public list or guide and
-- republish the same draft. The existing command role retains its privileges.
ALTER TABLE ops.actions DROP CONSTRAINT actions_action_type_check;
ALTER TABLE ops.actions ADD CONSTRAINT actions_action_type_check CHECK (action_type IN (
  'revoke_sessions','connect','disconnect','reconnect','replace_login','hide','restore','edit_profile',
  'change_type','change_handle','deactivate_account','reactivate_account','schedule_account_deletion',
  'cancel_account_deletion','suspend','reinstate','create_draft','archive_draft','review_unclaimed',
  'publish_unclaimed','unpublish_unclaimed','correct_unclaimed','remove_unclaimed','verify',
  'revoke_verification','content_edit','content_archive','content_undo','content_publish','content_unpublish'
));

ALTER TABLE ops.actions
  DROP CONSTRAINT actions_content_scope_check,
  ADD COLUMN content_publication_graph_digest bytea,
  ADD CONSTRAINT actions_content_scope_check CHECK (
    CASE WHEN action_type IN ('content_edit','content_archive','content_undo','content_publish','content_unpublish') THEN
      content_owner_id IS NOT NULL AND target_type IN ('list','guide') AND subject_uuid IS NOT NULL
      AND content_confirmation_digest IS NOT NULL AND octet_length(content_confirmation_digest)=32
      AND (content_receipt IS NOT NULL)=(receipt_state='applied')
      AND (action_type='content_undo')=(reverses_action_id IS NOT NULL)
    ELSE num_nonnulls(content_owner_id,content_confirmation_digest,content_prepared_xid,content_receipt)=0 END
  ),
  ADD CONSTRAINT actions_content_publication_graph_check CHECK (
    (action_type IN ('content_publish','content_unpublish'))=(content_publication_graph_digest IS NOT NULL)
    AND (content_publication_graph_digest IS NULL OR octet_length(content_publication_graph_digest)=32)
  );

-- This digest excludes only the fields changed by a publication transition.
-- Keep the applied unpublish proof on its receipt row after snapshot retention.
CREATE FUNCTION ops.content_publication_graph_digest(p_snapshot jsonb)
RETURNS bytea LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
  SELECT sha256(convert_to(((p_snapshot-'revision') #-
    '{record,publication_state}' #- '{record,updated_at}')::text,'UTF8'));
$$;
REVOKE ALL ON FUNCTION ops.content_publication_graph_digest(jsonb) FROM PUBLIC;

-- Child recommendations can change without advancing the collection revision.
CREATE FUNCTION ops.content_publication_snapshot(p_target public.collections,p_kind text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
  SELECT ops.content_action_snapshot(p_target,p_kind) || jsonb_build_object('memberRevisions',coalesce((
    SELECT jsonb_agg(jsonb_build_object('id',r.id,'revision',r.revision::text) ORDER BY r.id)
    FROM public.collection_items i JOIN public.recommendations r
      ON (r.id,r.account_id,r.category)=(i.recommendation_id,i.account_id,i.category)
    WHERE i.collection_id=(p_target).id AND i.account_id=(p_target).account_id
  ),'[]'::jsonb));
$$;
REVOKE ALL ON FUNCTION ops.content_publication_snapshot(public.collections,text) FROM PUBLIC;

CREATE FUNCTION ops.content_can_republish(p_target public.collections,p_kind text,p_environment text)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
  SELECT (p_target).publication_state='draft' AND (p_target).visibility='public'
    AND (p_target).archived_at IS NULL AND NOT (p_target).is_sample
    AND NOT ((p_target).category='places' AND (p_target).slug='map')
    AND EXISTS (SELECT FROM public.guest_creator_accounts a WHERE a.id=(p_target).account_id)
    AND EXISTS (SELECT FROM public.account_category_settings s
      WHERE s.account_id=(p_target).account_id AND s.category=(p_target).category AND s.is_public)
    AND NOT EXISTS (SELECT FROM ops.visibility_holds h
      WHERE h.owner_account_id=(p_target).account_id AND h.target_id=(p_target).id
        AND h.target_type=p_kind AND h.released_at IS NULL)
    AND EXISTS (
      SELECT FROM ops.actions d JOIN ops.admin_grants g ON g.id=d.actor_grant_id
        JOIN ops.audit_events e ON (e.action_id,e.request_key)=(d.id,d.request_key)
        CROSS JOIN LATERAL (SELECT ops.content_publication_snapshot(p_target,p_kind) AS data) snapshot
      WHERE d.content_owner_id=(p_target).account_id AND d.subject_uuid=(p_target).id
        AND d.target_type=p_kind AND d.target_id=(p_target).id::text
        AND d.action_type='content_unpublish' AND d.receipt_state='applied'
        AND g.environment=p_environment AND e.environment=p_environment
        AND e.actor='founder' AND e.event_type='decision_applied'
        AND (e.target_type,e.target_ref)=(d.target_type,d.target_id)
        AND d.content_receipt->>'version'=(p_target).revision::text
        AND d.content_receipt->>'publication'='draft'
        AND d.content_publication_graph_digest=ops.content_publication_graph_digest(snapshot.data)
        AND NOT EXISTS (
          SELECT FROM jsonb_array_elements((snapshot.data#>'{related,collection_media}')||
            (snapshot.data->'sectionPhotos')) m
          WHERE NOT EXISTS (
            SELECT FROM public.media_assets a JOIN public.media_objects o ON o.media_id=a.id
              AND o.variant='original' AND o.deleted_at IS NULL
            WHERE a.account_id=(p_target).account_id AND a.id=(m->>'media_id')::uuid AND a.status='ready')
        )
    );
$$;
REVOKE ALL ON FUNCTION ops.content_can_republish(public.collections,text,text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION ops.admin_content_action(
  p_grant uuid,p_version bigint,p_session uuid,p_generation bigint,p_token bytea,
  p_environment text,p_request uuid,p_mode text,p_input jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  auth record;
  owner_account public.creator_accounts%ROWTYPE;
  target public.collections%ROWTYPE;
  decision ops.actions%ROWTYPE;
  retained ops.content_revisions%ROWTYPE;
  owner_id uuid;
  subject uuid;
  kind text;
  target_category text;
  request_key_input uuid;
  operation text;
  reason text;
  change jsonb;
  request_digest_input bytea;
  confirmation_digest bytea;
  original_action_id uuid;
  snapshot jsonb;
  media_ids uuid[];
  ready_count bigint;
  before_fields jsonb;
  before_digest bytea;
  archive_before boolean;
  publication_before text;
  check_publication_graph boolean;
  guest_visible boolean;
  publication_graph_digest bytea;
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
    SELECT jsonb_build_object('accountId',a.content_owner_id,'id',a.subject_uuid,'type',a.target_type)
      INTO result
    FROM ops.audit_events e JOIN ops.actions a ON (a.id,a.request_key)=(e.action_id,e.request_key)
      JOIN ops.admin_grants g ON g.id=a.actor_grant_id
      JOIN public.creator_accounts o ON o.id=a.content_owner_id AND o.status<>'deleted'
      JOIN public.collections c ON (c.id,c.account_id)=(a.subject_uuid,a.content_owner_id)
    WHERE e.id=(p_input->>'eventId')::uuid AND e.environment=p_environment AND g.environment=p_environment
      AND e.event_type='decision_applied' AND a.receipt_state='applied'
      AND a.action_type IN ('content_edit','content_archive','content_undo','content_publish','content_unpublish')
      AND (e.target_type,e.target_ref)=(a.target_type,a.target_id)
      AND (c.category='guides')=(a.target_type='guide');
    RETURN coalesce(result,'{"error":"not_found"}');
  END IF;
  owner_id:=(p_input->>'accountId')::uuid;
  subject:=(p_input->>'id')::uuid;
  kind:=p_input->>'type';
  IF (p_mode IN ('status','preview','prepare','apply') AND kind IN ('list','guide')
      AND owner_id IS NOT NULL AND subject IS NOT NULL) IS NOT TRUE THEN
    RETURN '{"error":"invalid_input"}';
  END IF;

  IF p_mode<>'status' THEN
    request_key_input:=(p_input->>'requestKey')::uuid;
    change:=p_input->'change';
    operation:=change->>'type';
    reason:=p_input->>'reason';
    IF (request_key_input IS NOT NULL AND reason IN ('correction','support','moderation')
      AND operation IN ('edit','archive','undo','publish','unpublish') AND p_input->>'digest' ~ '^[a-f0-9]{64}$'
      AND p_input->>'version' ~ '^[1-9][0-9]{0,18}$') IS NOT TRUE THEN
      RETURN '{"error":"invalid_input"}';
    END IF;
    IF operation='edit' AND (jsonb_typeof(change->'title')='string'
      AND length(btrim(change->>'title')) BETWEEN 1 AND 200 AND length(change->>'title')<=200
      AND (jsonb_typeof(change->'description')='null' OR
        (jsonb_typeof(change->'description')='string' AND length(change->>'description')<=5000))) IS NOT TRUE THEN
      RETURN '{"error":"invalid_input"}';
    END IF;
    IF operation='undo' THEN
      revision_id:=(change->>'revisionId')::uuid;
      IF revision_id IS NULL THEN RETURN '{"error":"invalid_input"}'; END IF;
    END IF;
    request_digest_input:=sha256(convert_to(jsonb_build_array(owner_id,subject,kind,p_input->>'version',
      change,reason,p_input->>'digest')::text,'UTF8'));
    PERFORM pg_advisory_xact_lock(hashtextextended('ops.decision:'||request_key_input,0));
    SELECT * INTO decision FROM ops.actions WHERE request_key=request_key_input FOR UPDATE;
    IF decision.id IS NOT NULL AND
      ((decision.actor_grant_id,decision.grant_version,decision.session_id,decision.session_generation)
        IS DISTINCT FROM (p_grant,p_version,p_session,p_generation) OR decision.content_owner_id IS NULL) THEN
      RETURN '{"error":"not_found"}';
    END IF;
    IF decision.id IS NULL AND p_mode<>'preview' THEN RETURN '{"error":"not_found"}'; END IF;
    IF decision.id IS NOT NULL AND decision.request_digest<>request_digest_input THEN RETURN '{"error":"conflict"}'; END IF;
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

  IF p_mode<>'status' THEN
    -- Take the creator command's catalog lock before its account row lock.
    -- Recheck the scoped category after locking the content row.
    SELECT c.category INTO target_category FROM public.collections c WHERE c.id=subject AND c.account_id=owner_id
      AND (c.category='guides')=(kind='guide');
    IF NOT FOUND THEN RETURN '{"error":"not_found"}'; END IF;
    IF target_category IN ('places','people','books','games','apps','products') THEN
      PERFORM public.lock_explorers_taxonomy_catalog(target_category);
    END IF;
  END IF;

  SELECT * INTO owner_account FROM public.creator_accounts WHERE id=owner_id AND status<>'deleted' FOR UPDATE;
  IF NOT FOUND THEN RETURN '{"error":"not_found"}'; END IF;
  SELECT * INTO target FROM public.collections c WHERE c.id=subject AND c.account_id=owner_id
    AND (c.category='guides')=(kind='guide') FOR UPDATE;
  IF NOT FOUND THEN RETURN '{"error":"not_found"}'; END IF;
  SELECT EXISTS(SELECT FROM public.guest_collections c WHERE c.id=subject AND c.account_id=owner_id)
    INTO guest_visible;
  IF NOT guest_visible AND NOT ((p_mode='status' OR operation='undo' OR operation='publish') AND EXISTS(
    SELECT FROM ops.actions d JOIN ops.admin_grants g ON g.id=d.actor_grant_id
    WHERE d.content_owner_id=owner_id AND d.target_type=kind AND d.subject_uuid=subject
      AND d.target_id=subject::text AND d.receipt_state='applied' AND g.environment=p_environment
      AND (CASE WHEN operation='publish' THEN d.action_type='content_unpublish'
        ELSE d.action_type IN ('content_edit','content_archive','content_publish','content_unpublish') END)
  )) THEN RETURN '{"error":"not_found"}'; END IF;
  IF operation='unpublish' AND target.pin_order IS NOT NULL THEN RETURN '{"error":"conflict"}'; END IF;
  IF operation='publish' AND NOT ops.content_can_republish(target,kind,p_environment) THEN
    RETURN '{"error":"conflict"}';
  END IF;

  IF p_mode='status' OR operation='undo' THEN
    SELECT r.* INTO retained FROM ops.content_revisions r JOIN ops.actions d ON d.id=r.action_id
      JOIN ops.admin_grants g ON g.id=d.actor_grant_id
    WHERE r.account_id=owner_id AND r.target_id=subject AND r.target_type=kind
      AND d.content_owner_id=owner_id AND d.receipt_state='applied' AND g.environment=p_environment
      AND r.restore_digest IS NOT NULL AND
      (r.id=revision_id OR (p_mode='status' AND d.content_receipt->>'version'=target.revision::text))
    ORDER BY r.captured_at DESC,r.id LIMIT 1 FOR SHARE OF r;
    IF p_mode='status' THEN
      RETURN jsonb_build_object('id',subject,'version',target.revision::text,'archived',target.archived_at IS NOT NULL,
        'publication',target.publication_state,'canUnpublish',guest_visible AND target.pin_order IS NULL,
        'canPublish',ops.content_can_republish(target,kind,p_environment),
        'undo',CASE WHEN retained.expires_at>clock_timestamp() AND NOT EXISTS(
          SELECT FROM ops.actions d WHERE d.reverses_action_id=retained.action_id
          AND d.action_type='content_undo' AND d.receipt_state='applied')
          THEN jsonb_build_object('revisionId',retained.id,'expiresAt',retained.expires_at) END);
    END IF;
    IF retained.id IS NULL THEN
      -- The receipt survives retention and identifies an expired revision for this exact target.
      IF EXISTS(SELECT FROM ops.actions d JOIN ops.admin_grants g ON g.id=d.actor_grant_id
        WHERE d.content_owner_id=owner_id AND d.target_type=kind AND d.target_id=subject::text
          AND d.receipt_state='applied' AND g.environment=p_environment AND d.content_receipt->>'revisionId'=revision_id::text)
        THEN RETURN '{"error":"expired"}'; END IF;
      RETURN '{"error":"not_found"}';
    END IF;
    IF retained.expires_at<=clock_timestamp() THEN RETURN '{"error":"expired"}'; END IF;
    original_action_id:=retained.action_id;
    IF EXISTS(SELECT FROM ops.actions d WHERE d.reverses_action_id=original_action_id
      AND d.action_type='content_undo' AND d.receipt_state='applied') THEN RETURN '{"error":"conflict"}'; END IF;
  END IF;

  IF target.category IS DISTINCT FROM target_category THEN RETURN '{"error":"conflict"}'; END IF;
  IF owner_account.handle IS NULL OR target.revision::text IS DISTINCT FROM p_input->>'version'
    OR (operation<>'undo' AND target.archived_at IS NOT NULL) THEN RETURN '{"error":"conflict"}'; END IF;
  confirmation_digest:=sha256(convert_to(owner_account.handle,'UTF8'));
  IF decision.id IS NOT NULL AND decision.content_confirmation_digest IS DISTINCT FROM confirmation_digest THEN
    RETURN '{"error":"conflict"}';
  END IF;
  SELECT * INTO STRICT auth FROM ops.require_admin_session(p_grant,p_version,p_session,p_generation,p_token,p_environment,p_request);
  stamp:=clock_timestamp();
  IF decision.preview_expires_at<=stamp THEN RETURN '{"error":"expired"}'; END IF;
  IF auth.verified_at+interval '5 minutes'<=stamp THEN RETURN '{"error":"verification_required"}'; END IF;

  -- Creator archive retires pins, and a place-list trigger aborts open pin
  -- drafts. Require those related states to be clear before this pilot archives.
  IF operation='archive' AND (
    EXISTS(SELECT FROM public.category_recommendation_pins p WHERE p.account_id=owner_id AND p.collection_id=subject)
    OR EXISTS(SELECT FROM public.collection_place_pins p WHERE p.account_id=owner_id AND p.collection_id=subject)
    OR EXISTS(SELECT FROM public.place_pin_drafts d WHERE d.account_id=owner_id AND d.collection_id=subject
      AND (d.state='open' OR EXISTS(SELECT FROM public.place_pin_draft_chunks c WHERE c.draft_id=d.id)))
  ) THEN RETURN '{"error":"conflict"}'; END IF;
  check_publication_graph:=operation IN ('publish','unpublish') OR (operation='undo' AND EXISTS(
    SELECT FROM ops.actions d WHERE d.id=original_action_id AND d.action_type IN ('content_publish','content_unpublish')
  ));
  snapshot:=CASE WHEN check_publication_graph THEN ops.content_publication_snapshot(target,kind)
    ELSE ops.content_action_snapshot(target,kind) END;
  IF operation IN ('publish','unpublish') THEN
    publication_graph_digest:=ops.content_publication_graph_digest(snapshot);
    IF decision.id IS NOT NULL AND decision.content_publication_graph_digest IS DISTINCT FROM publication_graph_digest THEN
      RETURN '{"error":"conflict"}';
    END IF;
  END IF;
  SELECT coalesce(array_agg(DISTINCT (m->>'media_id')::uuid ORDER BY (m->>'media_id')::uuid),'{}')
    INTO media_ids FROM jsonb_array_elements((snapshot#>'{related,collection_media}')||(snapshot->'sectionPhotos')) m;
  SELECT count(*) INTO ready_count FROM (
    SELECT a.id FROM public.media_assets a JOIN public.media_objects o ON o.media_id=a.id
      AND o.variant='original' AND o.deleted_at IS NULL
    WHERE a.account_id=owner_id AND a.id=ANY(media_ids) AND a.status='ready'
    ORDER BY a.id FOR SHARE OF a,o
  ) ready;
  IF ready_count<>cardinality(media_ids) THEN RETURN '{"error":"conflict"}'; END IF;
  IF operation='undo' AND (
    retained.applied_graph_digest IS DISTINCT FROM sha256(convert_to(snapshot::text,'UTF8'))
    OR media_ids IS DISTINCT FROM (SELECT coalesce(array_agg(m.media_id ORDER BY m.media_id),'{}')
      FROM ops.content_revision_media m WHERE m.revision_id=retained.id)
  ) THEN RETURN '{"error":"conflict"}'; END IF;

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
        content_publication_graph_digest,reverses_action_id,created_at)
      VALUES((p_input->>'actionId')::uuid,p_grant,p_version,p_session,p_generation,request_key_input,
        1,decode(p_input->>'ciphertext','hex'),request_digest_input,'content_'||operation,reason,
        gen_random_uuid(),preview_end,kind,subject::text,target.revision::text,subject,owner_id,
        confirmation_digest,publication_graph_digest,original_action_id,stamp) RETURNING * INTO STRICT decision;
    END IF;
    RETURN jsonb_build_object('requestKey',request_key_input,'actionId',decision.id,'previewId',decision.preview_id,
      'expiresAt',decision.preview_expires_at,'confirmation',owner_account.handle,'summary',CASE operation
        WHEN 'edit' THEN 'Update the title and description of this '||kind||'.'
        WHEN 'archive' THEN 'Archive this '||kind||' and release its public URL.'
        WHEN 'publish' THEN 'Return this '||kind||' to its public URL.'
        WHEN 'unpublish' THEN 'Move this '||kind||' to draft and withdraw it from guest views.'
        ELSE 'Restore the title, description, archive and publication state from the retained revision.' END)
      || CASE WHEN check_publication_graph
        THEN jsonb_build_object('targetTitle',target.title,'targetSlug',target.slug)
        ELSE '{}'::jsonb END;
  END IF;

  IF p_mode='prepare' THEN
    UPDATE ops.actions SET content_prepared_xid=pg_current_xact_id() WHERE id=decision.id;
    RETURN jsonb_build_object('actionId',decision.id,'capturedAt',transaction_timestamp(),
      'snapshot',CASE WHEN operation<>'undo' THEN snapshot END)
      || CASE WHEN operation='undo' THEN jsonb_build_object('undoCiphertext',encode(retained.before_ciphertext,'hex'))
        ELSE '{}'::jsonb END;
  END IF;

  archive_before:=target.archived_at IS NOT NULL;
  publication_before:=target.publication_state;
  IF operation='undo' THEN
    before_fields:=p_input->'before';
    IF retained.restore_digest IS DISTINCT FROM sha256(convert_to(before_fields::text,'UTF8')) THEN
      -- The previous content command only authenticated the three editable fields.
      before_fields:=before_fields-'publication_state';
      IF retained.restore_digest IS DISTINCT FROM sha256(convert_to(before_fields::text,'UTF8')) THEN
        RETURN '{"error":"invalid_input"}';
      END IF;
    END IF;
    IF archive_before AND before_fields->>'archived_at' IS NULL AND (
      EXISTS(SELECT FROM public.collections c WHERE c.account_id=owner_id AND c.category=target.category
        AND c.slug=target.slug AND c.archived_at IS NULL AND c.id<>subject)
      OR EXISTS(SELECT FROM public.collection_slug_redirects r JOIN public.collections c
        ON (c.id,c.account_id)=(r.collection_id,r.account_id)
        WHERE r.account_id=owner_id AND r.category=target.category AND r.old_slug=target.slug
          AND c.archived_at IS NULL AND c.id<>subject)
    ) THEN RETURN '{"error":"conflict"}'; END IF;
  ELSE
    revision_id:=(p_input->>'revisionId')::uuid;
    IF (revision_id IS NOT NULL AND p_input->>'beforeCiphertext' ~ '^[a-f0-9]+$'
      AND length(p_input->>'beforeCiphertext')>64 AND length(p_input->>'beforeCiphertext')%2=0) IS NOT TRUE THEN
      RETURN '{"error":"invalid_input"}';
    END IF;
    before_fields:=jsonb_build_object('title',target.title,'description',target.description,
      'archived_at',target.archived_at,'publication_state',target.publication_state);
    before_digest:=sha256(convert_to(before_fields::text,'UTF8'));
  END IF;

  SELECT * INTO STRICT auth FROM ops.require_admin_session(p_grant,p_version,p_session,p_generation,p_token,p_environment,p_request);
  stamp:=clock_timestamp();
  IF decision.preview_expires_at<=stamp THEN RETURN '{"error":"expired"}'; END IF;
  IF auth.verified_at+interval '5 minutes'<=stamp THEN RETURN '{"error":"verification_required"}'; END IF;
  IF operation='undo' AND retained.expires_at<=stamp THEN RETURN '{"error":"expired"}'; END IF;
  UPDATE ops.actions SET receipt_state='pending',requested_at=stamp,verified_at=auth.verified_at WHERE id=decision.id;
  UPDATE public.collections c SET
    title=CASE operation WHEN 'edit' THEN change->>'title' WHEN 'undo' THEN before_fields->>'title' ELSE c.title END,
    description=CASE operation WHEN 'edit' THEN change->>'description' WHEN 'undo' THEN before_fields->>'description' ELSE c.description END,
    archived_at=CASE operation WHEN 'archive' THEN stamp WHEN 'undo' THEN (before_fields->>'archived_at')::timestamptz ELSE c.archived_at END,
    publication_state=CASE operation WHEN 'publish' THEN 'published' WHEN 'unpublish' THEN 'draft'
      WHEN 'undo' THEN coalesce(before_fields->>'publication_state',c.publication_state) ELSE c.publication_state END,
    revision=c.revision+1,updated_at=stamp
    WHERE c.id=subject AND c.account_id=owner_id RETURNING c.* INTO STRICT target;
  -- Raise within this function's transaction block so every write is rolled back
  -- before returning a conflict, even when a direct caller commits the result.
  IF publication_before='draft' AND target.publication_state='published'
    AND NOT EXISTS(SELECT FROM public.guest_collections c WHERE c.id=subject AND c.account_id=owner_id) THEN
    RAISE SQLSTATE 'P0088' USING MESSAGE='Publication is gated';
  END IF;
  IF operation<>'undo' THEN
    INSERT INTO ops.content_revisions(id,account_id,action_id,target_type,target_id,target_version,before_ciphertext,
      captured_at,expires_at,restore_digest,applied_graph_digest)
    VALUES(revision_id,owner_id,decision.id,kind,subject,decision.expected_target_version,
      decode(p_input->>'beforeCiphertext','hex'),transaction_timestamp(),transaction_timestamp()+interval '720 hours',
      before_digest,sha256(convert_to((CASE WHEN check_publication_graph
        THEN ops.content_publication_snapshot(target,kind) ELSE ops.content_action_snapshot(target,kind) END)::text,'UTF8')));
    INSERT INTO ops.content_revision_media(revision_id,account_id,media_id)
    SELECT revision_id,owner_id,media FROM unnest(media_ids) AS m(media) ORDER BY media;
  END IF;
  result:=jsonb_build_object('requestKey',request_key_input,'actionId',decision.id,'state','applied',
    'version',target.revision::text,'archived',target.archived_at IS NOT NULL,'publication',target.publication_state);
  IF operation<>'undo' THEN result:=result||jsonb_build_object('revisionId',revision_id); END IF;
  UPDATE ops.actions SET receipt_state='applied',completed_at=clock_timestamp(),preview_ciphertext=NULL,
    content_prepared_xid=NULL,content_receipt=result,outcome_code='applied' WHERE id=decision.id;
  INSERT INTO ops.audit_events(environment,actor,actor_grant_id,action_id,request_id,request_key,event_type,target_type,
    target_ref,account_scope_ref,reason_code,outcome_code,prior_state_code,resulting_state_code)
  VALUES(p_environment,'founder',p_grant,decision.id,p_request,request_key_input,'decision_applied',kind,subject::text,
    sha256(convert_to('account:'||owner_id::text,'UTF8')),reason,'applied',
    CASE WHEN publication_before<>target.publication_state THEN publication_before
      WHEN archive_before THEN 'archived' ELSE 'active' END,
    CASE WHEN publication_before<>target.publication_state THEN target.publication_state
      WHEN target.archived_at IS NOT NULL THEN 'archived' ELSE 'active' END);
  RETURN result;
EXCEPTION
  WHEN SQLSTATE 'P0088' THEN RETURN '{"error":"conflict"}';
  WHEN invalid_text_representation OR invalid_parameter_value THEN RETURN '{"error":"invalid_input"}';
  WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS violated_constraint = CONSTRAINT_NAME;
    IF violated_constraint IN ('collections_live_slug_uq','actions_request_key_key','actions_pkey',
      'content_revisions_pkey','one_applied_content_undo','audit_events_request_key_key') THEN RETURN '{"error":"conflict"}'; END IF;
    RAISE;
END;
$$;
