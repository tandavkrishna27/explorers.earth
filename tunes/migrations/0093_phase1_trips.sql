SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

ALTER TABLE public.collections
  ADD COLUMN trip_copy uuid UNIQUE,
  ADD CONSTRAINT trip_copy_is_private_draft CHECK (
    trip_copy IS NULL OR (category='guides' AND visibility='private' AND publication_state='draft'
      AND NOT is_sample AND archived_at IS NULL AND pin_order IS NULL)),
  ADD UNIQUE(id,account_id,trip_copy);

ALTER TABLE public.content_targets
  DROP CONSTRAINT target_single_parent,
  DROP CONSTRAINT target_kind_matches,
  ADD COLUMN trip_id uuid UNIQUE,
  ADD UNIQUE(id,trip_id),
  ADD CONSTRAINT target_single_parent CHECK (
    num_nonnulls(profile_id,collection_id,entity_id,recommendation_id,offering_id,run_id,session_id,trip_id)=1),
  ADD CONSTRAINT target_kind_matches CHECK (
    (kind='profile' AND profile_id IS NOT NULL) OR (kind='collection' AND collection_id IS NOT NULL)
    OR (kind='entity' AND entity_id IS NOT NULL) OR (kind='recommendation' AND recommendation_id IS NOT NULL)
    OR (kind='offering' AND offering_id IS NOT NULL) OR (kind='run' AND run_id IS NOT NULL)
    OR (kind='session' AND session_id IS NOT NULL) OR (kind='trip' AND trip_id IS NOT NULL));

CREATE TABLE public.trips (
  id uuid PRIMARY KEY,
  target_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK(length(btrim(title)) BETWEEN 1 AND 200),
  account_id uuid NOT NULL REFERENCES public.creator_accounts(id) ON DELETE RESTRICT,
  itinerary_id uuid NOT NULL UNIQUE,
  source_guide_id uuid REFERENCES public.collections(id) ON DELETE SET NULL,
  source_revision bigint CHECK(source_revision>0),
  revision bigint NOT NULL DEFAULT 1 CHECK(revision>0),
  start_date date,
  end_date date,
  departure_zone text,
  departure_time time,
  departure_offset text CHECK(departure_offset ~ '^[+-][0-9]{2}:[0-9]{2}$'),
  starts_at timestamptz,
  cancelled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(id,account_id,itinerary_id),
  FOREIGN KEY(itinerary_id,account_id,id) REFERENCES public.collections(id,account_id,trip_copy)
    DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY(target_id,id) REFERENCES public.content_targets(id,trip_id)
    DEFERRABLE INITIALLY DEFERRED,
  CHECK(source_guide_id IS NULL OR source_revision IS NOT NULL),
  CHECK(source_guide_id IS DISTINCT FROM itinerary_id),
  CHECK(num_nonnulls(start_date,end_date,departure_zone) IN (0,3) AND end_date>=start_date),
  CHECK(num_nonnulls(departure_time,departure_offset,starts_at) IN (0,3)),
  CHECK(starts_at IS NULL OR (start_date IS NOT NULL AND isfinite(starts_at))),
  CHECK(departure_zone IS NULL OR (length(departure_zone) BETWEEN 1 AND 80
    AND departure_zone ~ '^[A-Za-z][A-Za-z0-9_/+-]*$')),
  CHECK(start_date IS NULL OR (isfinite(start_date) AND isfinite(end_date)))
);

CREATE INDEX trips_by_owner ON public.trips(account_id,created_at DESC,id);
CREATE INDEX trips_by_source_guide ON public.trips(source_guide_id) WHERE source_guide_id IS NOT NULL;
ALTER TABLE public.collections ADD FOREIGN KEY(trip_copy,account_id,id) REFERENCES public.trips(id,account_id,itinerary_id)
  DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE public.content_targets ADD FOREIGN KEY(trip_id) REFERENCES public.trips(id)
  ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;

-- A Trip is the sole policy parent. Create its target without a second target for the copy.
CREATE FUNCTION public.phase1_trip_identity() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    IF EXISTS(SELECT FROM public.collections WHERE id=NEW.source_guide_id AND
        (trip_copy IS NOT NULL OR archived_at IS NOT NULL OR category<>'guides' OR is_sample)) THEN
      RAISE EXCEPTION 'Invalid source Guide' USING ERRCODE='23514';
    END IF;
    INSERT INTO public.content_targets(id,kind,trip_id) VALUES(NEW.target_id,'trip',NEW.id);
  ELSE
    IF (NEW.id,NEW.target_id,NEW.account_id,NEW.itinerary_id,NEW.source_revision)
        IS DISTINCT FROM (OLD.id,OLD.target_id,OLD.account_id,OLD.itinerary_id,OLD.source_revision)
      OR (NEW.source_guide_id IS NOT NULL AND NEW.source_guide_id IS DISTINCT FROM OLD.source_guide_id) THEN
      RAISE EXCEPTION 'Immutable Trip identity' USING ERRCODE='23514';
    END IF;
    NEW.revision:=OLD.revision+1;
  END IF;
  IF NEW.departure_zone IS NOT NULL AND NOT EXISTS(
    SELECT FROM pg_catalog.pg_timezone_names WHERE name=NEW.departure_zone
  ) THEN RAISE EXCEPTION 'Unknown Trip departure zone' USING ERRCODE='23514'; END IF;
  IF NEW.starts_at IS NOT NULL AND
     (NEW.starts_at AT TIME ZONE NEW.departure_zone IS DISTINCT FROM NEW.start_date+NEW.departure_time
      OR (NEW.starts_at AT TIME ZONE NEW.departure_zone)-(NEW.starts_at AT TIME ZONE 'UTC') IS DISTINCT FROM
        NEW.departure_offset::interval)
  THEN RAISE EXCEPTION 'Invalid Trip departure instant' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER phase1_trip_identity BEFORE INSERT OR UPDATE ON public.trips
  FOR EACH ROW EXECUTE FUNCTION public.phase1_trip_identity();

CREATE FUNCTION public.phase1_guard_trip_copy() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME='content_targets' THEN
    IF EXISTS(SELECT FROM public.collections WHERE id=NEW.collection_id AND trip_copy IS NOT NULL)
      THEN RAISE EXCEPTION 'Trip itinerary cannot have a collection target' USING ERRCODE='23514'; END IF;
  ELSIF NEW.trip_copy IS DISTINCT FROM OLD.trip_copy THEN
    RAISE EXCEPTION 'Immutable Trip itinerary identity' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER phase1_guard_trip_copy BEFORE UPDATE OF trip_copy ON public.collections
  FOR EACH ROW EXECUTE FUNCTION public.phase1_guard_trip_copy();
CREATE TRIGGER phase1_guard_trip_copy BEFORE INSERT ON public.content_targets
  FOR EACH ROW WHEN (NEW.collection_id IS NOT NULL) EXECUTE FUNCTION public.phase1_guard_trip_copy();

-- Preserve the existing trigger path for regular collections. The WHEN clauses keep hidden
-- itinerary rows out of mirroring even when the policy backfill runs in enforce mode.
DROP TRIGGER phase1_mirror_parent ON public.collections;
CREATE TRIGGER phase1_mirror_parent AFTER INSERT OR UPDATE ON public.collections
  FOR EACH ROW WHEN (NEW.trip_copy IS NULL) EXECUTE FUNCTION public.phase1_mirror_trigger('collection');
CREATE TRIGGER phase1_mirror_collection_delete AFTER DELETE ON public.collections
  FOR EACH ROW WHEN (OLD.trip_copy IS NULL) EXECUTE FUNCTION public.phase1_mirror_trigger('collection');


-- The ordinary Guide runtime can read and edit only standalone Guide rows.
-- Dedicated Trip commands and readers must use a checked SECURITY DEFINER projection.
ALTER TABLE public.collections ENABLE ROW LEVEL SECURITY;
CREATE POLICY standalone_collection_runtime ON public.collections TO music_runtime
 USING(trip_copy IS NULL) WITH CHECK(trip_copy IS NULL);
ALTER TABLE public.guide_sections ENABLE ROW LEVEL SECURITY;
CREATE POLICY standalone_guide_section_runtime ON public.guide_sections TO music_runtime
 USING(EXISTS(SELECT FROM public.collections c WHERE c.id=collection_id))
 WITH CHECK(EXISTS(SELECT FROM public.collections c WHERE c.id=collection_id));
ALTER TABLE public.guide_collection_details ENABLE ROW LEVEL SECURITY;
CREATE POLICY standalone_guide_details_runtime ON public.guide_collection_details TO music_runtime
 USING(EXISTS(SELECT FROM public.collections c WHERE c.id=collection_id))
 WITH CHECK(EXISTS(SELECT FROM public.collections c WHERE c.id=collection_id));
ALTER TABLE public.collection_media ENABLE ROW LEVEL SECURITY;
CREATE POLICY standalone_collection_media_runtime ON public.collection_media TO music_runtime
 USING(EXISTS(SELECT FROM public.collections c WHERE c.id=collection_id))
 WITH CHECK(EXISTS(SELECT FROM public.collections c WHERE c.id=collection_id));
ALTER TABLE public.guide_entry_refs ENABLE ROW LEVEL SECURITY;
CREATE POLICY standalone_guide_refs_runtime ON public.guide_entry_refs TO music_runtime
 USING(EXISTS(SELECT FROM public.guide_sections s WHERE s.id=section_id))
 WITH CHECK(EXISTS(SELECT FROM public.guide_sections s WHERE s.id=section_id));
ALTER TABLE public.guide_section_photos ENABLE ROW LEVEL SECURITY;
CREATE POLICY standalone_guide_photos_runtime ON public.guide_section_photos TO music_runtime
 USING(EXISTS(SELECT FROM public.guide_sections s WHERE s.id=section_id))
 WITH CHECK(EXISTS(SELECT FROM public.guide_sections s WHERE s.id=section_id));

-- Preserve app-enrichment access to all existing standalone collections.
CREATE POLICY standalone_collection_enrichment ON public.collections TO app_enrichment_worker_owner
 USING(trip_copy IS NULL);

REVOKE ALL ON public.trips FROM PUBLIC,music_runtime;

REVOKE ALL ON FUNCTION public.phase1_trip_identity(), public.phase1_guard_trip_copy() FROM PUBLIC,music_runtime;

ALTER TABLE public.participation_targets
  DROP CONSTRAINT participation_targets_check,
  ADD COLUMN trip_id uuid UNIQUE,
  ADD CHECK(num_nonnulls(run_id,session_id,trip_id)=1),
  ADD FOREIGN KEY(target_id,trip_id) REFERENCES public.content_targets(id,trip_id) ON DELETE RESTRICT;

CREATE OR REPLACE FUNCTION public.phase1_guard_pool() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF TG_OP='UPDATE' THEN
   IF (OLD.target_id,OLD.run_id,OLD.session_id,OLD.trip_id) IS DISTINCT FROM (NEW.target_id,NEW.run_id,NEW.session_id,NEW.trip_id)
   THEN RAISE EXCEPTION 'Immutable pool scope' USING ERRCODE='23514'; END IF;
   NEW.revision:=OLD.revision+1;
 END IF;
 IF NOT EXISTS(SELECT FROM public.experience_runs WHERE id=NEW.run_id AND target_id=NEW.target_id AND cutoff_at=NEW.cutoff_at)
    AND NOT EXISTS(SELECT FROM public.experience_sessions WHERE id=NEW.session_id AND target_id=NEW.target_id AND cutoff_at=NEW.cutoff_at)
    AND NOT EXISTS(SELECT FROM public.trips WHERE id=NEW.trip_id AND target_id=NEW.target_id AND starts_at=NEW.cutoff_at)
 THEN RAISE EXCEPTION 'Incorrect attendance scope' USING ERRCODE='23514'; END IF;
 IF NEW.capacity < (SELECT count(*) FROM public.participations WHERE target_id=NEW.target_id AND state='confirmed')
 THEN RAISE EXCEPTION 'Capacity exceeded' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;

-- Trip registration is opt-in and needs an explicitly resolved start. A pool with
-- retained history cannot be removed by clearing the schedule.
CREATE FUNCTION public.phase1_sync_trip_pool() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE existing bigint;
BEGIN
  IF TG_OP='UPDATE' AND NEW.starts_at IS NOT DISTINCT FROM OLD.starts_at THEN RETURN NULL; END IF;
  SELECT revision INTO existing FROM public.participation_targets WHERE trip_id=NEW.id FOR UPDATE;
  IF existing IS NOT NULL AND (
    EXISTS(SELECT FROM public.participations WHERE target_id=NEW.target_id AND (NEW.starts_at IS NULL OR state IN ('requested','confirmed')))
    OR EXISTS(SELECT FROM public.invitations WHERE participant_target_id=NEW.target_id AND
      (NEW.starts_at IS NULL OR (state='pending' AND expires_at>clock_timestamp())))
  ) THEN RAISE EXCEPTION 'Trip schedule has retained commitments' USING ERRCODE='P4090'; END IF;
  IF NEW.starts_at IS NULL THEN
    DELETE FROM public.participation_targets WHERE trip_id=NEW.id;
  ELSE
    INSERT INTO public.participation_targets(target_id,trip_id,cutoff_at)
      VALUES(NEW.target_id,NEW.id,NEW.starts_at)
      ON CONFLICT (trip_id) DO UPDATE SET cutoff_at=EXCLUDED.cutoff_at;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER phase1_sync_trip_pool AFTER INSERT OR UPDATE OF starts_at ON public.trips
  FOR EACH ROW EXECUTE FUNCTION public.phase1_sync_trip_pool();

-- The outer lifecycle routine already verifies terminal account authority before deleting collections.
-- A normal runtime delete cannot enter this trigger for a hidden collection because of RLS.
CREATE FUNCTION public.phase1_drop_trip_before_copy() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE t uuid;
BEGIN
  SELECT target_id INTO t FROM public.trips WHERE id=OLD.trip_copy FOR UPDATE;
  IF NOT FOUND THEN RETURN OLD; END IF;
  DELETE FROM public.invitations WHERE target_id=t;
  DELETE FROM public.participations WHERE target_id=t;
  DELETE FROM public.participation_targets WHERE target_id=t;
  DELETE FROM public.trips WHERE id=OLD.trip_copy;
  RETURN OLD;
END $$;
CREATE TRIGGER phase1_drop_trip_before_copy BEFORE DELETE ON public.collections
  FOR EACH ROW WHEN (OLD.trip_copy IS NOT NULL) EXECUTE FUNCTION public.phase1_drop_trip_before_copy();

REVOKE ALL ON FUNCTION public.phase1_sync_trip_pool(), public.phase1_drop_trip_before_copy() FROM PUBLIC,music_runtime;

CREATE FUNCTION public.phase1_trip_principal(sid text) RETURNS TABLE(login_id text,account_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT b.user_id,b.account_id
 FROM public.auth_session s JOIN public.user_security_state u ON u.user_id=s.user_id
 JOIN public.initial_account_bindings b ON b.user_id=s.user_id
 JOIN public.creator_accounts a ON a.id=b.account_id
 JOIN public.account_memberships m ON m.account_id=a.id AND m.user_id=s.user_id AND m.role='owner'
 WHERE s.id=sid AND s.session_version=u.session_version AND u.blocked_at IS NULL AND a.status='active'
 AND s.expires_at>(statement_timestamp() AT TIME ZONE 'UTC')
 AND EXISTS(SELECT FROM public.auth_account x WHERE x.user_id=s.user_id AND x.provider_id='google')
$$;

CREATE FUNCTION public.phase1_create_trip(sid text,action uuid,input jsonb,plan jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE principal record; guide public.collections%ROWTYPE; source jsonb:=input->'source';
 source_id uuid; source_version bigint; category_version bigint; access jsonb;
 itinerary uuid:=gen_random_uuid(); target uuid:=gen_random_uuid(); section jsonb; reference jsonb;
 section_order bigint; details jsonb:=coalesce(plan->'details','{}'); linked_target uuid; link_list uuid; link_item uuid;
BEGIN
 SELECT * INTO principal FROM public.phase1_trip_principal(sid);
 IF NOT FOUND OR NOT EXISTS(SELECT FROM public.command_receipts r WHERE r.user_id=principal.login_id
   AND r.scope_id=principal.account_id AND r.action_id=action AND r.operation='trip.create'
   AND r.status='pending' AND r.xmin::text::bigint=(txid_current() % 4294967296)
   AND r.expires_at>clock_timestamp()) THEN RETURN NULL; END IF;
 IF jsonb_typeof(plan->'sections') IS DISTINCT FROM 'array'
   OR jsonb_array_length(plan->'sections')>200 OR jsonb_typeof(details) IS DISTINCT FROM 'object'
   OR source->>'kind' IS NULL OR source->>'kind' NOT IN ('guide','blank','saved')
   THEN RAISE EXCEPTION 'Invalid Trip plan' USING ERRCODE='23514'; END IF;

 IF source->>'kind'='blank' AND EXISTS(
   SELECT FROM jsonb_array_elements(plan->'sections') x
   WHERE coalesce(jsonb_array_length(x#>'{blocks,items}'),0)>0
      OR coalesce(jsonb_array_length(x->'references'),0)>0
 ) THEN RAISE EXCEPTION 'Blank Trip contains a selection' USING ERRCODE='23514'; END IF;
 IF source->>'kind'='saved' AND (
   jsonb_typeof(source->'targetIds') IS DISTINCT FROM 'array'
   OR EXISTS(SELECT FROM jsonb_array_elements_text(source->'targetIds') s WHERE NOT EXISTS(
     SELECT FROM public.saved z WHERE z.user_id=principal.login_id AND z.target_id=s::uuid))
   OR (SELECT array_agg(id ORDER BY id) FROM jsonb_array_elements_text(source->'targetIds') s(id))
     IS DISTINCT FROM (SELECT array_agg(ref->>'targetId' ORDER BY ref->>'targetId')
       FROM jsonb_array_elements(plan->'sections') AS src_section(data)
       CROSS JOIN LATERAL jsonb_array_elements(src_section.data->'references') AS src_ref(ref))
 ) THEN RAISE EXCEPTION 'Trip Saved selection changed' USING ERRCODE='P4090'; END IF;
 IF source->>'kind'='guide' THEN
   source_id:=(source->>'guideId')::uuid;
   SELECT * INTO guide FROM public.collections WHERE id=source_id AND category='guides' AND trip_copy IS NULL
     AND archived_at IS NULL AND NOT is_sample FOR SHARE;
   IF NOT FOUND THEN RETURN NULL; END IF;
   PERFORM FROM public.resource_access p JOIN public.content_targets t ON t.id=p.target_id
     WHERE t.collection_id=guide.id FOR SHARE OF p;
   access:=public.phase1_policy('collection',guide.id,principal.login_id,sid,NULL);
   IF guide.account_id<>principal.account_id AND coalesce((access->>'publiclyVisible')::boolean,false)=false
      AND NOT (coalesce((access->>'published')::boolean,false) AND coalesce((access->>'viewer')::boolean,false))
      THEN RETURN NULL; END IF;
   SELECT revision INTO category_version FROM public.account_category_content_state
     WHERE account_id=guide.account_id AND category='guides' FOR SHARE;
   source_version:=guide.revision;
   IF source_version IS DISTINCT FROM (source->>'expectedRevision')::bigint
      OR coalesce(category_version,0) IS DISTINCT FROM (source->>'expectedLegacyRevision')::bigint
      THEN RAISE EXCEPTION 'Source Guide changed' USING ERRCODE='P4090'; END IF;
 END IF;
 INSERT INTO public.collections(id,account_id,category,title,slug,display_order,trip_copy)
   VALUES(itinerary,principal.account_id,'guides',input->>'title','trip-'||itinerary,0,action);
 INSERT INTO public.trips(id,target_id,account_id,itinerary_id,title,source_guide_id,source_revision,start_date,end_date,departure_zone)
   VALUES(action,target,principal.account_id,itinerary,input->>'title',source_id,source_version,
     (input->>'startDate')::date,(input->>'endDate')::date,input->>'timeZone');
 INSERT INTO public.guide_collection_details(collection_id,account_id,guide_type,multi_city,number_of_days,
   estimated_budget,budget_currency,budget_type,budget_tier,best_time_to_visit,categories,tags,place_snapshot)
   VALUES(itinerary,principal.account_id,coalesce(details->>'guideType','itinerary'),coalesce((details->>'multiCity')::boolean,false),
     nullif(jsonb_array_length(plan->'sections'),0),(details->>'estimatedBudget')::numeric,details->>'budgetCurrency',
     details->>'budgetType',details->>'budgetTier',coalesce(details->'bestTimeToVisit','[]'),
     coalesce(details->'categories','[]'),coalesce(details->'tags','[]'),coalesce(details->'place','{}'));
 FOR section,section_order IN SELECT value,ordinality FROM jsonb_array_elements(plan->'sections') WITH ORDINALITY LOOP
   IF EXISTS(SELECT FROM jsonb_path_query(section->'blocks','$.**.photos[*]'))
     THEN RAISE EXCEPTION 'Trip copy contains source photos' USING ERRCODE='23514'; END IF;
   INSERT INTO public.guide_sections(id,collection_id,account_id,display_order,block_version,title,description,blocks)
     VALUES((section->>'id')::uuid,itinerary,principal.account_id,section_order-1,section#>>'{blocks,version}',
       section->>'title',section->>'description',section->'blocks');
   FOR reference IN SELECT value FROM jsonb_array_elements(coalesce(section->'references','[]')) LOOP
     linked_target:=(reference->>'targetId')::uuid;
     link_list:=(reference->>'sourceListId')::uuid;
     link_item:=(reference->>'sourceRecommendationId')::uuid;
     IF NOT EXISTS(
       SELECT FROM public.content_targets t
       WHERE t.id=linked_target AND (
         (link_list IS NOT NULL AND EXISTS(SELECT FROM public.collection_items i
           JOIN public.recommendations r ON r.id=i.recommendation_id
           WHERE i.collection_id=link_list AND i.recommendation_id=link_item AND r.entity_id=t.entity_id
           AND r.archived_at IS NULL AND (r.account_id=principal.account_id OR (
             (public.phase1_policy('recommendation',r.id,principal.login_id,sid,NULL)->>'publiclyVisible')::boolean AND
             (public.phase1_policy('collection',link_list,principal.login_id,sid,NULL)->>'publiclyVisible')::boolean))))
         OR (link_list IS NULL AND (
           public.phase1_guide_catalog_title(t.id) IS NOT NULL
           OR (t.collection_id IS NOT NULL AND EXISTS(SELECT FROM public.collections c
             WHERE c.id=t.collection_id AND c.trip_copy IS NULL AND c.archived_at IS NULL AND NOT c.is_sample
               AND (c.account_id=principal.account_id OR
                (public.phase1_policy('collection',c.id,principal.login_id,sid,NULL)->>'publiclyVisible')::boolean)))
           OR EXISTS(SELECT FROM public.phase1_seat_facts(t.id) f WHERE f.eligible AND f.published AND f.audience='public')
           OR EXISTS(SELECT FROM public.experience_entity_details x WHERE x.target_id=t.id AND x.form='shared'
             AND x.approved_at<=statement_timestamp() AND x.archived_at IS NULL AND x.reusable)
         ))
       )
     ) THEN RAISE EXCEPTION 'Trip reference unavailable' USING ERRCODE='P4090'; END IF;
     INSERT INTO public.guide_entry_refs(section_id,local_id,target_id,source_list_id,source_recommendation_id,source_required)
       VALUES((section->>'id')::uuid,reference->>'localId',linked_target,link_list,link_item,
         coalesce((reference->>'sourceRequired')::boolean,false));
   END LOOP;
 END LOOP;
 RETURN jsonb_build_object('tripId',action,'targetId',target,'itineraryId',itinerary,'tripRevision',1,'collectionRevision',1);
END $$;

CREATE FUNCTION public.phase1_read_trip(sid text,trip_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('tripId',t.id,'targetId',t.target_id,'itineraryId',c.id,'tripRevision',t.revision,
   'collectionRevision',c.revision,'title',t.title,'startDate',t.start_date,'endDate',t.end_date,
   'timeZone',t.departure_zone,'departureTime',substring(t.departure_time::text,1,5),
   'departureOffset',t.departure_offset,'startsAt',t.starts_at,'sourceGuideId',t.source_guide_id,'sourceRevision',t.source_revision,
   'details',(SELECT to_jsonb(d)-ARRAY['account_id','collection_id','category','tips_notes','start_date'] FROM public.guide_collection_details d WHERE d.collection_id=c.id),
   'sectionCount',(SELECT count(*) FROM public.guide_sections s WHERE s.collection_id=c.id AND s.archived_at IS NULL),
   'sections',coalesce(page.sections,'[]'),'nextOrder',page.next_order)
 FROM public.phase1_trip_principal(sid) p JOIN public.trips t ON t.account_id=p.account_id
 JOIN public.collections c ON c.id=t.itinerary_id AND c.trip_copy=t.id
 CROSS JOIN LATERAL (
   SELECT jsonb_agg(data ORDER BY display_order) FILTER(WHERE rownum<=15) sections,
     CASE WHEN count(*)>15 THEN max(display_order) FILTER(WHERE rownum<=15) END next_order
   FROM (SELECT s.display_order,row_number() OVER(ORDER BY s.display_order,s.id) rownum,
      jsonb_build_object('id',s.id,'displayOrder',s.display_order,'title',s.title,'description',s.description,'blocks',s.blocks) data
      FROM public.guide_sections s WHERE s.collection_id=c.id AND s.archived_at IS NULL
      ORDER BY s.display_order,s.id LIMIT 16) bounded
 ) page WHERE t.id=trip_id
$$;
REVOKE ALL ON FUNCTION public.phase1_trip_principal(text),public.phase1_create_trip(text,uuid,jsonb,jsonb),
 public.phase1_read_trip(text,uuid) FROM PUBLIC,music_runtime;
GRANT EXECUTE ON FUNCTION public.phase1_create_trip(text,uuid,jsonb,jsonb),public.phase1_read_trip(text,uuid) TO music_runtime;

CREATE OR REPLACE FUNCTION public.phase1_membership_trigger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE lists uuid[]; recs uuid[]; stage text;
BEGIN
  SELECT mode INTO STRICT stage FROM public.phase1_policy_state;
  IF stage='off' THEN RETURN NULL; END IF;
  IF TG_TABLE_NAME='collection_items' THEN
    lists:=ARRAY[OLD.collection_id,NEW.collection_id];
    recs:=ARRAY[OLD.recommendation_id,NEW.recommendation_id];
  ELSIF TG_TABLE_NAME='collection_list_links' THEN
    lists:=ARRAY[OLD.host_collection_id,OLD.linked_collection_id,NEW.host_collection_id,NEW.linked_collection_id];
  ELSE
    lists:=ARRAY[OLD.collection_id,NEW.collection_id];
  END IF;
  IF stage='enforce' AND (
    EXISTS (SELECT FROM public.collections c WHERE c.id=ANY(lists) AND c.trip_copy IS NULL AND NOT EXISTS
      (SELECT FROM public.content_targets t JOIN public.resource_access p ON p.target_id=t.id WHERE t.collection_id=c.id))
    OR EXISTS (SELECT FROM public.recommendations r WHERE r.id=ANY(recs) AND NOT EXISTS
      (SELECT FROM public.content_targets t JOIN public.resource_access p ON p.target_id=t.id WHERE t.recommendation_id=r.id))
  ) THEN RAISE EXCEPTION 'Missing policy' USING ERRCODE='P4090'; END IF;
  UPDATE public.resource_access p SET revision=revision+1 FROM public.content_targets t
    WHERE t.id=p.target_id AND (t.collection_id=ANY(lists) OR t.recommendation_id=ANY(recs));
  RETURN NULL;
END $$;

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
      INTO visible,released FROM public.collections WHERE id=parent AND trip_copy IS NULL;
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

CREATE FUNCTION public.phase1_list_trips(sid text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('items',coalesce(jsonb_agg(jsonb_build_object('tripId',q.id,'title',q.title,
   'startDate',q.start_date,'endDate',q.end_date,'timeZone',q.departure_zone) ORDER BY q.created_at DESC,q.id),'[]'))
 FROM public.phase1_trip_principal(sid) p
 CROSS JOIN LATERAL (SELECT t.id,t.title,t.start_date,t.end_date,t.departure_zone,t.created_at
   FROM public.trips t WHERE t.account_id=p.account_id ORDER BY t.created_at DESC,t.id LIMIT 50) q
$$;
REVOKE ALL ON FUNCTION public.phase1_list_trips(text) FROM PUBLIC,music_runtime;
GRANT EXECUTE ON FUNCTION public.phase1_list_trips(text) TO music_runtime;

CREATE FUNCTION public.phase1_update_trip(sid text,action uuid,trip_id uuid,
 expected_trip bigint,expected_collection bigint,input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE principal record; trip public.trips%ROWTYPE; itinerary_version bigint;
 start_at timestamptz:=(input->>'startsAt')::timestamptz;
BEGIN
 SELECT * INTO principal FROM public.phase1_trip_principal(sid);
 IF NOT FOUND OR NOT EXISTS(SELECT FROM public.command_receipts r WHERE r.user_id=principal.login_id
   AND r.scope_id=trip_id AND r.action_id=action AND r.operation='trip.edit'
   AND r.status='pending' AND r.xmin::text::bigint=(txid_current() % 4294967296)
   AND r.expires_at>clock_timestamp()) THEN RETURN NULL; END IF;
 SELECT * INTO trip FROM public.trips t WHERE t.id=trip_id AND t.account_id=principal.account_id FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT revision INTO itinerary_version FROM public.collections WHERE id=trip.itinerary_id AND trip_copy=trip.id FOR UPDATE;
 IF trip.revision IS DISTINCT FROM expected_trip OR itinerary_version IS DISTINCT FROM expected_collection
   THEN RAISE EXCEPTION 'Trip changed' USING ERRCODE='P4090'; END IF;
 IF trip.cancelled_at IS NOT NULL THEN RAISE EXCEPTION 'Trip cancelled' USING ERRCODE='P4090'; END IF;
 PERFORM FROM public.resource_access p WHERE p.target_id=trip.target_id FOR SHARE;
 PERFORM FROM public.participation_targets p WHERE p.target_id=trip.target_id FOR UPDATE;
 IF (trip.start_date,trip.end_date,trip.departure_zone,trip.departure_time,trip.departure_offset,trip.starts_at)
   IS DISTINCT FROM ((input->>'startDate')::date,(input->>'endDate')::date,input->>'timeZone',
    (input->>'departureTime')::time,input->>'departureOffset',start_at)
   AND (EXISTS(SELECT FROM public.participations WHERE target_id=trip.target_id AND state IN ('requested','confirmed'))
    OR EXISTS(SELECT FROM public.invitations WHERE participant_target_id=trip.target_id
      AND state='pending' AND expires_at>clock_timestamp()))
   THEN RAISE EXCEPTION 'Trip schedule has active commitments' USING ERRCODE='P4090'; END IF;
 IF input->>'title' IS NULL THEN RAISE EXCEPTION 'Trip title required' USING ERRCODE='23514'; END IF;
 UPDATE public.trips AS t SET title=input->>'title',start_date=(input->>'startDate')::date,end_date=(input->>'endDate')::date,
   departure_zone=input->>'timeZone',departure_time=(input->>'departureTime')::time,
   departure_offset=input->>'departureOffset',starts_at=start_at WHERE t.id=trip_id
   RETURNING * INTO trip;
 IF input->>'title' IS DISTINCT FROM (SELECT c.title FROM public.collections c WHERE id=trip.itinerary_id) THEN
   UPDATE public.collections SET title=input->>'title',revision=revision+1,updated_at=clock_timestamp()
     WHERE id=trip.itinerary_id RETURNING revision INTO itinerary_version;
 END IF;
 RETURN jsonb_build_object('tripId',trip.id,'targetId',trip.target_id,'itineraryId',trip.itinerary_id,
   'tripRevision',trip.revision,'collectionRevision',itinerary_version);
END $$;
REVOKE ALL ON FUNCTION public.phase1_update_trip(text,uuid,uuid,bigint,bigint,jsonb) FROM PUBLIC,music_runtime;
GRANT EXECUTE ON FUNCTION public.phase1_update_trip(text,uuid,uuid,bigint,bigint,jsonb) TO music_runtime;
