SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

CREATE FUNCTION public.phase1_replace_trip_link(sid text,uid text,action uuid,trip_id uuid,day uuid,
  expected bigint,expected_plan bigint,local_key text,linked_target uuid,from_saved boolean,confirm_move boolean)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE tr public.trips%ROWTYPE; plan_version bigint; facts jsonb; v_blocks jsonb;
  old_target uuid; old_kind text; selected record; old_choice record;
BEGIN
 IF confirm_move IS NOT TRUE OR NOT EXISTS(SELECT FROM public.command_receipts r WHERE r.action_id=action AND r.user_id=uid
   AND r.operation='trip.replace.link' AND r.scope_id=trip_id AND r.status='pending'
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
 SELECT s.blocks INTO v_blocks FROM public.guide_sections s
   WHERE s.id=day AND s.collection_id=tr.itinerary_id AND s.archived_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT r.target_id,i->>'kind' INTO old_target,old_kind
   FROM public.guide_entry_refs r CROSS JOIN LATERAL jsonb_array_elements(v_blocks->'items') i
   WHERE r.section_id=day AND r.local_id=local_key AND i->>'localId'=local_key AND i ? 'targetId'
     AND r.target_id=(i->>'targetId')::uuid FOR UPDATE OF r;
 IF NOT FOUND OR old_kind<>'experience' OR old_target=linked_target THEN RETURN NULL; END IF;
 PERFORM FROM public.participation_targets p WHERE p.target_id IN (old_target,linked_target) ORDER BY p.target_id FOR SHARE;
 PERFORM FROM public.resource_access ra WHERE ra.target_id IN (old_target,linked_target) ORDER BY ra.target_id FOR SHARE;
 SELECT * INTO old_choice FROM public.phase1_trip_link_choice(old_target,uid,sid,false);
 IF NOT FOUND OR old_choice.kind<>'experience' THEN RETURN NULL; END IF;
 SELECT * INTO selected FROM public.phase1_trip_link_choice(linked_target,uid,sid,from_saved);
 IF NOT FOUND OR selected.kind<>'experience' THEN RETURN NULL; END IF;
 DELETE FROM public.guide_entry_refs WHERE section_id=day AND local_id=local_key;
 UPDATE public.guide_sections s SET blocks=
   jsonb_set(
     jsonb_set(
       jsonb_set(v_blocks,'{items}',coalesce((
         SELECT jsonb_agg(CASE WHEN i->>'localId'=local_key THEN
           jsonb_set(jsonb_set(jsonb_set(i,'{localId}',to_jsonb(action::text),true),'{targetId}',to_jsonb(linked_target::text),true),
             '{snapshot,title}',to_jsonb(selected.title),true)
           ELSE i END ORDER BY pos)
         FROM jsonb_array_elements(v_blocks->'items') WITH ORDINALITY AS entries(i,pos)
       ),'[]'::jsonb)),
       '{budget,entries}',coalesce((SELECT jsonb_agg(e ORDER BY pos) FROM jsonb_array_elements(v_blocks#>'{budget,entries}')
         WITH ORDINALITY AS entries(e,pos) WHERE e->>'localId'<>local_key),'[]'::jsonb),true),
     '{transport,segments}',coalesce((SELECT jsonb_agg(e ORDER BY pos) FROM jsonb_array_elements(v_blocks#>'{transport,segments}')
       WITH ORDINALITY AS entries(e,pos) WHERE e->>'fromLocalId'<>local_key AND e->>'toLocalId'<>local_key),'[]'::jsonb),true),
   updated_at=clock_timestamp()
 WHERE s.id=day;
 INSERT INTO public.guide_entry_refs(section_id,local_id,target_id) VALUES(day,action::text,linked_target);
 UPDATE public.collections SET revision=revision+1,updated_at=clock_timestamp()
   WHERE id=tr.itinerary_id RETURNING revision INTO plan_version;
 RETURN plan_version;
END $$;
REVOKE ALL ON FUNCTION public.phase1_replace_trip_link(text,text,uuid,uuid,uuid,bigint,bigint,text,uuid,boolean,boolean) FROM PUBLIC,music_runtime;
GRANT EXECUTE ON FUNCTION public.phase1_replace_trip_link(text,text,uuid,uuid,uuid,bigint,bigint,text,uuid,boolean,boolean) TO music_runtime;
