ALTER TABLE public.collections
 ADD COLUMN guide_is_copy boolean NOT NULL DEFAULT false,
 ADD COLUMN guide_copy_source_id uuid REFERENCES public.collections(id) ON DELETE SET NULL,
 ADD CONSTRAINT guide_copy_source_check CHECK (
   (NOT guide_is_copy AND guide_copy_source_id IS NULL) OR
   (guide_is_copy AND category='guides' AND trip_copy IS NULL AND guide_copy_source_id IS DISTINCT FROM id)
 );

CREATE INDEX guide_copies_by_source ON public.collections(guide_copy_source_id)
 WHERE guide_copy_source_id IS NOT NULL;

CREATE FUNCTION public.phase1_guard_guide_copy_credit() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF TG_OP='UPDATE' THEN
   IF NEW.guide_is_copy IS DISTINCT FROM OLD.guide_is_copy THEN
     RAISE EXCEPTION 'Guide copy identity is immutable' USING ERRCODE='23514';
   END IF;
   IF NEW.guide_copy_source_id IS NULL OR NEW.guide_copy_source_id IS NOT DISTINCT FROM OLD.guide_copy_source_id
   THEN RETURN NEW; END IF;
   RAISE EXCEPTION 'Guide copy source is immutable' USING ERRCODE='23514';
 END IF;
 IF NEW.guide_is_copy AND NOT EXISTS (
   SELECT FROM public.collections c WHERE c.id=NEW.guide_copy_source_id AND c.category='guides'
     AND c.trip_copy IS NULL AND c.archived_at IS NULL AND NOT c.is_sample
 ) THEN RAISE EXCEPTION 'Guide copy source is unavailable' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER phase1_guard_guide_copy_credit BEFORE INSERT OR UPDATE OF guide_copy_source_id,guide_is_copy ON public.collections
 FOR EACH ROW EXECUTE FUNCTION public.phase1_guard_guide_copy_credit();
REVOKE ALL ON FUNCTION public.phase1_guard_guide_copy_credit() FROM PUBLIC,music_runtime;
