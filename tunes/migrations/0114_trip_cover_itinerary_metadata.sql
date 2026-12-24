-- Use the Trip's own copied itinerary snapshot. Only explicit destination names can leave it.
CREATE FUNCTION public.phase1_trip_destination_labels(multi_city boolean,snapshot jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT coalesce(jsonb_agg(btrim(label#>>'{}') ORDER BY position),'[]'::jsonb)
 FROM (
   SELECT snapshot->'name' AS label,0::bigint AS position WHERE NOT multi_city
   UNION ALL
   SELECT snapshot#>'{starting,Place_Name}',0 WHERE multi_city
   UNION ALL
   SELECT stop.value->'Place_Name',stop.ordinality
   FROM jsonb_array_elements(CASE WHEN multi_city AND jsonb_typeof(snapshot->'intermediateCities')='array'
     THEN snapshot->'intermediateCities' ELSE '[]'::jsonb END) WITH ORDINALITY stop
   WHERE stop.ordinality<=50
   UNION ALL
   SELECT snapshot#>'{ending,Place_Name}',51 WHERE multi_city
 ) labels
 WHERE jsonb_typeof(label)='string' AND char_length(btrim(label#>>'{}')) BETWEEN 1 AND 500
$$;
REVOKE ALL ON FUNCTION public.phase1_trip_destination_labels(boolean,jsonb) FROM PUBLIC,music_runtime;

CREATE OR REPLACE FUNCTION public.phase1_trip_summary(target uuid,uid text,sid text,proof bytea,public_only boolean)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('title',tr.title,'category','trips','handle',acct.handle,'startDate',tr.start_date,'endDate',tr.end_date,
   'timeZone',tr.departure_zone,'startsAt',tr.starts_at,'departureOffset',tr.departure_offset,'targetId',tr.target_id,'revision',tr.revision,
   'coverMediaId',coalesce(cover_override.media_id,inherited.media_id),
   'restoresSourceCoverOnRemove',coalesce((p.scope->>'owner')::boolean,false)
     AND cover_override.media_id IS NOT NULL AND inherited.media_id IS NOT NULL,
   'destinationLabels',public.phase1_trip_destination_labels(d.multi_city,d.place_snapshot),
   'durationDays',CASE WHEN tr.start_date IS NOT NULL AND tr.end_date IS NOT NULL
     THEN tr.end_date-tr.start_date+1 ELSE nullif(itinerary.day_count,0) END,
   'groupOrigin',tr.group_origin,
   'overview',tr.overview,
   'meeting',jsonb_build_object('generalArea',tr.meeting->'generalArea','detailAudience',tr.meeting->'detailAudience',
     'placeName',CASE WHEN (p.scope->>'owner')::boolean OR (p.scope->>'editor')::boolean OR
       (tr.meeting->>'detailAudience'='viewers' AND ((public_only AND (p.scope->>'publiclyVisible')::boolean) OR (p.scope->>'viewer')::boolean)) OR
       (tr.meeting->>'detailAudience'='confirmed' AND (p.scope->>'published')::boolean AND EXISTS(SELECT FROM public.participations q WHERE q.target_id=target AND q.user_id=uid AND q.state='confirmed'))
       THEN tr.meeting->'placeName' ELSE 'null'::jsonb END,
     'latitude',CASE WHEN (p.scope->>'owner')::boolean OR (p.scope->>'editor')::boolean OR
       (tr.meeting->>'detailAudience'='viewers' AND ((public_only AND (p.scope->>'publiclyVisible')::boolean) OR (p.scope->>'viewer')::boolean)) OR
       (tr.meeting->>'detailAudience'='confirmed' AND (p.scope->>'published')::boolean AND EXISTS(SELECT FROM public.participations q WHERE q.target_id=target AND q.user_id=uid AND q.state='confirmed'))
       THEN tr.meeting->'latitude' ELSE 'null'::jsonb END,
     'longitude',CASE WHEN (p.scope->>'owner')::boolean OR (p.scope->>'editor')::boolean OR
       (tr.meeting->>'detailAudience'='viewers' AND ((public_only AND (p.scope->>'publiclyVisible')::boolean) OR (p.scope->>'viewer')::boolean)) OR
       (tr.meeting->>'detailAudience'='confirmed' AND (p.scope->>'published')::boolean AND EXISTS(SELECT FROM public.participations q WHERE q.target_id=target AND q.user_id=uid AND q.state='confirmed'))
       THEN tr.meeting->'longitude' ELSE 'null'::jsonb END,
     'instructions',CASE WHEN (p.scope->>'owner')::boolean OR (p.scope->>'editor')::boolean OR
       (tr.meeting->>'detailAudience'='viewers' AND ((public_only AND (p.scope->>'publiclyVisible')::boolean) OR (p.scope->>'viewer')::boolean)) OR
       (tr.meeting->>'detailAudience'='confirmed' AND (p.scope->>'published')::boolean AND EXISTS(SELECT FROM public.participations q WHERE q.target_id=target AND q.user_id=uid AND q.state='confirmed'))
       THEN tr.meeting->'instructions' ELSE 'null'::jsonb END),
   'cancelled',tr.cancelled_at IS NOT NULL,'endedEarly',tr.ended_early_at IS NOT NULL,'endedEarlyAt',tr.ended_early_at,
   'audience',p.scope->>'audience','published',(p.scope->>'published')::boolean,'accessRevision',(p.scope->>'revision')::bigint,
   'owner',coalesce((p.scope->>'owner')::boolean,false),'mode',coalesce(pool.mode,'view'),'capacity',pool.capacity,
   'openForParticipation',coalesce(pool.status='active' AND NOT pool.admissions_paused AND tr.ended_early_at IS NULL AND pool.cutoff_at>statement_timestamp()
      AND pool.mode<>'view' AND (pool.capacity IS NULL OR pool.capacity>(SELECT count(*) FROM public.participations q WHERE q.target_id=tr.target_id AND q.state='confirmed')),false),
   'grants',CASE WHEN uid IS NULL OR public_only THEN '[]'::jsonb ELSE public.phase1_share('mine',uid,sid,target,'{}'::jsonb) END,
   'items',itinerary.items)
 FROM public.trips tr JOIN public.creator_accounts acct ON acct.id=tr.account_id LEFT JOIN public.participation_targets pool ON pool.trip_id=tr.id
 LEFT JOIN public.guide_collection_details d ON d.collection_id=tr.itinerary_id AND d.account_id=tr.account_id
 CROSS JOIN LATERAL (
   SELECT count(*) AS day_count,coalesce(jsonb_agg(jsonb_build_object('id',gs.id,
     'title',coalesce(nullif(gs.title,''),'Day '||(gs.display_order+1))) ORDER BY gs.display_order),'[]'::jsonb) AS items
   FROM public.guide_sections gs WHERE gs.collection_id=tr.itinerary_id AND gs.archived_at IS NULL
 ) itinerary
 CROSS JOIN LATERAL (SELECT public.phase1_policy('target',target,uid,sid,proof) scope OFFSET 0) p
 LEFT JOIN LATERAL (
   SELECT cm.media_id FROM public.collection_media cm
   JOIN public.media_assets m ON m.id=cm.media_id AND m.account_id=cm.account_id
   WHERE cm.collection_id=tr.itinerary_id AND cm.account_id=tr.account_id AND cm.slot='cover'
     AND m.status='ready' AND m.purpose='collection'
 ) cover_override ON (p.scope->>'owner')::boolean OR (p.scope->>'publiclyVisible')::boolean
 LEFT JOIN LATERAL (
   SELECT tr.inherited_cover_media_id AS media_id
   WHERE tr.inherited_cover_media_id IS NOT NULL
     AND tr.inherited_cover_media_id=public.phase1_source_guide_cover(tr.source_guide_id,
       CASE WHEN (p.scope->>'owner')::boolean THEN tr.account_id END)
 ) inherited ON (p.scope->>'owner')::boolean OR (p.scope->>'publiclyVisible')::boolean
 WHERE tr.target_id=target AND CASE WHEN public_only THEN (p.scope->>'publiclyVisible')::boolean WHEN proof IS NOT NULL THEN (p.scope->>'linked')::boolean
  ELSE (p.scope->>'owner')::boolean OR (p.scope->>'editor')::boolean OR ((p.scope->>'viewer')::boolean AND (p.scope->>'published')::boolean)
    OR ((p.scope->>'published')::boolean AND EXISTS(SELECT FROM public.participations q WHERE q.target_id=target AND q.user_id=uid AND q.state='confirmed')) END
$$;
REVOKE ALL ON FUNCTION public.phase1_trip_summary(uuid,text,text,bytea,boolean) FROM PUBLIC,music_runtime;
GRANT EXECUTE ON FUNCTION public.phase1_trip_summary(uuid,text,text,bytea,boolean) TO music_runtime;
