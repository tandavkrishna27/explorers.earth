-- Read-only browse projections. The existing session, inspection and reader grants still apply.
CREATE OR REPLACE FUNCTION ops.admin_record(p_environment text,p_kind text,p_id text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  base jsonb;
  extra jsonb;
  subject bytea := sha256(convert_to(p_kind||':'||p_id,'UTF8'));
BEGIN
  base := ops.admin_directory(jsonb_build_object('search',p_id))->(p_kind||'s')->'items'->0;
  IF base->>'id' IS DISTINCT FROM p_id THEN RETURN NULL; END IF;
  IF p_kind='account' THEN
    SELECT jsonb_build_object(
      'bio',CASE WHEN (base->>'guestVisible')::boolean THEN a.bio_plain END,'locale',a.locale,
      'categories',coalesce((SELECT jsonb_agg(jsonb_build_object('category',cs.category,'isPublic',cs.is_public)
        ORDER BY cs.display_order) FROM public.account_category_settings cs
        WHERE cs.account_id=a.id AND cs.category<>'music'),'[]'::jsonb),
      'categoryCounts',coalesce((
        SELECT jsonb_object_agg(t.category,t.total)
        FROM (SELECT s.category,count(*) AS total FROM ops.admin_content_state(a.id) s
          WHERE s.guest_visible GROUP BY s.category) t
      ),'{}'::jsonb),
      'counts',jsonb_build_object(
        'lists',(SELECT count(*) FROM public.collections c WHERE c.account_id=a.id AND c.category<>'guides'),
        'guides',(SELECT count(*) FROM public.collections c WHERE c.account_id=a.id AND c.category='guides'),
        'recommendations',(SELECT count(*) FROM public.recommendations r WHERE r.account_id=a.id)),
      'handleChangeAllowedAt',CASE WHEN a.handle IS NOT NULL THEN
        (SELECT max(h.created_at)+interval '30 days' FROM public.account_handle_holds h
         WHERE h.account_id=a.id HAVING max(h.created_at)+interval '30 days'>statement_timestamp()) END,
      'managerEvidence',jsonb_build_object(
        'binding', CASE
          WHEN NOT EXISTS(SELECT FROM public.account_memberships m WHERE m.account_id=a.id) THEN 'unknown'
          WHEN NOT EXISTS(SELECT FROM public.initial_account_bindings b WHERE b.account_id=a.id) THEN 'missing'
          WHEN base->>'managerState'='connected' THEN 'matched' ELSE 'conflict' END,
        'provider',ARRAY(SELECT DISTINCT aa.provider_id FROM public.auth_account aa
          JOIN public.account_memberships m ON m.user_id=aa.user_id WHERE m.account_id=a.id
          AND base->>'managerState'='connected' ORDER BY aa.provider_id),
        'suspended',EXISTS(SELECT FROM ops.account_suspensions x WHERE x.account_id=a.id AND x.reinstated_at IS NULL),
        'deactivated',coalesce((SELECT l.transition<>'reactivate_account' FROM ops.account_lifecycle_reviews l
          WHERE l.account_id=a.id ORDER BY l.occurred_at DESC,l.id DESC LIMIT 1),false),
        'formerEndedAt',coalesce((SELECT jsonb_object_agg(ended.user_id,ended.ended_at) FROM (
          SELECT u.id AS user_id,max(h.occurred_at) AS ended_at
          FROM ops.account_history h JOIN public.auth_user u ON h.previous_member_ref=sha256(convert_to('user:'||u.id,'UTF8'))
          WHERE h.account_scope_ref=subject AND h.erase_after>statement_timestamp() AND h.previous_member_ref IS DISTINCT FROM h.next_member_ref
            AND NOT EXISTS (SELECT FROM public.account_memberships m WHERE m.account_id=a.id AND m.user_id=u.id)
          GROUP BY u.id) ended),'{}'::jsonb)
      ),
      'formerManagers',coalesce((SELECT jsonb_agg(jsonb_build_object('id',u.id,'name',u.name,
          'email',u.email,'verified',u.email_verified) ORDER BY u.id)
        FROM public.auth_user u WHERE EXISTS (SELECT 1 FROM ops.account_history h
          WHERE h.account_scope_ref=subject AND h.previous_member_ref=sha256(convert_to('user:'||u.id,'UTF8'))
            AND h.erase_after>statement_timestamp() AND h.previous_member_ref IS DISTINCT FROM h.next_member_ref)
        AND NOT EXISTS (SELECT 1 FROM public.account_memberships m WHERE m.account_id=a.id AND m.user_id=u.id)),'[]'::jsonb)
    ) INTO extra FROM public.creator_accounts a WHERE a.id=p_id::uuid;
  ELSE
    SELECT jsonb_build_object(
      'activeSessions',(SELECT count(*) FROM public.auth_session s WHERE s.user_id=p_id
        AND s.expires_at AT TIME ZONE 'UTC'>statement_timestamp() AND s.session_version=ss.session_version
        AND ss.blocked_at IS NULL),
      'lastActivity',(SELECT max(s.updated_at) AT TIME ZONE 'UTC' FROM public.auth_session s WHERE s.user_id=p_id),
      'formerAccounts',coalesce((SELECT jsonb_agg(jsonb_build_object('id',a.id,'name',coalesce(a.display_name,a.handle,
          'Unnamed account'),'handle',a.handle,'type',a.account_type) ORDER BY a.id)
        FROM public.creator_accounts a WHERE EXISTS (SELECT 1 FROM ops.account_history h
          WHERE h.account_scope_ref=sha256(convert_to('account:'||a.id::text,'UTF8')) AND h.previous_member_ref=subject
            AND h.erase_after>statement_timestamp() AND h.previous_member_ref IS DISTINCT FROM h.next_member_ref)
        AND NOT EXISTS (SELECT 1 FROM public.account_memberships m WHERE m.account_id=a.id AND m.user_id=p_id)),'[]'::jsonb)
    ) INTO extra FROM public.auth_user u LEFT JOIN public.user_security_state ss ON ss.user_id=u.id WHERE u.id=p_id;
  END IF;
  RETURN base || extra || jsonb_build_object('activity',ops.admin_activity(p_environment,p_kind,p_id,'{}'));
END;
$$;

CREATE OR REPLACE FUNCTION ops.admin_content(p_filter jsonb,p_private boolean)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  owner_id uuid := (p_filter->>'accountId')::uuid;
  term text := p_filter->>'search';
  skip_rows integer := coalesce((p_filter->>'cursor')::int,0);
  ordering text := coalesce(p_filter->>'sort','updated');
  ascending boolean := coalesce((p_filter->>'direction')='asc',ordering='title');
  result jsonb;
BEGIN
  IF p_private AND owner_id IS NULL THEN RAISE EXCEPTION 'Missing owner' USING ERRCODE='28000'; END IF;
  WITH inventory AS (
    SELECT s.* FROM ops.admin_content_state(owner_id) s
  ), eligible AS (
    SELECT i.* FROM inventory i WHERE (p_private OR i.guest_visible)
      AND (NOT p_filter?'parentId' OR (i.kind='recommendation' AND EXISTS (
        SELECT 1 FROM public.collection_items ci
        JOIN inventory parent ON parent.item_id=ci.collection_id AND parent.kind='list'
          AND parent.account_id=ci.account_id
        WHERE ci.collection_id=(p_filter->>'parentId')::uuid AND ci.recommendation_id=i.item_id
          AND ci.account_id=i.account_id AND (p_private OR parent.guest_visible)
      )))
      AND (NOT p_filter?'id' OR i.item_id::text=p_filter->>'id')
      AND (NOT p_filter?'type' OR i.kind=p_filter->>'type')
      AND (NOT p_filter?'category' OR i.category=p_filter->>'category')
      AND (NOT p_filter?'routeCategory' OR i.category=p_filter->>'routeCategory')
      AND (NOT p_filter?'held' OR i.held=(p_filter->>'held')::boolean)
      AND (NOT p_filter?'guestVisible' OR i.guest_visible=(p_filter->>'guestVisible')::boolean)
  ), joined AS (
    SELECT e.*,a.handle_key,jsonb_build_object('id',a.id,'name',coalesce(a.display_name,a.handle,'Unnamed account'),
      'type',a.account_type,'handle',a.handle) owner_link,
      coalesce(c.title,nullif(d.display_values->>'title',''),en.title) title,c.slug,
      coalesce(c.revision,r.revision)::text revision,coalesce(c.archived_at,r.archived_at) IS NOT NULL archived,
      coalesce(c.publication_state,r.publication_state) publication,
      coalesce(c.created_at,r.created_at) created_at,coalesce(c.updated_at,r.updated_at) updated_at
    FROM eligible e JOIN public.creator_accounts a ON a.id=e.account_id
    LEFT JOIN public.collections c ON e.kind<>'recommendation' AND c.id=e.item_id AND c.account_id=e.account_id
    LEFT JOIN public.recommendations r ON e.kind='recommendation' AND r.id=e.item_id AND r.account_id=e.account_id
    LEFT JOIN public.entities en ON en.id=r.entity_id
    LEFT JOIN public.recommendation_display_overrides d ON d.recommendation_id=r.id AND d.account_id=r.account_id
  ), matches AS (
    SELECT j.*,CASE j.kind
      WHEN 'recommendation' THEN CASE WHEN p_private THEN (SELECT count(*) FROM public.collection_items ci
        WHERE ci.recommendation_id=j.item_id) ELSE cardinality(j.eligible_parents) END
      WHEN 'guide' THEN (SELECT count(*) FROM public.guide_sections gs
        WHERE gs.collection_id=j.item_id AND (p_private OR gs.archived_at IS NULL))
      ELSE (SELECT count(*) FROM public.collection_items ci JOIN inventory rec ON rec.item_id=ci.recommendation_id
        AND rec.kind='recommendation' WHERE ci.collection_id=j.item_id AND (p_private OR rec.guest_visible))
      END item_count
    FROM joined j WHERE
      (term='' OR lower(term)=j.item_id::text OR
        (length(term)>=3 AND (strpos(lower(j.title),lower(term))>0 OR j.category=lower(term)))
        OR ops.admin_handle_match(coalesce(p_filter->>'handle',lower(term)),j.account_id,j.handle_key) IS NOT NULL)
      AND (NOT p_filter?'slug' OR j.slug=p_filter->>'slug' OR (j.kind<>'recommendation' AND EXISTS (
        SELECT 1 FROM public.collection_slug_redirects sr WHERE sr.account_id=j.account_id
          AND sr.category=j.category AND sr.old_slug=p_filter->>'slug' AND sr.collection_id=j.item_id)))
      AND (NOT p_filter?'publication' OR j.publication=p_filter->>'publication')
      AND (NOT p_filter?'from' OR j.updated_at>=(p_filter->>'from')::timestamptz)
      AND (NOT p_filter?'to' OR j.updated_at<(p_filter->>'to')::timestamptz)
  ), ranked AS (
    SELECT m.*,row_number() OVER (ORDER BY
      CASE WHEN ascending AND ordering='title' THEN lower(m.title) END ASC NULLS LAST,
      CASE WHEN NOT ascending AND ordering='title' THEN lower(m.title) END DESC NULLS LAST,
      CASE WHEN ascending AND ordering='size' THEN m.item_count END ASC NULLS LAST,
      CASE WHEN NOT ascending AND ordering='size' THEN m.item_count END DESC NULLS LAST,
      CASE WHEN ascending THEN CASE ordering WHEN 'created' THEN m.created_at WHEN 'updated' THEN m.updated_at END END ASC NULLS LAST,
      CASE WHEN NOT ascending THEN CASE ordering WHEN 'created' THEN m.created_at WHEN 'updated' THEN m.updated_at END END DESC NULLS LAST,
      m.item_id,m.kind) seq FROM matches m
    WHERE NOT coalesce((p_filter->>'standalone')::boolean,false)
      OR (m.kind='recommendation' AND m.item_count=0)
  )
  SELECT ops.admin_results(jsonb_agg(jsonb_build_object(
    'id',r.item_id,'type',r.kind,'version',r.revision,'title',r.title,'owner',r.owner_link,'category',r.category,
    'size',r.item_count,'archived',r.archived,'publication',r.publication,'held',r.held,'guestVisible',r.guest_visible,
    'sample',r.sample,'createdAt',r.created_at,'updatedAt',r.updated_at) ORDER BY r.seq)
    FILTER (WHERE r.seq>skip_rows AND r.seq<=skip_rows+25),count(*),skip_rows)
    || jsonb_build_object('categoryCounts',CASE WHEN owner_id IS NOT NULL THEN coalesce((
      SELECT jsonb_object_agg(t.category,t.total)
      FROM (SELECT i.category,count(*) AS total FROM inventory i
        WHERE p_private OR i.guest_visible GROUP BY i.category) t
    ),'{}'::jsonb) END,
    'restrictedCount',CASE WHEN owner_id IS NOT NULL THEN
      (SELECT count(*) FROM inventory i WHERE NOT i.guest_visible) END)
  INTO result FROM ranked r;
  RETURN result;
END;
$$;
