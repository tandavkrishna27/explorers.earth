-- Keep the original edge identity even after unlinking it. A new edge never restores an old copy.
ALTER TABLE public.trip_related_lists ADD COLUMN source_link_id uuid,
  ADD COLUMN inherited_order integer CHECK(inherited_order BETWEEN 0 AND 99),
  ADD CHECK((source_link_id IS NULL)=(inherited_order IS NULL));

CREATE FUNCTION public.phase1_capture_trip_source_related_lists()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF NEW.source_guide_id IS NULL THEN RETURN NEW; END IF;
 -- Capture eligibility at this statement's snapshot. Later reads require current access and the exact edge,
 -- so republication can restore a surviving relationship but cannot restore a removed one.
 WITH eligible AS MATERIALIZED (
   SELECT edge.id AS source_link_id,t.id AS list_target_id,edge.host_collection_id=source.id AS outgoing,
     edge.display_order,edge.created_at
   FROM public.collections source
   JOIN public.collection_list_links edge ON edge.account_id=source.account_id
     AND (edge.host_collection_id=source.id OR edge.linked_collection_id=source.id)
   JOIN public.collections destination ON destination.account_id=edge.account_id AND destination.id=
     CASE WHEN edge.host_collection_id=source.id THEN edge.linked_collection_id ELSE edge.host_collection_id END
   JOIN public.content_targets t ON t.collection_id=destination.id AND t.kind='collection'
   WHERE source.id=NEW.source_guide_id AND source.category='guides' AND source.trip_copy IS NULL
     AND source.archived_at IS NULL AND NOT source.is_sample
     AND destination.trip_copy IS NULL AND destination.archived_at IS NULL AND NOT destination.is_sample
     AND destination.category IN ('places','guides','movies','books','games','apps','products','people')
     AND (source.account_id=NEW.account_id OR (
       public.phase1_policy('collection',source.id,NULL,NULL,NULL)->>'publiclyVisible'='true'
       AND public.phase1_policy('target',t.id,NULL,NULL,NULL)->>'publiclyVisible'='true'
     ))
   -- Contention on a selected target aborts the copy; the command runner can retry the same receipt.
   ORDER BY outgoing DESC,edge.display_order,edge.created_at,edge.id LIMIT 100 FOR KEY SHARE OF t NOWAIT
 ) INSERT INTO public.trip_related_lists(trip_id,list_target_id,source_link_id,inherited_order)
 SELECT NEW.id,list_target_id,source_link_id,
   row_number() OVER(ORDER BY outgoing DESC,display_order,created_at,source_link_id)-1 FROM eligible;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.phase1_capture_trip_source_related_lists() FROM PUBLIC,music_runtime;
CREATE TRIGGER phase1_capture_trip_source_related_lists AFTER INSERT ON public.trips
 FOR EACH ROW EXECUTE FUNCTION public.phase1_capture_trip_source_related_lists();

CREATE OR REPLACE FUNCTION public.phase1_trip_related_lists(target uuid,uid text,sid text,public_only boolean)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 WITH scoped AS MATERIALIZED (
   SELECT t.id,t.source_guide_id,NOT public_only AND coalesce((p.scope->>'owner')::boolean,false) AS owner
   FROM public.trips t
   CROSS JOIN LATERAL (SELECT public.phase1_policy('target',target,uid,sid,NULL) scope OFFSET 0) p
   WHERE t.target_id=target AND CASE WHEN public_only THEN (p.scope->>'publiclyVisible')::boolean
     ELSE (p.scope->>'owner')::boolean OR (p.scope->>'editor')::boolean END
 ), links AS MATERIALIZED (
   SELECT link.id,link.created_at,link.inherited_order,c.id AS collection_id,c.category,c.title,c.slug,a.handle,
     coalesce((auth.public_scope->>'publiclyVisible')::boolean,false)
       AND (link.source_link_id IS NULL OR (edge.id IS NOT NULL AND source.publicly_visible)) AS publicly_visible,
     scoped.owner AND coalesce((auth.owner_scope->>'owner')::boolean,false)
       AND (link.source_link_id IS NULL OR (edge.id IS NOT NULL AND (source.owned OR source.publicly_visible))) AS owned_list
   FROM scoped JOIN public.trip_related_lists link ON link.trip_id=scoped.id
   LEFT JOIN public.content_targets ct ON ct.id=link.list_target_id AND ct.kind='collection'
   LEFT JOIN public.collections c ON c.id=ct.collection_id AND c.trip_copy IS NULL AND NOT c.is_sample
     AND c.archived_at IS NULL AND c.category IN ('places','guides','movies','books','games','apps','products','people')
   LEFT JOIN public.creator_accounts a ON a.id=c.account_id
   LEFT JOIN public.collection_list_links edge ON edge.id=link.source_link_id AND (
     (edge.host_collection_id=scoped.source_guide_id AND edge.linked_collection_id=c.id) OR
     (edge.linked_collection_id=scoped.source_guide_id AND edge.host_collection_id=c.id)
   )
   LEFT JOIN LATERAL (SELECT
     public.phase1_policy('collection',scoped.source_guide_id,NULL,NULL,NULL)->>'publiclyVisible'='true' AS publicly_visible,
     CASE WHEN scoped.owner THEN public.phase1_policy('collection',scoped.source_guide_id,uid,sid,NULL)->>'owner'='true' END AS owned
     OFFSET 0) source ON edge.id IS NOT NULL
   LEFT JOIN LATERAL (SELECT public.phase1_policy('target',ct.id,NULL,NULL,NULL) public_scope,
     CASE WHEN scoped.owner THEN public.phase1_policy('target',ct.id,uid,sid,NULL) END owner_scope OFFSET 0) auth ON c.id IS NOT NULL
 ) SELECT jsonb_build_object('relatedLists',coalesce((
   SELECT jsonb_agg(jsonb_build_object('title',title,'handle',handle,'category',category,'slug',slug)
     ORDER BY inherited_order NULLS LAST,created_at,id)
   FROM links WHERE publicly_visible AND handle IS NOT NULL
 ),'[]'::jsonb)) || CASE WHEN scoped.owner THEN jsonb_build_object('relatedListBindings',coalesce((
   SELECT jsonb_agg(jsonb_build_object('linkId',id,'collection',CASE WHEN owned_list OR (publicly_visible AND handle IS NOT NULL)
     THEN jsonb_build_object('id',collection_id,'title',title,'category',category,
       'publicPath',CASE WHEN publicly_visible AND handle IS NOT NULL THEN jsonb_build_object('handle',handle,'slug',slug) END,
       'ownerPath',owned_list) END) ORDER BY inherited_order NULLS LAST,created_at,id) FROM links
 ),'[]'::jsonb)) ELSE '{}'::jsonb END FROM scoped
$$;
