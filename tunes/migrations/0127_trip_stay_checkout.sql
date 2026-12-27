-- Trip checkout uses stable active day IDs; reject an invalid candidate before its revision advances.
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

CREATE FUNCTION public.phase1_assert_trip_stay_checkout(itinerary uuid) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF EXISTS(
   SELECT FROM public.guide_sections arrival
   CROSS JOIN LATERAL jsonb_array_elements(coalesce(arrival.blocks#>'{stay,checkoutDays}','[]')) binding
   LEFT JOIN public.guide_sections checkout ON checkout.id=(binding->>'sectionId')::uuid
     AND checkout.collection_id=arrival.collection_id AND checkout.archived_at IS NULL
   WHERE arrival.collection_id=itinerary AND arrival.archived_at IS NULL
     AND (checkout.id IS NULL OR checkout.display_order<arrival.display_order
       OR NOT EXISTS(SELECT FROM jsonb_array_elements(arrival.blocks#>'{stay,accommodations}') stay
         WHERE stay->>'localId'=binding->>'localId'))
 ) THEN RAISE EXCEPTION 'Invalid Trip stay checkout' USING ERRCODE='P4229'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.phase1_assert_trip_stay_checkout(uuid) FROM PUBLIC,music_runtime;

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
 IF EXISTS(SELECT FROM jsonb_path_query(new_blocks,'$.**.photos[*]'))
  OR EXISTS(SELECT FROM jsonb_array_elements(new_blocks->'items') e WHERE e->>'kind'='listItem')
 THEN RAISE EXCEPTION 'Invalid Trip items' USING ERRCODE='23514'; END IF;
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
 PERFORM public.phase1_assert_trip_stay_checkout(tr.itinerary_id);
 UPDATE public.collections SET revision=revision+1,updated_at=clock_timestamp() WHERE id=tr.itinerary_id RETURNING revision INTO plan_version;
 RETURN plan_version;
END $$;

CREATE OR REPLACE FUNCTION public.phase1_change_trip_days(sid text,uid text,action uuid,trip_id uuid,day uuid,
  expected bigint,expected_plan bigint,change text,new_blocks jsonb)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE tr public.trips%ROWTYPE; plan_version bigint; facts jsonb;
BEGIN
 IF NOT EXISTS(SELECT FROM public.command_receipts r WHERE r.action_id=action AND r.user_id=uid
   AND r.operation='trip.days.change' AND r.scope_id=trip_id AND r.status='pending'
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
 IF change='add' THEN
   IF (SELECT count(*) FROM public.guide_sections WHERE collection_id=tr.itinerary_id AND archived_at IS NULL)>=60
   THEN RAISE EXCEPTION 'Trip day limit' USING ERRCODE='P4090'; END IF;
   INSERT INTO public.guide_sections(id,collection_id,account_id,display_order,block_version,title,blocks)
   SELECT day,tr.itinerary_id,tr.account_id,coalesce(max(display_order)+1,0),new_blocks->>'version','',new_blocks
     FROM public.guide_sections WHERE collection_id=tr.itinerary_id;
 ELSIF change='up' THEN
   DECLARE source_order integer; previous_order integer;
   BEGIN
    SELECT display_order INTO source_order FROM public.guide_sections WHERE id=day AND collection_id=tr.itinerary_id AND archived_at IS NULL;
    SELECT max(display_order) INTO previous_order FROM public.guide_sections WHERE collection_id=tr.itinerary_id AND display_order<source_order AND archived_at IS NULL;
    IF previous_order IS NULL THEN RAISE EXCEPTION 'Trip day position changed' USING ERRCODE='P4090'; END IF;
    UPDATE public.guide_sections SET display_order=CASE WHEN id=day THEN previous_order ELSE source_order END,
      updated_at=clock_timestamp() WHERE collection_id=tr.itinerary_id AND display_order IN (source_order,previous_order);
   END;
 ELSIF change='remove' THEN
   IF (SELECT count(*) FROM public.guide_sections WHERE collection_id=tr.itinerary_id AND archived_at IS NULL)<=1
    THEN RAISE EXCEPTION 'Keep at least one Trip day' USING ERRCODE='P4090'; END IF;
   DELETE FROM public.guide_sections WHERE id=day AND collection_id=tr.itinerary_id AND archived_at IS NULL;
   IF NOT FOUND THEN RETURN NULL; END IF;
   WITH ordered AS (SELECT id,row_number() OVER (ORDER BY display_order)::int-1 AS position FROM public.guide_sections WHERE collection_id=tr.itinerary_id)
   UPDATE public.guide_sections s SET display_order=ordered.position FROM ordered WHERE s.id=ordered.id AND s.display_order<>ordered.position;
 ELSIF change='duplicate' THEN
   DECLARE source_day public.guide_sections%ROWTYPE; visit_ids jsonb; copied_blocks jsonb;
   BEGIN
    IF (SELECT count(*) FROM public.guide_sections WHERE collection_id=tr.itinerary_id AND archived_at IS NULL)>=60
    THEN RAISE EXCEPTION 'Trip day limit' USING ERRCODE='P4090'; END IF;
    SELECT * INTO source_day FROM public.guide_sections WHERE id=day AND collection_id=tr.itinerary_id AND archived_at IS NULL FOR UPDATE;
    IF NOT FOUND THEN RETURN NULL; END IF;
    -- Copy bindings within the same itinerary. An invalidated binding must not be revived.
    PERFORM FROM public.guide_entry_refs r WHERE r.section_id=day ORDER BY r.local_id FOR SHARE;
    IF EXISTS(SELECT FROM public.guide_entry_refs r WHERE r.section_id=day AND
       (r.target_id IS NULL OR (r.source_required AND r.source_list_id IS NULL)))
    THEN RAISE EXCEPTION 'Trip day has an unavailable reference' USING ERRCODE='P4090'; END IF;
    SELECT coalesce(jsonb_object_agg(local_id,gen_random_uuid()::text),'{}'::jsonb) INTO visit_ids
    FROM (SELECT DISTINCT entry->>'localId' AS local_id
      FROM (VALUES (source_day.blocks->'items'),(source_day.blocks#>'{stay,accommodations}'),
        (source_day.blocks#>'{activities,activities}')) visit(entries)
      CROSS JOIN LATERAL jsonb_array_elements(visit.entries) entry) ids;
    copied_blocks:=public.phase1_duplicate_trip_day_blocks(source_day.blocks,visit_ids);
    IF source_day.blocks#>'{stay,checkoutDays}' IS NOT NULL THEN
      copied_blocks:=jsonb_set(copied_blocks,'{stay,checkoutDays}',(
        SELECT coalesce(jsonb_agg(jsonb_build_object('localId',visit_ids->(binding.value->>'localId'),
          'sectionId',CASE WHEN (binding.value->>'sectionId')::uuid=source_day.id THEN action
            ELSE (binding.value->>'sectionId')::uuid END) ORDER BY binding.position),'[]'::jsonb)
        FROM jsonb_array_elements(source_day.blocks#>'{stay,checkoutDays}') WITH ORDINALITY binding(value,position)
      ));
    END IF;
    IF source_day.blocks->'dayTips' IS NOT NULL THEN
      copied_blocks:=jsonb_set(copied_blocks,'{dayTips}',(
        SELECT coalesce(jsonb_agg(jsonb_set(tip.value,'{localId}',to_jsonb(gen_random_uuid())) ORDER BY tip.position),'[]'::jsonb)
        FROM jsonb_array_elements(source_day.blocks->'dayTips') WITH ORDINALITY tip(value,position)
      ));
    END IF;
    IF octet_length(copied_blocks::text)>262144
      THEN RAISE EXCEPTION 'Trip day requires review' USING ERRCODE='P4090'; END IF;
    UPDATE public.guide_sections SET display_order=display_order+1,updated_at=clock_timestamp()
      WHERE collection_id=tr.itinerary_id AND display_order>source_day.display_order;
    INSERT INTO public.guide_sections(id,collection_id,account_id,display_order,block_version,title,description,blocks)
      VALUES(action,tr.itinerary_id,tr.account_id,source_day.display_order+1,source_day.block_version,source_day.title,source_day.description,copied_blocks);
    INSERT INTO public.guide_entry_refs(section_id,local_id,target_id,source_list_id,source_recommendation_id,source_required)
      SELECT action,visit_ids->>r.local_id,r.target_id,r.source_list_id,r.source_recommendation_id,r.source_required
      FROM public.guide_entry_refs r WHERE r.section_id=day;
    INSERT INTO public.guide_section_photos(section_id,account_id,media_id)
      SELECT action,p.account_id,p.media_id FROM public.guide_section_photos p WHERE p.section_id=day;
   END;
 ELSIF change IN ('move','swap') THEN
   DECLARE source_order integer; destination integer; count_days integer;
   BEGIN
    SELECT (array_position(array_agg(id ORDER BY display_order),day)-1),count(*)::int
      INTO source_order,count_days FROM public.guide_sections WHERE collection_id=tr.itinerary_id AND archived_at IS NULL;
    IF source_order IS NULL THEN RAISE EXCEPTION 'Trip day position changed' USING ERRCODE='P4090'; END IF;
    IF jsonb_typeof(new_blocks->'toOrder') IS DISTINCT FROM 'number' THEN
      RAISE EXCEPTION 'Invalid destination order' USING ERRCODE='P4090';
    END IF;
    destination:=(new_blocks->>'toOrder')::int;
    IF destination<0 OR destination>=count_days THEN RAISE EXCEPTION 'Invalid destination order' USING ERRCODE='P4090'; END IF;
    IF destination=source_order THEN
      RETURN plan_version;
    END IF;
    -- Reuse active calendar slots and leave archived rows and section contents intact.
    WITH slots AS (
      SELECT id,display_order,row_number() OVER (ORDER BY display_order)-1 AS position
      FROM public.guide_sections WHERE collection_id=tr.itinerary_id AND archived_at IS NULL
    ), moved AS (
      SELECT id,CASE
        WHEN id=day THEN destination
        WHEN change='swap' THEN CASE WHEN position=destination THEN source_order ELSE position END
        WHEN position>source_order AND position<=destination THEN position-1
        WHEN position>=destination AND position<source_order THEN position+1
        ELSE position END AS position
      FROM slots
    )
    UPDATE public.guide_sections s SET display_order=slots.display_order,updated_at=clock_timestamp()
      FROM moved JOIN slots USING (position)
      WHERE s.id=moved.id AND s.display_order<>slots.display_order;
   END;
 ELSE RETURN NULL;
 END IF;
 PERFORM public.phase1_assert_trip_stay_checkout(tr.itinerary_id);
 UPDATE public.collections SET revision=revision+1,updated_at=clock_timestamp() WHERE id=tr.itinerary_id RETURNING revision INTO plan_version;
 RETURN plan_version;
END $$;

-- Resolve checkout days within the existing authority and pagination boundaries.
CREATE OR REPLACE FUNCTION public.phase1_read_trip(sid text,trip_id uuid,after_order integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('tripId',t.id,'targetId',t.target_id,'itineraryId',c.id,'tripRevision',t.revision,
   'collectionRevision',c.revision,'title',t.title,'canManage',p.account_id=t.account_id,'startDate',t.start_date,'endDate',t.end_date,
   'timeZone',t.departure_zone,'departureTime',substring(t.departure_time::text,1,5),
   'departureOffset',t.departure_offset,'startsAt',t.starts_at,'sourceGuideId',t.source_guide_id,'sourceRevision',t.source_revision,
   'groupOrigin',t.group_origin,
   'publicSections',t.public_sections,
   'details',(SELECT to_jsonb(d)-ARRAY['account_id','collection_id','category','tips_notes','start_date'] FROM public.guide_collection_details d WHERE d.collection_id=c.id),
   'estimatedBudgetText',(SELECT d.estimated_budget::text FROM public.guide_collection_details d WHERE d.collection_id=c.id),
   'sectionCount',(SELECT count(*) FROM public.guide_sections s WHERE s.collection_id=c.id AND s.archived_at IS NULL),
   'stayDays',CASE WHEN p.account_id=t.account_id THEN (
     SELECT coalesce(jsonb_agg(jsonb_build_object('id',s.id,'displayOrder',s.display_order,'title',s.title)
       ORDER BY s.display_order,s.id),'[]') FROM public.guide_sections s
     WHERE s.collection_id=c.id AND s.archived_at IS NULL
   ) END,
   'sections',coalesce(page.sections,'[]'),'nextOrder',page.next_order)
 FROM public.trips t
 CROSS JOIN LATERAL (SELECT (public.phase1_policy('target',t.target_id,s.user_id,s.id,NULL)->>'editor')::boolean AS editor,
   (SELECT principal.account_id FROM public.phase1_trip_principal(sid) principal) account_id
   FROM public.auth_session s WHERE s.id=sid OFFSET 0) p
 JOIN public.collections c ON c.id=t.itinerary_id AND c.trip_copy=t.id
 CROSS JOIN LATERAL (
   SELECT jsonb_agg(data ORDER BY display_order) FILTER(WHERE rownum<=15) sections,
     CASE WHEN count(*)>15 THEN max(display_order) FILTER(WHERE rownum<=15) END next_order
   FROM (SELECT s.display_order,row_number() OVER(ORDER BY s.display_order,s.id) rownum,
      jsonb_build_object('id',s.id,'displayOrder',s.display_order,'title',s.title,'description',s.description,'blocks',s.blocks,
        'referenceBindings',coalesce((SELECT jsonb_object_agg(r.local_id,jsonb_build_object(
          'targetId',r.target_id,'sourceRequired',r.source_required,'collectionId',r.source_list_id,
          'recommendationId',r.source_recommendation_id,'category',linked.category))
          FROM public.guide_entry_refs r LEFT JOIN public.recommendations linked ON linked.id=r.source_recommendation_id
          WHERE r.section_id=s.id),'{}'::jsonb)) data
      FROM public.guide_sections s WHERE s.collection_id=c.id AND s.archived_at IS NULL
      AND (after_order IS NULL OR s.display_order>after_order)
      ORDER BY s.display_order,s.id LIMIT 16) bounded
 ) page WHERE t.id=trip_id AND (p.account_id=t.account_id OR p.editor)
$$;
REVOKE ALL ON FUNCTION public.phase1_read_trip(text,uuid,integer) FROM PUBLIC,music_runtime;
GRANT EXECUTE ON FUNCTION public.phase1_read_trip(text,uuid,integer) TO music_runtime;

CREATE OR REPLACE FUNCTION public.phase1_public_trip_plan(target uuid,after_order integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('tripId',t.id,'targetId',t.target_id,'itineraryId',c.id,'tripRevision',t.revision,
   'collectionRevision',c.revision,'title',t.title,'startDate',t.start_date,'endDate',t.end_date,
   'timeZone',t.departure_zone,'departureTime',substring(t.departure_time::text,1,5),
   'departureOffset',t.departure_offset,'startsAt',t.starts_at,'sourceGuideId',t.source_guide_id,'sourceRevision',t.source_revision,
   'publicSections',t.public_sections,
   'details',(SELECT to_jsonb(d)-ARRAY['account_id','collection_id','category','tips_notes','start_date'] FROM public.guide_collection_details d WHERE d.collection_id=c.id),
   'estimatedBudgetText',(SELECT d.estimated_budget::text FROM public.guide_collection_details d WHERE d.collection_id=c.id),
   'sectionCount',(SELECT count(*) FROM public.guide_sections s WHERE s.collection_id=c.id AND s.archived_at IS NULL),
   'sections',coalesce(page.sections,'[]'),'nextOrder',page.next_order)
 FROM public.trips t
 JOIN public.collections c ON c.id=t.itinerary_id AND c.trip_copy=t.id
 CROSS JOIN LATERAL (
   SELECT jsonb_agg(data ORDER BY display_order) FILTER(WHERE rownum<=15) sections,
     CASE WHEN count(*)>15 THEN max(display_order) FILTER(WHERE rownum<=15) END next_order
   FROM (SELECT s.display_order,row_number() OVER(ORDER BY s.display_order,s.id) rownum,
      jsonb_build_object('id',s.id,'displayOrder',s.display_order,'title',s.title,'description',s.description,'blocks',s.blocks,
        'stayCheckoutOrders',CASE WHEN t.public_sections->>'stay'='true' THEN (
          SELECT jsonb_object_agg(binding->>'localId',checkout.display_order)
          FROM jsonb_array_elements(coalesce(s.blocks#>'{stay,checkoutDays}','[]')) binding
          JOIN public.guide_sections checkout ON checkout.id::text=binding->>'sectionId'
             AND checkout.collection_id=c.id AND checkout.archived_at IS NULL AND checkout.display_order>=s.display_order
        ) END,
        'referenceBindings',coalesce((SELECT jsonb_object_agg(r.local_id,jsonb_build_object(
          'targetId',r.target_id,'sourceRequired',r.source_required,'collectionId',r.source_list_id,
          'recommendationId',r.source_recommendation_id,'category',linked.category))
          FROM public.guide_entry_refs r LEFT JOIN public.recommendations linked ON linked.id=r.source_recommendation_id
          WHERE r.section_id=s.id),'{}'::jsonb)) data
      FROM public.guide_sections s WHERE s.collection_id=c.id AND s.archived_at IS NULL
      AND (after_order IS NULL OR s.display_order>after_order)
      ORDER BY s.display_order,s.id LIMIT 16) bounded
 ) page WHERE t.target_id=target AND (public.phase1_policy('target',target,NULL,NULL,NULL)->>'publiclyVisible')::boolean
$$;
REVOKE ALL ON FUNCTION public.phase1_public_trip_plan(uuid,integer) FROM PUBLIC,music_runtime;
GRANT EXECUTE ON FUNCTION public.phase1_public_trip_plan(uuid,integer) TO music_runtime;
