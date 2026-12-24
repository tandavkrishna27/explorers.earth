-- Replace or clear only the Trip's copied route, under the Trip and itinerary revisions.
CREATE FUNCTION public.phase1_set_trip_destinations(sid text,uid text,action uuid,trip_id uuid,
 expected_trip bigint,expected_plan bigint,destinations jsonb)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE tr public.trips%ROWTYPE; plan_revision bigint; route public.guide_collection_details%ROWTYPE;
 stop_count integer; snapshot jsonb;
BEGIN
 IF NOT EXISTS(SELECT FROM public.command_receipts r WHERE r.action_id=action AND r.user_id=uid
    AND r.scope_id=trip_id AND r.operation='trip.destinations.edit' AND r.status='pending'
    AND r.xmin=pg_current_xact_id()::xid AND r.expires_at>clock_timestamp()) THEN RETURN NULL; END IF;
 SELECT * INTO tr FROM public.trips t WHERE t.id=trip_id FOR UPDATE;
 IF NOT FOUND OR (public.phase1_policy('target',tr.target_id,uid,sid,NULL)->>'owner')::boolean IS NOT TRUE
 THEN RETURN NULL; END IF;
 SELECT revision INTO plan_revision FROM public.collections
   WHERE id=tr.itinerary_id AND account_id=tr.account_id AND trip_copy=tr.id FOR UPDATE;
 IF tr.cancelled_at IS NOT NULL OR tr.ended_early_at IS NOT NULL
    OR tr.revision IS DISTINCT FROM expected_trip OR plan_revision IS DISTINCT FROM expected_plan
 THEN RAISE EXCEPTION 'Trip destinations conflict' USING ERRCODE='P4090'; END IF;

 IF jsonb_typeof(destinations) IS DISTINCT FROM 'array'
 THEN RAISE EXCEPTION 'Invalid Trip destinations' USING ERRCODE='23514'; END IF;
 stop_count:=jsonb_array_length(destinations);
 IF stop_count>52 OR EXISTS(
   SELECT FROM jsonb_array_elements(destinations) AS stop(value)
   WHERE jsonb_typeof(stop.value)<>'string'
     OR char_length(stop.value#>>'{}') NOT BETWEEN 1 AND 500
     OR stop.value#>>'{}'<>btrim(stop.value#>>'{}')
     OR stop.value#>>'{}' ~ '[[:cntrl:]]'
     OR strpos(stop.value#>>'{}',chr(8232))>0 OR strpos(stop.value#>>'{}',chr(8233))>0
     OR stop.value#>>'{}' ~ '^[-+]?(\d+(\.\d+)?|\.\d+)\s*,\s*[-+]?(\d+(\.\d+)?|\.\d+)$'
 ) THEN RAISE EXCEPTION 'Invalid Trip destinations' USING ERRCODE='23514'; END IF;

 SELECT * INTO route FROM public.guide_collection_details d
   WHERE d.collection_id=tr.itinerary_id AND d.account_id=tr.account_id;
 IF (stop_count=0 AND coalesce(route.place_snapshot,'{}')='{}' AND NOT coalesce(route.multi_city,false))
    OR (stop_count>0 AND public.phase1_trip_destination_labels(route.multi_city,route.place_snapshot)=destinations)
 THEN RETURN tr.revision; END IF;

 IF stop_count=0 THEN
   snapshot:='{}';
 ELSIF stop_count=1 THEN
   snapshot:=jsonb_build_object('name',destinations->0,'address',NULL,'placeId',NULL,
     'rating',NULL,'ratingsCount',NULL,'lat',NULL,'lng',NULL);
 ELSE
   SELECT jsonb_build_object('isMultiCity',true,
     'starting',(jsonb_agg(stop ORDER BY position)->0),
     'ending',(jsonb_agg(stop ORDER BY position)->(-1)),
     'intermediateCities',coalesce(jsonb_agg(stop||jsonb_build_object('id','route-'||(position-1),'hasDate',false)
       ORDER BY position) FILTER(WHERE position>1 AND position<stop_count),'[]'::jsonb))
   INTO snapshot FROM (
     SELECT ordinality AS position,jsonb_build_object('Place_Name',name,'Place_Id','','Place_Address','','Geometry',NULL) AS stop
     FROM jsonb_array_elements_text(destinations) WITH ORDINALITY AS labels(name,ordinality)
   ) stops;
 END IF;

 INSERT INTO public.guide_collection_details(collection_id,account_id,guide_type,multi_city,place_snapshot)
 VALUES(tr.itinerary_id,tr.account_id,'itinerary',stop_count>1,snapshot)
 ON CONFLICT(collection_id) DO UPDATE SET multi_city=excluded.multi_city,place_snapshot=excluded.place_snapshot;
 UPDATE public.collections SET revision=revision+1,updated_at=clock_timestamp() WHERE id=tr.itinerary_id;
 -- The Trip identity trigger increments its revision without changing departure or participation.
 UPDATE public.trips SET title=tr.title WHERE id=trip_id RETURNING revision INTO tr.revision;
 RETURN tr.revision;
END $$;
REVOKE ALL ON FUNCTION public.phase1_set_trip_destinations(text,text,uuid,uuid,bigint,bigint,jsonb) FROM PUBLIC,music_runtime;
GRANT EXECUTE ON FUNCTION public.phase1_set_trip_destinations(text,text,uuid,uuid,bigint,bigint,jsonb) TO music_runtime;
