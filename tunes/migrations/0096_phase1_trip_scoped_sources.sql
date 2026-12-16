CREATE OR REPLACE FUNCTION public.phase1_read_trip(sid text,trip_id uuid,after_order integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('tripId',t.id,'targetId',t.target_id,'itineraryId',c.id,'tripRevision',t.revision,
   'collectionRevision',c.revision,'title',t.title,'canManage',p.account_id=t.account_id,'startDate',t.start_date,'endDate',t.end_date,
   'timeZone',t.departure_zone,'departureTime',substring(t.departure_time::text,1,5),
   'departureOffset',t.departure_offset,'startsAt',t.starts_at,'sourceGuideId',t.source_guide_id,'sourceRevision',t.source_revision,
   'details',(SELECT to_jsonb(d)-ARRAY['account_id','collection_id','category','tips_notes','start_date'] FROM public.guide_collection_details d WHERE d.collection_id=c.id),
   'estimatedBudgetText',(SELECT d.estimated_budget::text FROM public.guide_collection_details d WHERE d.collection_id=c.id),
   'sectionCount',(SELECT count(*) FROM public.guide_sections s WHERE s.collection_id=c.id AND s.archived_at IS NULL),
   'sections',coalesce(page.sections,'[]'),'nextOrder',page.next_order)
 FROM public.trips t
 CROSS JOIN LATERAL (SELECT (public.phase1_policy('target',t.target_id,s.user_id,s.id,NULL)->>'editor')::boolean AS editor,
   (SELECT principal.account_id FROM public.phase1_trip_principal(sid) principal) account_id
   FROM public.auth_session s WHERE s.id=sid OFFSET 0) p
 JOIN public.collections c ON c.id=t.itinerary_id AND c.trip_copy=t.id
 CROSS JOIN LATERAL (
   SELECT jsonb_agg(data ORDER BY display_order) FILTER(WHERE rownum<=15) sections,
     CASE WHEN count(*)>15 THEN max(display_order) FILTER(WHERE rownum<=15) END next_order
   FROM (SELECT s.display_order,row_number() OVER(ORDER BY s.display_order,s.id) rownum,
      jsonb_build_object('id',s.id,'displayOrder',s.display_order,'title',s.title,'description',s.description,'blocks',s.blocks,
        'referenceBindings',coalesce((SELECT jsonb_object_agg(r.local_id,jsonb_build_object(
          'targetId',r.target_id,'sourceRequired',r.source_required,'collectionId',r.source_list_id,
          'recommendationId',r.source_recommendation_id,'category',linked.category))
          FROM public.guide_entry_refs r LEFT JOIN public.recommendations linked ON linked.id=r.source_recommendation_id
          WHERE r.section_id=s.id),'{}'::jsonb)) data
      FROM public.guide_sections s WHERE s.collection_id=c.id AND s.archived_at IS NULL
      AND (after_order IS NULL OR s.display_order>after_order)
      ORDER BY s.display_order,s.id LIMIT 16) bounded
 ) page WHERE t.id=trip_id AND (p.account_id=t.account_id OR p.editor)
$$;

CREATE OR REPLACE FUNCTION public.phase1_policy(k text,parent uuid,uid text,sid text,proof bytea)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE t public.content_targets%ROWTYPE; p public.resource_access%ROWTYPE;
  acct public.creator_accounts%ROWTYPE; aid uuid; cat text; version bigint;
  published boolean; eligible boolean; legacy boolean; visible boolean; discoverable boolean;
  owns boolean:=false; via_link boolean:=false; edits boolean:=false; views boolean:=false;
BEGIN
  IF NOT EXISTS(SELECT FROM public.phase1_policy_state WHERE mode='enforce') THEN RETURN NULL; END IF;
  SELECT * INTO t FROM public.content_targets WHERE
    (k='target' AND id=parent) OR (k='profile' AND profile_id=parent)
    OR (k='collection' AND collection_id=parent) OR (k='recommendation' AND recommendation_id=parent);
  IF NOT FOUND OR t.kind='entity' THEN RETURN NULL; END IF;
  SELECT * INTO p FROM public.resource_access WHERE target_id=t.id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  published:=p.published_at IS NOT NULL;
  IF t.kind='profile' THEN
    aid:=t.profile_id;
  ELSIF t.kind='trip' THEN
    SELECT account_id,'guides',p.audience='public' INTO aid,cat,legacy FROM public.trips WHERE id=t.trip_id;
  ELSIF t.kind='collection' THEN
    SELECT account_id,category,visibility='public' AND publication_state='published'
      INTO aid,cat,legacy FROM public.collections WHERE id=t.collection_id AND archived_at IS NULL AND NOT is_sample;
  ELSE
    SELECT r.account_id,r.category,r.publication_state='published' INTO aid,cat,legacy
      FROM public.recommendations r WHERE r.id=t.recommendation_id AND r.archived_at IS NULL AND NOT r.is_sample
      AND public.phase1_public('entity',r.entity_id);
  END IF;
  SELECT * INTO acct FROM public.creator_accounts WHERE id=aid AND status='active';
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF t.kind='profile' THEN legacy:=acct.public_profile AND acct.onboarding_status='complete'; END IF;
  IF legacy IS DISTINCT FROM (p.audience='public') THEN RETURN NULL; END IF;
  IF uid IS NOT NULL THEN
    SELECT s.session_version INTO version FROM public.auth_session s
      JOIN public.user_security_state u ON u.user_id=s.user_id AND u.session_version=s.session_version
      WHERE s.user_id=uid AND s.id=sid AND u.blocked_at IS NULL
      AND NOT EXISTS(SELECT FROM public.initial_account_bindings b JOIN public.creator_accounts a ON a.id=b.account_id
        WHERE b.user_id=s.user_id AND a.status<>'active')
      AND s.expires_at>(clock_timestamp() AT TIME ZONE 'UTC')
      AND EXISTS(SELECT FROM public.auth_account g WHERE g.user_id=s.user_id AND g.provider_id='google');
    IF NOT FOUND THEN RETURN NULL; END IF;
    owns:=EXISTS(SELECT FROM public.initial_account_bindings b JOIN public.account_memberships m
      ON m.user_id=b.user_id AND m.account_id=b.account_id WHERE b.user_id=uid AND b.account_id=aid AND m.role='owner');
    IF p.audience='invited' THEN
      SELECT coalesce(bool_or(g.role='editor'),false),count(*)>0 INTO edits,views
        FROM public.access_grants g JOIN public.invitations i ON i.id=g.invitation_id AND i.state='accepted'
        WHERE g.target_id=t.id AND g.user_id=uid AND g.revoked_at IS NULL;
      IF t.kind='trip' AND published AND EXISTS(SELECT FROM public.participations att
        WHERE att.target_id=t.id AND att.user_id=uid AND att.state='confirmed') THEN views:=true; END IF;
    END IF;
  END IF;
  eligible:=EXISTS(SELECT FROM public.content_targets x JOIN public.resource_access a ON a.target_id=x.id
                   WHERE x.profile_id=aid AND (a.audience='public')=(acct.public_profile AND acct.onboarding_status='complete'))
    AND (NOT EXISTS(SELECT FROM public.profile_editions WHERE account_id=aid)
      OR EXISTS(SELECT FROM public.profile_editions WHERE account_id=aid AND status='published'));
  IF NOT eligible THEN RETURN NULL; END IF;
  discoverable:=acct.onboarding_status='complete' AND acct.public_profile
    AND public.phase1_public('profile',aid)
    AND (cat IS NULL OR EXISTS(SELECT FROM public.account_category_settings WHERE account_id=aid AND category=cat AND is_public));
  visible:=legacy AND published AND discoverable;
  IF visible AND t.kind='recommendation' THEN
    visible:=EXISTS(SELECT FROM public.collection_items i JOIN public.collections c ON c.id=i.collection_id
      WHERE i.recommendation_id=t.recommendation_id AND c.archived_at IS NULL AND NOT c.is_sample
      AND c.visibility='public' AND c.publication_state='published' AND public.phase1_public('collection',c.id));
  END IF;
  via_link:=p.audience='link' AND published AND EXISTS(
    SELECT FROM public.share_links WHERE target_id=t.id AND digest=proof AND revoked_at IS NULL);
  IF NOT (owns OR edits OR (views AND published) OR via_link OR visible) THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('targetId',t.id,'revision',p.revision,'audience',p.audience,
    'published',published,'kind',t.kind,'parentId',coalesce(t.collection_id,t.profile_id,t.recommendation_id,t.trip_id),
    'ownerId',aid,'category',cat,'owner',owns,'editor',edits,'viewer',views,'linked',via_link,
    'sessionVersion',version,'publiclyVisible',visible,'discoverable',discoverable);
END $$;

CREATE OR REPLACE FUNCTION public.phase1_change_access(t uuid,uid text,sid text,expected bigint,scope text,released boolean)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE facts jsonb; parent uuid; rev bigint;
BEGIN
  facts:=public.phase1_policy('target',t,uid,sid,NULL);
  IF (facts->>'owner')::boolean IS NOT TRUE THEN RETURN NULL; END IF;
  parent:=(facts->>'parentId')::uuid;
  PERFORM FROM public.creator_accounts WHERE id=(facts->>'ownerId')::uuid FOR UPDATE;
  IF facts->>'kind'='trip' THEN
    PERFORM FROM public.trips WHERE id=parent FOR UPDATE;
  ELSIF facts->>'kind'='collection' THEN
    PERFORM FROM public.collections WHERE id=parent FOR UPDATE;
  ELSIF facts->>'kind'='recommendation' THEN
    PERFORM FROM public.recommendations WHERE id=parent FOR UPDATE;
  END IF;
  SELECT revision INTO rev FROM public.resource_access WHERE target_id=t FOR UPDATE;
  facts:=public.phase1_policy('target',t,uid,sid,NULL);
  IF (facts->>'owner')::boolean IS NOT TRUE THEN RETURN NULL; END IF;
  IF rev IS DISTINCT FROM expected OR scope NOT IN ('public','private','link','invited')
     OR scope IS NULL OR released IS NULL OR (scope IN ('link','public') AND NOT released)
     OR (facts->>'kind'='profile' AND released AND NOT EXISTS(
       SELECT FROM public.creator_accounts WHERE id=parent AND onboarding_status='complete'))
  THEN RAISE EXCEPTION 'Access conflict' USING ERRCODE='P4090'; END IF;
  IF scope<>facts->>'audience' THEN
    UPDATE public.share_links SET revoked_at=clock_timestamp() WHERE target_id=t AND revoked_at IS NULL;
    UPDATE public.access_grants SET revoked_at=clock_timestamp() WHERE target_id=t AND revoked_at IS NULL;
    UPDATE public.invitations SET state='revoked',token_digest=NULL,address_ciphertext=NULL
      WHERE target_id=t AND state='pending';
  END IF;
  UPDATE public.resource_access SET audience=scope,managed=true,
    published_at=CASE WHEN released THEN coalesce(published_at,now()) END WHERE target_id=t;
  -- Parent trigger advances policy revision exactly once, even for a change
  -- between two audiences with identical legacy fields.
  IF facts->>'kind'='trip' THEN
    UPDATE public.resource_access SET revision=revision+1 WHERE target_id=t;
  ELSIF facts->>'kind'='collection' THEN
    UPDATE public.collections SET visibility=CASE WHEN scope='public' THEN 'public' ELSE 'private' END,
      publication_state=CASE WHEN scope='public' THEN 'published' ELSE 'draft' END,
      pin_order=CASE WHEN scope='public' THEN pin_order END,revision=revision+1,updated_at=now() WHERE id=parent;
  ELSIF facts->>'kind'='recommendation' THEN
    UPDATE public.recommendations SET publication_state=CASE WHEN scope='public' THEN 'published' ELSE 'draft' END,
      revision=revision+1,updated_at=now() WHERE id=parent;
  ELSE
    UPDATE public.creator_accounts SET public_profile=(scope='public'),revision=revision+1,updated_at=now() WHERE id=parent;
  END IF;
  RETURN (SELECT revision FROM public.resource_access WHERE target_id=t);
END $$;


CREATE OR REPLACE FUNCTION public.phase1_share(op text,uid text,sid text,ref uuid,data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  t uuid;
  publisher uuid;
  parent uuid;
  title_text text;
  actor_email text;
  facts jsonb;
  access_row public.resource_access%ROWTYPE;
  link_row public.share_links%ROWTYPE;
  inv public.invitations%ROWTYPE;
  stamp timestamptz;
  actor_owns boolean;
  writing boolean;
  result jsonb;
BEGIN
  IF op IS NULL OR ref IS NULL OR jsonb_typeof(data) IS DISTINCT FROM 'object'
     OR op NOT IN ('issue','rotate','revoke','exchange','current','mine','lookup','invite','list',
                   'resend','accept','decline','cancel','revoke-grant','preview','surrender','status') THEN RETURN NULL; END IF;

  IF op='exchange' THEN
    SELECT * INTO link_row FROM public.share_links WHERE target_id=ref
      AND digest=decode(data->>'digest','hex') AND revoked_at IS NULL;
    IF NOT FOUND THEN RETURN NULL; END IF;
    facts:=public.phase1_policy('target',ref,NULL,NULL,link_row.digest);
    IF coalesce(facts->>'kind','') NOT IN ('collection','trip') OR (facts->>'linked')::boolean IS NOT TRUE THEN RETURN NULL; END IF;
    RETURN jsonb_build_object('id',link_row.id,'version',link_row.key_version);
  END IF;

  SELECT lower(btrim(u.email)) INTO actor_email FROM public.auth_user u
    JOIN public.auth_session s ON s.user_id=u.id AND s.id=sid
    JOIN public.user_security_state st ON st.user_id=u.id AND st.session_version=s.session_version
    WHERE u.id=uid AND st.blocked_at IS NULL AND s.expires_at>(clock_timestamp() AT TIME ZONE 'UTC')
      AND (u.email_verified OR op NOT IN ('preview','accept','decline'))
      AND EXISTS(SELECT FROM public.auth_account g WHERE g.user_id=u.id AND g.provider_id='google')
      AND NOT EXISTS(SELECT FROM public.initial_account_bindings b JOIN public.creator_accounts a ON a.id=b.account_id
        WHERE b.user_id=u.id AND a.status<>'active');
  IF NOT FOUND THEN RETURN NULL; END IF;

  IF op IN ('issue','rotate','revoke','current','invite','list','mine') THEN t:=ref;
  ELSE
    SELECT target_id INTO t FROM public.invitations WHERE id=ref;
    IF NOT FOUND THEN RETURN NULL; END IF;
    -- Internal lock planning only. Never expose this lookup as a route.
    IF op='lookup' THEN RETURN jsonb_build_object('targetId',t); END IF;
  END IF;
  writing:=op NOT IN ('current','list','mine','preview','status');
  SELECT coalesce(c.account_id,tr.account_id),coalesce(c.id,tr.itinerary_id) INTO publisher,parent
    FROM public.content_targets x LEFT JOIN public.collections c ON c.id=x.collection_id
    LEFT JOIN public.trips tr ON tr.id=x.trip_id WHERE x.id=t AND x.kind IN ('collection','trip');
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF writing THEN
    IF NOT EXISTS(SELECT FROM public.command_receipts WHERE action_id=(data->>'actionId')::uuid
       AND user_id=uid AND status='pending' AND xmin=pg_current_xact_id()::xid AND expires_at>clock_timestamp())
      THEN RETURN NULL; END IF;
    PERFORM FROM public.creator_accounts WHERE id=publisher FOR UPDATE;
    PERFORM FROM public.collections WHERE id=parent FOR UPDATE;
    PERFORM FROM public.resource_access WHERE target_id=t FOR UPDATE;
    IF op IN ('resend','accept','decline','cancel','revoke-grant','surrender') THEN
      PERFORM FROM public.invitations WHERE id=ref AND target_id=t FOR UPDATE;
    END IF;
  END IF;
  SELECT * INTO access_row FROM public.resource_access WHERE target_id=t;
  IF NOT FOUND THEN RETURN NULL; END IF;
  facts:=public.phase1_policy('target',t,uid,sid,NULL);
  actor_owns:=coalesce((facts->>'owner')::boolean,false);
  IF op='mine' THEN
    IF actor_owns OR (facts->>'viewer')::boolean IS NOT TRUE THEN RETURN '[]'::jsonb; END IF;
    RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',g.invitation_id,'role',g.role) ORDER BY g.role),'[]'::jsonb)
      FROM public.access_grants g JOIN public.invitations i ON i.id=g.invitation_id AND i.state='accepted'
      WHERE g.target_id=t AND g.user_id=uid AND g.revoked_at IS NULL);
  END IF;
  IF op IN ('preview','accept','decline') THEN
    -- A pending recipient has no grant yet. Recheck the publisher, edition
    -- and publication mirror without using a forged owner session.
    SELECT CASE WHEN access_row.published_at IS NULL THEN 'Private draft' ELSE c.title END INTO title_text FROM public.collections c
      JOIN public.creator_accounts a ON a.id=c.account_id AND a.status='active'
      JOIN public.content_targets x ON x.profile_id=a.id
      JOIN public.resource_access p ON p.target_id=x.id
      WHERE c.id=parent AND c.account_id=publisher AND c.archived_at IS NULL AND NOT c.is_sample
        AND NOT (c.visibility='public' AND c.publication_state='published')
        AND (p.audience='public')=(a.public_profile AND a.onboarding_status='complete')
        AND (NOT EXISTS(SELECT FROM public.profile_editions WHERE account_id=a.id)
          OR EXISTS(SELECT FROM public.profile_editions WHERE account_id=a.id AND status='published'))
        AND EXISTS(SELECT FROM public.phase1_policy_state WHERE mode='enforce');
    IF NOT FOUND OR actor_owns OR actor_email IS NULL OR actor_email IS DISTINCT FROM data->>'email' THEN RETURN NULL; END IF;
  ELSIF NOT actor_owns AND op NOT IN ('surrender','status') THEN RETURN NULL;
  END IF;
  IF op IN ('issue','rotate','revoke','invite','resend')
     AND access_row.revision IS DISTINCT FROM (data->>'expectedRevision')::bigint THEN
    RAISE EXCEPTION 'Stale sharing settings' USING ERRCODE='P4090';
  END IF;
  stamp:=clock_timestamp();

  IF op IN ('current','issue','rotate','revoke') THEN
    IF access_row.audience<>'link' OR access_row.published_at IS NULL THEN RETURN NULL; END IF;
    SELECT * INTO link_row FROM public.share_links WHERE target_id=t AND revoked_at IS NULL;
    IF NOT FOUND AND op<>'issue' THEN RETURN NULL; END IF;
    IF op IN ('rotate','revoke') THEN
      UPDATE public.share_links SET revoked_at=stamp WHERE id=link_row.id;
    END IF;
    IF op='rotate' OR link_row.id IS NULL THEN
      INSERT INTO public.share_links(id,target_id,digest,key_version,issued_at)
        VALUES((data->>'id')::uuid,t,decode(data->>'digest','hex'),(data->>'version')::integer,stamp)
        RETURNING * INTO link_row;
    END IF;
    RETURN jsonb_build_object('id',link_row.id,'version',link_row.key_version);
  END IF;

  IF access_row.audience<>'invited' THEN RETURN NULL; END IF;
  IF op='list' THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('id',q.id,'role',q.role,'state',q.status,
        'expiresAt',q.expires_at,'generation',q.generation,'version',q.key_version,
        'ciphertext',CASE WHEN q.status IN ('accepted','pending') THEN encode(q.address_ciphertext,'hex') END)
        ORDER BY q.id),'[]'::jsonb) INTO result
      FROM (SELECT i.*, CASE WHEN i.state='pending' AND i.expires_at<=stamp THEN 'expired'
              WHEN i.state='accepted' AND (g.invitation_id IS NULL OR g.revoked_at IS NOT NULL) THEN 'revoked'
              ELSE i.state END AS status
            FROM public.invitations i LEFT JOIN public.access_grants g ON g.invitation_id=i.id
            WHERE i.target_id=t AND (data->>'after' IS NULL OR i.id>(data->>'after')::uuid)
            ORDER BY i.id LIMIT 50) q;
    RETURN result;
  END IF;

  IF op<>'invite' THEN
    SELECT * INTO inv FROM public.invitations WHERE id=ref AND target_id=t;
    IF NOT FOUND THEN RETURN NULL; END IF;
  END IF;
  IF op IN ('invite','resend') THEN
    IF (data->>'targetId')::uuid IS DISTINCT FROM t OR data->>'role' IS NULL
       OR data->>'role' NOT IN ('editor','viewer')
       OR (data->>'role'='viewer' AND access_row.published_at IS NULL)
       OR octet_length(decode(data->>'ciphertext','hex')) NOT BETWEEN 1 AND 4096 THEN RETURN NULL; END IF;
    IF op='invite' THEN
      IF (data->>'generation')::integer IS DISTINCT FROM 1 THEN RETURN NULL; END IF;
      UPDATE public.invitations SET state='expired',address_ciphertext=NULL,token_digest=NULL
        WHERE target_id=t AND role=data->>'role' AND state='pending' AND expires_at<=stamp
          AND address_digest=decode(data->>'addressDigest','hex');
      IF EXISTS(SELECT FROM public.invitations i LEFT JOIN public.access_grants g ON g.invitation_id=i.id
         WHERE i.target_id=t AND i.role=data->>'role' AND i.address_digest=decode(data->>'addressDigest','hex')
         AND (i.state='pending' OR (g.invitation_id IS NOT NULL AND g.revoked_at IS NULL))) THEN
        RAISE EXCEPTION 'Existing invitation' USING ERRCODE='P4090';
      END IF;
      INSERT INTO public.invitations(id,target_id,role,address_digest,address_ciphertext,key_version,
          token_digest,issued_at,expires_at)
        VALUES((data->>'id')::uuid,t,data->>'role',decode(data->>'addressDigest','hex'),
          decode(data->>'ciphertext','hex'),(data->>'version')::integer,decode(data->>'tokenDigest','hex'),
          stamp,stamp+interval '336 hours') RETURNING * INTO inv;
    ELSE
      IF inv.state<>'pending' OR inv.issued_at>stamp OR inv.expires_at<=stamp
         OR ref IS DISTINCT FROM (data->>'id')::uuid OR inv.role IS DISTINCT FROM data->>'role'
         OR inv.address_digest IS DISTINCT FROM decode(data->>'addressDigest','hex')
         OR inv.token_digest IS NOT DISTINCT FROM decode(data->>'tokenDigest','hex')
         OR inv.generation+1 IS DISTINCT FROM (data->>'generation')::integer THEN RETURN NULL; END IF;
      UPDATE public.invitations SET generation=generation+1,issued_at=stamp,expires_at=stamp+interval '336 hours',
         key_version=(data->>'version')::integer,address_ciphertext=decode(data->>'ciphertext','hex'),
         token_digest=decode(data->>'tokenDigest','hex') WHERE id=ref RETURNING * INTO inv;
    END IF;
  ELSIF op IN ('preview','accept','decline') THEN
    IF inv.state<>'pending' OR inv.issued_at>stamp OR inv.expires_at<=stamp
       OR (inv.role='viewer' AND access_row.published_at IS NULL)
       OR inv.token_digest IS DISTINCT FROM decode(data->>'tokenDigest','hex')
       OR inv.address_digest IS DISTINCT FROM decode(data->>'addressDigest','hex') THEN RETURN NULL; END IF;
    IF op='accept' THEN
      UPDATE public.invitations SET state='accepted',accepted_by=uid,token_digest=NULL
        WHERE id=ref RETURNING * INTO inv;
      INSERT INTO public.access_grants(invitation_id,target_id,role,user_id,granted_at)
        VALUES(ref,t,inv.role,uid,stamp) ON CONFLICT DO NOTHING;
      IF NOT FOUND THEN RAISE EXCEPTION 'Existing grant' USING ERRCODE='P4090'; END IF;
    ELSIF op='decline' THEN
      UPDATE public.invitations SET state='declined',address_ciphertext=NULL,token_digest=NULL
        WHERE id=ref RETURNING * INTO inv;
    END IF;
  ELSIF op='status' THEN
    IF NOT actor_owns AND (inv.accepted_by IS DISTINCT FROM uid OR inv.state<>'accepted') THEN RETURN NULL; END IF;
    IF inv.state='pending' AND inv.expires_at<=stamp THEN inv.state:='expired'; END IF;
    IF inv.state='accepted' AND NOT EXISTS(SELECT FROM public.access_grants WHERE invitation_id=ref AND revoked_at IS NULL)
      THEN inv.state:='revoked'; END IF;
  ELSIF (op='cancel' AND inv.state<>'pending') OR (op='revoke-grant' AND inv.state<>'accepted') THEN
    RAISE EXCEPTION 'Changed invitation state' USING ERRCODE='P4090';
  ELSIF op='cancel' AND inv.state='pending' THEN
    UPDATE public.invitations SET state='revoked',address_ciphertext=NULL,token_digest=NULL
      WHERE id=ref RETURNING * INTO inv;
  ELSIF op IN ('revoke-grant','surrender') AND inv.state='accepted' THEN
    UPDATE public.access_grants SET revoked_at=stamp WHERE invitation_id=ref AND revoked_at IS NULL
      AND (op='revoke-grant' OR user_id=uid);
    IF NOT FOUND THEN RETURN NULL; END IF;
    UPDATE public.invitations SET address_ciphertext=NULL WHERE id=ref;
    inv.state:='revoked';
  ELSE RETURN NULL;
  END IF;
  result:=jsonb_build_object('id',inv.id,'targetId',t,'generation',inv.generation,
      'role',inv.role,'state',inv.state,'expiresAt',inv.expires_at);
  IF op='preview' THEN result:=result||jsonb_build_object('title',title_text); END IF;
  RETURN result;
END $$;


CREATE OR REPLACE FUNCTION public.phase1_lock_seat_context(t uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE ctx record; profile uuid;
BEGIN
 PERFORM FROM public.trips WHERE target_id=t FOR SHARE;
 IF FOUND THEN
  PERFORM FROM public.resource_access WHERE target_id=t FOR SHARE;
  RETURN;
 END IF;
 SELECT r.id,r.account_id,r.offering_id,r.offering_target,r.target_id,p.session_id INTO ctx
 FROM public.participation_targets p LEFT JOIN public.experience_sessions s ON s.id=p.session_id
 JOIN public.experience_runs r ON r.id=coalesce(p.run_id,s.run_id) WHERE p.target_id=t;
 IF NOT FOUND THEN RETURN; END IF;
 PERFORM FROM public.initial_account_bindings b JOIN public.account_memberships m USING(account_id,user_id)
   JOIN public.user_security_state u ON u.user_id=b.user_id JOIN public.creator_accounts a ON a.id=b.account_id
   WHERE b.account_id=ctx.account_id FOR SHARE OF b,m,u,a;
 PERFORM FROM public.account_category_settings WHERE account_id=ctx.account_id AND category='experiences' FOR SHARE;
 PERFORM FROM public.experience_offerings o JOIN public.experience_entity_details d ON d.entity_id=o.entity_id
   WHERE o.id=ctx.offering_id FOR SHARE OF o,d;
 PERFORM FROM public.experience_offerings o JOIN public.experience_assignments x ON x.id=o.assignment_id
   WHERE o.id=ctx.offering_id FOR SHARE OF x;
 PERFORM FROM public.experience_runs WHERE id=ctx.id FOR SHARE;
 PERFORM FROM public.experience_sessions WHERE id=ctx.session_id FOR SHARE;
 SELECT id INTO profile FROM public.content_targets WHERE profile_id=ctx.account_id;
 PERFORM FROM public.resource_access WHERE target_id IN (profile,ctx.offering_target,ctx.target_id,t)
   ORDER BY target_id FOR SHARE;
END $$;


CREATE OR REPLACE FUNCTION public.phase1_seat_facts(t uuid) RETURNS TABLE(
 access_revision bigint,audience text,published boolean,eligible boolean,owner_login text,schedule_revision bigint,account_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT policy.revision,policy.audience,
   coalesce(policy.published_at<=statement_timestamp() AND rp.published_at<=statement_timestamp()
     AND op.published_at<=statement_timestamp(),false),
   coalesce(a.status='active' AND u.blocked_at IS NULL AND d.archived_at IS NULL
     AND (o.assignment_id IS NULL OR (x.provider_id=o.account_id AND x.status='assigned'))
     AND (s.venue_id IS NOT NULL OR r.venue_id IS NOT NULL
       OR EXISTS(SELECT FROM public.restricted_logistics WHERE target_id IN (t,r.target_id))
       OR EXISTS(SELECT FROM public.experience_locations WHERE parent_id=o.target_id AND role='venue'))
     AND CASE policy.audience
       WHEN 'public' THEN rp.audience='public' AND op.audience='public' AND a.public_profile AND a.onboarding_status='complete'
         AND EXISTS(SELECT FROM public.account_category_settings WHERE account_id=a.id AND category='experiences' AND is_public)
         AND EXISTS(SELECT FROM public.content_targets c JOIN public.resource_access v ON v.target_id=c.id
           WHERE c.profile_id=a.id AND v.audience='public' AND v.published_at<=statement_timestamp())
       WHEN 'invited' THEN rp.audience IN ('invited','public') AND op.audience IN ('invited','public')
       ELSE false END,false),
   b.user_id,r.revision,a.id
 FROM public.participation_targets p LEFT JOIN public.experience_sessions s ON s.id=p.session_id
 JOIN public.experience_runs r ON r.id=coalesce(p.run_id,s.run_id)
 JOIN public.experience_offerings o ON o.id=r.offering_id
 JOIN public.experience_entity_details d ON d.entity_id=o.entity_id
 LEFT JOIN public.experience_assignments x ON x.id=o.assignment_id
 JOIN public.creator_accounts a ON a.id=o.account_id
 JOIN public.initial_account_bindings b ON b.account_id=a.id
 JOIN public.account_memberships m ON m.account_id=a.id AND m.user_id=b.user_id AND m.role='owner'
 JOIN public.user_security_state u ON u.user_id=b.user_id
 JOIN public.resource_access policy ON policy.target_id=p.target_id
 JOIN public.resource_access rp ON rp.target_id=r.target_id
 JOIN public.resource_access op ON op.target_id=o.target_id
 WHERE p.target_id=t AND ((p.run_id=r.id AND r.mode='cohort') OR (p.session_id=s.id AND s.mode='drop_in'))
 UNION ALL
 SELECT access.revision,access.audience,coalesce(access.published_at<=statement_timestamp(),false),
  coalesce(a.status='active' AND state.blocked_at IS NULL AND tr.starts_at IS NOT NULL
    AND CASE access.audience WHEN 'public' THEN public.phase1_public('profile',a.id)
      AND EXISTS(SELECT FROM public.account_category_settings WHERE account_id=a.id AND category='guides' AND is_public)
      WHEN 'invited' THEN true ELSE false END,false),
  b.user_id,tr.revision,a.id
 FROM public.participation_targets p JOIN public.trips tr ON tr.id=p.trip_id
 JOIN public.resource_access access ON access.target_id=p.target_id
 JOIN public.creator_accounts a ON a.id=tr.account_id
 JOIN public.initial_account_bindings b ON b.account_id=a.id
 JOIN public.account_memberships m ON m.account_id=a.id AND m.user_id=b.user_id AND m.role='owner'
 JOIN public.user_security_state state ON state.user_id=b.user_id
 WHERE p.target_id=t
$$;

CREATE FUNCTION public.phase1_trip_summary(target uuid,uid text,sid text,proof bytea,public_only boolean)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('title',tr.title,'category','trips','handle',acct.handle,
   'startDate',tr.start_date,'endDate',tr.end_date,'timeZone',tr.departure_zone,'startsAt',tr.starts_at,
   'departureOffset',tr.departure_offset,'targetId',tr.target_id,'revision',tr.revision,'cancelled',tr.cancelled_at IS NOT NULL,
   'audience',p.scope->>'audience','published',(p.scope->>'published')::boolean,
   'accessRevision',(p.scope->>'revision')::bigint,'owner',coalesce((p.scope->>'owner')::boolean,false),
   'mode',coalesce(pool.mode,'view'),'capacity',pool.capacity,
   'openForParticipation',coalesce(pool.status='active' AND NOT pool.admissions_paused
      AND pool.cutoff_at>statement_timestamp() AND pool.mode<>'view'
      AND (pool.capacity IS NULL OR pool.capacity>(SELECT count(*) FROM public.participations q
        WHERE q.target_id=tr.target_id AND q.state='confirmed')),false),
   'grants',CASE WHEN uid IS NULL OR public_only THEN '[]'::jsonb
     ELSE public.phase1_share('mine',uid,sid,target,'{}'::jsonb) END,
   'items',coalesce((SELECT jsonb_agg(jsonb_build_object('id',gs.id,'title',
      coalesce(nullif(gs.title,''),'Day '||(gs.display_order+1))) ORDER BY gs.display_order)
     FROM public.guide_sections gs WHERE gs.collection_id=tr.itinerary_id AND gs.archived_at IS NULL),'[]'::jsonb))
 FROM public.trips tr JOIN public.creator_accounts acct ON acct.id=tr.account_id
 LEFT JOIN public.participation_targets pool ON pool.trip_id=tr.id
 CROSS JOIN LATERAL (SELECT public.phase1_policy('target',target,uid,sid,proof) scope OFFSET 0) p
 WHERE tr.target_id=target AND CASE WHEN public_only THEN (p.scope->>'publiclyVisible')::boolean
  WHEN proof IS NOT NULL THEN (p.scope->>'linked')::boolean ELSE
  (p.scope->>'owner')::boolean OR (p.scope->>'editor')::boolean OR
  ((p.scope->>'viewer')::boolean AND (p.scope->>'published')::boolean) END
$$;

CREATE FUNCTION public.phase1_configure_trip_pool(target uuid,uid text,sid text,action uuid,
  expected bigint,expected_access bigint,next_mode text,next_capacity integer)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE facts jsonb; trip public.trips%ROWTYPE; pool public.participation_targets%ROWTYPE;
BEGIN
 IF NOT EXISTS(SELECT FROM public.command_receipts r WHERE r.action_id=action AND r.user_id=uid
   AND r.operation='trip.participation' AND r.scope_id=target AND r.status='pending'
   AND r.xmin=pg_current_xact_id()::xid) THEN RETURN NULL; END IF;
 SELECT * INTO trip FROM public.trips WHERE target_id=target FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM FROM public.resource_access WHERE target_id=target FOR SHARE;
 facts:=public.phase1_policy('target',target,uid,sid,NULL);
 IF (facts->>'owner')::boolean IS NOT TRUE THEN RETURN NULL; END IF;
 SELECT * INTO pool FROM public.participation_targets WHERE target_id=target FOR UPDATE;
 IF trip.revision IS DISTINCT FROM expected OR (facts->>'revision')::bigint IS DISTINCT FROM expected_access
   OR pool.target_id IS NULL OR trip.cancelled_at IS NOT NULL OR trip.starts_at<=clock_timestamp()
   OR next_mode NOT IN ('view','instant','request')
   OR EXISTS(SELECT FROM public.participations WHERE target_id=target AND state IN ('requested','confirmed'))
 THEN RAISE EXCEPTION 'Trip participation conflict' USING ERRCODE='P4090'; END IF;
 UPDATE public.participation_targets SET mode=next_mode,capacity=next_capacity,invites_enabled=(next_mode<>'view') WHERE target_id=target;
 UPDATE public.trips SET title=trip.title WHERE id=trip.id RETURNING revision INTO expected;
 RETURN expected;
END $$;

REVOKE ALL ON FUNCTION public.phase1_trip_summary(uuid,text,text,bytea,boolean),
 public.phase1_configure_trip_pool(uuid,text,text,uuid,bigint,bigint,text,integer) FROM PUBLIC,music_runtime;
GRANT EXECUTE ON FUNCTION public.phase1_trip_summary(uuid,text,text,bytea,boolean),
 public.phase1_configure_trip_pool(uuid,text,text,uuid,bigint,bigint,text,integer) TO music_runtime;

CREATE OR REPLACE FUNCTION public.phase1_protect_commitment_visibility() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF OLD.audience IN ('invited','public') AND OLD.published_at IS NOT NULL
    AND (NEW.audience IN ('private','link') OR NEW.published_at IS NULL)
    AND (EXISTS(
      SELECT FROM public.trips tr JOIN public.content_targets ct ON ct.id=OLD.target_id
      WHERE (tr.target_id=ct.id OR tr.account_id=ct.profile_id)
       AND (EXISTS(SELECT FROM public.participations att WHERE att.target_id=tr.target_id
              AND att.state IN ('confirmed','requested'))
         OR EXISTS(SELECT FROM public.invitations i WHERE i.participant_target_id=tr.target_id
              AND i.state='pending' AND i.expires_at>clock_timestamp()))
    ) OR EXISTS(
      SELECT FROM public.content_targets ct
      JOIN public.experience_runs r ON (r.target_id=ct.id OR r.offering_target=ct.id OR r.account_id=ct.profile_id
        OR EXISTS(SELECT FROM public.experience_sessions s WHERE s.run_id=r.id AND s.target_id=ct.id))
      JOIN public.participation_targets p ON p.target_id=r.target_id OR EXISTS(
        SELECT FROM public.experience_sessions s WHERE s.run_id=r.id AND s.target_id=p.target_id
          AND (ct.session_id IS NULL OR s.id=ct.session_id))
      WHERE ct.id=OLD.target_id AND (
        EXISTS(SELECT FROM public.participations att WHERE att.target_id=p.target_id AND att.state IN ('confirmed','requested'))
        OR EXISTS(SELECT FROM public.invitations i WHERE i.participant_target_id=p.target_id
                   AND i.state='pending' AND i.expires_at>clock_timestamp()))
    ))
 THEN RAISE EXCEPTION 'Resolve participation before hiding dates' USING ERRCODE='P4090'; END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.phase1_timeline(
  uid text, sid text, email text, address_digest bytea, scope uuid, as_of timestamptz,
  after_bucket integer, after_time timestamptz, after_target uuid, page_size integer
) RETURNS TABLE(
  target_id uuid, run_id uuid, offering_id uuid, starts_at timestamptz, ends_at timestamptz,
  zone text, title text, cancelled boolean, organizer boolean, editor boolean, viewer boolean,
  state text, invite_id uuid, expires_at timestamptz, show_details boolean, bucket integer, sort_at timestamptz
) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
WITH login AS MATERIALIZED (
  SELECT u.id, (u.email_verified AND u.email = $3) AS recipient_matches
  FROM public.auth_session s
  JOIN public.auth_user u ON u.id = s.user_id
  JOIN public.user_security_state st ON st.user_id = u.id AND st.session_version = s.session_version
  WHERE u.id = $1 AND s.id = $2 AND st.blocked_at IS NULL
    AND $10 BETWEEN 1 AND 51
    AND EXISTS (SELECT FROM public.phase1_policy_state WHERE mode='enforce')
    AND s.expires_at > (statement_timestamp() AT TIME ZONE 'UTC')
    AND EXISTS (SELECT FROM public.auth_account g WHERE g.user_id = u.id AND g.provider_id = 'google')
    AND NOT EXISTS (
      SELECT FROM public.initial_account_bindings b JOIN public.creator_accounts a ON a.id = b.account_id
      WHERE b.user_id = u.id AND a.status <> 'active'
    )
), owner_account AS MATERIALIZED (
  SELECT b.account_id
  FROM login JOIN public.initial_account_bindings b ON b.user_id = login.id
  JOIN public.account_memberships m ON m.account_id = b.account_id AND m.user_id = b.user_id AND m.role = 'owner'
), organizer AS (
  SELECT r.target_id
  FROM owner_account a JOIN public.experience_offerings o ON o.account_id = a.account_id
  JOIN public.experience_runs r ON r.offering_id = o.id
  JOIN public.experience_entity_details d ON d.entity_id = o.entity_id AND d.archived_at IS NULL
  WHERE r.mode = 'cohort' AND (o.assignment_id IS NULL OR EXISTS (
    SELECT FROM public.experience_assignments x
    WHERE x.id = o.assignment_id AND x.provider_id = o.account_id AND x.status = 'assigned'
  ))
  UNION ALL
  SELECT s.target_id
  FROM owner_account a JOIN public.experience_offerings o ON o.account_id = a.account_id
  JOIN public.experience_sessions s ON s.offering_id = o.id
  JOIN public.experience_entity_details d ON d.entity_id = o.entity_id AND d.archived_at IS NULL
  WHERE s.mode = 'drop_in' AND (o.assignment_id IS NULL OR EXISTS (
    SELECT FROM public.experience_assignments x
    WHERE x.id = o.assignment_id AND x.provider_id = o.account_id AND x.status = 'assigned'
  ))
  UNION ALL
  SELECT tr.target_id FROM owner_account a JOIN public.trips tr ON tr.account_id=a.account_id
  WHERE tr.starts_at IS NOT NULL
), attendee AS (
  SELECT p.target_id, p.state, p.updated_at
  FROM login JOIN public.participations p ON p.user_id = login.id
), granted AS (
  SELECT g.target_id, bool_or(g.role = 'editor') AS editor, bool_or(g.role = 'viewer') AS viewer
  FROM login JOIN public.access_grants g ON g.user_id = login.id
  JOIN public.invitations i ON i.id = g.invitation_id AND i.state = 'accepted'
  JOIN public.resource_access policy ON policy.target_id = g.target_id
  WHERE g.revoked_at IS NULL AND policy.audience = 'invited'
  GROUP BY g.target_id
), invitee AS (
  SELECT DISTINCT ON (i.participant_target_id)
    i.participant_target_id AS target_id, i.id, i.expires_at
  FROM login JOIN public.invitations i ON login.recipient_matches AND i.address_digest = $4
  WHERE i.role = 'participant' AND i.state = 'pending'
    AND i.issued_at <= statement_timestamp() AND i.expires_at > statement_timestamp()
  ORDER BY i.participant_target_id, i.issued_at DESC, i.id
), candidates AS (
  SELECT organizer.target_id FROM organizer
  UNION SELECT attendee.target_id FROM attendee
  UNION SELECT granted.target_id FROM granted
  UNION SELECT invitee.target_id FROM invitee
), dated AS (
  SELECT c.target_id, r.id AS run_id, r.offering_id, r.starts_at, r.ends_at, r.details->'start'->>'zone' AS zone,
    o.overrides->>'title' AS title,
    r.cancelled_at IS NOT NULL AS cancelled
  FROM candidates c JOIN public.experience_runs r ON r.target_id = c.target_id
  JOIN public.experience_offerings o ON o.id = r.offering_id
  UNION ALL
  SELECT c.target_id, r.id, s.offering_id, s.starts_at, s.ends_at, s.details->'start'->>'zone',
    coalesce(s.details->>'title', o.overrides->>'title'),
    s.cancelled_at IS NOT NULL OR r.cancelled_at IS NOT NULL
  FROM candidates c JOIN public.experience_sessions s ON s.target_id = c.target_id
  JOIN public.experience_runs r ON r.id = s.run_id
  JOIN public.experience_offerings o ON o.id = s.offering_id
  UNION ALL
  SELECT c.target_id,tr.id,NULL::uuid,tr.starts_at,
    greatest(tr.starts_at,(tr.end_date+1)::timestamp AT TIME ZONE tr.departure_zone),
    tr.departure_zone,tr.title,tr.cancelled_at IS NOT NULL
  FROM candidates c JOIN public.trips tr ON tr.target_id=c.target_id
  WHERE tr.starts_at IS NOT NULL
), scoped AS (
  SELECT d.*, owner.target_id IS NOT NULL AS organizer, coalesce(ed.editor,false) AS editor,
    coalesce(ed.viewer AND f.published,false) AS viewer,
    att.state, att.updated_at, inv.id AS invite_id, inv.expires_at,
    coalesce(f.eligible AND f.published, false) AS visible
  FROM dated d
  LEFT JOIN organizer owner USING (target_id)
  LEFT JOIN attendee att USING (target_id)
  LEFT JOIN public.participation_targets p USING (target_id)
  LEFT JOIN LATERAL public.phase1_seat_facts(d.target_id) f ON true
  LEFT JOIN granted ed ON ed.target_id = d.target_id AND f.eligible
  LEFT JOIN invitee inv ON inv.target_id = d.target_id AND f.eligible AND f.published
    AND p.status = 'active' AND p.invites_enabled AND NOT p.admissions_paused
    AND p.cutoff_at > statement_timestamp()
  WHERE ($5::uuid IS NULL OR d.target_id = $5)
), authorized AS (
  SELECT *,
    CASE WHEN NOT show_details THEN 2 WHEN ends_at < $6::timestamptz THEN 1 ELSE 0 END AS bucket,
    CASE WHEN NOT show_details THEN date_trunc('milliseconds',updated_at) WHEN ends_at < $6::timestamptz THEN to_timestamp(-extract(epoch FROM starts_at)) ELSE starts_at END AS sort_at
  FROM (SELECT *, organizer OR editor OR viewer OR (visible AND (coalesce(state IN ('requested','confirmed'),false) OR invite_id IS NOT NULL)) AS show_details FROM scoped) visible_rows
  WHERE organizer OR editor OR viewer OR state IS NOT NULL OR invite_id IS NOT NULL
)
SELECT target_id, CASE WHEN organizer THEN run_id END, CASE WHEN organizer THEN offering_id END,
  CASE WHEN show_details THEN starts_at END, CASE WHEN show_details THEN ends_at END,
  CASE WHEN show_details THEN zone END, CASE WHEN show_details THEN title END,
  cancelled, organizer, editor, viewer, state, invite_id, expires_at, show_details, bucket, sort_at
FROM authorized
WHERE $7::int IS NULL OR (bucket,sort_at,target_id) > ($7,$8::timestamptz,$9::uuid)
ORDER BY bucket,sort_at,target_id LIMIT $10
$$;

CREATE OR REPLACE FUNCTION public.phase1_participant_share(op text,uid text,sid text,ref uuid,data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  t uuid;
  title_text text;
  actor_email text;
  facts record;
  pool public.participation_targets%ROWTYPE;
  inv public.invitations%ROWTYPE;
  stamp timestamptz;
  actor_owns boolean;
  result jsonb;
BEGIN
  IF op IS NULL OR ref IS NULL OR jsonb_typeof(data) IS DISTINCT FROM 'object'
     OR op NOT IN ('owner','lookup','invite','list','resend','verify','accept','decline','cancel','preview','status')
  THEN RETURN NULL; END IF;
  IF op IN ('owner','invite','list') THEN t:=ref;
  ELSE
    SELECT participant_target_id INTO t FROM public.invitations WHERE id=ref;
  END IF;
  IF NOT EXISTS(SELECT FROM public.participation_targets WHERE target_id=t) THEN
    RETURN public.phase1_share(op,uid,sid,ref,data);
  END IF;

  SELECT lower(btrim(u.email)) INTO actor_email FROM public.auth_user u
    JOIN public.auth_session s ON s.user_id=u.id AND s.id=sid
    JOIN public.user_security_state st ON st.user_id=u.id AND st.session_version=s.session_version
    WHERE u.id=uid AND st.blocked_at IS NULL AND s.expires_at>(clock_timestamp() AT TIME ZONE 'UTC')
      AND (u.email_verified OR op NOT IN ('preview','verify','accept','decline'))
      AND EXISTS(SELECT FROM public.auth_account g WHERE g.user_id=u.id AND g.provider_id='google')
      AND NOT EXISTS(SELECT FROM public.initial_account_bindings b JOIN public.creator_accounts a ON a.id=b.account_id
        WHERE b.user_id=u.id AND a.status<>'active');
  IF NOT FOUND THEN RETURN NULL; END IF;


  IF op NOT IN ('owner','lookup','list','preview','status') THEN
    IF NOT EXISTS(SELECT FROM public.command_receipts WHERE action_id=(data->>'actionId')::uuid
       AND user_id=uid AND status='pending' AND xmin=pg_current_xact_id()::xid AND expires_at>clock_timestamp())
      THEN RETURN NULL; END IF;
    PERFORM public.phase1_lock_seat_context(t);
    IF op<>'invite' THEN
      PERFORM FROM public.invitations WHERE id=ref AND participant_target_id=t FOR UPDATE;
    END IF;
  END IF;

  SELECT * INTO facts FROM public.phase1_seat_facts(t);
  IF NOT FOUND THEN RETURN NULL; END IF;
  actor_owns:=coalesce(facts.owner_login=uid,false);
  IF op='lookup' THEN
    RETURN jsonb_build_object('targetId',t,'ownerId',facts.account_id,'ownerLogin',facts.owner_login);
  END IF;
  IF op IN ('preview','verify','accept','decline') THEN
    IF actor_owns OR actor_email IS NULL OR actor_email IS DISTINCT FROM data->>'email' THEN RETURN NULL; END IF;
  ELSIF NOT actor_owns AND op<>'status' THEN RETURN NULL;
  END IF;
  IF op='owner' THEN RETURN jsonb_build_object('ownerId',facts.account_id); END IF;

  SELECT * INTO STRICT pool FROM public.participation_targets WHERE target_id=t;
  stamp:=clock_timestamp();
  IF op IN ('invite','resend','preview','verify','accept','decline') AND
    (facts.eligible AND facts.published AND facts.audience IN ('public','invited')
      AND NOT pool.admissions_paused AND pool.invites_enabled AND pool.status='active' AND pool.cutoff_at>stamp) IS NOT TRUE
  THEN RETURN NULL; END IF;
  IF op IN ('invite','resend') AND facts.access_revision IS DISTINCT FROM (data->>'expectedRevision')::bigint THEN
    RAISE EXCEPTION 'Stale sharing settings' USING ERRCODE='P4090';
  END IF;

  IF op='list' THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('id',q.id,'role',q.role,'state',q.status,
        'expiresAt',q.expires_at,'generation',q.generation,'version',q.key_version,
        'ciphertext',CASE WHEN q.status IN ('accepted','pending') THEN encode(q.address_ciphertext,'hex') END)
        ORDER BY q.id),'[]'::jsonb) INTO result
      FROM (SELECT i.*, CASE WHEN i.state='pending' AND i.expires_at<=stamp THEN 'expired'
              WHEN i.state='accepted' AND p.user_id IS NULL THEN 'revoked'
              ELSE i.state END AS status
            FROM public.invitations i LEFT JOIN public.participations p ON p.target_id=t AND p.user_id=i.accepted_by
              AND p.state='confirmed' AND p.revision=i.attendance_revision
            WHERE i.participant_target_id=t AND (data->>'after' IS NULL OR i.id>(data->>'after')::uuid)
            ORDER BY i.id LIMIT 50) q;
    RETURN result;
  END IF;

  IF op<>'invite' THEN
    SELECT * INTO inv FROM public.invitations WHERE id=ref AND participant_target_id=t;
    IF NOT FOUND THEN RETURN NULL; END IF;
  END IF;
  IF op IN ('invite','resend') THEN
    IF (data->>'targetId')::uuid IS DISTINCT FROM t OR data->>'role' IS NULL
       OR data->>'role'<>'participant'
       OR octet_length(decode(data->>'ciphertext','hex')) NOT BETWEEN 1 AND 4096 THEN RETURN NULL; END IF;
    IF op='invite' THEN
      IF (data->>'generation')::integer IS DISTINCT FROM 1 THEN RETURN NULL; END IF;
      UPDATE public.invitations SET state='expired',address_ciphertext=NULL,token_digest=NULL
        WHERE target_id=t AND role=data->>'role' AND state='pending' AND expires_at<=stamp
          AND address_digest=decode(data->>'addressDigest','hex');
      IF EXISTS(SELECT FROM public.invitations i LEFT JOIN public.participations p ON p.target_id=t AND p.user_id=i.accepted_by
           AND p.state='confirmed' AND p.revision=i.attendance_revision
         WHERE i.target_id=t AND i.role=data->>'role' AND i.address_digest=decode(data->>'addressDigest','hex')
         AND (i.state='pending' OR p.user_id IS NOT NULL)) THEN
        RAISE EXCEPTION 'Existing invitation' USING ERRCODE='P4090';
      END IF;
      INSERT INTO public.invitations(id,target_id,role,address_digest,address_ciphertext,key_version,
          token_digest,issued_at,expires_at)
        VALUES((data->>'id')::uuid,t,data->>'role',decode(data->>'addressDigest','hex'),
          decode(data->>'ciphertext','hex'),(data->>'version')::integer,decode(data->>'tokenDigest','hex'),
          stamp,least(pool.cutoff_at,stamp+interval '336 hours')) RETURNING * INTO inv;
    ELSE
      IF inv.state<>'pending' OR inv.issued_at>stamp OR inv.expires_at<=stamp
         OR ref IS DISTINCT FROM (data->>'id')::uuid OR inv.role IS DISTINCT FROM data->>'role'
         OR inv.address_digest IS DISTINCT FROM decode(data->>'addressDigest','hex')
         OR inv.token_digest IS NOT DISTINCT FROM decode(data->>'tokenDigest','hex')
         OR inv.generation+1 IS DISTINCT FROM (data->>'generation')::integer THEN RETURN NULL; END IF;
      UPDATE public.invitations SET generation=generation+1,issued_at=stamp,expires_at=least(pool.cutoff_at,stamp+interval '336 hours'),
         key_version=(data->>'version')::integer,address_ciphertext=decode(data->>'ciphertext','hex'),
         token_digest=decode(data->>'tokenDigest','hex') WHERE id=ref RETURNING * INTO inv;
    END IF;
  ELSIF op IN ('preview','verify','accept','decline') THEN
    IF inv.state<>'pending' OR inv.issued_at>stamp OR inv.expires_at<=stamp
       OR inv.token_digest IS DISTINCT FROM decode(data->>'tokenDigest','hex')
       OR inv.address_digest IS DISTINCT FROM decode(data->>'addressDigest','hex') THEN RETURN NULL; END IF;

    IF op='verify' THEN
      -- Only a matching verified login can authorize the write in this transaction.
      UPDATE public.invitations SET pending_actor=uid WHERE id=ref;
    ELSIF op='accept' THEN
      IF inv.pending_actor IS DISTINCT FROM uid OR NOT EXISTS(
        SELECT FROM public.invitations WHERE id=ref AND xmin=pg_current_xact_id()::xid)
      THEN RETURN NULL; END IF;
      SELECT p.revision INTO inv.attendance_revision FROM public.participations p
        WHERE p.target_id=t AND p.user_id=uid AND p.state='confirmed';
      IF NOT FOUND OR inv.generation IS DISTINCT FROM (data->>'generation')::integer THEN RETURN NULL; END IF;
      UPDATE public.invitations SET state='accepted',accepted_by=uid,token_digest=NULL,
        attendance_revision=inv.attendance_revision,pending_actor=NULL WHERE id=ref RETURNING * INTO inv;
    ELSIF op='decline' THEN
      UPDATE public.invitations SET state='declined',address_ciphertext=NULL,token_digest=NULL
        WHERE id=ref RETURNING * INTO inv;
    END IF;
  ELSIF op='status' THEN
    IF NOT actor_owns AND (inv.accepted_by IS DISTINCT FROM uid OR inv.state<>'accepted'
        OR (facts.eligible AND facts.published AND pool.status='active') IS NOT TRUE) THEN RETURN NULL; END IF;
    IF inv.state='pending' AND inv.expires_at<=stamp THEN inv.state:='expired'; END IF;
    IF inv.state='accepted' AND NOT EXISTS(SELECT FROM public.participations p
        WHERE p.target_id=t AND p.user_id=inv.accepted_by AND p.state='confirmed' AND p.revision=inv.attendance_revision)
      THEN inv.state:='revoked'; END IF;
  ELSIF op='cancel' THEN
    IF inv.state<>'pending' THEN RAISE EXCEPTION 'Changed invitation state' USING ERRCODE='P4090'; END IF;
    UPDATE public.invitations SET state='revoked',address_ciphertext=NULL,token_digest=NULL
      WHERE id=ref RETURNING * INTO inv;
  ELSE RETURN NULL;
  END IF;
  result:=jsonb_build_object('id',inv.id,'targetId',t,'generation',inv.generation,
      'role',inv.role,'state',inv.state,'expiresAt',inv.expires_at);
  IF op='preview' THEN
    SELECT coalesce(s.details->>'title',o.overrides->>'title') INTO title_text
      FROM public.experience_offerings o
      LEFT JOIN public.experience_sessions s ON s.id=pool.session_id
      LEFT JOIN public.experience_runs r ON r.id=pool.run_id
      WHERE o.id=coalesce(s.offering_id,r.offering_id);
    IF pool.trip_id IS NOT NULL THEN SELECT title INTO title_text FROM public.trips WHERE id=pool.trip_id; END IF;
    result:=result||jsonb_build_object('title',title_text,'scheduleRevision',facts.schedule_revision,
      'accessRevision',facts.access_revision);
  END IF;
  RETURN result;
END $$;


CREATE OR REPLACE FUNCTION public.phase1_dispatch(op text,arg jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  job public.deliveries; ev public.change_events; inv public.invitations;
  address text; publisher uuid; batch jsonb; current_epoch uuid;
  failure text; result text; stamp timestamptz:=clock_timestamp();
BEGIN
  IF op='metrics' THEN
    RETURN (SELECT jsonb_build_object(
      'oldestSeconds',coalesce(floor(extract(epoch FROM stamp-min(queued_at) FILTER(WHERE state IN ('pending','leased')))),0),
      'retries',coalesce(sum(greatest(attempts-1,0)),0),'suppressed',count(*) FILTER(WHERE outcome='suppressed'),
      'uncertain',count(*) FILTER(WHERE outcome='uncertain'),'failed',count(*) FILTER(WHERE state='failed'))
      FROM public.deliveries WHERE channel='email');
  END IF;
  IF op='pause' THEN
    UPDATE public.phase1_delivery_state SET paused=true,epoch=gen_random_uuid() WHERE NOT paused;
    RETURN 'true';
  END IF;
  SELECT epoch INTO current_epoch FROM public.phase1_delivery_state WHERE NOT paused FOR SHARE;
  IF NOT FOUND OR NOT EXISTS(SELECT FROM public.phase1_policy_state WHERE mode='enforce') THEN RETURN NULL; END IF;
  IF op='claim' THEN
    IF (arg->>'limit')::integer IS NULL OR (arg->>'limit')::integer NOT BETWEEN 1 AND 25 THEN RETURN NULL; END IF;
    WITH due AS MATERIALIZED (
      SELECT id FROM public.deliveries WHERE channel='email'
        AND ((state='pending' AND next_at<=stamp) OR (state='leased' AND lease_until<=stamp))
      ORDER BY next_at,id LIMIT (arg->>'limit')::integer FOR UPDATE SKIP LOCKED
    ), recovered AS (
      UPDATE public.deliveries d SET
        state=CASE WHEN d.attempts>=5 OR (d.sending AND NOT d.deduplicated) THEN 'failed' ELSE 'pending' END,
        outcome=CASE WHEN d.sending AND (NOT d.deduplicated OR d.attempts>=5) THEN 'uncertain'
                     WHEN d.attempts>=5 THEN 'exhausted' END,
        sending=false,lease_id=NULL,lease_until=NULL
      FROM due WHERE d.id=due.id AND d.state='leased' RETURNING d.id
    ), leased AS (
      UPDATE public.deliveries d SET state='leased',lease_id=gen_random_uuid(),lease_until=stamp+interval '60 seconds',
        attempts=attempts+1
      FROM due WHERE d.id=due.id AND d.state='pending' RETURNING d.id,d.lease_id
    ) SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'lease',lease_id,'epoch',current_epoch)),'[]') INTO batch FROM leased;
    RETURN batch;
  END IF;

  IF (arg->>'epoch')::uuid IS DISTINCT FROM current_epoch THEN RETURN NULL; END IF;
  SELECT * INTO job FROM public.deliveries WHERE id=(arg->>'id')::uuid AND channel='email'
    AND state='leased' AND lease_id=(arg->>'lease')::uuid FOR UPDATE;
  IF NOT FOUND OR job.lease_until<=clock_timestamp() THEN RETURN NULL; END IF;

  IF op='finish' THEN
    result:=arg->>'result';
    IF result IS NULL OR result NOT IN ('sent','retry','permanent','unknown')
      OR (NOT job.sending AND result IN ('sent','unknown')) THEN RETURN NULL; END IF;
    IF result='unknown' AND (NOT job.deduplicated OR job.attempts>=5) THEN failure:='uncertain';
    ELSIF result='permanent' THEN failure:='permanent';
    ELSIF result<>'sent' AND job.attempts>=5 THEN failure:='exhausted'; END IF;
    UPDATE public.deliveries SET state=CASE WHEN result='sent' THEN 'delivered'
        WHEN failure IS NOT NULL THEN 'failed' ELSE 'pending' END,
      lease_id=NULL,lease_until=NULL,sending=false,outcome=failure,
      next_at=stamp+make_interval(secs=>least(900,15*(1<<(job.attempts-1))))
      WHERE id=job.id;
    RETURN 'true';
  END IF;

  IF op IS NULL OR op NOT IN ('prepare','authorize') OR job.sending THEN RETURN NULL; END IF;
  SELECT * INTO ev FROM public.change_events WHERE id=job.event_id;
  SELECT a.id INTO publisher FROM public.content_targets t
    LEFT JOIN public.collections c ON c.id=t.collection_id AND c.archived_at IS NULL AND NOT c.is_sample
    LEFT JOIN public.recommendations r ON r.id=t.recommendation_id AND r.archived_at IS NULL AND NOT r.is_sample
    LEFT JOIN public.trips tr ON tr.id=t.trip_id AND job.invite_id IS NOT NULL
    JOIN public.creator_accounts a ON a.id=coalesce(t.profile_id,c.account_id,r.account_id,tr.account_id) AND a.status='active'
    JOIN public.resource_access p ON p.target_id=t.id
    WHERE t.id=ev.target_id AND (job.invite_id IS NULL OR p.audience='invited')
      AND CASE t.kind WHEN 'profile' THEN a.public_profile AND a.onboarding_status='complete'
          WHEN 'collection' THEN c.visibility='public' AND c.publication_state='published'
          WHEN 'trip' THEN (p.audience='public')
          ELSE r.publication_state='published' END = (p.audience='public')
      AND (r.id IS NULL OR public.phase1_public('entity',r.entity_id))
      AND EXISTS(SELECT FROM public.content_targets x JOIN public.resource_access ap ON ap.target_id=x.id
        WHERE x.profile_id=a.id AND (ap.audience='public')=(a.public_profile AND a.onboarding_status='complete'))
      AND (NOT EXISTS(SELECT FROM public.profile_editions WHERE account_id=a.id)
        OR EXISTS(SELECT FROM public.profile_editions WHERE account_id=a.id AND status='published'));
  IF publisher IS NULL AND job.invite_id IS NOT NULL THEN
    SELECT f.account_id INTO publisher FROM public.phase1_seat_facts(ev.target_id) f
      JOIN public.participation_targets p ON p.target_id=ev.target_id
      JOIN public.invitations i ON i.participant_target_id=p.target_id AND i.id=job.invite_id
      WHERE f.eligible AND f.published AND f.audience IN ('public','invited')
        AND NOT p.admissions_paused AND p.invites_enabled AND p.status='active' AND p.cutoff_at>clock_timestamp();
  END IF;
  -- A newer decision supersedes this notification. Attendance never needs a content grant.
  IF publisher IS NULL AND job.invite_id IS NULL AND job.user_id IS NOT NULL THEN
    SELECT f.account_id INTO publisher FROM public.phase1_seat_facts(ev.target_id) f
      JOIN public.participations att ON att.target_id=ev.target_id AND att.last_action_id=ev.action_id
      WHERE f.eligible AND f.published AND f.audience IN ('public','invited')
        AND att.revision=ev.revision AND job.user_id IN (att.user_id,f.owner_login)
        AND ev.event_type=CASE att.state WHEN 'requested' THEN 'request' WHEN 'confirmed' THEN 'approval' ELSE 'cancellation' END;
    IF publisher IS NULL THEN
      SELECT f.account_id INTO publisher FROM public.phase1_seat_facts(ev.target_id) f
      JOIN public.participation_targets p ON p.target_id=ev.target_id AND p.commitment_revision=ev.revision
      JOIN public.participations att ON att.target_id=p.target_id AND att.user_id=job.user_id
      WHERE f.eligible AND f.published AND f.audience IN ('public','invited')
        AND ((ev.event_type='schedule' AND p.status='active' AND att.state IN ('confirmed','requested'))
          OR (ev.event_type='cancellation' AND p.status='cancelled' AND att.state='cancelled'
              AND att.last_action_id=ev.action_id));
    END IF;
  END IF;
  IF publisher IS NULL THEN failure:='obsolete';
  ELSIF job.invite_id IS NOT NULL THEN
    SELECT * INTO inv FROM public.invitations WHERE id=job.invite_id AND target_id=ev.target_id
      AND generation=job.invite_generation AND state='pending' AND issued_at<=clock_timestamp() AND expires_at>clock_timestamp();
    IF NOT FOUND THEN failure:='obsolete';
    ELSIF op='prepare' THEN
      RETURN jsonb_build_object('envelope',encode(inv.address_ciphertext,'hex'),'version',inv.key_version,
        'invitationId',inv.id,'generation',inv.generation,'tokenDigest',encode(inv.token_digest,'hex'),
        'addressDigest',encode(inv.address_digest,'hex'));
    ELSE
      address:=lower(btrim(arg->>'address'));
      IF arg->>'tokenDigest' IS DISTINCT FROM encode(inv.token_digest,'hex')
        OR arg->>'addressDigest' IS DISTINCT FROM encode(inv.address_digest,'hex') THEN failure:='obsolete'; END IF;
    END IF;
  ELSE
    SELECT lower(btrim(u.email)) INTO address FROM public.auth_user u
      JOIN public.user_security_state s ON s.user_id=u.id AND s.blocked_at IS NULL
      WHERE u.id=job.user_id AND u.email_verified
        AND EXISTS(SELECT FROM public.auth_account g WHERE g.user_id=u.id AND g.provider_id='google') AND NOT EXISTS(
        SELECT FROM public.initial_account_bindings b JOIN public.creator_accounts a ON a.id=b.account_id
        WHERE b.user_id=u.id AND a.status<>'active') AND (
          EXISTS(SELECT FROM public.initial_account_bindings b JOIN public.account_memberships m
            ON m.account_id=b.account_id AND m.user_id=b.user_id AND m.role='owner'
            WHERE b.user_id=u.id AND b.account_id=publisher)
          OR EXISTS(SELECT FROM public.participations att WHERE att.target_id=ev.target_id
            AND att.last_action_id=ev.action_id AND att.user_id=u.id AND att.revision=ev.revision)
          OR EXISTS(SELECT FROM public.participations att JOIN public.participation_targets p USING(target_id)
            WHERE att.target_id=ev.target_id AND att.user_id=u.id AND p.commitment_revision=ev.revision
              AND ((ev.event_type='schedule' AND p.status='active' AND att.state IN ('confirmed','requested'))
                OR (ev.event_type='cancellation' AND p.status='cancelled' AND att.state='cancelled'
                    AND att.last_action_id=ev.action_id)))
          OR EXISTS(SELECT FROM public.access_grants g JOIN public.invitations i ON i.id=g.invitation_id
            JOIN public.resource_access p ON p.target_id=g.target_id
            WHERE g.user_id=u.id AND g.target_id=ev.target_id AND g.revoked_at IS NULL AND i.state='accepted'
            AND p.audience='invited' AND (p.published_at IS NOT NULL OR g.role='editor')));
    IF address IS NULL THEN failure:='obsolete'; END IF;
  END IF;
  IF failure IS NULL AND EXISTS(SELECT FROM public.email_suppressions WHERE email=address) THEN failure:='suppressed'; END IF;
  IF failure IS NOT NULL THEN
    UPDATE public.deliveries SET state='skipped',outcome=failure,lease_id=NULL,lease_until=NULL WHERE id=job.id;
    RETURN NULL;
  END IF;
  IF op='prepare' THEN RETURN '{"login":true}'; END IF;
  IF address IS NULL OR job.lease_until<=clock_timestamp() THEN RETURN NULL; END IF;
  UPDATE public.deliveries SET sending=true,deduplicated=coalesce((arg->>'dedup')::boolean,false) WHERE id=job.id;
  RETURN jsonb_build_object('address',address,'type',ev.event_type);
END $$;

CREATE OR REPLACE FUNCTION public.phase1_sync_trip_pool() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE existing bigint;
BEGIN
  IF TG_OP='UPDATE' AND NEW.starts_at IS NOT DISTINCT FROM OLD.starts_at THEN RETURN NULL; END IF;
  SELECT revision INTO existing FROM public.participation_targets WHERE trip_id=NEW.id FOR UPDATE;
  IF existing IS NOT NULL AND NEW.starts_at IS NULL AND (
    EXISTS(SELECT FROM public.participations WHERE target_id=NEW.target_id)
    OR EXISTS(SELECT FROM public.invitations WHERE participant_target_id=NEW.target_id)
  ) THEN RAISE EXCEPTION 'Trip has participation history' USING ERRCODE='P4090'; END IF;
  IF NEW.starts_at IS NULL THEN
    DELETE FROM public.participation_targets WHERE trip_id=NEW.id;
  ELSE
    INSERT INTO public.participation_targets(target_id,trip_id,cutoff_at)
      VALUES(NEW.target_id,NEW.id,NEW.starts_at)
      ON CONFLICT (trip_id) DO UPDATE SET cutoff_at=EXCLUDED.cutoff_at;
  END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.phase1_update_trip(sid text,action uuid,trip_id uuid,
 expected_trip bigint,expected_collection bigint,input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE principal record; trip public.trips%ROWTYPE; itinerary_version bigint; access_version bigint;
 schedule_changed boolean; active boolean; pool_revision bigint; recipient record;
 start_at timestamptz:=(input->>'startsAt')::timestamptz;
BEGIN
 SELECT * INTO principal FROM public.phase1_trip_principal(sid);
 IF NOT FOUND OR NOT EXISTS(SELECT FROM public.command_receipts r WHERE r.user_id=principal.login_id
   AND r.scope_id=trip_id AND r.action_id=action AND r.operation='trip.edit'
   AND r.status='pending' AND r.xmin::text::bigint=(txid_current() % 4294967296)
   AND r.expires_at>clock_timestamp()) THEN RETURN NULL; END IF;
 SELECT * INTO trip FROM public.trips t WHERE t.id=trip_id AND t.account_id=principal.account_id FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT revision INTO itinerary_version FROM public.collections WHERE id=trip.itinerary_id AND trip_copy=trip.id FOR UPDATE;
 IF trip.revision IS DISTINCT FROM expected_trip OR itinerary_version IS DISTINCT FROM expected_collection
   THEN RAISE EXCEPTION 'Trip changed' USING ERRCODE='P4090'; END IF;
 IF trip.cancelled_at IS NOT NULL THEN RAISE EXCEPTION 'Trip cancelled' USING ERRCODE='P4090'; END IF;
 SELECT revision INTO access_version FROM public.resource_access p WHERE p.target_id=trip.target_id FOR SHARE;
 PERFORM FROM public.participation_targets p WHERE p.target_id=trip.target_id FOR UPDATE;
 schedule_changed:=(trip.start_date,trip.end_date,trip.departure_zone,trip.departure_time,trip.departure_offset,trip.starts_at)
   IS DISTINCT FROM ((input->>'startDate')::date,(input->>'endDate')::date,input->>'timeZone',
    (input->>'departureTime')::time,input->>'departureOffset',start_at);
 active:=(EXISTS(SELECT FROM public.participations WHERE target_id=trip.target_id AND state IN ('requested','confirmed'))
    OR EXISTS(SELECT FROM public.invitations WHERE participant_target_id=trip.target_id
      AND state='pending' AND expires_at>clock_timestamp()));
 IF schedule_changed AND active AND (start_at IS NULL OR start_at<=clock_timestamp()
   OR (input->>'expectedAccessRevision')::bigint IS DISTINCT FROM access_version
   OR coalesce((input->>'confirmScheduleChange')::boolean,false) IS NOT TRUE)
 THEN RAISE EXCEPTION 'Confirm the Trip schedule change' USING ERRCODE='P4090'; END IF;
 IF input->>'title' IS NULL THEN RAISE EXCEPTION 'Trip title required' USING ERRCODE='23514'; END IF;
 UPDATE public.trips AS t SET title=input->>'title',start_date=(input->>'startDate')::date,end_date=(input->>'endDate')::date,
   departure_zone=input->>'timeZone',departure_time=(input->>'departureTime')::time,
   departure_offset=input->>'departureOffset',starts_at=start_at WHERE t.id=trip_id
   RETURNING * INTO trip;
 IF schedule_changed AND active THEN
   UPDATE public.participation_targets SET commitment_revision=commitment_revision+1
    WHERE target_id=trip.target_id RETURNING commitment_revision INTO pool_revision;
   UPDATE public.invitations SET expires_at=least(expires_at,trip.starts_at)
    WHERE participant_target_id=trip.target_id AND state='pending' AND expires_at>clock_timestamp();
   FOR recipient IN SELECT DISTINCT user_id FROM public.participations
    WHERE target_id=trip.target_id AND state IN ('confirmed','requested')
   LOOP
    PERFORM public.phase1_enqueue(action,gen_random_uuid(),trip.target_id,pool_revision,'schedule',
      jsonb_build_array(jsonb_build_object('channel','bell','loginId',recipient.user_id),
        jsonb_build_object('channel','email','loginId',recipient.user_id)));
   END LOOP;
 END IF;
 IF input->>'title' IS DISTINCT FROM (SELECT c.title FROM public.collections c WHERE id=trip.itinerary_id) THEN
   UPDATE public.collections SET title=input->>'title',revision=revision+1,updated_at=clock_timestamp()
     WHERE id=trip.itinerary_id RETURNING revision INTO itinerary_version;
 END IF;
 RETURN jsonb_build_object('tripId',trip.id,'targetId',trip.target_id,'itineraryId',trip.itinerary_id,
   'tripRevision',trip.revision,'collectionRevision',itinerary_version);
END $$;

CREATE FUNCTION public.phase1_cancel_trip(target uuid,uid text,sid text,action uuid,expected bigint,expected_access bigint)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE facts jsonb; tr public.trips%ROWTYPE; pool_revision bigint; recipient record;
BEGIN
 IF NOT EXISTS(SELECT FROM public.command_receipts r WHERE r.action_id=action AND r.user_id=uid
   AND r.operation='trip.cancel' AND r.scope_id=target AND r.status='pending'
   AND r.xmin=pg_current_xact_id()::xid) THEN RETURN NULL; END IF;
 SELECT * INTO tr FROM public.trips WHERE target_id=target FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM FROM public.resource_access WHERE target_id=target FOR SHARE;
 facts:=public.phase1_policy('target',target,uid,sid,NULL);
 IF (facts->>'owner')::boolean IS NOT TRUE THEN RETURN NULL; END IF;
 IF tr.revision IS DISTINCT FROM expected OR (facts->>'revision')::bigint IS DISTINCT FROM expected_access
   OR tr.cancelled_at IS NOT NULL THEN RAISE EXCEPTION 'Trip cancellation conflict' USING ERRCODE='P4090'; END IF;
 UPDATE public.participation_targets SET status='cancelled',commitment_revision=commitment_revision+1
  WHERE target_id=target RETURNING commitment_revision INTO pool_revision;
 UPDATE public.invitations SET state='revoked',token_digest=NULL,address_ciphertext=NULL
  WHERE participant_target_id=target AND state='pending';
 FOR recipient IN UPDATE public.participations SET state='cancelled',last_action_id=action,
  revision=revision+1,updated_at=clock_timestamp() WHERE target_id=target AND state IN ('confirmed','requested') RETURNING user_id
 LOOP
  PERFORM public.phase1_enqueue(action,gen_random_uuid(),target,pool_revision,'cancellation',
   jsonb_build_array(jsonb_build_object('channel','bell','loginId',recipient.user_id),
     jsonb_build_object('channel','email','loginId',recipient.user_id)));
 END LOOP;
 UPDATE public.trips SET cancelled_at=clock_timestamp() WHERE id=tr.id RETURNING revision INTO expected;
 RETURN expected;
END $$;
REVOKE ALL ON FUNCTION public.phase1_cancel_trip(uuid,text,text,uuid,bigint,bigint) FROM PUBLIC,music_runtime;
GRANT EXECUTE ON FUNCTION public.phase1_cancel_trip(uuid,text,text,uuid,bigint,bigint) TO music_runtime;

CREATE FUNCTION public.phase1_edit_trip_day(sid text,uid text,action uuid,trip_id uuid,day uuid,
  expected bigint,expected_plan bigint,day_title text,day_description text)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE tr public.trips%ROWTYPE; plan_version bigint; facts jsonb;
BEGIN
 IF NOT EXISTS(SELECT FROM public.command_receipts r WHERE r.action_id=action AND r.user_id=uid
   AND r.operation='trip.edit.day' AND r.scope_id=trip_id AND r.status='pending'
   AND r.xmin=pg_current_xact_id()::xid) THEN RETURN NULL; END IF;
 SELECT * INTO tr FROM public.trips t WHERE t.id=trip_id FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM FROM public.resource_access ra WHERE ra.target_id=tr.target_id FOR SHARE;
 facts:=public.phase1_policy('target',tr.target_id,uid,sid,NULL);
 IF NOT (coalesce((facts->>'owner')::boolean,false) OR coalesce((facts->>'editor')::boolean,false)) THEN RETURN NULL; END IF;
 SELECT revision INTO plan_version FROM public.collections WHERE id=tr.itinerary_id FOR UPDATE;
 IF tr.cancelled_at IS NOT NULL OR tr.revision IS DISTINCT FROM expected OR plan_version IS DISTINCT FROM expected_plan
 THEN RAISE EXCEPTION 'Trip itinerary conflict' USING ERRCODE='P4090'; END IF;
 UPDATE public.guide_sections SET title=day_title,description=day_description,updated_at=clock_timestamp()
   WHERE id=day AND collection_id=tr.itinerary_id AND archived_at IS NULL;
 IF NOT FOUND THEN RETURN NULL; END IF;
 UPDATE public.collections SET revision=revision+1,updated_at=clock_timestamp() WHERE id=tr.itinerary_id RETURNING revision INTO plan_version;
 RETURN plan_version;
END $$;
REVOKE ALL ON FUNCTION public.phase1_edit_trip_day(text,text,uuid,uuid,uuid,bigint,bigint,text,text) FROM PUBLIC,music_runtime;
GRANT EXECUTE ON FUNCTION public.phase1_edit_trip_day(text,text,uuid,uuid,uuid,bigint,bigint,text,text) TO music_runtime;
