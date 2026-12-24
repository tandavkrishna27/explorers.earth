SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

-- Keep the owner dashboard list bounded and expose only metadata needed to
-- identify Trips copied from a Guide and their lifecycle state.
CREATE OR REPLACE FUNCTION public.phase1_list_trips(sid text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('items',coalesce(jsonb_agg(jsonb_build_object(
   'tripId',q.id,'title',q.title,'startDate',q.start_date,'endDate',q.end_date,
   'timeZone',q.departure_zone,'sourceGuideId',q.source_guide_id,'cancelled',q.cancelled_at IS NOT NULL
 ) ORDER BY q.created_at DESC,q.id),'[]'))
 FROM public.phase1_trip_principal(sid) p
 CROSS JOIN LATERAL (SELECT t.id,t.title,t.start_date,t.end_date,t.departure_zone,
   t.source_guide_id,t.cancelled_at,t.created_at
   FROM public.trips t WHERE t.account_id=p.account_id
   ORDER BY t.created_at DESC,t.id LIMIT 50) q
$$;
REVOKE ALL ON FUNCTION public.phase1_list_trips(text) FROM PUBLIC,music_runtime;
GRANT EXECUTE ON FUNCTION public.phase1_list_trips(text) TO music_runtime;
