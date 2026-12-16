-- Resolve a direct target before it is offered or written. A private list is
-- eligible only through its owner's Saved items. Keep personal notes out.
CREATE FUNCTION public.phase1_trip_link_choice(t uuid,uid text,sid text,saved_only boolean)
RETURNS TABLE(kind text,title text,detail text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT candidate.* FROM (
   SELECT 'experience'::text,coalesce(s.details->>'title',o.overrides->>'title'),
     concat_ws(' · ',coalesce(a.display_name,a.handle),to_char(coalesce(s.start_date,r.start_date),'YYYY-MM-DD'),
       coalesce(s.details,r.details)#>>'{start,time}',coalesce(s.details,r.details)#>>'{start,zone}')
   FROM public.participation_targets p
   LEFT JOIN public.experience_sessions s ON s.id=p.session_id
   JOIN public.experience_runs r ON r.id=coalesce(p.run_id,s.run_id)
   JOIN public.experience_offerings o ON o.id=r.offering_id
   JOIN public.creator_accounts a ON a.id=o.account_id
   CROSS JOIN LATERAL public.phase1_seat_facts(p.target_id) f
   WHERE p.target_id=t AND p.status='active' AND f.eligible AND f.published AND f.audience='public'
   UNION ALL
   SELECT 'list',c.title,coalesce(a.display_name,a.handle)
   FROM public.content_targets target JOIN public.collections c ON c.id=target.collection_id
   JOIN public.creator_accounts a ON a.id=c.account_id
   CROSS JOIN LATERAL (SELECT public.phase1_policy('collection',c.id,uid,sid,NULL) policy OFFSET 0) facts
   WHERE target.id=t AND c.trip_copy IS NULL AND c.archived_at IS NULL AND NOT c.is_sample
     AND ((facts.policy->>'publiclyVisible')::boolean OR (saved_only AND (facts.policy->>'owner')::boolean))
   UNION ALL
   SELECT 'catalogItem',public.phase1_guide_catalog_title(t),'Saved item'
   WHERE saved_only
 ) candidate(kind,title,detail)
 WHERE candidate.title IS NOT NULL AND (NOT saved_only OR EXISTS(
   SELECT FROM public.saved b JOIN public.auth_session s ON s.user_id=b.user_id
   JOIN public.user_security_state u ON u.user_id=s.user_id AND u.session_version=s.session_version
   WHERE b.user_id=uid AND s.id=sid AND s.expires_at>(clock_timestamp() AT TIME ZONE 'UTC')
     AND u.blocked_at IS NULL AND b.target_id=t AND b.direct_target
 ));
$$;
REVOKE ALL ON FUNCTION public.phase1_trip_link_choice(uuid,text,text,boolean) FROM PUBLIC,music_runtime;
GRANT EXECUTE ON FUNCTION public.phase1_trip_link_choice(uuid,text,text,boolean) TO music_runtime;

CREATE FUNCTION public.phase1_search_trip_lists(term text)
RETURNS TABLE(kind text,title text,detail text,"targetId" uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT choice.*, target.id
 FROM public.collections c JOIN public.content_targets target ON target.collection_id=c.id
 CROSS JOIN LATERAL public.phase1_trip_link_choice(target.id,NULL,NULL,false) choice
 WHERE c.trip_copy IS NULL AND c.archived_at IS NULL AND NOT c.is_sample
   AND c.visibility='public' AND c.publication_state='published'
   AND length(btrim(term)) BETWEEN 2 AND 120 AND strpos(lower(c.title),lower(term))>0
 ORDER BY lower(c.title)=lower(term) DESC,c.title,target.id LIMIT 20;
$$;
REVOKE ALL ON FUNCTION public.phase1_search_trip_lists(text) FROM PUBLIC,music_runtime;
GRANT EXECUTE ON FUNCTION public.phase1_search_trip_lists(text) TO music_runtime;

CREATE FUNCTION public.phase1_add_trip_link(sid text,uid text,action uuid,trip_id uuid,day uuid,
  expected bigint,expected_plan bigint,linked_target uuid,from_saved boolean)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE tr public.trips%ROWTYPE; plan_version bigint; facts jsonb; selected record; existing jsonb;
BEGIN
 IF NOT EXISTS(SELECT FROM public.command_receipts r WHERE r.action_id=action AND r.user_id=uid
   AND r.operation='trip.add.link' AND r.scope_id=trip_id AND r.status='pending'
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
 SELECT * INTO selected FROM public.phase1_trip_link_choice(linked_target,uid,sid,from_saved);
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT blocks INTO existing FROM public.guide_sections
  WHERE id=day AND collection_id=tr.itinerary_id AND archived_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF jsonb_array_length(existing->'items')>=120 OR EXISTS(
  SELECT FROM jsonb_array_elements(existing->'items') item WHERE item->>'kind'='listItem'
 ) THEN RAISE EXCEPTION 'Trip day requires review' USING ERRCODE='P4090'; END IF;
 existing:=jsonb_set(existing,'{version}','"guide-section-blocks/v3"');
 existing:=jsonb_set(existing,'{items}',(existing->'items')||jsonb_build_array(jsonb_build_object(
   'kind',selected.kind,'localId',action,'targetId',linked_target,
   'timeLabel',NULL,'snapshot',jsonb_build_object('title',selected.title))));
 UPDATE public.guide_sections SET blocks=existing,block_version='guide-section-blocks/v3',updated_at=clock_timestamp()
  WHERE id=day;
 INSERT INTO public.guide_entry_refs(section_id,local_id,target_id)
 VALUES(day,action::text,linked_target);
 UPDATE public.collections SET revision=revision+1,updated_at=clock_timestamp() WHERE id=tr.itinerary_id RETURNING revision INTO plan_version;
 RETURN plan_version;
END $$;
REVOKE ALL ON FUNCTION public.phase1_add_trip_link(text,text,uuid,uuid,uuid,bigint,bigint,uuid,boolean) FROM PUBLIC,music_runtime;
GRANT EXECUTE ON FUNCTION public.phase1_add_trip_link(text,text,uuid,uuid,uuid,bigint,bigint,uuid,boolean) TO music_runtime;
