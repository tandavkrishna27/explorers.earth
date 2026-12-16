SET LOCAL lock_timeout='5s';

CREATE TABLE public.saved (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text NOT NULL REFERENCES public.auth_user(id) ON DELETE CASCADE,
  target_id uuid REFERENCES public.content_targets(id) ON DELETE SET NULL,
  direct_target boolean NOT NULL DEFAULT false,
  private_note text,
  saved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(user_id,target_id), UNIQUE(id,target_id)
);
CREATE INDEX saved_owner ON public.saved(user_id,saved_at DESC,id);
CREATE INDEX saved_target ON public.saved(target_id);

CREATE TABLE public.saved_sources (
  saved_id uuid NOT NULL, target_id uuid NOT NULL, recommendation_id uuid NOT NULL,
  direct_source boolean NOT NULL DEFAULT false,
  FOREIGN KEY(saved_id,target_id) REFERENCES public.saved(id,target_id) ON DELETE CASCADE,
  FOREIGN KEY(recommendation_id,target_id) REFERENCES public.recommendation_subjects(recommendation_id,target_id) ON DELETE CASCADE,
  PRIMARY KEY(saved_id,recommendation_id),
  UNIQUE(saved_id,recommendation_id,direct_source)
);
CREATE INDEX saved_source_removal ON public.saved_sources(recommendation_id);

CREATE TABLE public.saved_source_paths (
  saved_id uuid NOT NULL, recommendation_id uuid NOT NULL, collection_id uuid NOT NULL,
  FOREIGN KEY(saved_id,recommendation_id) REFERENCES public.saved_sources(saved_id,recommendation_id) ON DELETE CASCADE,
  FOREIGN KEY(collection_id,recommendation_id) REFERENCES public.collection_items(collection_id,recommendation_id) ON DELETE CASCADE,
  PRIMARY KEY(saved_id,recommendation_id,collection_id)
);
CREATE INDEX saved_membership ON public.saved_source_paths(collection_id,recommendation_id);

CREATE TABLE public.saved_dishes (
  saved_id uuid NOT NULL, recommendation_id uuid NOT NULL, dish_id uuid NOT NULL, collection_id uuid,
  direct_source boolean GENERATED ALWAYS AS (CASE WHEN collection_id IS NULL THEN true END) STORED,
  FOREIGN KEY(saved_id,recommendation_id,direct_source) REFERENCES public.saved_sources(saved_id,recommendation_id,direct_source) ON DELETE CASCADE,
  FOREIGN KEY(saved_id,recommendation_id,collection_id) REFERENCES public.saved_source_paths(saved_id,recommendation_id,collection_id) ON DELETE CASCADE,
  FOREIGN KEY(dish_id,recommendation_id) REFERENCES public.place_menu_items(id,recommendation_id) ON DELETE CASCADE,
  UNIQUE NULLS NOT DISTINCT(saved_id,dish_id,collection_id)
);
CREATE INDEX saved_dish_removal ON public.saved_dishes(dish_id);

-- Detach the local note only after cascading through source paths and dishes.
CREATE FUNCTION public.phase1_detach_saved() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF NEW.target_id IS DISTINCT FROM OLD.target_id THEN
    IF NEW.target_id IS NOT NULL THEN RAISE EXCEPTION 'Cannot retarget a bookmark' USING ERRCODE='23514'; END IF;
    DELETE FROM public.saved_sources WHERE saved_id=OLD.id;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.phase1_detach_saved() FROM PUBLIC,music_runtime;
CREATE TRIGGER phase1_detach_saved BEFORE UPDATE OF target_id ON public.saved
  FOR EACH ROW EXECUTE FUNCTION public.phase1_detach_saved();

REVOKE ALL ON public.saved,public.saved_sources,public.saved_source_paths,public.saved_dishes FROM PUBLIC,music_runtime;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.saved,public.saved_sources,public.saved_source_paths,public.saved_dishes TO music_runtime;



CREATE TABLE public.copy_sources (
  copy_target uuid PRIMARY KEY REFERENCES public.content_targets(id) ON DELETE CASCADE,
  original_target uuid REFERENCES public.content_targets(id) ON DELETE SET NULL,
  copied_revision bigint NOT NULL CHECK (copied_revision>0),
  CHECK(copy_target<>original_target)
);
CREATE INDEX copy_by_original ON public.copy_sources(original_target);

CREATE TABLE public.copied_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  collection_id uuid NOT NULL REFERENCES public.collections(id) ON DELETE CASCADE,
  source_list_id uuid,
  source_recommendation_id uuid,
  target_id uuid REFERENCES public.content_targets(id) ON DELETE SET NULL,
  source_required boolean NOT NULL DEFAULT true CHECK(source_required),
  position integer NOT NULL CHECK(position>=0),
  local_note text CHECK(length(local_note)<=2000),
  CHECK(source_list_id IS NULL OR (source_list_id<>collection_id AND target_id IS NOT NULL)),
  FOREIGN KEY(source_list_id,source_recommendation_id)
    REFERENCES public.collection_items(collection_id,recommendation_id) MATCH FULL ON DELETE SET NULL,
  FOREIGN KEY(source_recommendation_id,target_id)
    REFERENCES public.recommendation_subjects(recommendation_id,target_id) ON DELETE SET NULL,
  UNIQUE(collection_id,position) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX copy_from ON public.copied_entries(source_list_id,source_recommendation_id);
CREATE INDEX copy_by_subject ON public.copied_entries(source_recommendation_id,target_id);
CREATE INDEX copy_by_target ON public.copied_entries(target_id);

CREATE FUNCTION public.phase1_copy_origin() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME='copy_sources' THEN
    IF TG_OP='INSERT' THEN
      IF NOT EXISTS(
        SELECT FROM public.content_targets d JOIN public.collections c ON c.id=d.collection_id
        JOIN public.content_targets s ON s.id=NEW.original_target
        JOIN public.collections src ON src.id=s.collection_id AND src.category=c.category
        WHERE d.id=NEW.copy_target AND c.visibility='private' AND c.publication_state='draft'
          AND c.category<>'guides' AND src.revision=NEW.copied_revision
      ) THEN RAISE EXCEPTION 'Invalid copy parent' USING ERRCODE='23514'; END IF;
    ELSIF NEW.copy_target<>OLD.copy_target OR NEW.copied_revision<>OLD.copied_revision
      OR (NEW.original_target IS NOT NULL AND NEW.original_target IS DISTINCT FROM OLD.original_target)
    THEN RAISE EXCEPTION 'Immutable copy origin' USING ERRCODE='23514'; END IF;
  ELSIF TG_OP='INSERT' THEN
    IF NOT EXISTS(
      SELECT FROM public.copy_sources x JOIN public.content_targets d ON d.id=x.copy_target
      JOIN public.content_targets s ON s.id=x.original_target
      WHERE d.collection_id=NEW.collection_id AND s.collection_id=NEW.source_list_id
    ) THEN RAISE EXCEPTION 'Invalid copy path' USING ERRCODE='23514'; END IF;
  ELSE
    -- Either FK may fire first on retirement. Detach the entire path and
    -- leave the slot and local note intact. Never allow a replacement path.
    IF NEW.collection_id<>OLD.collection_id OR NEW.id<>OLD.id
      OR (NEW.source_list_id IS NOT NULL AND NEW.source_list_id IS DISTINCT FROM OLD.source_list_id)
      OR (NEW.source_recommendation_id IS NOT NULL AND NEW.source_recommendation_id IS DISTINCT FROM OLD.source_recommendation_id)
      OR (NEW.target_id IS NOT NULL AND NEW.target_id IS DISTINCT FROM OLD.target_id)
    THEN RAISE EXCEPTION 'Immutable copy path' USING ERRCODE='23514'; END IF;
    IF NEW.source_list_id IS NULL OR NEW.source_recommendation_id IS NULL OR NEW.target_id IS NULL THEN
      NEW.source_list_id:=NULL; NEW.source_recommendation_id:=NULL; NEW.target_id:=NULL;
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_copy_source BEFORE INSERT OR UPDATE ON public.copy_sources
  FOR EACH ROW EXECUTE FUNCTION public.phase1_copy_origin();
CREATE TRIGGER guard_copy_entry BEFORE INSERT OR UPDATE ON public.copied_entries
  FOR EACH ROW EXECUTE FUNCTION public.phase1_copy_origin();

-- Both writers lock the same list before reserving positions. Validate final
-- positions at commit so swaps across the two tables are possible.
CREATE FUNCTION public.phase1_copy_parent() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME='copied_entries' OR EXISTS(
    SELECT FROM public.content_targets t JOIN public.copy_sources x ON x.copy_target=t.id
      WHERE t.collection_id=NEW.collection_id
  ) THEN
    PERFORM FROM public.collections WHERE id=NEW.collection_id FOR NO KEY UPDATE;
  END IF;
  RETURN NEW;
END $$;
CREATE FUNCTION public.phase1_copy_order() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF EXISTS(SELECT FROM public.content_targets t JOIN public.copy_sources x ON x.copy_target=t.id
    WHERE t.collection_id=NEW.collection_id) THEN
    IF EXISTS(SELECT FROM public.collection_items i JOIN public.copied_entries e
      ON i.collection_id=e.collection_id AND i.display_order=e.position WHERE i.collection_id=NEW.collection_id)
    THEN RAISE EXCEPTION 'Occupied copy position' USING ERRCODE='23505'; END IF;
    IF (SELECT count(*) FROM public.collection_items WHERE collection_id=NEW.collection_id)
      + (SELECT count(*) FROM public.copied_entries WHERE collection_id=NEW.collection_id)>1000
    THEN RAISE EXCEPTION 'Copy too large' USING ERRCODE='23514'; END IF;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER lock_copy_reference BEFORE INSERT OR UPDATE OF position ON public.copied_entries
  FOR EACH ROW EXECUTE FUNCTION public.phase1_copy_parent();
CREATE TRIGGER lock_copy_member BEFORE INSERT OR UPDATE OF display_order,collection_id ON public.collection_items
  FOR EACH ROW EXECUTE FUNCTION public.phase1_copy_parent();
CREATE CONSTRAINT TRIGGER order_copy_reference AFTER INSERT OR UPDATE OF position ON public.copied_entries
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.phase1_copy_order();
CREATE CONSTRAINT TRIGGER order_copy_member AFTER INSERT OR UPDATE OF display_order,collection_id ON public.collection_items
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.phase1_copy_order();

REVOKE ALL ON FUNCTION public.phase1_copy_origin(),public.phase1_copy_parent(),public.phase1_copy_order() FROM PUBLIC,music_runtime;
REVOKE ALL ON public.copy_sources,public.copied_entries FROM PUBLIC,music_runtime;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.copy_sources,public.copied_entries TO music_runtime;
