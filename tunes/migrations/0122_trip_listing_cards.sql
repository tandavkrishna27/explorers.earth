-- Add organizer card metadata without widening the owner Trip list or the public readers.
CREATE OR REPLACE FUNCTION public.phase1_list_trips(sid text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('items',coalesce(jsonb_agg(jsonb_build_object(
   'tripId',q.id,'title',q.title,'startDate',q.start_date,'endDate',q.end_date,
   'timeZone',q.departure_zone,'sourceGuideId',q.source_guide_id,'cancelled',q.cancelled_at IS NOT NULL,
   'endedEarly',q.ended_early_at IS NOT NULL,'archived',q.archived_at IS NOT NULL,'completed',q.completed_at IS NOT NULL,
   'audience',card.summary->'audience','published',COALESCE(card.summary->'published','false'::jsonb),
   'publiclyVisible',COALESCE(card.publicly_visible,'false'::jsonb),
   'destinationLabels',COALESCE(card.summary->'destinationLabels','[]'::jsonb),
   'coverMediaId',card.summary->'coverMediaId'
 ) ORDER BY q.created_at DESC,q.id),'[]'))
 FROM public.phase1_trip_principal(sid) p
 CROSS JOIN LATERAL (SELECT t.id,t.target_id,t.title,t.start_date,t.end_date,t.departure_zone,
   t.source_guide_id,t.cancelled_at,t.ended_early_at,t.archived_at,t.completed_at,t.created_at
   FROM public.trips t WHERE t.account_id=p.account_id
   ORDER BY t.created_at DESC,t.id LIMIT 50) q
 LEFT JOIN LATERAL (
   SELECT public.phase1_trip_summary(q.target_id,p.login_id,sid,NULL::bytea,false) AS summary,
          public.phase1_policy('target',q.target_id,p.login_id,sid,NULL::bytea)->'publiclyVisible' AS publicly_visible OFFSET 0
 ) card ON (card.summary->>'owner')::boolean
$$;
REVOKE ALL ON FUNCTION public.phase1_list_trips(text) FROM PUBLIC,music_runtime;
GRANT EXECUTE ON FUNCTION public.phase1_list_trips(text) TO music_runtime;
