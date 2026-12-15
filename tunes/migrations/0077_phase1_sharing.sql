-- Only collections have independent restricted projections in M2.5. Direct
-- recommendation sharing must also prove its containing list. Dated targets
-- must take the earlier of their start and the 336 hour limit when registered.
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

CREATE FUNCTION public.phase1_share(op text,uid text,sid text,ref uuid,data jsonb)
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
    IF facts->>'kind' IS DISTINCT FROM 'collection' OR (facts->>'linked')::boolean IS NOT TRUE THEN RETURN NULL; END IF;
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
  SELECT c.account_id,c.id INTO publisher,parent FROM public.content_targets x
    JOIN public.collections c ON c.id=x.collection_id WHERE x.id=t AND x.kind='collection';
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

REVOKE ALL ON FUNCTION public.phase1_share(text,text,text,uuid,jsonb) FROM PUBLIC,music_runtime;
GRANT EXECUTE ON FUNCTION public.phase1_share(text,text,text,uuid,jsonb) TO music_runtime;
