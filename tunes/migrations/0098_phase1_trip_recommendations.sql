CREATE FUNCTION public.phase1_add_trip_recommendation(sid text,uid text,action uuid,trip_id uuid,day uuid,
  expected bigint,expected_plan bigint,list_id uuid,recommendation_id uuid)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE tr public.trips%ROWTYPE; plan_version bigint; facts jsonb; selected record; existing jsonb;
BEGIN
 IF NOT EXISTS(SELECT FROM public.command_receipts r WHERE r.action_id=action AND r.user_id=uid
   AND r.operation='trip.add.recommendation' AND r.scope_id=trip_id AND r.status='pending'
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
 SELECT l.target_id,e.title INTO selected
 FROM public.live_endorsements l
 JOIN public.collection_items ci USING(collection_id,recommendation_id)
 JOIN public.collections c ON c.id=ci.collection_id
 JOIN public.recommendations r ON r.id=ci.recommendation_id AND r.account_id=c.account_id
 JOIN public.entities e ON e.id=r.entity_id
 JOIN public.account_category_settings settings ON settings.account_id=c.account_id AND settings.category=c.category
 WHERE l.collection_id=list_id AND l.recommendation_id=phase1_add_trip_recommendation.recommendation_id
   AND e.kind<>'experience' AND c.visibility='public' AND c.publication_state='published'
   AND c.archived_at IS NULL AND NOT c.is_sample AND c.trip_copy IS NULL
   AND r.publication_state='published' AND r.archived_at IS NULL AND NOT r.is_sample AND settings.is_public
   AND public.phase1_public('entity',e.id)
   AND (public.phase1_policy('collection',c.id,NULL,NULL,NULL)->>'publiclyVisible')::boolean
   AND (public.phase1_policy('recommendation',r.id,NULL,NULL,NULL)->>'publiclyVisible')::boolean
 FOR SHARE OF c,r,ci;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT blocks INTO existing FROM public.guide_sections
  WHERE id=day AND collection_id=tr.itinerary_id AND archived_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF jsonb_array_length(existing->'items')>=120 OR EXISTS(
  SELECT FROM jsonb_array_elements(existing->'items') item WHERE item->>'kind'='listItem'
 ) THEN RAISE EXCEPTION 'Trip day requires review' USING ERRCODE='P4090'; END IF;
 existing:=jsonb_set(existing,'{version}','"guide-section-blocks/v3"');
 existing:=jsonb_set(existing,'{items}',(existing->'items')||jsonb_build_array(jsonb_build_object(
   'kind','catalogItem','localId',action,'targetId',selected.target_id,
   'timeLabel',NULL,'snapshot',jsonb_build_object('title',selected.title))));
 UPDATE public.guide_sections SET blocks=existing,block_version='guide-section-blocks/v3',updated_at=clock_timestamp()
  WHERE id=day;
 INSERT INTO public.guide_entry_refs(section_id,local_id,target_id,source_list_id,source_recommendation_id,source_required)
 VALUES(day,action::text,selected.target_id,list_id,recommendation_id,true);
 UPDATE public.collections SET revision=revision+1,updated_at=clock_timestamp() WHERE id=tr.itinerary_id RETURNING revision INTO plan_version;
 RETURN plan_version;
END $$;
REVOKE ALL ON FUNCTION public.phase1_add_trip_recommendation(text,text,uuid,uuid,uuid,bigint,bigint,uuid,uuid) FROM PUBLIC,music_runtime;
GRANT EXECUTE ON FUNCTION public.phase1_add_trip_recommendation(text,text,uuid,uuid,uuid,bigint,bigint,uuid,uuid) TO music_runtime;
