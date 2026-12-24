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
 UPDATE public.collections SET revision=revision+1,updated_at=clock_timestamp() WHERE id=tr.itinerary_id RETURNING revision INTO plan_version;
 RETURN plan_version;
END $$;
