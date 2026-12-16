CREATE FUNCTION public.phase1_read_trip(sid text,trip_id uuid,after_order integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('tripId',t.id,'targetId',t.target_id,'itineraryId',c.id,'tripRevision',t.revision,
   'collectionRevision',c.revision,'title',t.title,'startDate',t.start_date,'endDate',t.end_date,
   'timeZone',t.departure_zone,'departureTime',substring(t.departure_time::text,1,5),
   'departureOffset',t.departure_offset,'startsAt',t.starts_at,'sourceGuideId',t.source_guide_id,'sourceRevision',t.source_revision,
   'details',(SELECT to_jsonb(d)-ARRAY['account_id','collection_id','category','tips_notes','start_date'] FROM public.guide_collection_details d WHERE d.collection_id=c.id),
   'estimatedBudgetText',(SELECT d.estimated_budget::text FROM public.guide_collection_details d WHERE d.collection_id=c.id),
   'sectionCount',(SELECT count(*) FROM public.guide_sections s WHERE s.collection_id=c.id AND s.archived_at IS NULL),
   'sections',coalesce(page.sections,'[]'),'nextOrder',page.next_order)
 FROM public.phase1_trip_principal(sid) p JOIN public.trips t ON t.account_id=p.account_id
 JOIN public.collections c ON c.id=t.itinerary_id AND c.trip_copy=t.id
 CROSS JOIN LATERAL (
   SELECT jsonb_agg(data ORDER BY display_order) FILTER(WHERE rownum<=15) sections,
     CASE WHEN count(*)>15 THEN max(display_order) FILTER(WHERE rownum<=15) END next_order
   FROM (SELECT s.display_order,row_number() OVER(ORDER BY s.display_order,s.id) rownum,
      jsonb_build_object('id',s.id,'displayOrder',s.display_order,'title',s.title,'description',s.description,'blocks',s.blocks) data
      FROM public.guide_sections s WHERE s.collection_id=c.id AND s.archived_at IS NULL
      AND (after_order IS NULL OR s.display_order>after_order)
      ORDER BY s.display_order,s.id LIMIT 16) bounded
 ) page WHERE t.id=trip_id
$$;
REVOKE ALL ON FUNCTION public.phase1_read_trip(text,uuid,integer) FROM PUBLIC,music_runtime;
GRANT EXECUTE ON FUNCTION public.phase1_read_trip(text,uuid,integer) TO music_runtime;
