-- Trip stops use the same ready, owned section photo registry as Guide stops.
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

CREATE FUNCTION public.phase1_sync_trip_section_photos(section_id uuid, owner_id uuid, blocks jsonb) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE ids uuid[]; usable uuid[];
BEGIN
 SELECT coalesce(array_agg(DISTINCT (photo.value #>> '{}')::uuid ORDER BY (photo.value #>> '{}')::uuid),'{}')
 INTO ids FROM jsonb_path_query(blocks,'$.**.photos[*].mediaId') AS photo(value);
 SELECT coalesce(array_agg(asset.id ORDER BY asset.id),'{}') INTO usable
 FROM (
   SELECT id FROM public.media_assets WHERE id=ANY(ids) AND account_id=owner_id
     AND status='ready' AND purpose='guide'
     AND mime_type IN ('image/png','image/jpeg','image/gif','image/webp')
     AND byte_size BETWEEN 1 AND 5242880 ORDER BY id FOR SHARE
 ) asset;
 IF usable IS DISTINCT FROM ids THEN
   RAISE EXCEPTION 'Trip photos must be ready owned Guide images' USING ERRCODE='23514';
 END IF;
 DELETE FROM public.guide_section_photos p WHERE p.section_id=$1 AND p.account_id=owner_id
   AND NOT (p.media_id=ANY(ids));
 INSERT INTO public.guide_section_photos(section_id,account_id,media_id)
   SELECT $1,owner_id,id FROM unnest(ids) id
   ON CONFLICT ON CONSTRAINT guide_section_photos_pkey DO NOTHING;
END $$;
REVOKE ALL ON FUNCTION public.phase1_sync_trip_section_photos(uuid,uuid,jsonb) FROM PUBLIC,music_runtime;

-- The collection behind a Trip is private. Only the Trip target can publish its attachments.
CREATE FUNCTION public.phase1_trip_photo_attachment(media uuid, public_only boolean) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT EXISTS(
   SELECT FROM public.guide_section_photos p
   JOIN public.guide_sections s ON s.id=p.section_id AND s.account_id=p.account_id
   JOIN public.trips tr ON tr.itinerary_id=s.collection_id AND tr.account_id=s.account_id
   WHERE p.media_id=media AND (NOT public_only OR (
     s.archived_at IS NULL
     AND (public.phase1_policy('target',tr.target_id,NULL,NULL,NULL)->>'publiclyVisible')::boolean IS TRUE
     AND EXISTS(
       SELECT FROM jsonb_array_elements(s.blocks->'items') item
       CROSS JOIN LATERAL jsonb_array_elements(item#>'{place,photos}') photo
       WHERE item->>'kind'='place' AND photo->'mediaId'=to_jsonb(media)
     )
   ))
 )
$$;
REVOKE ALL ON FUNCTION public.phase1_trip_photo_attachment(uuid,boolean) FROM PUBLIC,music_runtime;
GRANT EXECUTE ON FUNCTION public.phase1_trip_photo_attachment(uuid,boolean) TO music_runtime;

-- The standard media trigger runs as the caller and trip rows are hidden by RLS.
CREATE FUNCTION public.phase1_guard_trip_photo_asset() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF public.phase1_trip_photo_attachment(NEW.id,false) AND EXISTS(
   SELECT FROM public.media_assets WHERE id=NEW.id AND (
     status<>'ready' OR purpose<>'guide' OR byte_size NOT BETWEEN 1 AND 5242880
     OR mime_type NOT IN ('image/png','image/jpeg','image/gif','image/webp')
   )
 ) THEN RAISE EXCEPTION 'Referenced Trip photo must remain ready' USING ERRCODE='23514'; END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.phase1_guard_trip_photo_asset() FROM PUBLIC,music_runtime;
CREATE CONSTRAINT TRIGGER phase1_trip_photo_asset_guard AFTER UPDATE OF status,purpose,mime_type,byte_size ON public.media_assets
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.phase1_guard_trip_photo_asset();

CREATE OR REPLACE FUNCTION public.phase1_edit_trip_blocks(sid text,uid text,action uuid,trip_id uuid,day uuid,
  expected bigint,expected_plan bigint,new_blocks jsonb)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE tr public.trips%ROWTYPE; plan_version bigint; facts jsonb; retained_checkout jsonb; retained_tips jsonb;
BEGIN
 IF NOT EXISTS(SELECT FROM public.command_receipts r WHERE r.action_id=action AND r.user_id=uid
   AND r.operation='trip.edit.blocks' AND r.scope_id=trip_id AND r.status='pending'
   AND r.xmin=pg_current_xact_id()::xid) THEN RETURN NULL; END IF;
 SELECT * INTO tr FROM public.trips t WHERE t.id=trip_id FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM FROM public.resource_access ra WHERE ra.target_id=tr.target_id FOR SHARE;
 facts:=public.phase1_policy('target',tr.target_id,uid,sid,NULL);
 IF NOT (coalesce((facts->>'owner')::boolean,false) OR coalesce((facts->>'editor')::boolean,false)) THEN RETURN NULL; END IF;
 IF (facts->>'owner')::boolean IS NOT TRUE AND EXISTS(SELECT FROM public.participations
   WHERE target_id=tr.target_id AND state IN ('confirmed','requested'))
 THEN RAISE EXCEPTION 'Only the owner can edit a Trip with participants' USING ERRCODE='P4090'; END IF;
 SELECT revision INTO plan_version FROM public.collections WHERE id=tr.itinerary_id FOR UPDATE;
 IF tr.cancelled_at IS NOT NULL OR tr.revision IS DISTINCT FROM expected OR plan_version IS DISTINCT FROM expected_plan
 THEN RAISE EXCEPTION 'Trip itinerary conflict' USING ERRCODE='P4090'; END IF;
 IF EXISTS(SELECT FROM jsonb_array_elements(new_blocks->'items') e WHERE e->>'kind'='listItem')
 THEN RAISE EXCEPTION 'Invalid Trip items' USING ERRCODE='23514'; END IF;
 IF (facts->>'owner')::boolean IS NOT TRUE AND EXISTS(
   SELECT FROM jsonb_path_query(new_blocks,'$.**.photos[*].mediaId') AS photo(value)
   WHERE NOT EXISTS(SELECT FROM public.guide_section_photos p
     WHERE p.section_id=day AND p.account_id=tr.account_id AND to_jsonb(p.media_id)=photo.value)
 ) THEN RAISE EXCEPTION 'Only the Trip owner can attach photos' USING ERRCODE='23514'; END IF;
 IF EXISTS(SELECT FROM public.guide_sections s WHERE s.id=day AND s.collection_id=tr.itinerary_id AND s.archived_at IS NULL
   AND EXISTS(SELECT FROM jsonb_array_elements(new_blocks->'items') e WHERE e ? 'targetId'
     AND NOT EXISTS(SELECT FROM jsonb_array_elements(s.blocks->'items') old WHERE old ? 'targetId'
       AND (old->>'localId',old->>'targetId',old->>'kind')=(e->>'localId',e->>'targetId',e->>'kind'))))
 THEN RAISE EXCEPTION 'Trip linked items changed' USING ERRCODE='P4090'; END IF;
 -- Older writers omit checkout. Retain bindings for accommodations that still exist.
 IF new_blocks#>'{stay,checkoutDays}' IS NULL THEN
   SELECT jsonb_agg(binding.value ORDER BY binding.position) INTO retained_checkout
   FROM public.guide_sections s
   CROSS JOIN LATERAL jsonb_array_elements(s.blocks#>'{stay,checkoutDays}') WITH ORDINALITY binding(value,position)
   WHERE s.id=day AND s.collection_id=tr.itinerary_id AND s.archived_at IS NULL
     AND EXISTS(SELECT FROM jsonb_array_elements(new_blocks#>'{stay,accommodations}') stay
       WHERE stay->>'localId'=binding.value->>'localId');
   IF retained_checkout IS NOT NULL THEN
     new_blocks:=jsonb_set(new_blocks,'{stay,checkoutDays}',retained_checkout);
   END IF;
 END IF;
 IF new_blocks->'dayTips' IS NULL THEN
   SELECT s.blocks->'dayTips' INTO retained_tips FROM public.guide_sections s
   WHERE s.id=day AND s.collection_id=tr.itinerary_id AND s.archived_at IS NULL;
   IF retained_tips IS NOT NULL THEN new_blocks:=jsonb_set(new_blocks,'{dayTips}',retained_tips); END IF;
 END IF;
 SELECT jsonb_set(new_blocks,'{items}',coalesce(jsonb_agg(CASE WHEN e ? 'targetId'
    THEN jsonb_set(prior.entry,'{timeLabel}',coalesce(e->'timeLabel','null'::jsonb),true) ELSE e END ORDER BY position),'[]'))
   INTO new_blocks FROM public.guide_sections s
   CROSS JOIN LATERAL jsonb_array_elements(new_blocks->'items') WITH ORDINALITY AS items(e,position)
   LEFT JOIN LATERAL (SELECT old AS entry FROM jsonb_array_elements(s.blocks->'items') old WHERE old->>'localId'=e->>'localId') prior ON e ? 'targetId'
   WHERE s.id=day AND s.collection_id=tr.itinerary_id;
 DELETE FROM public.guide_entry_refs WHERE section_id=day
   AND EXISTS(SELECT FROM public.guide_sections s WHERE s.id=day AND s.collection_id=tr.itinerary_id)
   AND NOT EXISTS(SELECT FROM jsonb_array_elements(new_blocks->'items') e WHERE e->>'localId'=local_id AND e ? 'targetId');
 UPDATE public.guide_sections SET blocks=new_blocks,block_version=new_blocks->>'version',updated_at=clock_timestamp()
   WHERE id=day AND collection_id=tr.itinerary_id AND archived_at IS NULL;
 IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM public.phase1_sync_trip_section_photos(day,tr.account_id,new_blocks);
 PERFORM public.phase1_assert_trip_stay_checkout(tr.itinerary_id);
 UPDATE public.collections SET revision=revision+1,updated_at=clock_timestamp() WHERE id=tr.itinerary_id RETURNING revision INTO plan_version;
 RETURN plan_version;
END $$;

CREATE OR REPLACE FUNCTION public.phase1_create_trip(sid text,action uuid,input jsonb,plan jsonb) RETURNS jsonb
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
 IF input ? 'groupOrigin' AND jsonb_typeof(input->'groupOrigin') IS DISTINCT FROM 'string'
   THEN RAISE EXCEPTION 'Invalid Trip group departure area' USING ERRCODE='23514'; END IF;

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
 INSERT INTO public.trips(id,target_id,account_id,itinerary_id,title,source_guide_id,source_revision,
   start_date,end_date,departure_zone,departure_time,departure_offset,starts_at,group_origin)
   VALUES(action,target,principal.account_id,itinerary,input->>'title',source_id,source_version,
     (input->>'startDate')::date,(input->>'endDate')::date,input->>'timeZone',
     (input->>'departureTime')::time,input->>'departureOffset',(input->>'startsAt')::timestamptz,input->>'groupOrigin');
 INSERT INTO public.guide_collection_details(collection_id,account_id,guide_type,multi_city,number_of_days,
   estimated_budget,budget_currency,budget_type,budget_tier,best_time_to_visit,categories,tags,place_snapshot)
   VALUES(itinerary,principal.account_id,coalesce(details->>'guideType','itinerary'),coalesce((details->>'multiCity')::boolean,false),
     nullif(jsonb_array_length(plan->'sections'),0),(details->>'estimatedBudget')::numeric,details->>'budgetCurrency',
     details->>'budgetType',details->>'budgetTier',coalesce(details->'bestTimeToVisit','[]'),
     coalesce(details->'categories','[]'),coalesce(details->'tags','[]'),coalesce(details->'place','{}'));
 FOR section,section_order IN SELECT value,ordinality FROM jsonb_array_elements(plan->'sections') WITH ORDINALITY LOOP
   IF EXISTS(
     SELECT FROM jsonb_path_query(section->'blocks','$.**.photos[*].mediaId') AS photo(value)
     WHERE NOT EXISTS(
       SELECT FROM public.guide_section_photos p
       JOIN public.guide_sections s ON s.id=p.section_id AND s.account_id=p.account_id
       WHERE s.collection_id=source_id AND s.archived_at IS NULL
         AND p.account_id=principal.account_id AND to_jsonb(p.media_id)=photo.value
     )
   ) THEN RAISE EXCEPTION 'Trip copy photo is unavailable' USING ERRCODE='23514'; END IF;
   INSERT INTO public.guide_sections(id,collection_id,account_id,display_order,block_version,title,description,blocks)
     VALUES((section->>'id')::uuid,itinerary,principal.account_id,section_order-1,section#>>'{blocks,version}',
       section->>'title',section->>'description',section->'blocks');
   PERFORM public.phase1_sync_trip_section_photos((section->>'id')::uuid,principal.account_id,section->'blocks');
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
