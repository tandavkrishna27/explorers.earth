-- The legacy worker selects only kind='delete'. It must never claim a publisher retirement.
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
ALTER TABLE public.account_lifecycle_operations
  DROP CONSTRAINT account_lifecycle_operations_kind_check,
  ADD CHECK (kind IN ('delete','retire_publisher','deactivate','reactivate','cancel_deletion')),
  ADD COLUMN purge_prepared_at timestamptz,
  ADD CHECK (purge_prepared_at IS NULL OR
    (kind IN ('delete','retire_publisher') AND state IN ('running','succeeded')));

ALTER TABLE public.binding_history DROP CONSTRAINT binding_history_state_check,
  ADD CHECK (state IN ('bound','released','retirement_requested'));

-- Operator-only. No public route or runtime grant. Preserve login access during retirement.
CREATE FUNCTION public.phase1_retire_publisher(aid uuid, uid text, op uuid) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE publisher public.creator_accounts%ROWTYPE;
BEGIN
  SELECT * INTO publisher FROM public.creator_accounts WHERE id=aid FOR UPDATE;
  IF EXISTS(SELECT FROM public.account_lifecycle_operations WHERE id=op AND account_id=aid
    AND requested_by_user_id=uid AND kind='retire_publisher') THEN RETURN; END IF;
  IF publisher.status IS DISTINCT FROM 'active'
    OR NOT EXISTS (SELECT FROM public.initial_account_bindings WHERE account_id=aid AND user_id=uid)
    OR EXISTS (SELECT FROM public.account_music_identity WHERE account_id=aid)
    OR EXISTS (SELECT FROM public.user_security_state WHERE user_id=uid AND blocked_at IS NOT NULL)
    THEN RAISE EXCEPTION 'Publisher unavailable' USING ERRCODE='42501'; END IF;
  INSERT INTO public.application_command_receipts(id,account_id,operation,idempotency_key_hash,request_hash,response)
    VALUES(op,aid,'retire_publisher',sha256(uuid_send(op)),sha256(uuid_send(aid)),'{}');
  INSERT INTO public.binding_history(user_id,account_id,action_id,state,occurred_at)
    VALUES(uid,aid,op,'retirement_requested',clock_timestamp());
  UPDATE public.creator_accounts SET status='pending_deletion',deletion_requested_at=clock_timestamp(),
    updated_at=clock_timestamp(),revision=revision+1 WHERE id=aid;
  INSERT INTO public.account_lifecycle_operations(id,account_id,requested_by_user_id,kind,expected_revision,receipt_id)
    VALUES(op,aid,uid,'retire_publisher',publisher.revision,op);
END $$;
REVOKE ALL ON FUNCTION public.phase1_retire_publisher(uuid,text,uuid) FROM PUBLIC,music_runtime;

-- Only a prepared publisher operation may release its original login. Called inside finalization.
CREATE FUNCTION public.phase1_release_publisher(aid uuid, op uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE uid text;
BEGIN
  SELECT o.requested_by_user_id INTO STRICT uid FROM public.account_lifecycle_operations o
    JOIN public.creator_accounts a ON a.id=o.account_id
    JOIN public.initial_account_bindings b ON b.account_id=a.id AND b.user_id=o.requested_by_user_id
    JOIN public.binding_history h ON h.account_id=a.id AND h.user_id=b.user_id AND h.action_id=o.id
      AND h.state='retirement_requested' AND h.occurred_at<=clock_timestamp()-interval '30 days'
    WHERE a.deletion_requested_at<=clock_timestamp()-interval '30 days' AND o.id=op AND a.id=aid AND a.status='deleted' AND o.kind='retire_publisher'
      AND o.state='running' AND o.purge_prepared_at IS NOT NULL FOR UPDATE OF o,b;
  DELETE FROM public.account_recovery_proofs WHERE account_id=aid;
  DELETE FROM public.initial_account_bindings WHERE account_id=aid AND user_id=uid;
  DELETE FROM public.account_memberships WHERE account_id=aid AND user_id=uid;
  INSERT INTO public.binding_history(user_id,account_id,action_id,state,occurred_at)
    VALUES(uid,aid,op,'released',clock_timestamp());
END $$;
REVOKE ALL ON FUNCTION public.phase1_release_publisher(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.phase1_release_publisher(uuid,uuid) TO music_runtime;

CREATE OR REPLACE FUNCTION public.purge_explorers_account_content(target_account uuid,target_operation uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE current_status text; eligible boolean; removed_collections integer; removed_recommendations integer; scope_category text; login_id text; scope_kind text;
BEGIN
 PERFORM public.lock_explorers_taxonomy_catalog('people');
 PERFORM public.lock_explorers_taxonomy_catalog('places');
 SELECT status INTO current_status FROM public.creator_accounts WHERE id=target_account FOR UPDATE;
 IF current_status IS DISTINCT FROM 'pending_deletion' THEN
  RAISE EXCEPTION 'Terminal deletion authority required' USING ERRCODE='42501';
 END IF;
 -- Account -> sorted category -> operation/aggregate. Retain counters forever;
 -- zero-row statement triggers derive no scopes on an idempotent purge retry.
 FOR scope_category IN SELECT category FROM unnest(ARRAY['apps','books','games','guides','movies','people','places','products']) category ORDER BY category LOOP
  PERFORM pg_catalog.pg_advisory_xact_lock(44031,pg_catalog.hashtext(target_account::text || ':' || scope_category));
 END LOOP;
 SELECT true INTO eligible FROM public.account_lifecycle_operations o JOIN public.creator_accounts a ON a.id=o.account_id
   WHERE o.id=target_operation AND o.account_id=target_account AND o.kind IN ('delete','retire_publisher') AND o.state='running'
     AND a.deletion_requested_at<=clock_timestamp()-interval '30 days' FOR UPDATE OF o;
 IF eligible IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'Matching running terminal deletion required' USING ERRCODE='42501';
 END IF;
 -- Resolve the reviewed identity and retire affected work before parent cascades.
 IF EXISTS (SELECT FROM public.account_music_identity WHERE account_id=target_account)
   THEN RAISE EXCEPTION 'Music retirement pending' USING ERRCODE='42501'; END IF;
 SELECT user_id INTO login_id FROM public.initial_account_bindings WHERE account_id=target_account FOR UPDATE;
 SELECT kind INTO scope_kind FROM public.account_lifecycle_operations WHERE id=target_operation;
 IF scope_kind='delete' AND EXISTS (SELECT FROM public.binding_history h
      WHERE h.action_id=target_operation AND h.state='retirement_requested')
   THEN RAISE EXCEPTION 'Retirement scope changed' USING ERRCODE='42501'; END IF;
 IF scope_kind='retire_publisher' AND NOT EXISTS (
    SELECT FROM public.account_lifecycle_operations o JOIN public.application_command_receipts r ON r.id=o.receipt_id
    JOIN public.binding_history h ON h.action_id=o.id AND h.account_id=o.account_id AND h.user_id=login_id
      AND h.state='retirement_requested' AND h.occurred_at<=clock_timestamp()-interval '30 days'
    WHERE o.id=target_operation AND o.requested_by_user_id=login_id AND r.account_id=target_account
      AND r.operation='retire_publisher' AND r.id=o.id)
    THEN RAISE EXCEPTION 'Publisher binding changed' USING ERRCODE='42501'; END IF;
 DELETE FROM public.claim_proofs p USING public.profile_claims c WHERE p.claim_id=c.id
   AND (c.account_id=target_account OR (scope_kind='delete' AND c.user_id=login_id));
 DELETE FROM public.profile_claims WHERE account_id=target_account OR (scope_kind='delete' AND user_id=login_id);
 DELETE FROM public.claim_authorities WHERE account_id=target_account;
 DELETE FROM public.profile_editions WHERE account_id=target_account;
 IF scope_kind='delete' THEN
   DELETE FROM public.invitations WHERE accepted_by=login_id;
   DELETE FROM public.deliveries WHERE user_id=login_id;
   UPDATE public.command_receipts SET status='retired',result_ref=NULL,revision=NULL WHERE user_id=login_id AND status<>'retired';
 END IF;
 DELETE FROM public.deliveries d USING public.change_events e,public.content_targets t
   WHERE d.event_id=e.id AND e.target_id=t.id AND (t.profile_id=target_account
    OR t.collection_id IN (SELECT id FROM public.collections WHERE account_id=target_account)
    OR t.recommendation_id IN (SELECT id FROM public.recommendations WHERE account_id=target_account));
 DELETE FROM public.invitations i USING public.content_targets t WHERE t.id=i.target_id AND t.profile_id=target_account;
 DELETE FROM public.share_links l USING public.content_targets t WHERE t.id=l.target_id AND t.profile_id=target_account;
 UPDATE public.analytics_event_receipts SET retired_at=coalesce(retired_at,clock_timestamp()),event_id=NULL WHERE account_id=target_account AND event_id IS NOT NULL;
 DELETE FROM public.analytics_events WHERE account_id=target_account;
 DELETE FROM public.place_pin_drafts WHERE account_id=target_account;
 -- BEGIN Apps enrichment owner provenance (migration 0055).
 -- Ordered inner-to-outer against the ON DELETE RESTRICT chain
 -- acceptances -> entitlements -> generations -> bindings, with the binding's current
 -- pointer cleared BEFORE the generations it names are removed (the current-generation FK
 -- is DEFERRABLE INITIALLY DEFERRED and its deferred constraint trigger passes on a NULL
 -- pointer and on an already-deleted binding). Every statement is account-scoped, so
 -- ANOTHER owner's bindings, generations, entitlements and acceptances are untouched, and
 -- app_enrichment_snapshots is deliberately NOT deleted here: a snapshot is ownerless
 -- shared content, deleting it would destroy other owners' entitlements, and shared
 -- snapshot GC is separately approved policy that this migration does not install.
 -- This block runs BEFORE the recommendations delete below because every binding holds a
 -- RESTRICT reference to recommendations(id,account_id,category).
 DELETE FROM public.app_enrichment_acceptances WHERE account_id=target_account;
 DELETE FROM public.app_enrichment_entitlements WHERE account_id=target_account;
 -- Durable candidate provenance holds restrictive generation/owner references.
 DELETE FROM public.app_enrichment_job_candidates WHERE account_id=target_account;
 UPDATE public.app_enrichment_bindings SET current_generation_id=NULL
   WHERE account_id=target_account AND current_generation_id IS NOT NULL;
 DELETE FROM public.app_enrichment_generation_retirements WHERE generation_id IN
   (SELECT id FROM public.app_enrichment_generations WHERE account_id=target_account);
 DELETE FROM public.app_enrichment_generations WHERE account_id=target_account;
 DELETE FROM public.app_enrichment_bindings WHERE account_id=target_account;
 -- Owner Apps receipt provenance. The acceptance rows deleted above carried the
 -- actor/owner relation, but each receipt's own response still names the owner's
 -- recommendation, binding, snapshot and generation. Retire the receipt and drop the
 -- response; the 0035 response CHECK requires response IS NULL once the status is neither
 -- pending nor completed, so this stays within the existing receipt domain and uses the
 -- status/response UPDATE that already exists. Scoped to the four Apps enrichment
 -- operations, so NO protected lifecycle receipt and no other category's receipt is
 -- touched, and the receipt row itself is retained for lifecycle FK coherence.
 UPDATE public.application_command_receipts SET status='retired',response=NULL
   WHERE account_id=target_account AND status<>'retired'
     AND operation IN ('configureAppEnrichment','rebindAppEnrichment','disableAppEnrichment','acceptAppEnrichment');
 -- END Apps enrichment owner provenance.
 DELETE FROM public.sample_seeding_receipts WHERE account_id=target_account;
 DELETE FROM public.collections WHERE account_id=target_account;
 GET DIAGNOSTICS removed_collections=ROW_COUNT;
 DELETE FROM public.recommendation_app_screenshots WHERE account_id=target_account;
 DELETE FROM public.recommendation_place_photos WHERE account_id=target_account;
 DELETE FROM public.recommendation_movie_media WHERE account_id=target_account;
 DELETE FROM public.recommendations WHERE account_id=target_account;
 GET DIAGNOSTICS removed_recommendations=ROW_COUNT;
 DELETE FROM public.account_category_pin_state WHERE account_id=target_account;
 RETURN removed_collections+removed_recommendations;
END $$;

-- Ordinary disconnections stay reserved. A completed retirement returns to viewer access.
CREATE OR REPLACE FUNCTION public.phase1_claim_state(p_user text, p_session text)
RETURNS text LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT CASE
    WHEN EXISTS (SELECT FROM public.binding_history h WHERE h.user_id=s.user_id AND h.state='released'
      AND NOT EXISTS(SELECT FROM public.account_lifecycle_operations o
        WHERE o.id=h.action_id AND o.account_id=h.account_id AND o.requested_by_user_id=h.user_id
          AND o.kind='retire_publisher' AND o.state='succeeded' AND o.purge_prepared_at IS NOT NULL))
      THEN 'reserved'
    ELSE (SELECT c.state FROM public.profile_claims c
           WHERE c.user_id=s.user_id AND (c.state='conflict' OR (c.state='pending' AND c.created_at>clock_timestamp()-interval '24 hours'))
           ORDER BY (c.state='conflict') DESC LIMIT 1)
  END
  FROM public.auth_session s
  JOIN public.user_security_state u ON u.user_id=s.user_id AND u.session_version=s.session_version
  WHERE s.user_id=p_user AND s.id=p_session
    AND u.blocked_at IS NULL AND s.expires_at > (clock_timestamp() AT TIME ZONE 'UTC')
    AND EXISTS (SELECT FROM public.auth_account p WHERE p.user_id=s.user_id AND p.provider_id='google')
$$;

-- The existing immutable-event trigger runs when a parent cascade detaches its target.
-- Preserve history, but invalidate pending work and obsolete leases in that same transaction.
CREATE OR REPLACE FUNCTION public.guard_phase1_event() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF (NEW.id,NEW.action_id,NEW.event_type,NEW.subject_key,NEW.revision,NEW.created_at)
       IS DISTINCT FROM (OLD.id,OLD.action_id,OLD.event_type,OLD.subject_key,OLD.revision,OLD.created_at)
       OR (NEW.target_id IS NOT NULL AND NEW.target_id IS DISTINCT FROM OLD.target_id) THEN
    RAISE EXCEPTION 'Event identity is immutable' USING ERRCODE='23514';
  END IF;
  IF OLD.target_id IS NOT NULL AND NEW.target_id IS NULL THEN
    UPDATE public.deliveries SET state='skipped',outcome='obsolete',sending=false,lease_id=NULL,lease_until=NULL
      WHERE event_id=OLD.id AND state IN ('pending','leased');
  END IF;
  RETURN NEW;
END $$;
