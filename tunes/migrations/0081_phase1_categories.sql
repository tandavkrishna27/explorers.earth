-- Storage only. Existing clients still see eight categories. Backfill runs separately.
ALTER TABLE public.entities DROP CONSTRAINT entities_kind_check,
  ADD CONSTRAINT entities_kind_check CHECK (kind IN ('place','movie','book','game','app','product','person','experience'));
ALTER TABLE public.account_category_settings DROP CONSTRAINT account_category_settings_category_check,
  ADD CONSTRAINT account_category_settings_category_check CHECK (category IN ('places','guides','movies','books','games','apps','products','people','experiences'));
ALTER TABLE public.collections DROP CONSTRAINT collections_category_check,
  ADD CONSTRAINT collections_category_check CHECK (category IN ('places','guides','movies','books','games','apps','products','people','experiences'));
ALTER TABLE public.recommendations DROP CONSTRAINT recommendations_category_check,
  ADD CONSTRAINT recommendations_category_check CHECK (category IN ('places','movies','books','games','apps','products','people','experiences'));
ALTER TABLE public.collection_items DROP CONSTRAINT collection_items_category_check,
  ADD CONSTRAINT collection_items_category_check CHECK (category IN ('places','movies','books','games','apps','products','people','experiences'));
ALTER TABLE public.account_category_content_state DROP CONSTRAINT account_category_content_state_category_check,
  ADD CONSTRAINT account_category_content_state_category_check CHECK (category IN ('places','guides','movies','books','games','apps','products','people','experiences'));
ALTER TABLE public.account_category_pin_state DROP CONSTRAINT account_category_pin_state_category_check,
  ADD CONSTRAINT account_category_pin_state_category_check CHECK (category IN ('movies','books','games','apps','products','people','experiences'));
ALTER TABLE public.collection_list_links DROP CONSTRAINT collection_list_links_host_category_check,
  ADD CONSTRAINT collection_list_links_host_category_check CHECK (host_category IN ('places','guides','movies','books','games','apps','products','people','experiences'));
ALTER TABLE public.collection_list_links DROP CONSTRAINT collection_list_links_linked_category_check,
  ADD CONSTRAINT collection_list_links_linked_category_check CHECK (linked_category IN ('places','guides','movies','books','games','apps','products','people','experiences'));
ALTER TABLE public.analytics_events DROP CONSTRAINT analytics_events_category_check,
  ADD CONSTRAINT analytics_events_category_check CHECK (category IN ('places','guides','movies','books','games','apps','products','people','experiences'));
ALTER TABLE public.analytics_events DROP CONSTRAINT analytics_events_page_check,
  ADD CONSTRAINT analytics_events_page_check CHECK (page IN ('public-profile','public-home','recommendation-detail','public-movies','public-books','public-games','public-apps','public-products','public-people','public-guides','public-experiences'));

-- No public Experience records or pins until the activation migration.
ALTER TABLE public.account_category_settings ADD CONSTRAINT experience_setting_hidden
  CHECK (category <> 'experiences' OR (NOT is_public AND pinned_order IS NULL AND display_order BETWEEN 0 AND 8));
ALTER TABLE public.collections ADD CONSTRAINT experience_collection_disabled
  CHECK (category <> 'experiences' OR (visibility='private' AND publication_state='draft' AND pin_order IS NULL));
ALTER TABLE public.recommendations ADD CONSTRAINT experience_recommendation_disabled
  CHECK (category <> 'experiences' OR publication_state='draft');

CREATE OR REPLACE FUNCTION public.guard_recommendation_entity_kind() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 IF EXISTS (SELECT 1 FROM public.recommendations r JOIN public.entities e ON e.id=r.entity_id
   WHERE (CASE r.category WHEN 'places' THEN e.kind IN ('place','person') WHEN 'movies' THEN e.kind='movie'
    WHEN 'books' THEN e.kind='book' WHEN 'games' THEN e.kind='game' WHEN 'apps' THEN e.kind='app'
    WHEN 'products' THEN e.kind='product' WHEN 'people' THEN e.kind='person' WHEN 'experiences' THEN e.kind='experience' ELSE false END)=false
   AND (CASE WHEN TG_TABLE_NAME='entities' THEN e.id=NEW.id ELSE r.id=NEW.id END))
 THEN RAISE EXCEPTION 'Recommendation entity kind mismatch' USING ERRCODE='23514'; END IF;
 RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.explorers_content_revision_lifecycle() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE scope_category text;
BEGIN
 IF TG_TABLE_SCHEMA<>'public' OR TG_TABLE_NAME<>'creator_accounts' OR TG_OP<>'UPDATE' OR TG_WHEN<>'AFTER' THEN
  RAISE EXCEPTION 'Invalid lifecycle revision source' USING ERRCODE='42501'; END IF;
 FOR scope_category IN SELECT category FROM unnest(ARRAY['apps','books','experiences','games','guides','movies','people','places','products']) category ORDER BY category LOOP
  PERFORM pg_catalog.pg_advisory_xact_lock(44031,pg_catalog.hashtext(NEW.id::text || ':' || scope_category));
  IF scope_category='places' THEN
   PERFORM public.explorers_places_category_mutation(NEW.id);
  ELSE
  INSERT INTO public.account_category_content_state(account_id,category,revision) VALUES(NEW.id,scope_category,1)
   ON CONFLICT(account_id,category) DO UPDATE SET revision=public.account_category_content_state.revision+1;
  END IF;
 END LOOP;
 RETURN NULL;
END $$;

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
 FOR scope_category IN SELECT category FROM unnest(ARRAY['apps','books','experiences','games','guides','movies','people','places','products']) category ORDER BY category LOOP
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
