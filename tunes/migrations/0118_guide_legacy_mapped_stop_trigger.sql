SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

-- A deferred constraint judges the final plan after every step of an atomic move.
-- No callable publication-state check is needed for the already authorized OAuth service.
CREATE FUNCTION public.phase1_enforce_legacy_guide_mapped_stop()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE guide uuid;
BEGIN
 IF TG_TABLE_NAME='guide_sections' THEN
   IF OLD.block_version<>'guide-section-blocks/v2' OR OLD.archived_at IS NOT NULL THEN RETURN NULL; END IF;
   IF TG_OP='UPDATE' AND (OLD.blocks,OLD.archived_at,OLD.collection_id)
      IS NOT DISTINCT FROM (NEW.blocks,NEW.archived_at,NEW.collection_id) THEN RETURN NULL; END IF;
   guide:=OLD.collection_id;
 ELSE
   IF NEW.guide_type IS DISTINCT FROM 'itinerary'
      OR (TG_OP='UPDATE' AND OLD.guide_type IS NOT DISTINCT FROM NEW.guide_type) THEN RETURN NULL; END IF;
   guide:=NEW.collection_id;
 END IF;

 -- Owner writes already hold this lock. Also serialize direct changes and publication.
 PERFORM FROM public.collections c WHERE c.id=guide AND c.category='guides'
   AND c.archived_at IS NULL AND NOT c.is_sample AND c.trip_copy IS NULL FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;

 IF NOT EXISTS(SELECT FROM public.collections c JOIN public.guide_collection_details d ON d.collection_id=c.id
   WHERE c.id=guide AND d.guide_type='itinerary' AND ((c.visibility='public' AND c.publication_state='published') OR EXISTS(
     SELECT FROM public.content_targets t JOIN public.resource_access p ON p.target_id=t.id
     WHERE t.collection_id=c.id AND t.kind='collection' AND p.published_at IS NOT NULL AND p.audience IN ('public','link'))))
 THEN RETURN NULL; END IF;

 IF NOT EXISTS(SELECT FROM public.guide_sections s
   CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(s.blocks->'items')='array' THEN s.blocks->'items' ELSE '[]'::jsonb END) item
   CROSS JOIN LATERAL (SELECT item#>'{place,geometry,location}' point) g
   WHERE s.collection_id=guide AND s.archived_at IS NULL AND item->>'kind'='place'
     AND CASE WHEN jsonb_typeof(g.point->'lat')='number' AND jsonb_typeof(g.point->'lng')='number'
       THEN (g.point->>'lat')::numeric BETWEEN -90 AND 90 AND (g.point->>'lng')::numeric BETWEEN -180 AND 180 ELSE false END)
 THEN RAISE EXCEPTION 'A published itinerary needs at least one mapped stop' USING ERRCODE='P4228'; END IF;
 RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER phase1_legacy_guide_mapped_stop_section
 AFTER DELETE OR UPDATE OF blocks,archived_at,collection_id ON public.guide_sections
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.phase1_enforce_legacy_guide_mapped_stop();
CREATE CONSTRAINT TRIGGER phase1_legacy_guide_mapped_stop_details
 AFTER INSERT OR UPDATE OF guide_type ON public.guide_collection_details
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.phase1_enforce_legacy_guide_mapped_stop();

REVOKE ALL ON FUNCTION public.phase1_enforce_legacy_guide_mapped_stop() FROM PUBLIC,music_runtime;
