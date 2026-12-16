SET LOCAL lock_timeout='5s';
CREATE TABLE public.connected_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id uuid NOT NULL REFERENCES public.content_targets(id) ON DELETE CASCADE,
  target_id uuid NOT NULL REFERENCES public.content_targets(id) ON DELETE CASCADE,
  path_required boolean NOT NULL,
  collection_id uuid,
  recommendation_id uuid,
  FOREIGN KEY(collection_id,recommendation_id) REFERENCES public.collection_items(collection_id,recommendation_id)
    MATCH FULL ON DELETE SET NULL,
  inline_reference boolean NOT NULL DEFAULT false,
  role text CHECK(length(btrim(role)) BETWEEN 1 AND 80),
  note text CHECK(length(btrim(note)) BETWEEN 1 AND 1000),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK(source_id<>target_id),
  CHECK(path_required OR collection_id IS NULL)
);
CREATE UNIQUE INDEX connected_direct ON public.connected_items(source_id,target_id) WHERE NOT path_required;
CREATE UNIQUE INDEX connected_path ON public.connected_items(source_id,target_id,collection_id) WHERE path_required;
CREATE INDEX connected_reverse ON public.connected_items(target_id);
CREATE INDEX connected_membership ON public.connected_items(collection_id,recommendation_id);

CREATE TABLE public.place_menu_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id uuid NOT NULL REFERENCES public.content_targets(id) ON DELETE CASCADE,
  recommendation_id uuid NOT NULL REFERENCES public.recommendations(id) ON DELETE CASCADE,
  label text NOT NULL CHECK(length(btrim(label)) BETWEEN 1 AND 200),
  note text CHECK(length(btrim(note)) BETWEEN 1 AND 1000),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(source_id,label),
  UNIQUE(id,recommendation_id)
);

-- The application role cannot update either table. On membership deletion
-- PostgreSQL clears both keys and leaves path_required permanently true.
CREATE FUNCTION public.phase1_check_connection() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE src public.content_targets; dst public.content_targets; subject uuid;
BEGIN
  SELECT * INTO STRICT src FROM public.content_targets WHERE id=NEW.source_id;
  SELECT entity_id INTO subject FROM public.recommendations WHERE id=src.recommendation_id;
  IF TG_TABLE_NAME='place_menu_items' THEN
    IF src.recommendation_id IS DISTINCT FROM NEW.recommendation_id OR NOT EXISTS(
      SELECT FROM public.entities WHERE id=subject AND kind='place'
    ) THEN RAISE EXCEPTION 'Invalid dish parent' USING ERRCODE='23514'; END IF;
    RETURN NEW;
  END IF;
  SELECT * INTO STRICT dst FROM public.content_targets WHERE id=NEW.target_id;
  IF src.kind NOT IN ('collection','recommendation') OR dst.kind='profile'
     OR (src.kind='collection' AND dst.kind='collection')
     OR NEW.path_required<>(dst.kind='recommendation')
     OR dst.recommendation_id IS DISTINCT FROM NEW.recommendation_id
     OR (NEW.inline_reference AND dst.kind<>'entity')
     OR subject=dst.entity_id OR EXISTS(
       SELECT FROM public.recommendations WHERE id=dst.recommendation_id AND entity_id=subject
     ) THEN RAISE EXCEPTION 'Invalid connection' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.phase1_check_connection() FROM PUBLIC,music_runtime;
CREATE TRIGGER check_connected_item BEFORE INSERT ON public.connected_items
  FOR EACH ROW EXECUTE FUNCTION public.phase1_check_connection();
CREATE TRIGGER check_place_menu_item BEFORE INSERT ON public.place_menu_items
  FOR EACH ROW EXECUTE FUNCTION public.phase1_check_connection();
REVOKE ALL ON public.connected_items,public.place_menu_items FROM PUBLIC,music_runtime;
GRANT SELECT,INSERT,DELETE ON public.connected_items,public.place_menu_items TO music_runtime;
