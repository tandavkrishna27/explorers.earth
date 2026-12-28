CREATE TABLE public.trip_top_picks (
  account_id uuid NOT NULL REFERENCES public.creator_accounts(id) ON DELETE CASCADE,
  trip_id uuid PRIMARY KEY REFERENCES public.trips(id) ON DELETE CASCADE,
  display_order integer NOT NULL CHECK (display_order BETWEEN 1 AND 5),
  UNIQUE (account_id,display_order)
);
REVOKE ALL ON public.trip_top_picks FROM PUBLIC,music_runtime;

CREATE FUNCTION public.phase1_own_trip_top_picks(sid text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object(
   'tripId',t.id,'title',t.title,'startDate',t.start_date,'endDate',t.end_date,
   'coverMediaId',entry.summary->'coverMediaId','destinationLabels',entry.summary->'destinationLabels',
   'pinnable',t.archived_at IS NULL AND t.cancelled_at IS NULL AND t.ended_early_at IS NULL
     AND t.completed_at IS NULL AND entry.summary IS NOT NULL
 ) ORDER BY p.display_order),'[]')
 FROM public.phase1_trip_principal(sid) principal
 JOIN public.trip_top_picks p ON p.account_id=principal.account_id
 JOIN public.trips t ON t.id=p.trip_id AND t.account_id=principal.account_id
 CROSS JOIN LATERAL (SELECT public.phase1_trip_summary(t.target_id,NULL,NULL,NULL,true) AS summary OFFSET 0) entry
$$;

CREATE FUNCTION public.phase1_set_trip_top_picks(sid text,previous uuid[],desired uuid[]) RETURNS uuid[]
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE owner uuid; current_order uuid[];
BEGIN
 SELECT a.id INTO owner FROM public.phase1_trip_principal(sid) principal
 JOIN public.creator_accounts a ON a.id=principal.account_id FOR UPDATE OF a;
 IF NOT FOUND THEN RAISE EXCEPTION 'Trip picks are unavailable' USING ERRCODE='42501'; END IF;

 IF previous IS NULL OR desired IS NULL OR cardinality(previous)>5 OR cardinality(desired)>5
   OR cardinality(desired)<>(SELECT count(DISTINCT id) FROM unnest(desired) AS pick(id)) THEN
   RAISE EXCEPTION 'Invalid Trip picks' USING ERRCODE='23514';
 END IF;

 SELECT coalesce(array_agg(p.trip_id ORDER BY p.display_order),'{}') INTO current_order
 FROM public.trip_top_picks p WHERE p.account_id=owner;
 IF current_order=desired THEN RETURN current_order; END IF;
 IF current_order<>previous THEN RAISE EXCEPTION 'Trip picks changed' USING ERRCODE='40001'; END IF;

 IF EXISTS (
   SELECT FROM unnest(desired) AS pick(id)
   WHERE NOT (pick.id=ANY(current_order)) AND NOT EXISTS (
     SELECT FROM public.phase1_eligible_trip_ids(owner) eligible
     JOIN public.trips t ON t.id=eligible.id AND t.ended_early_at IS NULL AND t.completed_at IS NULL
     WHERE eligible.id=pick.id
   )
 ) THEN RAISE EXCEPTION 'Invalid Trip picks' USING ERRCODE='23514'; END IF;

 DELETE FROM public.trip_top_picks p WHERE p.account_id=owner;
 INSERT INTO public.trip_top_picks(account_id,trip_id,display_order)
 SELECT owner,pick.id,pick.ordinality FROM unnest(desired) WITH ORDINALITY AS pick(id,ordinality);
 RETURN desired;
END $$;

CREATE FUNCTION public.phase1_public_trip_top_picks(handle text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object(
   'targetId',entry.summary->'targetId','title',entry.summary->'title',
   'startDate',entry.summary->'startDate','endDate',entry.summary->'endDate',
   'coverMediaId',entry.summary->'coverMediaId','destinationLabels',coalesce(entry.summary->'destinationLabels','[]')
 ) ORDER BY p.display_order),'[]')
 FROM public.creator_accounts a
 JOIN public.trip_top_picks p ON p.account_id=a.id
 JOIN public.trips t ON t.id=p.trip_id AND t.ended_early_at IS NULL AND t.completed_at IS NULL
 JOIN LATERAL public.phase1_discoverable_trip_ids(a.id) discoverable ON discoverable.id=t.id
 CROSS JOIN LATERAL (SELECT public.phase1_trip_summary(discoverable.target_id,NULL,NULL,NULL,true) AS summary OFFSET 0) entry
 WHERE a.handle_key=lower($1) AND entry.summary IS NOT NULL
$$;

REVOKE ALL ON FUNCTION public.phase1_own_trip_top_picks(text),
 public.phase1_set_trip_top_picks(text,uuid[],uuid[]),public.phase1_public_trip_top_picks(text) FROM PUBLIC,music_runtime;
GRANT EXECUTE ON FUNCTION public.phase1_own_trip_top_picks(text),
 public.phase1_set_trip_top_picks(text,uuid[],uuid[]),public.phase1_public_trip_top_picks(text) TO music_runtime;
