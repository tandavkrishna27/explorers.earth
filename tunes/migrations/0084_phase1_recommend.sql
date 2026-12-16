-- Recommend can contribute an unreviewed activity and a separate personal tip.
-- Neither command grants catalog editing, publishing or hosting authority.
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

ALTER TABLE public.experience_recommendation_context
  ADD COLUMN suggestion_kind text CHECK(suggestion_kind IN ('manual','social','site','maps')),
  ADD COLUMN suggestion_value text CHECK(length(btrim(suggestion_value)) BETWEEN 1 AND 500),
  ADD CHECK((suggestion_kind IS NULL)=(suggestion_value IS NULL)),
  ADD CHECK(suggestion_kind IS NULL OR reported_assignment IS NULL);

CREATE FUNCTION public.phase1_create_experience(p_actor uuid,p_entity uuid,p_family text,p_plan jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE target uuid;
BEGIN
  PERFORM 1 FROM public.creator_accounts WHERE id=p_actor AND status='active' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Inactive contributor' USING ERRCODE='23514'; END IF;
  PERFORM 1 FROM public.experience_families WHERE code=p_family AND active FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unavailable family' USING ERRCODE='23514'; END IF;
  PERFORM 1 FROM public.entities e WHERE e.id=p_entity AND e.kind='experience' AND e.origin='manual'
    AND NOT EXISTS(SELECT FROM public.recommendations WHERE entity_id=e.id) FOR UPDATE OF e;
  IF NOT FOUND THEN RAISE EXCEPTION 'Expected new manual activity' USING ERRCODE='23514'; END IF;

  -- The identity trigger binds the exact entity target and snapshots the title.
  -- No caller-supplied approval, reusable flag, assignments or artwork.
  INSERT INTO public.experience_entity_details
    (entity_id,contributed_by,family,form,summary,delivery,format_label,duration_qty,
     duration_unit,extra_minutes,flexible,season)
    VALUES(p_entity,p_actor,p_family,'shared',p_plan->>'summary',p_plan->>'delivery',
      p_plan->>'formatLabel',(p_plan->>'durationQty')::integer,p_plan->>'durationUnit',
      (p_plan->>'extraMinutes')::smallint,(p_plan->>'flexible')::boolean,p_plan->>'season')
    RETURNING target_id INTO target;

  INSERT INTO public.experience_steps(parent_id,position,title)
    SELECT target,n-1,label FROM jsonb_array_elements_text(p_plan->'steps') WITH ORDINALITY AS step(label,n);
  INSERT INTO public.packing_items(parent_id,position,label)
    SELECT target,n-1,label FROM jsonb_array_elements_text(p_plan->'packing') WITH ORDINALITY AS item(label,n);
  RETURN target;
END $$;

CREATE FUNCTION public.phase1_recommend_context(p_actor uuid,p_recommendation uuid,p_place uuid,
  p_provider jsonb,p_url text,p_guided boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE activity uuid; proposal uuid; provider uuid;
BEGIN
  SELECT r.entity_id INTO activity FROM public.recommendations r
    JOIN public.creator_accounts a ON a.id=r.account_id
    JOIN public.recommendation_subjects s ON s.recommendation_id=r.id
    JOIN public.experience_entity_details d ON d.entity_id=r.entity_id AND d.target_id=s.target_id
    JOIN public.experience_families f ON f.code=d.family
    WHERE r.id=p_recommendation AND a.id=p_actor AND a.status='active'
      AND r.category='experiences' AND r.archived_at IS NULL AND NOT r.is_sample
      AND f.active AND d.archived_at IS NULL
      AND (d.approved_at<=now() OR (d.approved_at IS NULL AND d.contributed_by=p_actor))
    FOR SHARE OF r,a,d,f;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unavailable recommendation' USING ERRCODE='23514'; END IF;

  IF p_place IS NOT NULL THEN
    PERFORM 1 FROM public.recommendations r
      JOIN public.collection_items i ON i.recommendation_id=r.id
      JOIN public.collections c ON c.id=i.collection_id
      WHERE r.account_id=p_actor AND r.category='places' AND r.entity_id=p_place
        AND r.archived_at IS NULL AND NOT r.is_sample AND c.archived_at IS NULL AND NOT c.is_sample
      LIMIT 1 FOR SHARE OF r,i,c;
    IF NOT FOUND THEN RAISE EXCEPTION 'Unavailable place' USING ERRCODE='23514'; END IF;
  END IF;

  -- Only an explicitly selected, still-visible profile can become a proposal.
  -- Retirement detaches the provider and clears reporter IDs through 0083.
  IF p_provider ? 'profileId' THEN
    SELECT a.id INTO provider FROM public.creator_accounts a
      WHERE a.id=(p_provider->>'profileId')::uuid AND a.status='active'
        AND a.onboarding_status='complete' AND a.public_profile
        AND a.display_name IS NOT NULL AND a.handle IS NOT NULL
        AND public.phase1_public('profile',a.id) FOR SHARE OF a;
    IF NOT FOUND THEN RAISE EXCEPTION 'Unavailable provider' USING ERRCODE='23514'; END IF;
    INSERT INTO public.experience_assignments(entity_id,provider_id,reported_by,source_ref,status)
      VALUES(activity,provider,p_actor,'recommendation','proposed') RETURNING id INTO proposal;
  END IF;

  INSERT INTO public.experience_recommendation_context
    (recommendation_id,entity_id,contextual_place,reported_assignment,source_url,self_guided,
     suggestion_kind,suggestion_value)
    VALUES(p_recommendation,activity,p_place,proposal,p_url,p_guided,
      p_provider->>'kind',p_provider->>'value');
END $$;

REVOKE ALL ON FUNCTION public.phase1_create_experience(uuid,uuid,text,jsonb),
  public.phase1_recommend_context(uuid,uuid,uuid,jsonb,text,boolean) FROM PUBLIC,music_runtime;
GRANT EXECUTE ON FUNCTION public.phase1_create_experience(uuid,uuid,text,jsonb),
  public.phase1_recommend_context(uuid,uuid,uuid,jsonb,text,boolean) TO music_runtime;

CREATE OR REPLACE FUNCTION public.purge_explorers_account_content(target_account uuid,target_operation uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE draft record; current_status text; eligible boolean; removed_collections integer; removed_recommendations integer; scope_category text; login_id text; scope_kind text;
BEGIN
 PERFORM public.lock_explorers_taxonomy_catalog('people');
 PERFORM public.lock_explorers_taxonomy_catalog('places');
 SELECT status INTO current_status FROM public.creator_accounts WHERE id=target_account FOR UPDATE;
 IF current_status IS DISTINCT FROM 'pending_deletion' THEN
  RAISE EXCEPTION 'Terminal deletion authority required' USING ERRCODE='42501';
 END IF;
 -- Account -> sorted category -> operation/aggregate. Retain counters forever;
 -- zero-row statement triggers derive no scopes on an idempotent purge retry.
 FOR scope_category IN SELECT category FROM unnest(ARRAY['apps','books','experiences','games','guides','movies','people','places','products']) category ORDER BY category LOOP
  PERFORM pg_catalog.pg_advisory_xact_lock(44031,pg_catalog.hashtext(target_account::text || ':' || scope_category));
 END LOOP;
 SELECT true INTO eligible FROM public.account_lifecycle_operations o JOIN public.creator_accounts a ON a.id=o.account_id
   WHERE o.id=target_operation AND o.account_id=target_account AND o.kind IN ('delete','retire_publisher') AND o.state='running'
     AND a.deletion_requested_at<=clock_timestamp()-interval '30 days' FOR UPDATE OF o;
 IF eligible IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'Matching running terminal deletion required' USING ERRCODE='42501';
 END IF;
 -- Release both live and revoked references before probing storage deletion.
 DELETE FROM public.experience_media WHERE account_id=target_account;
 DELETE FROM public.place_profile_matches WHERE account_id=target_account;
 DELETE FROM public.person_profile_matches WHERE account_id=target_account;
 UPDATE public.experience_assignments SET provider_id=NULL,status='detached',revision=revision+1 WHERE provider_id=target_account;
 UPDATE public.experience_assignments SET reported_by=NULL WHERE reported_by=target_account;
 -- Erase private contributions while preserving shared or reviewed identities.
 FOR draft IN SELECT d.entity_id,d.target_id FROM public.experience_entity_details d
  WHERE d.contributed_by=target_account AND d.approved_at IS NULL AND d.source_ref IS NULL
    AND d.form='shared' AND NOT d.reusable
    AND NOT EXISTS(SELECT FROM public.recommendations r WHERE r.entity_id=d.entity_id AND r.account_id<>target_account)
    AND NOT EXISTS(SELECT FROM public.experience_assignments a WHERE a.entity_id=d.entity_id AND a.status='assigned')
  FOR UPDATE OF d
 LOOP
   DELETE FROM public.experience_steps WHERE parent_id=draft.target_id;
   DELETE FROM public.packing_items WHERE parent_id=draft.target_id;
   UPDATE public.entities SET title='Removed experience',search_document=''::tsvector WHERE id=draft.entity_id;
   UPDATE public.experience_entity_details SET reviewed_title='Removed experience',
    summary=NULL,delivery=NULL,format_label=NULL,duration_qty=NULL,duration_unit=NULL,
    extra_minutes=NULL,flexible=NULL,season=NULL,practical='{}',archived_at=now(),contributed_by=NULL
    WHERE entity_id=draft.entity_id;
 END LOOP;
 UPDATE public.experience_entity_details SET contributed_by=NULL WHERE contributed_by=target_account;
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
