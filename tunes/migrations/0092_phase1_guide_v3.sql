SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

ALTER TABLE public.guide_sections DROP CONSTRAINT guide_sections_block_version_check;
ALTER TABLE public.guide_sections ADD CONSTRAINT guide_sections_block_version_check
 CHECK (block_version='guide-section-blocks/v2'
        OR (block_version='guide-section-blocks/v3' AND blocks->>'version' IS NOT DISTINCT FROM block_version));

-- Keep the stable key when a target goes away. The nullable foreign key
-- grants no access and the detached row cannot acquire another source.
CREATE TABLE public.guide_entry_refs (
 section_id uuid NOT NULL REFERENCES public.guide_sections(id) ON DELETE CASCADE,
 local_id text NOT NULL CHECK (length(local_id) BETWEEN 1 AND 100 AND local_id=btrim(local_id)),
 target_key uuid NOT NULL,
 target_id uuid REFERENCES public.content_targets(id) ON DELETE SET NULL,
 source_list_id uuid,
 source_recommendation_id uuid,
 source_required boolean NOT NULL DEFAULT false,
 PRIMARY KEY(section_id,local_id),
 CHECK(target_id IS NULL OR target_key=target_id),
 CHECK(source_list_id IS NULL OR (source_required AND target_id IS NOT NULL)),
 FOREIGN KEY(source_list_id,source_recommendation_id)
   REFERENCES public.collection_items(collection_id,recommendation_id) MATCH FULL ON DELETE SET NULL,
 FOREIGN KEY(source_recommendation_id,target_id)
   REFERENCES public.recommendation_subjects(recommendation_id,target_id)
   ON DELETE SET NULL(source_recommendation_id)
);
CREATE INDEX guide_entry_refs_target ON public.guide_entry_refs(target_id) WHERE target_id IS NOT NULL;
CREATE INDEX guide_entry_refs_source ON public.guide_entry_refs(source_list_id,source_recommendation_id)
 WHERE source_list_id IS NOT NULL;
CREATE INDEX guide_entry_refs_subject ON public.guide_entry_refs(source_recommendation_id,target_id)
 WHERE source_recommendation_id IS NOT NULL;

REVOKE ALL ON public.guide_entry_refs FROM PUBLIC,music_runtime;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.guide_entry_refs TO music_runtime;

-- Enumerate authored entries only. Never treat nested photo IDs, transport
-- endpoints or budget local IDs as separate linked entries.
CREATE FUNCTION public.phase1_guide_block_entries(input jsonb)
RETURNS SETOF jsonb LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT value FROM (VALUES (input->'items'),(input#>'{stay,accommodations}'),
    (input#>'{activities,activities}'),(input#>'{packingList,items}'),(input#>'{preTasks,items}')) AS a(entries)
 CROSS JOIN LATERAL jsonb_array_elements(a.entries)
$$;

CREATE FUNCTION public.phase1_guard_guide_entry_ref() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 -- Serialize registry changes with the same section's JSON writes.
 IF TG_OP='DELETE' THEN
   PERFORM FROM public.guide_sections WHERE id=OLD.section_id FOR UPDATE;
   RETURN OLD;
 END IF;
 PERFORM FROM public.guide_sections WHERE id=NEW.section_id FOR UPDATE;

 IF TG_OP='INSERT' THEN
   NEW.target_key:=coalesce(NEW.target_key,NEW.target_id);
   IF NEW.target_id IS NULL OR (NEW.source_required AND NEW.source_list_id IS NULL) THEN
     RAISE EXCEPTION 'New Guide reference requires a live selection' USING ERRCODE='23514';
   END IF;
 ELSE
   IF (NEW.section_id,NEW.local_id,NEW.target_key,NEW.source_required)
         IS DISTINCT FROM (OLD.section_id,OLD.local_id,OLD.target_key,OLD.source_required)
     OR (NEW.target_id IS NOT NULL AND NEW.target_id IS DISTINCT FROM OLD.target_id)
     OR (NEW.source_list_id IS NOT NULL AND NEW.source_list_id IS DISTINCT FROM OLD.source_list_id)
     OR (NEW.source_recommendation_id IS NOT NULL AND NEW.source_recommendation_id IS DISTINCT FROM OLD.source_recommendation_id)
   THEN
     RAISE EXCEPTION 'Replacing a Guide reference requires a new local ID' USING ERRCODE='23514';
   END IF;
   IF NEW.target_id IS NULL OR NEW.source_list_id IS NULL OR NEW.source_recommendation_id IS NULL THEN
     NEW.source_list_id:=NULL;
     NEW.source_recommendation_id:=NULL;
   END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER phase1_guard_guide_entry_ref BEFORE INSERT OR UPDATE OR DELETE ON public.guide_entry_refs
 FOR EACH ROW EXECUTE FUNCTION public.phase1_guard_guide_entry_ref();

CREATE FUNCTION public.phase1_validate_guide_entry_refs() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE section uuid; row_version text; block jsonb;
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
 SELECT s.block_version,s.blocks INTO row_version,block FROM public.guide_sections s WHERE s.id=section;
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
       WHERE e ? 'targetId' OR e->>'kind' IN ('catalogItem','experience','list','listItem')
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
CREATE CONSTRAINT TRIGGER phase1_guide_section_entry_registry
 AFTER INSERT OR UPDATE OF blocks,block_version ON public.guide_sections
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.phase1_validate_guide_entry_refs();
CREATE CONSTRAINT TRIGGER phase1_guide_entry_registry
 AFTER INSERT OR UPDATE OR DELETE ON public.guide_entry_refs
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.phase1_validate_guide_entry_refs();

CREATE FUNCTION public.phase1_redact_guide_entry_ref() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE section_blocks jsonb; entry_path text[]; entries jsonb;
BEGIN
 IF NOT ((OLD.target_id IS NOT NULL AND NEW.target_id IS NULL)
   OR (OLD.source_list_id IS NOT NULL AND NEW.source_list_id IS NULL)) THEN RETURN NULL; END IF;
 SELECT blocks INTO section_blocks FROM public.guide_sections WHERE id=NEW.section_id;
 IF NOT FOUND THEN RETURN NULL; END IF;

 FOR entry_path IN SELECT path FROM (VALUES (ARRAY['items']),(ARRAY['stay','accommodations']),
    (ARRAY['activities','activities']),(ARRAY['packingList','items']),(ARRAY['preTasks','items'])) AS paths(path)
 LOOP
   IF section_blocks#>entry_path IS NULL THEN CONTINUE; END IF;
   SELECT jsonb_agg(CASE WHEN entry->>'localId'=NEW.local_id THEN
       jsonb_build_object('kind',entry->'kind','localId',entry->'localId',
         'targetId',entry->'targetId','timeLabel',entry->'timeLabel','snapshot',jsonb_build_object('title','Unavailable item'))
       ELSE entry END ORDER BY ord)
     INTO entries FROM jsonb_array_elements(section_blocks#>entry_path) WITH ORDINALITY AS e(entry,ord);
   section_blocks:=jsonb_set(section_blocks,entry_path,coalesce(entries,'[]'::jsonb),false);
 END LOOP;

 SELECT coalesce(jsonb_agg(entry ORDER BY ord),'[]'::jsonb) INTO entries
 FROM jsonb_array_elements(section_blocks#>'{budget,entries}') WITH ORDINALITY AS e(entry,ord)
 WHERE entry->>'localId' IS DISTINCT FROM NEW.local_id;
 section_blocks:=jsonb_set(section_blocks,'{budget,entries}',entries,false);
 SELECT coalesce(jsonb_agg(entry ORDER BY ord),'[]'::jsonb) INTO entries
 FROM jsonb_array_elements(section_blocks#>'{transport,segments}') WITH ORDINALITY AS e(entry,ord)
 WHERE entry->>'fromLocalId' IS DISTINCT FROM NEW.local_id AND entry->>'toLocalId' IS DISTINCT FROM NEW.local_id;
 section_blocks:=jsonb_set(section_blocks,'{transport,segments}',entries,false);

 UPDATE public.guide_sections SET blocks=section_blocks,updated_at=clock_timestamp() WHERE id=NEW.section_id;
 DELETE FROM public.guide_section_photos p WHERE p.section_id=NEW.section_id AND NOT EXISTS (
   SELECT FROM jsonb_path_query(section_blocks,'$.**.photos[*].mediaId') AS retained(value)
     WHERE retained.value=to_jsonb(p.media_id)
 );
 RETURN NULL;
END $$;
CREATE TRIGGER phase1_redact_guide_entry_ref AFTER UPDATE ON public.guide_entry_refs
 FOR EACH ROW EXECUTE FUNCTION public.phase1_redact_guide_entry_ref();

REVOKE ALL ON FUNCTION public.phase1_guide_block_entries(jsonb),
 public.phase1_guard_guide_entry_ref(),public.phase1_validate_guide_entry_refs(),
 public.phase1_redact_guide_entry_ref() FROM PUBLIC,music_runtime;

-- A direct book/product/etc. selection must have a current public recommendation path.
CREATE FUNCTION public.phase1_guide_catalog_title(t uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT e.title
 FROM public.content_targets ct JOIN public.entities e ON e.id=ct.entity_id
 WHERE ct.id=t AND ct.kind='entity' AND e.kind<>'experience' AND public.phase1_public('entity',e.id)
 AND EXISTS(
   SELECT FROM public.recommendations r
   JOIN public.collection_items items ON items.recommendation_id=r.id
   JOIN public.collections c ON c.id=items.collection_id AND c.account_id=r.account_id
   WHERE r.entity_id=e.id AND r.archived_at IS NULL AND r.publication_state='published' AND NOT r.is_sample
     AND c.archived_at IS NULL AND c.publication_state='published' AND c.visibility='public' AND NOT c.is_sample
     AND (public.phase1_policy('recommendation',r.id,NULL,NULL,NULL)->>'publiclyVisible')::boolean
     AND (public.phase1_policy('collection',c.id,NULL,NULL,NULL)->>'publiclyVisible')::boolean
 )
$$;
REVOKE ALL ON FUNCTION public.phase1_guide_catalog_title(uuid) FROM PUBLIC,music_runtime;
GRANT EXECUTE ON FUNCTION public.phase1_guide_catalog_title(uuid) TO music_runtime;
