-- Only reviewed catalog records. The family registry has no sample activities.
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

CREATE TABLE public.experience_families (
 code text PRIMARY KEY, label text NOT NULL, icon_key text NOT NULL, art_key text NOT NULL,
 art_version integer NOT NULL DEFAULT 1 CHECK(art_version>0), source_ref text NOT NULL DEFAULT 'docs/product/ux/experience-art.js',
 rights_ref text NOT NULL DEFAULT 'original-svg', active boolean NOT NULL DEFAULT true
);
INSERT INTO public.experience_families(code,label,icon_key,art_key)
 SELECT k,n,icon,'experience/'||k FROM (VALUES
 ('tours','Tours and guided exploration','route'),('outdoor','Outdoor, adventure and sport','mountain'),
 ('food','Food and drink','utensils'),('classes','Classes, workshops and creative learning','pen-line'),
 ('wellness','Wellness and movement','heart'),('visits','Attractions and visits','map-pin'),
 ('events','Live events and culture','ticket'),('nature','Nature and wildlife','sun')) AS f(k,n,icon);
CREATE TABLE public.experience_entity_details (
 entity_id uuid PRIMARY KEY, kind text NOT NULL DEFAULT 'experience' CHECK(kind='experience'),
 FOREIGN KEY(entity_id,kind) REFERENCES public.entities(id,kind),
 target_id uuid NOT NULL UNIQUE REFERENCES public.content_targets(id),
 approved_at timestamptz, artwork_key text, artwork_version integer, rights_ref text,
 CHECK(approved_at IS NULL OR nullif(btrim(source_ref),'') IS NOT NULL),
 CHECK(num_nonnulls(artwork_key,artwork_version,rights_ref)=0 OR
       (num_nonnulls(artwork_key,artwork_version,rights_ref)=3 AND artwork_version>0
        AND btrim(artwork_key)<>'' AND btrim(rights_ref)<>'')),
 UNIQUE(entity_id,form),
 -- Snapshot the reviewed name, independent of mutable provider metadata.
 reviewed_title text NOT NULL CHECK(btrim(reviewed_title)<>''),
 family text NOT NULL REFERENCES public.experience_families(code),
 form text NOT NULL CHECK(form IN ('shared','original')),
 related_activity_id uuid, related_form text NOT NULL DEFAULT 'shared' CHECK(related_form='shared'),
 FOREIGN KEY(related_activity_id,related_form) REFERENCES public.experience_entity_details(entity_id,form),
 CHECK(related_activity_id IS NULL OR (form='original' AND related_activity_id<>entity_id)),
 reusable boolean NOT NULL DEFAULT false CHECK(NOT reusable OR form='shared'),
 summary text, delivery text CHECK(delivery IN ('in_person','online','hybrid')), format_label text,
 duration_qty int CHECK(duration_qty>0), duration_unit text CHECK(duration_unit IN ('minute','hour','day','week')),
 extra_minutes smallint CHECK(extra_minutes BETWEEN 0 AND 59), flexible boolean,
 CHECK((duration_qty IS NULL)=(duration_unit IS NULL)),
 CHECK(extra_minutes IS NULL OR duration_unit IS NOT DISTINCT FROM 'hour'),
 practical jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(practical)='object'),
 season text, source_ref text, contributed_by uuid REFERENCES public.creator_accounts(id),
 revision bigint NOT NULL DEFAULT 1 CHECK(revision>0), archived_at timestamptz
);
CREATE TABLE public.experience_terms (
 entity_id uuid NOT NULL REFERENCES public.experience_entity_details(entity_id) ON DELETE CASCADE,
 locale text NOT NULL, role text NOT NULL CHECK(role IN ('alias','tag')),
 normalized text NOT NULL, label text NOT NULL, source_ref text NOT NULL CHECK(btrim(source_ref)<>''),
 PRIMARY KEY(entity_id,locale,role,normalized)
);
CREATE INDEX experience_lookup ON public.experience_terms(locale,normalized text_pattern_ops);
-- One active program assignment. A provider suggestion is evidence, not authority.
CREATE TABLE public.experience_assignments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), entity_id uuid NOT NULL REFERENCES public.experience_entity_details(entity_id),
 provider_id uuid REFERENCES public.creator_accounts(id), reported_by uuid REFERENCES public.creator_accounts(id), source_ref text NOT NULL CHECK(btrim(source_ref)<>''),
 required_form text GENERATED ALWAYS AS (CASE WHEN status='assigned' THEN 'original' END) STORED,
 FOREIGN KEY(entity_id,required_form) REFERENCES public.experience_entity_details(entity_id,form),
 UNIQUE(id,entity_id),
 status text NOT NULL CHECK(status IN ('proposed','assigned','disputed','detached')),
 CHECK(status<>'assigned' OR provider_id IS NOT NULL), revision bigint NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX one_program_manager ON public.experience_assignments(entity_id) WHERE status='assigned';
CREATE TABLE public.person_profile_matches (
 person_id uuid PRIMARY KEY, kind text NOT NULL DEFAULT 'person' CHECK(kind='person'),
 FOREIGN KEY(person_id,kind) REFERENCES public.entities(id,kind), account_id uuid NOT NULL REFERENCES public.creator_accounts(id),
 evidence_kind text NOT NULL CHECK(evidence_kind IN ('verified_subject','reviewed_document','provider_confirmation')),
 evidence_ref text NOT NULL CHECK(btrim(evidence_ref)<>''), accepted_at timestamptz NOT NULL, revoked_at timestamptz
);
CREATE TABLE public.place_profile_matches (
 place_id uuid NOT NULL, kind text NOT NULL DEFAULT 'place' CHECK(kind='place'),
 FOREIGN KEY(place_id,kind) REFERENCES public.entities(id,kind), account_id uuid NOT NULL REFERENCES public.creator_accounts(id),
 evidence_ref text NOT NULL CHECK(btrim(evidence_ref)<>''), accepted_at timestamptz NOT NULL, revoked_at timestamptz,
 PRIMARY KEY(place_id,account_id)
);

CREATE TABLE public.experience_recommendation_context (
 recommendation_id uuid PRIMARY KEY REFERENCES public.recommendation_subjects(recommendation_id) ON DELETE CASCADE,
 category text NOT NULL DEFAULT 'experiences' CHECK(category='experiences'),
 FOREIGN KEY(recommendation_id,category) REFERENCES public.recommendations(id,category) ON DELETE CASCADE,
 contextual_place uuid, place_kind text NOT NULL DEFAULT 'place' CHECK(place_kind='place'),
 FOREIGN KEY(contextual_place,place_kind) REFERENCES public.entities(id,kind),
 entity_id uuid NOT NULL REFERENCES public.experience_entity_details(entity_id),
 FOREIGN KEY(recommendation_id,entity_id) REFERENCES public.recommendations(id,entity_id) ON DELETE CASCADE,
 reported_assignment uuid, FOREIGN KEY(reported_assignment,entity_id) REFERENCES public.experience_assignments(id,entity_id),
 source_url text, self_guided boolean
);

-- M3 supports only base experience targets. M4 will extend these parent references.
CREATE TABLE public.experience_locations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), parent_id uuid NOT NULL REFERENCES public.experience_entity_details(target_id) ON DELETE CASCADE,
 role text NOT NULL CHECK(role IN ('area','venue','stop')), position int NOT NULL CHECK(position>=0),
 place_id uuid, place_kind text NOT NULL DEFAULT 'place' CHECK(place_kind='place'),
 FOREIGN KEY(place_id,place_kind) REFERENCES public.entities(id,kind),
 label text NOT NULL, public_address text, lat numeric, lng numeric, source_ref text, expires_at timestamptz,
 CHECK((lat IS NULL)=(lng IS NULL) AND lat BETWEEN -90 AND 90 AND lng BETWEEN -180 AND 180),
 UNIQUE(parent_id,position) DEFERRABLE INITIALLY DEFERRED, UNIQUE(id,parent_id)
);
CREATE TABLE public.experience_steps (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), parent_id uuid NOT NULL REFERENCES public.experience_entity_details(target_id) ON DELETE CASCADE,
 title text NOT NULL CHECK(btrim(title)<>''), description text, day int CHECK(day>0),
 position int NOT NULL CHECK(position>=0), stop_id uuid, duration_minutes int CHECK(duration_minutes>0),
 FOREIGN KEY(stop_id,parent_id) REFERENCES public.experience_locations(id,parent_id),
 UNIQUE(parent_id,position) DEFERRABLE INITIALLY DEFERRED, UNIQUE(id,parent_id)
);
CREATE TABLE public.packing_items (
 parent_id uuid NOT NULL REFERENCES public.experience_entity_details(target_id) ON DELETE CASCADE, position int NOT NULL CHECK(position>=0),
 label text NOT NULL, linked_target uuid REFERENCES public.content_targets(id) ON DELETE SET NULL, PRIMARY KEY(parent_id,position)
);
CREATE TABLE public.experience_media (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), parent_id uuid NOT NULL REFERENCES public.experience_entity_details(target_id) ON DELETE CASCADE,
 step_id uuid, FOREIGN KEY(step_id,parent_id) REFERENCES public.experience_steps(id,parent_id) ON DELETE CASCADE,
 slot text NOT NULL CHECK(slot IN ('cover','gallery','step')), position int NOT NULL CHECK(position>=0),
 CHECK((slot='step')=(step_id IS NOT NULL)), CHECK(slot='gallery' OR position=0),
 account_id uuid NOT NULL, media_id uuid NOT NULL, FOREIGN KEY(media_id,account_id) REFERENCES public.media_assets(id,account_id),
 credit text, alt text, reuse_allowed boolean NOT NULL DEFAULT false, rights_ref text NOT NULL CHECK(btrim(rights_ref)<>''), approved_at timestamptz,
 revision bigint NOT NULL DEFAULT 1, revoked_at timestamptz
);
CREATE UNIQUE INDEX one_visible_asset ON public.experience_media(parent_id,slot,step_id,position) NULLS NOT DISTINCT WHERE revoked_at IS NULL;
CREATE INDEX experience_asset_usage ON public.experience_media(media_id);

CREATE FUNCTION public.phase1_experience_identity() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF TG_OP='UPDATE' THEN
   IF (NEW.entity_id,NEW.target_id) IS DISTINCT FROM (OLD.entity_id,OLD.target_id) THEN
     RAISE EXCEPTION 'Immutable experience identity' USING ERRCODE='23514';
   END IF;
   NEW.revision := OLD.revision+1;
 ELSE
   IF NEW.reviewed_title IS NULL THEN
     SELECT title INTO NEW.reviewed_title FROM public.entities WHERE id=NEW.entity_id FOR SHARE;
   END IF;
   IF NEW.target_id IS NULL THEN
     SELECT id INTO NEW.target_id FROM public.content_targets WHERE entity_id=NEW.entity_id;
   END IF;
   IF NOT EXISTS(SELECT FROM public.content_targets WHERE id=NEW.target_id AND entity_id=NEW.entity_id FOR SHARE) THEN
     RAISE EXCEPTION 'Missing or incorrect entity target' USING ERRCODE='23503';
   END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER phase1_experience_identity BEFORE INSERT OR UPDATE ON public.experience_entity_details
 FOR EACH ROW EXECUTE FUNCTION public.phase1_experience_identity();

-- The read-only runtime rechecks eligibility after taking these locks in the save transaction.
CREATE FUNCTION public.phase1_lock_experience(p_target uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 PERFORM 1 FROM public.experience_entity_details d JOIN public.experience_families f ON f.code=d.family
 JOIN public.entities e ON e.id=d.entity_id WHERE d.target_id=p_target FOR SHARE OF d,f,e;
END $$;

ALTER TABLE public.media_assets DROP CONSTRAINT media_assets_purpose_check,
 ADD CONSTRAINT media_assets_purpose_check CHECK(purpose IN
 ('profile','background','feed','collection','recommendation','guide','claim-evidence','experience'));

-- A shared trail has no assigned provider and can only use registry artwork.
CREATE FUNCTION public.phase1_experience_asset() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF TG_TABLE_NAME='experience_media' THEN
   PERFORM 1 FROM public.creator_accounts WHERE id=NEW.account_id AND status='active' FOR SHARE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Inactive media owner' USING ERRCODE='23514'; END IF;
   IF NEW.revoked_at IS NULL THEN
     PERFORM 1 FROM public.media_assets m
       JOIN public.experience_assignments a ON a.provider_id=m.account_id AND a.status='assigned'
       JOIN public.experience_entity_details d ON d.entity_id=a.entity_id
       WHERE d.target_id=NEW.parent_id AND m.id=NEW.media_id AND m.account_id=NEW.account_id
         AND m.purpose='experience' AND m.status='ready' AND m.byte_size BETWEEN 1 AND 5242880
         AND m.mime_type IN ('image/png','image/webp','image/jpeg') FOR SHARE OF m,a;
     IF NOT FOUND THEN RAISE EXCEPTION 'Incorrect experience asset' USING ERRCODE='23514'; END IF;
   END IF;
 ELSIF TG_TABLE_NAME='media_assets' THEN
   IF (NEW.content_sha256 IS DISTINCT FROM OLD.content_sha256 OR NEW.status<>'ready' OR NEW.purpose<>'experience' OR NEW.byte_size NOT BETWEEN 1 AND 5242880
       OR NEW.mime_type NOT IN ('image/png','image/webp','image/jpeg'))
     AND EXISTS(SELECT FROM public.experience_media WHERE media_id=OLD.id AND revoked_at IS NULL)
   THEN RAISE EXCEPTION 'Revoke experience media first' USING ERRCODE='23514'; END IF;
 ELSIF OLD.status='assigned' THEN
   IF TG_OP='UPDATE' AND (NEW.status,NEW.provider_id,NEW.entity_id) IS NOT DISTINCT FROM
                         (OLD.status,OLD.provider_id,OLD.entity_id) THEN RETURN NEW; END IF;
   IF EXISTS(SELECT FROM public.experience_media m JOIN public.experience_entity_details d ON d.target_id=m.parent_id
             WHERE d.entity_id=OLD.entity_id AND m.revoked_at IS NULL)
   THEN RAISE EXCEPTION 'Revoke provider media first' USING ERRCODE='23514'; END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER experience_asset_guard BEFORE INSERT OR UPDATE ON public.experience_media
 FOR EACH ROW EXECUTE FUNCTION public.phase1_experience_asset();
CREATE TRIGGER experience_asset_reverse BEFORE UPDATE OF purpose,status,byte_size,mime_type,content_sha256 ON public.media_assets
 FOR EACH ROW EXECUTE FUNCTION public.phase1_experience_asset();
CREATE TRIGGER experience_provider_reverse BEFORE UPDATE OR DELETE ON public.experience_assignments
 FOR EACH ROW EXECUTE FUNCTION public.phase1_experience_asset();

REVOKE ALL ON public.experience_families,
  public.experience_entity_details,
  public.experience_terms,
  public.experience_assignments,
  public.person_profile_matches,
  public.place_profile_matches,
  public.experience_recommendation_context,
  public.experience_locations,
  public.experience_steps,
  public.packing_items,
  public.experience_media FROM PUBLIC,music_runtime;
GRANT SELECT ON public.experience_families,
  public.experience_entity_details,
  public.experience_terms,
  public.experience_assignments,
  public.person_profile_matches,
  public.place_profile_matches,
  public.experience_recommendation_context,
  public.experience_locations,
  public.experience_steps,
  public.packing_items,
  public.experience_media TO music_runtime;
REVOKE ALL ON FUNCTION public.phase1_experience_identity(),public.phase1_experience_asset(),
 public.phase1_lock_experience(uuid) FROM PUBLIC,music_runtime;
GRANT EXECUTE ON FUNCTION public.phase1_lock_experience(uuid) TO music_runtime;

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
 -- Release both live and revoked references before probing storage deletion.
 DELETE FROM public.experience_media WHERE account_id=target_account;
 DELETE FROM public.place_profile_matches WHERE account_id=target_account;
 DELETE FROM public.person_profile_matches WHERE account_id=target_account;
 UPDATE public.experience_assignments SET provider_id=NULL,status='detached',revision=revision+1 WHERE provider_id=target_account;
 UPDATE public.experience_assignments SET reported_by=NULL WHERE reported_by=target_account;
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
