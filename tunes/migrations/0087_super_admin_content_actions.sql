-- Test founder content commands. No role receives direct content or revision privileges.
ALTER TABLE ops.actions DROP CONSTRAINT actions_action_type_check;
ALTER TABLE ops.actions ADD CONSTRAINT actions_action_type_check CHECK (action_type IN (
  'revoke_sessions','connect','disconnect','reconnect','replace_login','hide','restore','edit_profile',
  'change_type','change_handle','deactivate_account','reactivate_account','schedule_account_deletion',
  'cancel_account_deletion','suspend','reinstate','create_draft','archive_draft','review_unclaimed',
  'publish_unclaimed','unpublish_unclaimed','correct_unclaimed','remove_unclaimed','verify',
  'revoke_verification','content_edit','content_archive','content_undo'
));

ALTER TABLE ops.actions
  ADD COLUMN content_owner_id uuid,
  ADD COLUMN content_confirmation_digest bytea,
  ADD COLUMN content_prepared_xid xid8,
  ADD COLUMN content_receipt jsonb,
  ADD CONSTRAINT actions_content_scope_check CHECK (
    CASE WHEN action_type IN ('content_edit','content_archive','content_undo') THEN
      content_owner_id IS NOT NULL AND target_type IN ('list','guide') AND subject_uuid IS NOT NULL
      AND content_confirmation_digest IS NOT NULL AND octet_length(content_confirmation_digest)=32
      AND (content_receipt IS NOT NULL)=(receipt_state='applied')
      AND (action_type='content_undo')=(reverses_action_id IS NOT NULL)
    ELSE num_nonnulls(content_owner_id,content_confirmation_digest,content_prepared_xid,content_receipt)=0 END
  );
CREATE UNIQUE INDEX one_applied_content_undo ON ops.actions(reverses_action_id)
  WHERE action_type='content_undo' AND receipt_state='applied';

ALTER TABLE ops.content_revisions
  ADD COLUMN restore_digest bytea CHECK (octet_length(restore_digest)=32),
  ADD COLUMN applied_graph_digest bytea CHECK (octet_length(applied_graph_digest)=32),
  ADD CONSTRAINT content_revisions_restore_metadata_check
    CHECK ((restore_digest IS NULL)=(applied_graph_digest IS NULL));

CREATE OR REPLACE FUNCTION ops.guard_action() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  session_clock timestamptz;
  session_deadline timestamptz;
  challenge_deadline timestamptz;
  checked_at timestamptz;
  party text;
  changes text[] := ARRAY['receipt_state','preview_ciphertext','session_generation',
    'verified_at','reauth_ref','requested_at','authority_receipt_ref','outcome_code','completed_at'];
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.receipt_state <> 'previewed' OR NEW.reauth_ref IS NOT NULL
       OR NEW.verified_at IS NOT NULL OR NEW.authority_receipt_ref IS NOT NULL
       OR NEW.content_prepared_xid IS NOT NULL OR NEW.content_receipt IS NOT NULL THEN
      RAISE EXCEPTION 'Reserve a preview first' USING ERRCODE='23514';
    END IF;
  ELSE
    IF OLD.receipt_state NOT IN ('previewed','pending') THEN
      IF NEW.explanation_ciphertext IS NULL AND
         (to_jsonb(NEW) - 'explanation_ciphertext' - 'explanation_erase_after') =
         (to_jsonb(OLD) - 'explanation_ciphertext' - 'explanation_erase_after') THEN RETURN NEW; END IF;
      RAISE EXCEPTION 'Resolved decision' USING ERRCODE='23514';
    END IF;
    IF OLD.content_owner_id IS NOT NULL THEN
      IF OLD.receipt_state='previewed' AND NEW.receipt_state='previewed'
         AND NEW.content_prepared_xid=pg_current_xact_id() THEN
        changes:=changes||ARRAY['content_prepared_xid'];
      ELSIF OLD.receipt_state='previewed' AND NEW.receipt_state='expired'
         AND NEW.content_prepared_xid IS NULL THEN
        changes:=changes||ARRAY['content_prepared_xid'];
      ELSIF OLD.receipt_state='pending' AND NEW.receipt_state='applied'
         AND OLD.content_prepared_xid=pg_current_xact_id() AND NEW.content_prepared_xid IS NULL
         AND NEW.content_receipt IS NOT NULL THEN
        changes:=changes||ARRAY['content_prepared_xid','content_receipt'];
      END IF;
      IF OLD.receipt_state='previewed' AND NEW.receipt_state='pending'
         AND NEW.content_prepared_xid IS DISTINCT FROM pg_current_xact_id() THEN
        RAISE EXCEPTION 'Content action must be prepared in this transaction' USING ERRCODE='23514';
      END IF;
    END IF;
    IF (to_jsonb(NEW) - changes) <> (to_jsonb(OLD) - changes)
       OR (NEW.preview_ciphertext IS NOT NULL AND NEW.preview_ciphertext IS DISTINCT FROM OLD.preview_ciphertext)
       OR (OLD.authority_receipt_ref IS NOT NULL AND NEW.authority_receipt_ref IS DISTINCT FROM OLD.authority_receipt_ref) THEN
      RAISE EXCEPTION 'Frozen preview changed' USING ERRCODE='23514';
    END IF;
    IF OLD.receipt_state = 'pending' THEN
      IF NEW.receipt_state NOT IN ('rejected','applied') OR
         (NEW.session_generation,NEW.verified_at,NEW.reauth_ref,NEW.requested_at) IS DISTINCT FROM
         (OLD.session_generation,OLD.verified_at,OLD.reauth_ref,OLD.requested_at) THEN
        RAISE EXCEPTION 'Pending dispatch must reconcile' USING ERRCODE='23514';
      END IF;
      RETURN NEW;
    END IF;
    IF NEW.receipt_state IN ('expired','cancelled','rejected') THEN
      IF (NEW.session_generation,NEW.verified_at,NEW.reauth_ref) IS DISTINCT FROM
         (OLD.session_generation,OLD.verified_at,OLD.reauth_ref) THEN
        RAISE EXCEPTION 'Cannot rebind an ended preview' USING ERRCODE='23514';
      END IF;
      RETURN NEW;
    END IF;
    -- In a deferred-FK transaction consume the exact attempt, rotate the
    -- session, rebind this preview, then delete old attempts before commit.
    -- Confirmation is a separate step. No dispatch on a Google return.
    IF NEW.session_generation <> OLD.session_generation OR NEW.reauth_ref IS DISTINCT FROM OLD.reauth_ref THEN
      SELECT a.expires_at INTO challenge_deadline FROM ops.auth_attempts a WHERE a.id=NEW.reauth_ref
        AND a.purpose='reauthenticate' AND a.action_id=OLD.id AND a.session_id=OLD.session_id
        AND a.grant_id=OLD.actor_grant_id AND a.grant_version=OLD.grant_version
        AND a.session_generation=OLD.session_generation AND a.bound_preview_id=OLD.preview_id
        AND a.bound_action_type=OLD.action_type AND a.bound_target_id=OLD.target_id
        AND a.consumed_at IS NOT NULL FOR SHARE;
      IF NOT FOUND OR NEW.receipt_state <> 'previewed' OR NEW.session_generation <> OLD.session_generation + 1 THEN
        RAISE EXCEPTION 'Wrong confirmation intent' USING ERRCODE='23514';
      END IF;
    END IF;
  END IF;

  SELECT s.verified_at,least(s.idle_expires_at,s.expires_at)
    INTO session_clock,session_deadline FROM ops.admin_grants g
    JOIN ops.admin_sessions s ON s.grant_id=g.id AND s.grant_version=g.version
    WHERE g.id=NEW.actor_grant_id AND g.version=NEW.grant_version AND g.revoked_at IS NULL
      AND s.id=NEW.session_id AND s.generation=NEW.session_generation AND s.revoked_at IS NULL
    FOR SHARE OF g,s;
  IF NOT FOUND OR
     ((NEW.receipt_state <> 'previewed' OR NEW.reauth_ref IS NOT NULL) AND
       NEW.verified_at IS DISTINCT FROM session_clock) THEN
    RAISE EXCEPTION 'Invalid decision authority' USING ERRCODE='23514';
  END IF;

  -- The unique indexes handle equal columns. Serialize crossed roles too
  -- (one command's previous user is another's proposed user). Identity must
  -- also reserve these parties against its independent public command path.
  IF NEW.expected_binding_version IS NOT NULL AND NEW.receipt_state IN ('pending','applied') THEN
    IF current_setting('transaction_isolation') = 'repeatable read' THEN
      RAISE EXCEPTION 'Transfer requires read committed or serializable isolation' USING ERRCODE='23514';
    END IF;
    FOR party IN SELECT DISTINCT u FROM unnest(ARRAY[NEW.prior_user_id,NEW.proposed_user_id]) u
        WHERE u IS NOT NULL ORDER BY u LOOP
      PERFORM pg_advisory_xact_lock(hashtextextended('ops.transfer:' || party,0));
    END LOOP;
    IF EXISTS (SELECT 1 FROM ops.actions a WHERE a.receipt_state='pending'
        AND a.expected_binding_version IS NOT NULL AND a.id<>NEW.id
        AND (a.subject_uuid=NEW.subject_uuid OR a.prior_user_id IN (NEW.prior_user_id,NEW.proposed_user_id)
          OR a.proposed_user_id IN (NEW.prior_user_id,NEW.proposed_user_id))) THEN
      RAISE EXCEPTION 'Unresolved transfer' USING ERRCODE='23514';
    END IF;
  END IF;

  -- requested_at is the dispatch request time, which can precede a lock wait.
  -- Sample the database clock only after all row and party locks are held.
  checked_at := clock_timestamp();
  IF session_clock > checked_at OR session_deadline <= checked_at
     OR challenge_deadline <= checked_at OR NEW.preview_expires_at <= checked_at THEN
    RAISE EXCEPTION 'Invalid decision authority' USING ERRCODE='23514';
  END IF;
  IF NEW.receipt_state IN ('pending','applied') AND
     (NEW.requested_at > checked_at OR NEW.proof_expires_at <= checked_at
      OR (NEW.action_type <> 'edit_profile' AND session_clock + interval '5 minutes' <= checked_at)) THEN
    RAISE EXCEPTION 'Decision proof expired' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;

-- A content decision records its exact idempotency key on the audit row.
-- Keep the pre-existing hold review rule and all ordinary audit row forms.
DO $$
DECLARE check_name name;
BEGIN
  SELECT c.conname INTO STRICT check_name FROM pg_constraint c
    WHERE c.conrelid='ops.audit_events'::regclass AND c.contype='c'
      AND pg_get_constraintdef(c.oid) LIKE '%hold_reviewed%'
      AND pg_get_constraintdef(c.oid) LIKE '%review_due_at%';
  EXECUTE format('ALTER TABLE ops.audit_events DROP CONSTRAINT %I',check_name);
END;
$$;
ALTER TABLE ops.actions ADD UNIQUE(id,request_key);
ALTER TABLE ops.audit_events ADD FOREIGN KEY(action_id,request_key) REFERENCES ops.actions(id,request_key),
  ADD CONSTRAINT audit_events_request_scope_check CHECK (
    (event_type='hold_reviewed' AND num_nonnulls(request_key,payload_digest,hold_id,hold_version,review_due_at)=5
      AND actor='founder' AND action_id IS NULL AND reason_code IS NOT NULL AND length(btrim(reason_code))>0
      AND outcome_code='renewed' AND octet_length(payload_digest)=32 AND hold_version>0 AND review_due_at>occurred_at)
    OR (event_type<>'hold_reviewed' AND num_nonnulls(request_key,payload_digest,hold_id,hold_version,review_due_at)=0)
    OR (event_type='decision_applied' AND request_key IS NOT NULL AND action_id IS NOT NULL
      AND actor='founder' AND num_nonnulls(payload_digest,hold_id,hold_version,review_due_at)=0)
  );

-- Only the command calls this helper, while it holds the creator account and
-- target row locks. Creator writes take the same account lock.
CREATE FUNCTION ops.content_action_snapshot(p_record public.collections,p_kind text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  section_photos jsonb;
  related jsonb := '{}';
  children jsonb;
  relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['collection_items','collection_media','collection_slug_redirects',
    'place_collection_details','guide_collection_details','guide_sections','collection_place_pins'] LOOP
    EXECUTE format('SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)::text),''[]'')
      FROM public.%I r WHERE account_id=$1 AND collection_id=$2',relation)
      INTO children USING p_record.account_id,p_record.id;
    related:=related||jsonb_build_object(relation,children);
  END LOOP;
  SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY p.section_id,p.media_id),'[]') INTO section_photos
    FROM public.guide_section_photos p JOIN public.guide_sections s ON (s.id,s.account_id)=(p.section_id,p.account_id)
    WHERE p.account_id=p_record.account_id AND s.collection_id=p_record.id;
  RETURN jsonb_build_object(
    'target',jsonb_build_object('accountId',p_record.account_id,'id',p_record.id,'type',p_kind),
    'revision',p_record.revision::text,'record',to_jsonb(p_record)-'revision','related',related,'sectionPhotos',section_photos,
    'categoryPinRevision',(SELECT revision::text FROM public.account_category_pin_state
      WHERE account_id=p_record.account_id AND category=p_record.category),
    'categoryPins',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.position,p.recommendation_id)
      FROM public.category_recommendation_pins p WHERE p.account_id=p_record.account_id AND p.collection_id=p_record.id),'[]'),
    'listLinks',coalesce((SELECT jsonb_agg(to_jsonb(l) ORDER BY l.id) FROM public.collection_list_links l
      WHERE l.account_id=p_record.account_id AND p_record.id IN (l.host_collection_id,l.linked_collection_id)),'[]'),
    'placeLinks',coalesce((SELECT jsonb_agg(to_jsonb(l) ORDER BY l.child_collection_id) FROM public.collection_location_links l
      WHERE l.account_id=p_record.account_id AND p_record.id IN (l.child_collection_id,l.location_collection_id)),'[]'),
    'linkedRevisions',coalesce((SELECT jsonb_agg(jsonb_build_object('id',c.id,'revision',c.revision::text) ORDER BY c.id)
      FROM public.collections c WHERE c.account_id=p_record.account_id AND c.id<>p_record.id AND (
        EXISTS(SELECT FROM public.collection_list_links l WHERE l.account_id=c.account_id
          AND ((l.host_collection_id=p_record.id AND l.linked_collection_id=c.id)
            OR (l.linked_collection_id=p_record.id AND l.host_collection_id=c.id)))
        OR EXISTS(SELECT FROM public.collection_location_links l WHERE l.account_id=c.account_id
          AND ((l.child_collection_id=p_record.id AND l.location_collection_id=c.id)
            OR (l.location_collection_id=p_record.id AND l.child_collection_id=c.id))))),'[]')
  );
END;
$$;
REVOKE ALL ON FUNCTION ops.content_action_snapshot(public.collections,text) FROM PUBLIC;

CREATE FUNCTION ops.admin_content_action(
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
      AND a.action_type IN ('content_edit','content_archive','content_undo')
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
      AND operation IN ('edit','archive','undo') AND p_input->>'digest' ~ '^[a-f0-9]{64}$'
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
  IF NOT EXISTS(SELECT FROM public.guest_collections c WHERE c.id=subject AND c.account_id=owner_id)
    AND NOT ((p_mode='status' OR operation='undo') AND EXISTS(
      SELECT FROM ops.actions d JOIN ops.admin_grants g ON g.id=d.actor_grant_id
      WHERE d.content_owner_id=owner_id AND d.target_type=kind AND d.target_id=subject::text
        AND d.action_type IN ('content_edit','content_archive') AND d.receipt_state='applied'
        AND g.environment=p_environment)) THEN
    RETURN '{"error":"not_found"}';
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
  snapshot:=ops.content_action_snapshot(target,kind);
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
        reverses_action_id,created_at)
      VALUES((p_input->>'actionId')::uuid,p_grant,p_version,p_session,p_generation,request_key_input,
        1,decode(p_input->>'ciphertext','hex'),request_digest_input,'content_'||operation,reason,
        gen_random_uuid(),preview_end,kind,subject::text,target.revision::text,subject,owner_id,
        confirmation_digest,original_action_id,stamp) RETURNING * INTO STRICT decision;
    END IF;
    RETURN jsonb_build_object('requestKey',request_key_input,'actionId',decision.id,'previewId',decision.preview_id,
      'expiresAt',decision.preview_expires_at,'confirmation',owner_account.handle,'summary',CASE operation
        WHEN 'edit' THEN 'Update the title and description of this '||kind||'.'
        WHEN 'archive' THEN 'Archive this '||kind||' and release its public URL.'
        ELSE 'Restore the title, description and archive state from the retained revision.' END);
  END IF;

  IF p_mode='prepare' THEN
    UPDATE ops.actions SET content_prepared_xid=pg_current_xact_id() WHERE id=decision.id;
    RETURN jsonb_build_object('actionId',decision.id,'capturedAt',transaction_timestamp(),
      'snapshot',CASE WHEN operation<>'undo' THEN snapshot END)
      || CASE WHEN operation='undo' THEN jsonb_build_object('undoCiphertext',encode(retained.before_ciphertext,'hex'))
        ELSE '{}'::jsonb END;
  END IF;

  archive_before:=target.archived_at IS NOT NULL;
  IF operation='undo' THEN
    before_fields:=p_input->'before';
    IF retained.restore_digest IS DISTINCT FROM sha256(convert_to(before_fields::text,'UTF8')) THEN
      RETURN '{"error":"invalid_input"}';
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
    before_fields:=jsonb_build_object('title',target.title,'description',target.description,'archived_at',target.archived_at);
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
    revision=c.revision+1,updated_at=stamp
    WHERE c.id=subject AND c.account_id=owner_id RETURNING c.* INTO STRICT target;
  IF operation<>'undo' THEN
    INSERT INTO ops.content_revisions(id,account_id,action_id,target_type,target_id,target_version,before_ciphertext,
      captured_at,expires_at,restore_digest,applied_graph_digest)
    VALUES(revision_id,owner_id,decision.id,kind,subject,decision.expected_target_version,
      decode(p_input->>'beforeCiphertext','hex'),transaction_timestamp(),transaction_timestamp()+interval '720 hours',
      before_digest,sha256(convert_to(ops.content_action_snapshot(target,kind)::text,'UTF8')));
    INSERT INTO ops.content_revision_media(revision_id,account_id,media_id)
    SELECT revision_id,owner_id,media FROM unnest(media_ids) AS m(media) ORDER BY media;
  END IF;
  result:=jsonb_build_object('requestKey',request_key_input,'actionId',decision.id,'state','applied',
    'version',target.revision::text,'archived',target.archived_at IS NOT NULL);
  IF operation<>'undo' THEN result:=result||jsonb_build_object('revisionId',revision_id); END IF;
  UPDATE ops.actions SET receipt_state='applied',completed_at=clock_timestamp(),preview_ciphertext=NULL,
    content_prepared_xid=NULL,content_receipt=result,outcome_code='applied' WHERE id=decision.id;
  INSERT INTO ops.audit_events(environment,actor,actor_grant_id,action_id,request_id,request_key,event_type,target_type,
    target_ref,account_scope_ref,reason_code,outcome_code,prior_state_code,resulting_state_code)
  VALUES(p_environment,'founder',p_grant,decision.id,p_request,request_key_input,'decision_applied',kind,subject::text,
    sha256(convert_to('account:'||owner_id::text,'UTF8')),reason,'applied',
    CASE WHEN archive_before THEN 'archived' ELSE 'active' END,
    CASE WHEN target.archived_at IS NOT NULL THEN 'archived' ELSE 'active' END);
  RETURN result;
EXCEPTION
  WHEN invalid_text_representation OR invalid_parameter_value THEN RETURN '{"error":"invalid_input"}';
  WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS violated_constraint = CONSTRAINT_NAME;
    IF violated_constraint IN ('collections_live_slug_uq','actions_request_key_key','actions_pkey',
      'content_revisions_pkey','one_applied_content_undo','audit_events_request_key_key') THEN RETURN '{"error":"conflict"}'; END IF;
    RAISE;
END;
$$;
REVOKE ALL ON FUNCTION ops.admin_content_action(uuid,bigint,uuid,bigint,bytea,text,uuid,text,jsonb) FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS(SELECT FROM pg_roles WHERE rolname='ops_command')
    AND has_schema_privilege('ops_command','ops','USAGE') THEN
    GRANT EXECUTE ON FUNCTION ops.admin_content_action(uuid,bigint,uuid,bigint,bytea,text,uuid,text,jsonb) TO ops_command;
  END IF;
END;
$$;
