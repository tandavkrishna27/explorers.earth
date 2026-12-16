-- A private organizer draft has a distinct target, even for an original.
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

ALTER TABLE public.content_targets
 DROP CONSTRAINT target_single_parent, DROP CONSTRAINT target_kind_matches,
 ADD COLUMN offering_id uuid UNIQUE,
 ADD UNIQUE(id,offering_id),
 ADD CONSTRAINT target_single_parent CHECK(num_nonnulls(profile_id,collection_id,entity_id,recommendation_id,offering_id)=1),
 ADD CONSTRAINT target_kind_matches CHECK(
   (kind='profile' AND profile_id IS NOT NULL) OR (kind='collection' AND collection_id IS NOT NULL)
   OR (kind='entity' AND entity_id IS NOT NULL) OR (kind='recommendation' AND recommendation_id IS NOT NULL)
   OR (kind='offering' AND offering_id IS NOT NULL));

CREATE TABLE public.experience_offerings (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 target_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
 FOREIGN KEY(target_id,id) REFERENCES public.content_targets(id,offering_id) DEFERRABLE INITIALLY DEFERRED,
 entity_id uuid NOT NULL,
 account_id uuid NOT NULL REFERENCES public.creator_accounts(id),
 assignment_id uuid UNIQUE,
 FOREIGN KEY(assignment_id,entity_id) REFERENCES public.experience_assignments(id,entity_id),
 base_revision bigint CHECK(base_revision>0),
 CHECK(num_nonnulls(assignment_id,base_revision)=1),
 form text GENERATED ALWAYS AS (CASE WHEN assignment_id IS NULL THEN 'shared' ELSE 'original' END) STORED,
 FOREIGN KEY(entity_id,form) REFERENCES public.experience_entity_details(entity_id,form),
 UNIQUE(id,entity_id,account_id),
 UNIQUE(target_id,account_id),
 revision bigint NOT NULL DEFAULT 1 CHECK(revision>0),
 overrides jsonb NOT NULL CHECK(
   (overrides ? 'durationUnit')=(overrides ? 'durationQty')
   AND (NOT overrides ? 'durationQty' OR ((overrides->>'durationQty')::int BETWEEN 1 AND 10000
     AND overrides->>'durationUnit' IN ('minute','hour','day','week') AND NOT coalesce((overrides->>'flexible')::boolean,false)))
   AND (NOT overrides ? 'extraMinutes' OR (overrides->>'durationUnit' IS NOT DISTINCT FROM 'hour' AND (overrides->>'extraMinutes')::int BETWEEN 0 AND 59))
   AND jsonb_typeof(overrides)='object'
   AND overrides ?& ARRAY['title','family'] AND jsonb_typeof(overrides->'title')='string'
   AND nullif(btrim(overrides->>'title'),'') IS NOT NULL AND jsonb_typeof(overrides->'family')='string')
);
CREATE INDEX hosted_offerings ON public.experience_offerings(account_id,id);
ALTER TABLE public.content_targets ADD FOREIGN KEY(offering_id) REFERENCES public.experience_offerings(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;

CREATE OR REPLACE VIEW public.subject_entities AS
 SELECT id AS target_id, entity_id, offering_id FROM public.content_targets WHERE kind='entity'
 UNION ALL SELECT target_id,entity_id,id FROM public.experience_offerings;

-- Credit records confer no access. The runtime sees accepted rows only.
CREATE TABLE public.public_credits (
 subject_id uuid NOT NULL REFERENCES public.content_targets(id) ON DELETE CASCADE,
 profile_id uuid NOT NULL REFERENCES public.creator_accounts(id),
 role text NOT NULL CHECK(btrim(role)<>''),
 accepted_at timestamptz, revoked_at timestamptz,
 PRIMARY KEY(subject_id,profile_id,role)
);
ALTER TABLE public.public_credits ENABLE ROW LEVEL SECURITY;
CREATE POLICY accepted_credits ON public.public_credits FOR SELECT TO music_runtime
 USING(accepted_at<=now() AND revoked_at IS NULL);

-- Both typed FKs preserve the existing cascade when a catalog detail is removed.
ALTER TABLE public.experience_locations
 DROP CONSTRAINT experience_locations_parent_id_fkey,
 ADD COLUMN hosted boolean NOT NULL DEFAULT false,
 ADD COLUMN catalog_target uuid GENERATED ALWAYS AS (CASE WHEN NOT hosted THEN parent_id END) STORED
   REFERENCES public.experience_entity_details(target_id) ON DELETE CASCADE,
 ADD COLUMN offering_target uuid GENERATED ALWAYS AS (CASE WHEN hosted THEN parent_id END) STORED
   REFERENCES public.experience_offerings(target_id) ON DELETE CASCADE;
ALTER TABLE public.experience_steps
 DROP CONSTRAINT experience_steps_parent_id_fkey,
 ADD COLUMN hosted boolean NOT NULL DEFAULT false,
 ADD COLUMN catalog_target uuid GENERATED ALWAYS AS (CASE WHEN NOT hosted THEN parent_id END) STORED
   REFERENCES public.experience_entity_details(target_id) ON DELETE CASCADE,
 ADD COLUMN offering_target uuid GENERATED ALWAYS AS (CASE WHEN hosted THEN parent_id END) STORED
   REFERENCES public.experience_offerings(target_id) ON DELETE CASCADE;
ALTER TABLE public.packing_items
 DROP CONSTRAINT packing_items_parent_id_fkey,
 ADD COLUMN hosted boolean NOT NULL DEFAULT false,
 ADD COLUMN catalog_target uuid GENERATED ALWAYS AS (CASE WHEN NOT hosted THEN parent_id END) STORED
   REFERENCES public.experience_entity_details(target_id) ON DELETE CASCADE,
 ADD COLUMN offering_target uuid GENERATED ALWAYS AS (CASE WHEN hosted THEN parent_id END) STORED
   REFERENCES public.experience_offerings(target_id) ON DELETE CASCADE;
ALTER TABLE public.experience_media
 DROP CONSTRAINT experience_media_parent_id_fkey,
 ADD COLUMN hosted boolean NOT NULL DEFAULT false,
 ADD COLUMN catalog_target uuid GENERATED ALWAYS AS (CASE WHEN NOT hosted THEN parent_id END) STORED
   REFERENCES public.experience_entity_details(target_id) ON DELETE CASCADE,
 ADD COLUMN offering_target uuid GENERATED ALWAYS AS (CASE WHEN hosted THEN parent_id END) STORED
   REFERENCES public.experience_offerings(target_id) ON DELETE CASCADE;
ALTER TABLE public.experience_media ADD FOREIGN KEY(offering_target,account_id)
 REFERENCES public.experience_offerings(target_id,account_id) ON DELETE CASCADE;

CREATE FUNCTION public.phase1_offering_identity() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF TG_OP='UPDATE' THEN
   IF (NEW.id,NEW.target_id,NEW.entity_id,NEW.account_id,NEW.assignment_id,NEW.base_revision,
       NEW.overrides->'base',NEW.overrides->'managedTargetId') IS DISTINCT FROM
      (OLD.id,OLD.target_id,OLD.entity_id,OLD.account_id,OLD.assignment_id,OLD.base_revision,
       OLD.overrides->'base',OLD.overrides->'managedTargetId')
   THEN RAISE EXCEPTION 'Immutable offering identity' USING ERRCODE='23514'; END IF;
   NEW.revision:=OLD.revision+1;
 ELSIF NEW.assignment_id IS NULL THEN
   PERFORM FROM public.experience_entity_details d JOIN public.experience_families f ON f.code=d.family
     WHERE d.entity_id=NEW.entity_id AND d.form='shared' AND d.reusable AND d.approved_at<=now()
       AND f.active AND d.archived_at IS NULL AND d.target_id=(NEW.overrides#>>'{base,targetId}')::uuid
       AND d.revision=NEW.base_revision AND d.revision=(NEW.overrides#>>'{base,expectedRevision}')::bigint
       AND NOT NEW.overrides ? 'managedTargetId' FOR SHARE OF d,f;
   IF NOT FOUND THEN RAISE EXCEPTION 'Changed or unavailable base' USING ERRCODE='P4090'; END IF;
 END IF;
 IF NEW.assignment_id IS NOT NULL THEN
   PERFORM FROM public.experience_assignments a JOIN public.experience_entity_details d ON d.entity_id=a.entity_id
     WHERE a.id=NEW.assignment_id AND a.entity_id=NEW.entity_id AND a.provider_id=NEW.account_id
       AND a.status='assigned' AND d.archived_at IS NULL AND NOT NEW.overrides ? 'base'
       AND (NOT NEW.overrides ? 'managedTargetId' OR d.target_id=(NEW.overrides->>'managedTargetId')::uuid)
     FOR SHARE OF d,a;
   IF NOT FOUND THEN RAISE EXCEPTION 'Unavailable original' USING ERRCODE='42501'; END IF;
 END IF;
 PERFORM FROM public.experience_families WHERE code=NEW.overrides->>'family' AND active FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Unavailable family' USING ERRCODE='23514'; END IF;
 IF TG_OP='INSERT' THEN
   INSERT INTO public.content_targets(id,kind,offering_id) VALUES(NEW.target_id,'offering',NEW.id);
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER phase1_offering_identity BEFORE INSERT OR UPDATE ON public.experience_offerings
 FOR EACH ROW EXECUTE FUNCTION public.phase1_offering_identity();

CREATE OR REPLACE FUNCTION public.phase1_mirror(k text, parent uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE t uuid; visible boolean; released boolean;
BEGIN
  -- Offerings always have a target, even while legacy mirroring is off.
  IF k='offering' THEN
    RETURN (SELECT target_id FROM public.experience_offerings WHERE id=parent);
  END IF;
  IF k='profile' THEN
    SELECT public_profile AND onboarding_status='complete',onboarding_status='complete'
      INTO visible,released FROM public.creator_accounts WHERE id=parent;
  ELSIF k='collection' THEN
    SELECT visibility='public' AND publication_state='published' AND NOT is_sample,
           publication_state='published' AND NOT is_sample
      INTO visible,released FROM public.collections WHERE id=parent;
  ELSIF k='recommendation' THEN
    SELECT publication_state='published' AND NOT is_sample,publication_state='published' AND NOT is_sample
      INTO visible,released FROM public.recommendations WHERE id=parent;
  ELSIF k='entity' THEN
    PERFORM FROM public.entities WHERE id=parent;
  ELSE RAISE EXCEPTION 'Invalid target kind' USING ERRCODE='22023';
  END IF;
  IF NOT FOUND THEN RETURN NULL; END IF;
  INSERT INTO public.content_targets(kind,profile_id,collection_id,recommendation_id,entity_id)
    VALUES(k,CASE WHEN k='profile' THEN parent END,CASE WHEN k='collection' THEN parent END,
      CASE WHEN k='recommendation' THEN parent END,CASE WHEN k='entity' THEN parent END)
    ON CONFLICT DO NOTHING RETURNING id INTO t;
  IF t IS NULL THEN
    SELECT id INTO t FROM public.content_targets
      WHERE kind=k AND (profile_id=parent OR collection_id=parent OR recommendation_id=parent OR entity_id=parent);
  ELSIF k<>'entity' THEN
    UPDATE public.resource_access SET audience=CASE WHEN visible THEN 'public' ELSE 'private' END,
      published_at=CASE WHEN released THEN now() END WHERE target_id=t;
  END IF;
  RETURN t;
END $$;


-- Catalog photos require a current program manager. Hosted photos stay private
-- and use the existing recommendation upload path with no reuse permission.
CREATE OR REPLACE FUNCTION public.phase1_experience_asset() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF TG_TABLE_NAME='experience_media' THEN
   PERFORM FROM public.creator_accounts WHERE id=NEW.account_id AND status='active' FOR SHARE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Inactive media owner' USING ERRCODE='23514'; END IF;
   IF NEW.revoked_at IS NULL THEN
     IF NEW.hosted THEN
       PERFORM FROM public.experience_offerings o
         WHERE o.target_id=NEW.parent_id AND o.account_id=NEW.account_id
           AND NOT NEW.reuse_allowed AND NEW.approved_at IS NULL
           AND (o.assignment_id IS NULL OR EXISTS(
             SELECT FROM public.experience_assignments a WHERE a.id=o.assignment_id
               AND a.status='assigned' AND a.provider_id=o.account_id FOR SHARE)) FOR SHARE OF o;
     ELSE
       PERFORM FROM public.experience_assignments a JOIN public.experience_entity_details d ON d.entity_id=a.entity_id
         WHERE d.target_id=NEW.parent_id AND a.provider_id=NEW.account_id AND a.status='assigned' FOR SHARE OF a;
     END IF;
     IF NOT FOUND THEN RAISE EXCEPTION 'Incorrect media owner' USING ERRCODE='23514'; END IF;
     PERFORM FROM public.media_assets m WHERE m.id=NEW.media_id AND m.account_id=NEW.account_id
       AND m.purpose=CASE WHEN NEW.hosted THEN 'recommendation' ELSE 'experience' END
       AND m.status='ready' AND m.byte_size BETWEEN 1 AND 5242880
       AND m.deleted_at IS NULL AND m.delete_requested_at IS NULL
       AND m.mime_type IN ('image/png','image/webp','image/jpeg')
       AND (NOT NEW.hosted OR EXISTS(SELECT FROM public.media_objects obj
         WHERE obj.media_id=m.id AND obj.variant='original' AND obj.deleted_at IS NULL
           AND obj.object_key=obj.storage_environment||'/'||m.account_id||'/'||m.id
           AND (obj.content_sha256,obj.mime_type,obj.byte_size)=(m.content_sha256,m.mime_type,m.byte_size)
         FOR SHARE)) FOR SHARE;
     IF NOT FOUND THEN RAISE EXCEPTION 'Incorrect experience asset' USING ERRCODE='23514'; END IF;
   END IF;
 ELSIF TG_TABLE_NAME='media_assets' THEN
   IF (NEW.content_sha256 IS DISTINCT FROM OLD.content_sha256 OR NEW.status<>'ready'
       OR NEW.purpose IS DISTINCT FROM OLD.purpose OR NEW.byte_size NOT BETWEEN 1 AND 5242880
       OR NEW.deleted_at IS NOT NULL OR NEW.delete_requested_at IS NOT NULL
       OR NEW.mime_type NOT IN ('image/png','image/webp','image/jpeg'))
     AND EXISTS(SELECT FROM public.experience_media WHERE media_id=OLD.id AND revoked_at IS NULL)
   THEN RAISE EXCEPTION 'Revoke experience media first' USING ERRCODE='23514'; END IF;
 ELSIF OLD.status='assigned' THEN
   IF TG_OP='UPDATE' AND (NEW.status,NEW.provider_id,NEW.entity_id) IS NOT DISTINCT FROM
                         (OLD.status,OLD.provider_id,OLD.entity_id) THEN RETURN NEW; END IF;
   IF EXISTS(SELECT FROM public.experience_media m JOIN public.experience_entity_details d ON d.target_id=m.parent_id
             WHERE d.entity_id=OLD.entity_id AND m.revoked_at IS NULL)
      OR EXISTS(SELECT FROM public.experience_media m JOIN public.experience_offerings o ON o.target_id=m.parent_id
             WHERE o.assignment_id=OLD.id AND m.revoked_at IS NULL)
   THEN RAISE EXCEPTION 'Revoke provider media first' USING ERRCODE='23514'; END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER experience_asset_reverse ON public.media_assets;
CREATE TRIGGER experience_asset_reverse BEFORE UPDATE OF purpose,status,byte_size,mime_type,content_sha256,deleted_at,delete_requested_at
 ON public.media_assets FOR EACH ROW EXECUTE FUNCTION public.phase1_experience_asset();

CREATE FUNCTION public.phase1_save_offering(p_user text,p_actor uuid,p_id uuid,p_entity uuid,
 p_base_revision bigint,p_expected bigint,p_draft jsonb)
RETURNS TABLE(offering_id uuid,target_id uuid,revision bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE assignment uuid; t uuid; current_revision bigint;
BEGIN
 PERFORM FROM public.initial_account_bindings b JOIN public.account_memberships m USING(account_id,user_id)
   JOIN public.creator_accounts a ON a.id=b.account_id
   WHERE b.user_id=p_user AND b.account_id=p_actor AND m.role='owner' AND a.status='active'
   FOR SHARE OF b,m,a;
 IF NOT FOUND THEN RAISE EXCEPTION 'Missing organizer' USING ERRCODE='42501'; END IF;

 IF p_expected IS NULL THEN
   IF p_draft ? 'managedTargetId' THEN
     SELECT x.id INTO assignment FROM public.experience_assignments x
       WHERE x.entity_id=p_entity AND x.provider_id=p_actor AND x.status='assigned' FOR UPDATE;
     IF NOT FOUND THEN RAISE EXCEPTION 'Unavailable assignment' USING ERRCODE='42501'; END IF;
   ELSIF p_base_revision IS NULL THEN
     PERFORM FROM public.entities e WHERE e.id=p_entity AND e.kind='experience' AND e.origin='manual'
       AND NOT EXISTS(SELECT FROM public.recommendations r WHERE r.entity_id=e.id) FOR UPDATE;
     IF NOT FOUND THEN RAISE EXCEPTION 'Expected new experience' USING ERRCODE='23514'; END IF;
     PERFORM public.phase1_mirror('entity',p_entity);
     INSERT INTO public.experience_entity_details(entity_id,contributed_by,family,form)
       VALUES(p_entity,p_actor,p_draft->>'family','original');
     INSERT INTO public.experience_assignments(entity_id,provider_id,status,source_ref)
       VALUES(p_entity,p_actor,'assigned','host-created') RETURNING id INTO assignment;
   END IF;
   INSERT INTO public.experience_offerings AS o(id,entity_id,account_id,assignment_id,base_revision,overrides)
     VALUES(p_id,p_entity,p_actor,assignment,p_base_revision,p_draft)
     RETURNING o.target_id,o.revision INTO t,current_revision;
 ELSE
   SELECT o.target_id,o.revision INTO t,current_revision FROM public.experience_offerings o
     WHERE o.id=p_id AND o.account_id=p_actor FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Unavailable offering' USING ERRCODE='42501'; END IF;
   IF current_revision<>p_expected THEN RAISE EXCEPTION 'Offering changed' USING ERRCODE='P4090'; END IF;
   UPDATE public.experience_offerings AS o SET overrides=p_draft WHERE o.id=p_id
     RETURNING o.revision INTO current_revision;

   -- Reject a stale editor retaining a revoked attachment before replacing the plan.
   PERFORM FROM public.experience_media WHERE parent_id=t FOR UPDATE;
   IF EXISTS(SELECT FROM public.experience_media m WHERE m.parent_id=t AND m.revoked_at IS NOT NULL
       AND (m.media_id=(p_draft->>'coverId')::uuid OR EXISTS(
         SELECT FROM jsonb_array_elements(p_draft->'steps') s WHERE (s->>'mediaId')::uuid=m.media_id)))
   THEN RAISE EXCEPTION 'Revoked media' USING ERRCODE='23514'; END IF;
   -- Retain revocations across saves, independent of a removed or reordered step.
   UPDATE public.experience_media SET step_id=NULL,slot='gallery'
     WHERE parent_id=t AND revoked_at IS NOT NULL AND step_id IS NOT NULL;
   DELETE FROM public.experience_media WHERE parent_id=t AND revoked_at IS NULL;
   DELETE FROM public.experience_steps WHERE parent_id=t;
   DELETE FROM public.experience_locations WHERE parent_id=t;
   DELETE FROM public.packing_items WHERE parent_id=t;
 END IF;

 IF EXISTS(SELECT FROM jsonb_array_elements(p_draft->'locations') v
   WHERE v ? 'placeId' AND NOT EXISTS(SELECT FROM public.recommendations r JOIN public.collection_items i ON i.recommendation_id=r.id
     JOIN public.collections c ON c.id=i.collection_id AND c.account_id=p_actor
     WHERE r.account_id=p_actor AND r.category='places' AND r.archived_at IS NULL
       AND NOT r.is_sample AND NOT c.is_sample AND c.archived_at IS NULL
       AND r.entity_id=(v->>'placeId')::uuid))
 THEN RAISE EXCEPTION 'Unavailable place' USING ERRCODE='23514'; END IF;
 INSERT INTO public.experience_locations(hosted,parent_id,id,position,role,label,public_address,lat,lng,place_id)
   SELECT true,t,(v->>'id')::uuid,n-1,v->>'kind',v->>'name',v->>'address',
     (v->>'latitude')::numeric,(v->>'longitude')::numeric,(v->>'placeId')::uuid
   FROM jsonb_array_elements(p_draft->'locations') WITH ORDINALITY AS loc(v,n);
 INSERT INTO public.experience_steps(hosted,parent_id,id,position,title,description,day,duration_minutes,stop_id)
   SELECT true,t,(v->>'id')::uuid,n-1,v->>'title',v->>'description',
     (v->>'day')::int,(v->>'minutes')::int,(v->>'locationId')::uuid
   FROM jsonb_array_elements(p_draft->'steps') WITH ORDINALITY AS step(v,n);
 IF EXISTS(SELECT FROM jsonb_array_elements(p_draft->'packing') v
   WHERE v ? 'targetId' AND NOT EXISTS(
     SELECT FROM public.content_targets link
       LEFT JOIN public.collections c ON c.id=link.collection_id
       LEFT JOIN public.recommendations r ON r.id=link.recommendation_id
       WHERE link.id=(v->>'targetId')::uuid AND (
         (c.archived_at IS NULL AND NOT c.is_sample AND NOT (v ? 'collectionId') AND
           (c.account_id=p_actor OR public.phase1_policy('collection',c.id,NULL,NULL,NULL)->>'publiclyVisible'='true'))
         OR (r.category='products' AND r.archived_at IS NULL AND NOT r.is_sample
           AND (r.account_id=p_actor OR public.phase1_policy('recommendation',r.id,NULL,NULL,NULL)->>'publiclyVisible'='true')
           AND EXISTS(SELECT FROM public.live_endorsements l JOIN public.collections path ON path.id=l.collection_id
             WHERE l.recommendation_id=r.id AND path.id=(v->>'collectionId')::uuid
               AND path.archived_at IS NULL AND NOT path.is_sample
               AND (path.account_id=p_actor OR public.phase1_policy('collection',path.id,NULL,NULL,NULL)->>'publiclyVisible'='true'))))))
 THEN RAISE EXCEPTION 'Unavailable packing link' USING ERRCODE='23514'; END IF;
 INSERT INTO public.packing_items(hosted,parent_id,position,label,linked_target)
   SELECT true,t,n-1,v->>'label',(v->>'targetId')::uuid
   FROM jsonb_array_elements(p_draft->'packing') WITH ORDINALITY AS pack(v,n);
 INSERT INTO public.experience_media(hosted,parent_id,account_id,media_id,slot,position,step_id,rights_ref)
   SELECT true,t,p_actor,(v->>'mediaId')::uuid,'step',0,(v->>'id')::uuid,'private-upload'
     FROM jsonb_array_elements(p_draft->'steps') v WHERE v ? 'mediaId'
   UNION ALL
   SELECT true,t,p_actor,(p_draft->>'coverId')::uuid,'cover',0,NULL::uuid,'private-upload' WHERE p_draft ? 'coverId';
 RETURN QUERY SELECT p_id,t,current_revision;
END $$;

REVOKE ALL ON public.experience_offerings,public.public_credits FROM PUBLIC,music_runtime;
GRANT SELECT ON public.experience_offerings,public.public_credits TO music_runtime;
REVOKE ALL ON FUNCTION public.phase1_offering_identity(),
 public.phase1_save_offering(text,uuid,uuid,uuid,bigint,bigint,jsonb) FROM PUBLIC,music_runtime;
GRANT EXECUTE ON FUNCTION public.phase1_save_offering(text,uuid,uuid,uuid,bigint,bigint,jsonb) TO music_runtime;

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
 DELETE FROM public.public_credits WHERE profile_id=target_account;
 DELETE FROM public.experience_offerings WHERE account_id=target_account;
 DELETE FROM public.experience_media WHERE account_id=target_account;
 DELETE FROM public.place_profile_matches WHERE account_id=target_account;
 DELETE FROM public.person_profile_matches WHERE account_id=target_account;
 UPDATE public.experience_assignments SET provider_id=NULL,status='detached',revision=revision+1 WHERE provider_id=target_account;
 UPDATE public.experience_assignments SET reported_by=NULL WHERE reported_by=target_account;
 -- Erase private contributions while preserving shared or reviewed identities.
 FOR draft IN SELECT d.entity_id,d.target_id FROM public.experience_entity_details d
  WHERE d.contributed_by=target_account AND d.approved_at IS NULL AND d.source_ref IS NULL
    AND NOT d.reusable
    AND NOT EXISTS(SELECT FROM public.experience_offerings o WHERE o.entity_id=d.entity_id)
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
