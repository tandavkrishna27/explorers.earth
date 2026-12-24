-- Trip itinerary links are distinct from day items and from regular collection links.
CREATE TABLE public.trip_related_lists (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 trip_id uuid NOT NULL REFERENCES public.trips(id) ON DELETE CASCADE,
 list_target_id uuid REFERENCES public.content_targets(id) ON DELETE SET NULL,
 created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 UNIQUE(trip_id,list_target_id)
);
CREATE INDEX trip_related_lists_target_idx ON public.trip_related_lists(list_target_id);
REVOKE ALL ON public.trip_related_lists FROM PUBLIC,music_runtime;

CREATE FUNCTION public.phase1_change_trip_related_list(sid text,uid text,action_id uuid,trip_id uuid,
 expected_trip bigint,expected_plan bigint,change text,list_or_link uuid)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE tr public.trips%ROWTYPE; plan_revision bigint; list_target uuid;
BEGIN
 IF NOT EXISTS(SELECT FROM public.command_receipts r WHERE r.action_id=phase1_change_trip_related_list.action_id AND r.user_id=uid
   AND r.scope_id=phase1_change_trip_related_list.trip_id AND r.operation='trip.related-list.edit' AND r.status='pending'
   AND r.xmin=pg_current_xact_id()::xid AND r.expires_at>clock_timestamp()) THEN RETURN NULL; END IF;
 SELECT * INTO tr FROM public.trips t WHERE t.id=trip_id FOR UPDATE;
 IF NOT FOUND OR (public.phase1_policy('target',tr.target_id,uid,sid,NULL)->>'owner')::boolean IS NOT TRUE
 THEN RETURN NULL; END IF;
 SELECT revision INTO plan_revision FROM public.collections
   WHERE id=tr.itinerary_id AND account_id=tr.account_id AND trip_copy=tr.id FOR UPDATE;
 IF tr.cancelled_at IS NOT NULL OR tr.ended_early_at IS NOT NULL
    OR tr.revision IS DISTINCT FROM expected_trip OR plan_revision IS DISTINCT FROM expected_plan
 THEN RAISE EXCEPTION 'Trip related lists conflict' USING ERRCODE='P4090'; END IF;

 IF change='add' THEN
   PERFORM FROM public.collections c WHERE c.id=list_or_link AND c.account_id=tr.account_id
     AND c.trip_copy IS NULL AND c.archived_at IS NULL AND NOT c.is_sample
     AND c.category IN ('places','guides','movies','books','games','apps','products','people') FOR SHARE;
   IF NOT FOUND THEN RETURN NULL; END IF;
   SELECT (scope->>'targetId')::uuid INTO list_target
   FROM (SELECT public.phase1_policy('collection',list_or_link,uid,sid,NULL) scope OFFSET 0) authorized
   WHERE scope->>'kind'='collection' AND scope->>'owner'='true';
   IF list_target IS NULL THEN RETURN NULL; END IF;
   IF EXISTS(SELECT FROM public.trip_related_lists link WHERE link.trip_id=tr.id AND link.list_target_id=list_target)
   THEN RETURN tr.revision; END IF;
   IF (SELECT count(*) FROM public.trip_related_lists link WHERE link.trip_id=tr.id)>=100
   THEN RAISE EXCEPTION 'Trip related list limit reached' USING ERRCODE='23514'; END IF;
   INSERT INTO public.trip_related_lists(trip_id,list_target_id) VALUES(tr.id,list_target);
 ELSIF change='remove' THEN
   DELETE FROM public.trip_related_lists link WHERE link.trip_id=tr.id AND link.id=list_or_link;
   IF NOT FOUND THEN RETURN NULL; END IF;
 ELSE
   RAISE EXCEPTION 'Invalid Trip related list change' USING ERRCODE='23514';
 END IF;

 UPDATE public.collections SET revision=revision+1,updated_at=clock_timestamp() WHERE id=tr.itinerary_id;
 UPDATE public.trips SET title=tr.title WHERE id=tr.id RETURNING revision INTO tr.revision;
 RETURN tr.revision;
END $$;

CREATE FUNCTION public.phase1_trip_related_lists(target uuid,uid text,sid text,public_only boolean)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 WITH scoped AS MATERIALIZED (
   SELECT t.id,NOT public_only AND coalesce((p.scope->>'owner')::boolean,false) AS owner
   FROM public.trips t
   CROSS JOIN LATERAL (SELECT public.phase1_policy('target',target,uid,sid,NULL) scope OFFSET 0) p
   WHERE t.target_id=target AND CASE WHEN public_only THEN (p.scope->>'publiclyVisible')::boolean
     ELSE (p.scope->>'owner')::boolean OR (p.scope->>'editor')::boolean END
 ), links AS MATERIALIZED (
   SELECT link.id,link.created_at,c.id AS collection_id,c.category,c.title,c.slug,a.handle,
     coalesce((auth.public_scope->>'publiclyVisible')::boolean,false) AS publicly_visible,
     scoped.owner AND coalesce((auth.owner_scope->>'owner')::boolean,false) AS owned_list
   FROM scoped JOIN public.trip_related_lists link ON link.trip_id=scoped.id
   LEFT JOIN public.content_targets ct ON ct.id=link.list_target_id AND ct.kind='collection'
   LEFT JOIN public.collections c ON c.id=ct.collection_id AND c.trip_copy IS NULL AND NOT c.is_sample
     AND c.archived_at IS NULL AND c.category IN ('places','guides','movies','books','games','apps','products','people')
   LEFT JOIN public.creator_accounts a ON a.id=c.account_id
   LEFT JOIN LATERAL (SELECT public.phase1_policy('target',ct.id,NULL,NULL,NULL) public_scope,
     CASE WHEN scoped.owner THEN public.phase1_policy('target',ct.id,uid,sid,NULL) END owner_scope OFFSET 0) auth ON c.id IS NOT NULL
 ) SELECT jsonb_build_object('relatedLists',coalesce((
   SELECT jsonb_agg(jsonb_build_object('title',title,'handle',handle,'category',category,'slug',slug) ORDER BY created_at,id)
   FROM links WHERE publicly_visible AND handle IS NOT NULL
 ),'[]'::jsonb)) || CASE WHEN scoped.owner THEN jsonb_build_object('relatedListBindings',coalesce((
   SELECT jsonb_agg(jsonb_build_object('linkId',id,'collection',CASE WHEN owned_list OR (publicly_visible AND handle IS NOT NULL)
     THEN jsonb_build_object('id',collection_id,'title',title,'category',category,
       'publicPath',CASE WHEN publicly_visible AND handle IS NOT NULL THEN jsonb_build_object('handle',handle,'slug',slug) END,
       'ownerPath',owned_list) END) ORDER BY created_at,id) FROM links
 ),'[]'::jsonb)) ELSE '{}'::jsonb END FROM scoped
$$;
REVOKE ALL ON FUNCTION public.phase1_change_trip_related_list(text,text,uuid,uuid,bigint,bigint,text,uuid),
 public.phase1_trip_related_lists(uuid,text,text,boolean) FROM PUBLIC,music_runtime;
GRANT EXECUTE ON FUNCTION public.phase1_change_trip_related_list(text,text,uuid,uuid,bigint,bigint,text,uuid),
 public.phase1_trip_related_lists(uuid,text,text,boolean) TO music_runtime;
