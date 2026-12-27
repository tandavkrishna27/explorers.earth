-- Persist optional departure details on the initial Trip insert.
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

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
