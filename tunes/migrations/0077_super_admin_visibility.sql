-- Reject an inconsistent legacy hold on a live target instead of hiding a
-- different account. Deleted list and recommendation IDs can retain history.
DO $$
BEGIN
  IF EXISTS (SELECT FROM ops.visibility_holds h WHERE h.released_at IS NULL AND (
       (h.target_type='profile' AND h.target_id<>h.owner_account_id)
    OR (h.target_type='recommendation' AND EXISTS (SELECT FROM public.recommendations r
        WHERE r.id=h.target_id AND r.account_id<>h.owner_account_id))
    OR (h.target_type IN ('list','guide') AND EXISTS (SELECT FROM public.collections c
        WHERE c.id=h.target_id AND (c.account_id<>h.owner_account_id OR (c.category='guides')<>(h.target_type='guide'))))
  )) THEN
    RAISE EXCEPTION 'Inconsistent visibility ownership' USING ERRCODE='23514';
  END IF;
END;
$$;

-- Only the public API's existing columns and a non-reversible change token
-- are visible. Keep every private relation behind an owner-evaluated view.
-- These are live relational projections, never a worker-maintained cache.
CREATE VIEW public.guest_creator_accounts WITH (security_barrier = true) AS
SELECT a.*,
  -- Catalog suppression can change an earlier page without changing any
  -- owner revision. Scope the digest to this account and sort deterministically.
  (SELECT encode(sha256(convert_to(coalesce(string_agg(v.token,',' ORDER BY v.token COLLATE "C"),''),'UTF8')),'hex')
   FROM (
     SELECT h.id::text AS token FROM ops.visibility_holds h
       WHERE h.owner_account_id=a.id AND h.released_at IS NULL
     UNION ALL
     SELECT 'suppressed:'||r.id::text FROM public.recommendations r
       JOIN public.person_entity_details p ON p.entity_id=r.entity_id
       WHERE r.account_id=a.id AND r.category='people' AND p.suppressed_at IS NOT NULL
   ) v) AS guest_revision
FROM public.creator_accounts a
WHERE a.status='active' AND a.public_profile AND a.onboarding_status='complete' AND a.handle IS NOT NULL
  AND EXISTS (SELECT FROM public.account_presentation p WHERE p.account_id=a.id)
  AND NOT EXISTS (SELECT FROM ops.account_suspensions x WHERE x.account_id=a.id AND x.reinstated_at IS NULL)
  AND coalesce((SELECT l.transition='reactivate_account' FROM ops.account_lifecycle_reviews l
    WHERE l.account_id=a.id ORDER BY l.occurred_at DESC,l.id DESC LIMIT 1),true)
  AND coalesce((SELECT p.event_type IN ('claim_completed','publish_unclaimed') FROM ops.profile_provenance p
    WHERE p.account_id=a.id ORDER BY p.occurred_at DESC,p.id DESC LIMIT 1),true)
  AND NOT EXISTS (SELECT FROM ops.visibility_holds h WHERE h.owner_account_id=a.id
    AND h.target_type='profile' AND h.released_at IS NULL);

CREATE VIEW public.guest_collections WITH (security_barrier = true) AS
SELECT c.* FROM public.collections c
WHERE c.visibility='public' AND c.publication_state='published' AND c.archived_at IS NULL AND NOT c.is_sample
  AND NOT (c.category='places' AND c.slug='map')
  AND EXISTS (SELECT FROM public.guest_creator_accounts a WHERE a.id=c.account_id)
  AND EXISTS (SELECT FROM public.account_category_settings s
    WHERE s.account_id=c.account_id AND s.category=c.category AND s.is_public)
  AND NOT EXISTS (SELECT FROM ops.visibility_holds h WHERE h.owner_account_id=c.account_id AND h.target_id=c.id
    AND h.target_type=CASE WHEN c.category='guides' THEN 'guide' ELSE 'list' END AND h.released_at IS NULL);

CREATE VIEW public.guest_recommendations WITH (security_barrier = true) AS
SELECT r.* FROM public.recommendations r
WHERE r.publication_state='published' AND r.archived_at IS NULL AND NOT r.is_sample
  AND NOT EXISTS (SELECT FROM public.person_entity_details p WHERE p.entity_id=r.entity_id AND p.suppressed_at IS NOT NULL)
  AND NOT EXISTS (SELECT FROM ops.visibility_holds h WHERE h.owner_account_id=r.account_id AND h.target_id=r.id
    AND h.target_type='recommendation' AND h.released_at IS NULL)
  AND EXISTS (SELECT FROM public.collection_items i JOIN public.guest_collections c
    ON (c.id,c.account_id,c.category)=(i.collection_id,i.account_id,i.category)
    WHERE (i.recommendation_id,i.account_id,i.category)=(r.id,r.account_id,r.category));

REVOKE ALL ON public.guest_creator_accounts, public.guest_collections, public.guest_recommendations FROM PUBLIC;

-- Ingestion locks the canonical account FOR SHARE before checking eligibility.
-- Take the conflicting lock on the same account before changing guest authority.
-- A prior event may commit. A waiting event must check the next snapshot.
CREATE FUNCTION ops.lock_guest_account() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE account uuid;
BEGIN
  IF TG_TABLE_NAME = 'visibility_holds' THEN
    account := NEW.owner_account_id;
  ELSE
    account := NEW.account_id;
  END IF;
  PERFORM 1 FROM public.creator_accounts a WHERE a.id=account FOR UPDATE;
  -- Validate inserts against the locked subject, including the list/Guide
  -- distinction. A release must still work after an owner deletes the target.
  IF TG_TABLE_NAME='visibility_holds' AND TG_OP='INSERT' THEN
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Unknown visibility owner' USING ERRCODE='23514';
    END IF;
    IF NEW.target_type = 'profile' THEN
      IF NEW.target_id = account THEN RETURN NEW; END IF;
    ELSIF NEW.target_type = 'recommendation' THEN
      PERFORM 1 FROM public.recommendations r
        WHERE r.account_id=account AND r.id=NEW.target_id FOR SHARE;
      IF FOUND THEN RETURN NEW; END IF;
    ELSE
      PERFORM 1 FROM public.collections c
        WHERE c.account_id=account AND c.id=NEW.target_id
          AND (c.category='guides')=(NEW.target_type='guide') FOR SHARE;
      IF FOUND THEN RETURN NEW; END IF;
    END IF;
    RAISE EXCEPTION 'Visibility subject does not match account or type' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION ops.lock_guest_account() FROM PUBLIC;

CREATE TRIGGER guest_lock BEFORE INSERT OR UPDATE OF released_at ON ops.visibility_holds
  FOR EACH ROW EXECUTE FUNCTION ops.lock_guest_account();
CREATE TRIGGER guest_lock BEFORE INSERT OR UPDATE OF reinstated_at ON ops.account_suspensions
  FOR EACH ROW EXECUTE FUNCTION ops.lock_guest_account();
CREATE TRIGGER guest_lock BEFORE INSERT ON ops.account_lifecycle_reviews
  FOR EACH ROW EXECUTE FUNCTION ops.lock_guest_account();
CREATE TRIGGER guest_lock BEFORE INSERT ON ops.profile_provenance
  FOR EACH ROW EXECUTE FUNCTION ops.lock_guest_account();

CREATE OR REPLACE FUNCTION ops.admin_account_state(p_account uuid)
RETURNS TABLE(account_id uuid, manager_state text, active boolean, ready boolean, held boolean, guest_visible boolean)
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RETURN QUERY
    WITH members AS (
      SELECT m.account_id, count(*) n, bool_or(EXISTS (
        SELECT 1 FROM public.account_memberships other
        WHERE other.user_id=m.user_id AND other.account_id<>m.account_id)) conflict
      FROM public.account_memberships m WHERE p_account IS NULL OR m.account_id=p_account GROUP BY m.account_id
    ), facts AS (
      SELECT a.id, a.public_profile, a.handle, a.onboarding_status, m.n, (m.conflict OR EXISTS(
          SELECT FROM public.account_memberships mm WHERE mm.account_id=a.id AND NOT EXISTS
          (SELECT FROM public.initial_account_bindings b WHERE b.account_id=a.id AND b.user_id=mm.user_id))) conflict,
        a.status='active' AND NOT EXISTS (SELECT 1 FROM ops.account_suspensions x
          WHERE x.account_id=a.id AND x.reinstated_at IS NULL)
          AND coalesce((SELECT l.transition='reactivate_account' FROM ops.account_lifecycle_reviews l
            WHERE l.account_id=a.id ORDER BY l.occurred_at DESC,l.id DESC LIMIT 1),true) live,
        EXISTS (SELECT 1 FROM public.account_presentation p WHERE p.account_id=a.id) presentation,
        EXISTS (SELECT 1 FROM ops.visibility_holds h WHERE h.owner_account_id=a.id
          AND h.target_type='profile' AND h.released_at IS NULL) blocked,
        EXISTS (SELECT 1 FROM ops.creator_milestones ms WHERE ms.account_id=a.id
          AND ms.milestone='first_ownership') OR EXISTS (
          SELECT 1 FROM ops.account_history ah WHERE ah.account_scope_ref=sha256(convert_to('account:'||a.id::text,'UTF8'))
          AND ah.event_type IN ('member_removed','ownership_changed','claim_completed','member_added')) formerly_owned,
        (SELECT pp.event_type FROM ops.profile_provenance pp
          WHERE pp.account_id=a.id ORDER BY pp.occurred_at DESC,pp.id DESC LIMIT 1) publication
      FROM public.creator_accounts a LEFT JOIN members m ON m.account_id=a.id
      WHERE p_account IS NULL OR a.id=p_account
    ), evaluated AS (
      SELECT f.*, CASE
        WHEN f.n>1 OR f.conflict THEN 'conflict'
        WHEN f.n=1 THEN 'connected'
        WHEN f.formerly_owned THEN 'disconnected'
        WHEN f.publication='publish_unclaimed' THEN 'unclaimed'
        ELSE 'unknown' END state,
        f.onboarding_status='complete' AND f.handle IS NOT NULL AND f.presentation
          AND (f.publication IS NULL OR f.publication IN ('claim_completed','publish_unclaimed')) prepared
      FROM facts f
    )
    SELECT e.id,e.state,e.live,e.prepared,e.blocked,EXISTS (SELECT FROM public.guest_creator_accounts g WHERE g.id=e.id)
    FROM evaluated e;
END;
$$;
REVOKE ALL ON FUNCTION ops.admin_account_state(uuid) FROM PUBLIC;

-- The private diagnostics and metrics may explain a denial. Their visible
-- inventory must nevertheless come from the very same guest relations.
CREATE OR REPLACE FUNCTION ops.admin_content_state(p_account uuid)
RETURNS TABLE(account_id uuid, category text, kind text, item_id uuid, sample boolean, held boolean,
              guest_visible boolean, eligible_parents uuid[])
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
  WITH eligible AS (
    SELECT c.id,c.account_id,c.category FROM public.guest_collections c
    WHERE p_account IS NULL OR c.account_id=p_account
  ), parents AS (
    SELECT i.recommendation_id,i.account_id,i.category,array_agg(c.id ORDER BY c.id) ids
    FROM public.collection_items i JOIN eligible c
      ON (c.id,c.account_id,c.category)=(i.collection_id,i.account_id,i.category)
    GROUP BY i.recommendation_id,i.account_id,i.category
  )
  SELECT c.account_id,c.category,CASE WHEN c.category='guides' THEN 'guide' ELSE 'list' END,
    c.id,c.is_sample,EXISTS(SELECT FROM ops.visibility_holds h WHERE h.owner_account_id=c.account_id
      AND h.target_id=c.id AND h.target_type=CASE WHEN c.category='guides' THEN 'guide' ELSE 'list' END
      AND h.released_at IS NULL),e.id IS NOT NULL,'{}'::uuid[]
  FROM public.collections c LEFT JOIN eligible e ON e.id=c.id WHERE p_account IS NULL OR c.account_id=p_account
  UNION ALL
  SELECT r.account_id,r.category,'recommendation',r.id,r.is_sample,
    EXISTS(SELECT FROM ops.visibility_holds h WHERE h.owner_account_id=r.account_id AND h.target_id=r.id
      AND h.target_type='recommendation' AND h.released_at IS NULL),g.id IS NOT NULL,coalesce(p.ids,'{}'::uuid[])
  FROM public.recommendations r LEFT JOIN parents p
    ON (p.recommendation_id,p.account_id,p.category)=(r.id,r.account_id,r.category)
  LEFT JOIN public.guest_recommendations g ON g.id=r.id
  WHERE p_account IS NULL OR r.account_id=p_account;
$$;
REVOKE ALL ON FUNCTION ops.admin_content_state(uuid) FROM PUBLIC;
