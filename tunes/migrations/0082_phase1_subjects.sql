-- Expand first. Enable mirroring before keyset backfill, then enforce only after
-- reconciling quarantine and comparing source paths and permissions.
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

CREATE TABLE public.phase1_subject_state (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  mode text NOT NULL DEFAULT 'off' CHECK(mode IN ('off','mirror','enforce'))
);
INSERT INTO public.phase1_subject_state DEFAULT VALUES;
CREATE TABLE public.phase1_subject_quarantine (
  recommendation_id uuid PRIMARY KEY REFERENCES public.recommendations(id) ON DELETE CASCADE,
  reason text NOT NULL
);

-- M4 can extend this view to resolve typed offering, run and session parents.
CREATE VIEW public.subject_entities AS
  SELECT id AS target_id, entity_id FROM public.content_targets WHERE kind='entity';

ALTER TABLE public.recommendations ADD UNIQUE(id,entity_id);
CREATE TABLE public.recommendation_subjects (
  recommendation_id uuid PRIMARY KEY,
  entity_id uuid NOT NULL,
  target_id uuid NOT NULL REFERENCES public.content_targets(id),
  FOREIGN KEY(recommendation_id,entity_id) REFERENCES public.recommendations(id,entity_id) ON DELETE CASCADE,
  UNIQUE(recommendation_id,target_id)
);
CREATE INDEX recommendations_by_target ON public.recommendation_subjects(target_id,recommendation_id);

CREATE TABLE public.live_endorsements (
  collection_id uuid NOT NULL,
  recommendation_id uuid NOT NULL,
  target_id uuid NOT NULL,
  FOREIGN KEY(collection_id,recommendation_id)
    REFERENCES public.collection_items(collection_id,recommendation_id) ON DELETE CASCADE,
  FOREIGN KEY(recommendation_id,target_id)
    REFERENCES public.recommendation_subjects(recommendation_id,target_id) ON DELETE CASCADE,
  PRIMARY KEY(collection_id,target_id),
  UNIQUE(collection_id,recommendation_id)
);
CREATE INDEX endorsements_by_recommendation ON public.live_endorsements(recommendation_id);

REVOKE ALL ON public.phase1_subject_state,public.phase1_subject_quarantine,public.subject_entities,
  public.recommendation_subjects,public.live_endorsements FROM PUBLIC,music_runtime;
GRANT SELECT ON public.phase1_subject_state,public.subject_entities,
  public.recommendation_subjects,public.live_endorsements TO music_runtime;

CREATE FUNCTION public.phase1_guard_subject() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE stage text;
BEGIN
  IF TG_TABLE_NAME='phase1_subject_state' THEN
    IF NEW.mode='enforce' AND OLD.mode<>'enforce' THEN
      IF OLD.mode<>'mirror' OR NOT EXISTS(SELECT FROM public.phase1_policy_state WHERE mode='enforce' FOR SHARE)
        OR EXISTS(SELECT FROM public.phase1_subject_quarantine)
        OR EXISTS(SELECT FROM public.phase1_policy_exceptions)
        OR EXISTS(
          SELECT FROM public.recommendations r
          LEFT JOIN public.recommendation_subjects s ON s.recommendation_id=r.id
          LEFT JOIN public.subject_entities e ON e.target_id=s.target_id AND e.entity_id=s.entity_id
          WHERE e.target_id IS NULL
            OR NOT EXISTS(SELECT FROM public.content_targets t JOIN public.resource_access p ON p.target_id=t.id WHERE t.recommendation_id=r.id)
            OR NOT EXISTS(SELECT FROM public.content_targets t JOIN public.resource_access p ON p.target_id=t.id WHERE t.profile_id=r.account_id)
            -- Last-detached games remain owner-editable without a public path.
            OR (r.category <> 'games' AND r.archived_at IS NULL AND NOT EXISTS(SELECT FROM public.collection_items i WHERE i.recommendation_id=r.id)))
        OR EXISTS(
          SELECT FROM public.collection_items i JOIN public.collections c ON c.id=i.collection_id
          JOIN public.recommendations r ON r.id=i.recommendation_id
          LEFT JOIN public.live_endorsements l USING(collection_id,recommendation_id)
          WHERE (c.archived_at IS NULL AND r.archived_at IS NULL) IS DISTINCT FROM (l.target_id IS NOT NULL)
            OR NOT EXISTS(SELECT FROM public.content_targets t JOIN public.resource_access p ON p.target_id=t.id WHERE t.collection_id=c.id))
      THEN RAISE EXCEPTION 'Incomplete subject backfill or policy' USING ERRCODE='23514'; END IF;
    END IF;
    RETURN NEW;
  END IF;
  SELECT mode INTO STRICT stage FROM public.phase1_subject_state FOR SHARE;
  IF TG_TABLE_NAME='recommendations' THEN
    IF stage='enforce' AND (NEW.id,NEW.account_id,NEW.category,NEW.entity_id)
      IS DISTINCT FROM (OLD.id,OLD.account_id,OLD.category,OLD.entity_id) THEN
      RAISE EXCEPTION 'Create a replacement recommendation' USING ERRCODE='23514';
    END IF;
    -- Legacy replacement must still work in mirror and after rollback to off.
    IF (NEW.id,NEW.entity_id) IS DISTINCT FROM (OLD.id,OLD.entity_id) THEN
      DELETE FROM public.recommendation_subjects WHERE recommendation_id=OLD.id;
    END IF;
  ELSIF TG_TABLE_NAME='collection_items' THEN
    IF stage='enforce' AND (NEW.collection_id,NEW.recommendation_id)
      IS DISTINCT FROM (OLD.collection_id,OLD.recommendation_id) THEN
      RAISE EXCEPTION 'Replace membership by unlinking first' USING ERRCODE='23514';
    END IF;
    IF (NEW.collection_id,NEW.recommendation_id) IS DISTINCT FROM (OLD.collection_id,OLD.recommendation_id) THEN
      DELETE FROM public.live_endorsements
        WHERE collection_id=OLD.collection_id AND recommendation_id=OLD.recommendation_id;
    END IF;
  ELSIF TG_OP='DELETE' THEN
    IF stage='enforce' AND EXISTS(SELECT FROM public.recommendations WHERE id=OLD.recommendation_id) THEN
      RAISE EXCEPTION 'Delete parent recommendation only' USING ERRCODE='23514';
    END IF;
    RETURN OLD;
  ELSE
    IF TG_OP='UPDATE' AND NEW IS DISTINCT FROM OLD THEN
      RAISE EXCEPTION 'Immutable recommendation subject' USING ERRCODE='23514';
    END IF;
    IF NOT EXISTS(SELECT FROM public.subject_entities
      WHERE target_id=NEW.target_id AND entity_id=NEW.entity_id) THEN
      RAISE EXCEPTION 'Wrong subject parent' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER phase1_guard_cutover BEFORE UPDATE OF mode ON public.phase1_subject_state
  FOR EACH ROW EXECUTE FUNCTION public.phase1_guard_subject();
CREATE TRIGGER phase1_guard_parent BEFORE UPDATE OF id,account_id,category,entity_id ON public.recommendations
  FOR EACH ROW EXECUTE FUNCTION public.phase1_guard_subject();
CREATE TRIGGER phase1_guard_member BEFORE UPDATE OF collection_id,recommendation_id ON public.collection_items
  FOR EACH ROW EXECUTE FUNCTION public.phase1_guard_subject();
CREATE TRIGGER phase1_guard_subject BEFORE INSERT OR UPDATE OR DELETE ON public.recommendation_subjects
  FOR EACH ROW EXECUTE FUNCTION public.phase1_guard_subject();
CREATE TRIGGER phase1_guard_live BEFORE UPDATE ON public.live_endorsements
  FOR EACH ROW EXECUTE FUNCTION public.guard_phase1_target();

-- Called by both the keyset worker and source triggers under account/category
-- locks. Lock both parents so that a concurrent restore sees new memberships.
CREATE FUNCTION public.phase1_sync_subject(rid uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE stage text; eid uuid; tid uuid; active boolean; path record;
BEGIN
  SELECT mode INTO STRICT stage FROM public.phase1_subject_state FOR SHARE;
  IF stage='off' THEN RETURN; END IF;
  SELECT entity_id,archived_at IS NULL INTO eid,active FROM public.recommendations
    WHERE id=rid FOR NO KEY UPDATE;
  IF NOT FOUND THEN RETURN; END IF;

  -- 0075 preserves existing access decisions. Catalog facts have no audience.
  tid:=public.phase1_mirror('entity',eid);
  PERFORM public.phase1_mirror('recommendation',rid);
  INSERT INTO public.recommendation_subjects(recommendation_id,entity_id,target_id)
    VALUES(rid,eid,tid) ON CONFLICT(recommendation_id) DO NOTHING;
  IF NOT EXISTS(SELECT FROM public.recommendation_subjects
    WHERE recommendation_id=rid AND entity_id=eid AND target_id=tid) THEN
    RAISE EXCEPTION 'Subject mismatch' USING ERRCODE='23514';
  END IF;

  FOR path IN SELECT c.id,c.archived_at FROM public.collection_items i
    JOIN public.collections c ON c.id=i.collection_id
    WHERE i.recommendation_id=rid ORDER BY c.id FOR SHARE OF c
  LOOP
    PERFORM public.phase1_mirror('collection',path.id);
    -- Draft and sample paths also reserve a slot. Visibility is checked separately.
    IF active AND path.archived_at IS NULL THEN
      INSERT INTO public.live_endorsements(collection_id,recommendation_id,target_id)
        VALUES(path.id,rid,tid) ON CONFLICT(collection_id,recommendation_id) DO NOTHING;
    ELSE
      DELETE FROM public.live_endorsements WHERE collection_id=path.id AND recommendation_id=rid;
    END IF;
  END LOOP;
END $$;

CREATE FUNCTION public.phase1_sync_subject_trigger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE rid uuid;
BEGIN
  IF TG_TABLE_NAME='collections' THEN
    FOR rid IN SELECT recommendation_id FROM public.collection_items
      WHERE collection_id=NEW.id ORDER BY recommendation_id
    LOOP
      PERFORM public.phase1_sync_subject(rid);
    END LOOP;
  ELSIF TG_TABLE_NAME='recommendations' THEN
    PERFORM public.phase1_sync_subject(NEW.id);
  ELSE
    PERFORM public.phase1_sync_subject(NEW.recommendation_id);
  END IF;
  RETURN NULL;
END $$;

-- Hard unlink and purge use the composite cascades. Reordering leaves identity intact.
CREATE TRIGGER phase1_sync_list AFTER UPDATE OF archived_at ON public.collections
  FOR EACH ROW WHEN (NEW.archived_at IS DISTINCT FROM OLD.archived_at)
  EXECUTE FUNCTION public.phase1_sync_subject_trigger();
CREATE TRIGGER phase1_sync_item AFTER INSERT OR UPDATE OF id,entity_id,archived_at ON public.recommendations
  FOR EACH ROW EXECUTE FUNCTION public.phase1_sync_subject_trigger();
CREATE TRIGGER phase1_sync_member AFTER INSERT OR UPDATE OF collection_id,recommendation_id ON public.collection_items
  FOR EACH ROW EXECUTE FUNCTION public.phase1_sync_subject_trigger();

-- Validate the final transaction state, including direct edits to the guard rows.
CREATE FUNCTION public.phase1_check_subject_coverage() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE rid uuid; cid uuid;
BEGIN
  IF (SELECT mode FROM public.phase1_subject_state) IS DISTINCT FROM 'enforce' THEN RETURN NULL; END IF;
  IF TG_TABLE_NAME='collections' THEN cid:=NEW.id;
  ELSIF TG_TABLE_NAME='recommendations' THEN rid:=NEW.id;
  ELSIF TG_OP='DELETE' THEN rid:=OLD.recommendation_id;
  ELSE rid:=NEW.recommendation_id;
  END IF;

  IF EXISTS(SELECT FROM public.recommendations r WHERE r.id=rid AND NOT EXISTS
    (SELECT FROM public.recommendation_subjects s WHERE s.recommendation_id=r.id))
  OR EXISTS(
    SELECT FROM public.collection_items i
    JOIN public.collections c ON c.id=i.collection_id
    JOIN public.recommendations r ON r.id=i.recommendation_id
    LEFT JOIN public.live_endorsements l USING(collection_id,recommendation_id)
    WHERE (i.collection_id=cid OR i.recommendation_id=rid)
      AND ((c.archived_at IS NULL AND r.archived_at IS NULL) IS DISTINCT FROM (l.target_id IS NOT NULL))
  ) THEN RAISE EXCEPTION 'Incomplete subject or live membership' USING ERRCODE='23514'; END IF;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER phase1_live_list AFTER UPDATE OF archived_at ON public.collections
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.phase1_check_subject_coverage();
CREATE CONSTRAINT TRIGGER phase1_live_item AFTER INSERT OR UPDATE ON public.recommendations
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.phase1_check_subject_coverage();
CREATE CONSTRAINT TRIGGER phase1_live_member AFTER INSERT OR UPDATE OR DELETE ON public.collection_items
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.phase1_check_subject_coverage();
CREATE CONSTRAINT TRIGGER phase1_live_subject AFTER INSERT OR UPDATE OR DELETE ON public.recommendation_subjects
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.phase1_check_subject_coverage();
CREATE CONSTRAINT TRIGGER phase1_live_guard AFTER INSERT OR UPDATE OR DELETE ON public.live_endorsements
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.phase1_check_subject_coverage();

REVOKE ALL ON FUNCTION public.phase1_guard_subject(),public.phase1_sync_subject(uuid),
  public.phase1_sync_subject_trigger(),public.phase1_check_subject_coverage() FROM PUBLIC,music_runtime;
GRANT EXECUTE ON FUNCTION public.phase1_sync_subject(uuid) TO music_runtime;
