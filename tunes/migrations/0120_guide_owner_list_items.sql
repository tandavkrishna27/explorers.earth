SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

-- Standalone Guides can keep owner-only day list items alongside independently
-- scoped versioned references. They have no target binding and are never public.
CREATE OR REPLACE FUNCTION public.phase1_validate_guide_entry_refs() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE section uuid; row_version text; block jsonb; owner_guide boolean;
BEGIN
 IF TG_TABLE_NAME='guide_sections' THEN
   IF TG_OP='UPDATE' AND OLD.block_version='guide-section-blocks/v3'
     AND NEW.block_version<>'guide-section-blocks/v3' THEN
     RAISE EXCEPTION 'Guide block downgrade is prohibited' USING ERRCODE='23514';
   END IF;
   section:=NEW.id;
 ELSIF TG_OP='DELETE' THEN
   section:=OLD.section_id;
   IF EXISTS (
     SELECT FROM public.guide_entry_refs r WHERE r.section_id=section AND r.local_id=OLD.local_id
       AND (r.target_key,r.target_id,r.source_required,r.source_list_id,r.source_recommendation_id)
         IS DISTINCT FROM (OLD.target_key,OLD.target_id,OLD.source_required,OLD.source_list_id,OLD.source_recommendation_id)
   ) THEN RAISE EXCEPTION 'Guide reference identity changed' USING ERRCODE='23514'; END IF;
 ELSE
   section:=NEW.section_id;
 END IF;
 SELECT s.block_version,s.blocks,c.category='guides' AND c.trip_copy IS NULL INTO row_version,block,owner_guide
   FROM public.guide_sections s JOIN public.collections c ON c.id=s.collection_id WHERE s.id=section;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF row_version='guide-section-blocks/v2' THEN
   IF EXISTS(SELECT FROM public.guide_entry_refs WHERE section_id=section) THEN
     RAISE EXCEPTION 'Legacy Guide section cannot store new reference rows' USING ERRCODE='23514';
   END IF;
   RETURN NULL;
 END IF;

 IF jsonb_typeof(block->'items') IS DISTINCT FROM 'array' OR jsonb_array_length(block->'items')>120
   OR EXISTS (SELECT FROM public.phase1_guide_block_entries(block) e
      GROUP BY e->>'localId' HAVING count(*)>1 OR e->>'localId' IS NULL)
 THEN RAISE EXCEPTION 'Invalid or duplicate Guide entry local ID' USING ERRCODE='23514'; END IF;

 IF EXISTS (
   WITH block_refs AS (
     SELECT e->>'localId' local_id,e->>'targetId' target_key,e->>'kind' kind,e
       FROM public.phase1_guide_block_entries(block) e
       WHERE e ? 'targetId' OR e->>'kind' IN ('catalogItem','experience','list')
         OR (e->>'kind'='listItem' AND (NOT owner_guide OR NOT (block->'items' @> jsonb_build_array(e))))
   ), stored AS (
     SELECT * FROM public.guide_entry_refs WHERE section_id=section
   )
   SELECT FROM block_refs b FULL JOIN stored r USING(local_id)
   LEFT JOIN public.content_targets t ON t.id=r.target_id
   LEFT JOIN public.entities x ON x.id=t.entity_id
   WHERE b.local_id IS NULL OR r.local_id IS NULL
     OR b.target_key IS DISTINCT FROM r.target_key::text
     OR b.kind IS NULL OR b.kind NOT IN ('catalogItem','experience','list')
     OR (r.target_id IS NOT NULL AND NOT coalesce(CASE b.kind
        WHEN 'catalogItem' THEN t.kind='entity' AND x.kind<>'experience'
        WHEN 'experience' THEN (t.kind='entity' AND x.kind='experience') OR t.kind IN ('offering','run','session')
        WHEN 'list' THEN t.kind='collection' END,false))
     OR ((r.target_id IS NULL OR (r.source_required AND r.source_list_id IS NULL))
       AND (b.e->'snapshot' IS DISTINCT FROM '{"title":"Unavailable item"}'::jsonb
            OR b.e ?| ARRAY['tip','photos','amount','currency']
            OR EXISTS(SELECT FROM jsonb_array_elements(block#>'{budget,entries}') expense
                      WHERE expense->>'localId'=r.local_id)
            OR EXISTS(SELECT FROM jsonb_array_elements(block#>'{transport,segments}') segment
                      WHERE segment->>'fromLocalId'=r.local_id OR segment->>'toLocalId'=r.local_id)))
 ) THEN RAISE EXCEPTION 'Guide reference registry mismatch' USING ERRCODE='23514'; END IF;
 RETURN NULL;
END $$;
