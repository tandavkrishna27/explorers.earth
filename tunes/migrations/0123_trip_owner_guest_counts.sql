-- Count active guest states for the Trip organizer without exposing roster records.
CREATE FUNCTION public.phase1_trip_owner_guest_counts(target uuid, uid text, sid text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object(
   'confirmed', count(*) FILTER (WHERE guest.state='confirmed'),
   'pending', count(*) FILTER (WHERE guest.state='requested'))
 FROM public.trips trip
 LEFT JOIN public.participations guest ON guest.target_id=trip.target_id
   AND guest.state IN ('confirmed','requested')
 WHERE trip.target_id=target AND coalesce(
   (public.phase1_policy('target',target,uid,sid,NULL::bytea)->>'owner')::boolean,false)
 GROUP BY trip.target_id
$$;
REVOKE ALL ON FUNCTION public.phase1_trip_owner_guest_counts(uuid,text,text) FROM PUBLIC,music_runtime;
GRANT EXECUTE ON FUNCTION public.phase1_trip_owner_guest_counts(uuid,text,text) TO music_runtime;
