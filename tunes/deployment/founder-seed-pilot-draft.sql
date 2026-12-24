-- Review draft only. Register as a forward migration and grant only the entry
-- function to ops_command through the Admin role inventory before deployment.
-- Owner-only configuration holds one reviewed first-party source. Run the shared
-- handle validator during intake and qualify the public route before enabling.
-- The founder command cannot change the designated source or reopen a withdrawal.
ALTER TABLE ops.seed_clients DROP CONSTRAINT seed_clients_environment_check;
ALTER TABLE ops.seed_clients ADD CONSTRAINT seed_clients_environment_check CHECK (
  environment='test' OR (environment='production' AND NOT write_enabled
    AND cardinality(scopes)=0 AND credential_digest IS NULL AND expires_at IS NULL)
);

CREATE TABLE ops.seed_pilot_source (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  paused boolean NOT NULL DEFAULT true,
  configuration_version bigint NOT NULL DEFAULT 1 CHECK (configuration_version>0),
  username text CHECK (username ~ '^[a-z][a-z0-9-]{2,29}$' AND username !~ '--|-$'),
  display_name text CHECK (length(display_name) BETWEEN 1 AND 120 AND display_name=btrim(display_name)),
  account_type text CHECK (account_type IN ('personal','creator','business')),
  bio text CHECK (length(bio) BETWEEN 1 AND 2000 AND bio=btrim(bio)),
  instagram_handle text CHECK (instagram_handle ~ '^[a-z0-9._]{1,30}$' AND instagram_handle !~ '^[.]|[.]$|[.][.]'
    AND instagram_handle NOT IN ('about','accounts','api','developer','direct','directory','explore','legal',
      'p','privacy','reel','reels','share','stories','tv','web')),
  instagram_provider_id text CHECK (instagram_provider_id ~ '^[1-9][0-9]{0,30}$'),
  attribution text CHECK (length(attribution) BETWEEN 1 AND 240 AND attribution=btrim(attribution)),
  draft_id uuid UNIQUE REFERENCES ops.seed_drafts(id),
  CHECK (paused OR num_nonnulls(username,display_name,account_type,instagram_handle,attribution)=5)
);
INSERT INTO ops.seed_pilot_source DEFAULT VALUES;

CREATE FUNCTION ops.guard_seed_pilot_source() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF OLD.draft_id IS NOT NULL AND (to_jsonb(NEW)-ARRAY['paused','configuration_version'])
    IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['paused','configuration_version']) THEN
    RAISE check_violation USING MESSAGE='Published pilot source is immutable';
  END IF;
  NEW.configuration_version:=OLD.configuration_version+1;
  RETURN NEW;
END;
$$;
CREATE TRIGGER seed_pilot_source_revision BEFORE UPDATE ON ops.seed_pilot_source
  FOR EACH ROW EXECUTE FUNCTION ops.guard_seed_pilot_source();
CREATE TRIGGER seed_pilot_source_no_delete BEFORE DELETE ON ops.seed_pilot_source
  FOR EACH ROW EXECUTE FUNCTION ops.seed_history_guard();
REVOKE ALL ON FUNCTION ops.guard_seed_pilot_source() FROM PUBLIC;

CREATE TABLE ops.seed_pilot_previews (
  request_key uuid PRIMARY KEY,
  preview_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  operation text NOT NULL CHECK (operation IN ('publish','withdraw')),
  grant_id uuid NOT NULL REFERENCES ops.admin_grants,
  grant_version bigint NOT NULL,
  session_id uuid NOT NULL,
  session_generation bigint NOT NULL,
  fingerprint bytea NOT NULL CHECK (octet_length(fingerprint)=32),
  expires_at timestamptz NOT NULL
);
CREATE TRIGGER seed_pilot_previews_immutable BEFORE UPDATE OR DELETE ON ops.seed_pilot_previews
  FOR EACH ROW EXECUTE FUNCTION ops.seed_history_guard();
REVOKE ALL ON ops.seed_pilot_source,ops.seed_pilot_previews FROM PUBLIC,music_runtime;

CREATE FUNCTION ops.admin_seed_pilot(
  p_grant uuid,p_version bigint,p_session uuid,p_generation bigint,p_token bytea,
  p_environment text,p_request uuid,p_mode text,p_input jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  denied constant jsonb := '{"error":"unavailable"}';
  conflict constant jsonb := '{"error":"conflict"}';
  invalid constant jsonb := '{"error":"invalid_input"}';
  request_key_input uuid;
  operation_input text;
  source ops.seed_pilot_source%ROWTYPE;
  preview ops.seed_pilot_previews%ROWTYPE;
  publication ops.seed_publications%ROWTYPE;
  account public.creator_accounts%ROWTYPE;
  auth record;
  authority_fingerprint bytea;
  site_url text;
  edition_client uuid;
  edition_draft uuid;
  receipt jsonb;
  stamp timestamptz;
BEGIN
  IF session_user<>'ops_command_login' OR p_environment IS DISTINCT FROM 'production' THEN
    RAISE insufficient_privilege;
  END IF;
  IF (p_mode IN ('preview','commit','receipt') AND jsonb_typeof(p_input)='object'
    AND pg_column_size(p_input)<=4096) IS NOT TRUE THEN RETURN invalid; END IF;
  request_key_input:=(p_input->>'requestKey')::uuid;
  IF request_key_input IS NULL THEN RETURN invalid; END IF;
  IF (CASE p_mode
    WHEN 'preview' THEN p_input - ARRAY['requestKey','operation'] <> '{}'::jsonb
    WHEN 'commit' THEN p_input - ARRAY['requestKey','previewId','confirmation','rightsConfirmed'] <> '{}'::jsonb
    ELSE p_input - 'requestKey' <> '{}'::jsonb
  END) THEN RETURN invalid; END IF;

  SELECT * INTO STRICT auth FROM ops.require_admin_session(
    p_grant,p_version,p_session,p_generation,p_token,p_environment,p_request);
  SELECT * INTO preview FROM ops.seed_pilot_previews WHERE request_key=request_key_input;
  IF preview.request_key IS NOT NULL AND
    (preview.grant_id,preview.grant_version,preview.session_id,preview.session_generation)
      IS DISTINCT FROM (p_grant,p_version,p_session,p_generation) THEN RETURN denied; END IF;
  IF preview.request_key IS NULL AND p_mode<>'preview' THEN RETURN denied; END IF;
  IF p_mode='receipt' THEN
    SELECT c.response INTO receipt FROM ops.seed_commands c
      WHERE c.principal=p_grant AND c.request_key=request_key_input AND c.operation='pilot_'||preview.operation;
    RETURN coalesce(receipt,denied);
  END IF;

  operation_input:=CASE WHEN p_mode='preview' THEN p_input->>'operation' ELSE preview.operation END;
  IF (operation_input IN ('publish','withdraw')) IS NOT TRUE THEN RETURN invalid; END IF;
  IF p_mode='commit' AND ((p_input->>'previewId')::uuid IS DISTINCT FROM preview.preview_id
    OR (operation_input='publish' AND p_input->'rightsConfirmed' IS DISTINCT FROM 'true'::jsonb)
    OR (operation_input='withdraw' AND p_input?'rightsConfirmed')) THEN RETURN invalid; END IF;

  -- Match canonical publication and claim locks. The singleton also serializes
  -- all first publications and keeps operator configuration stable until commit.
  PERFORM pg_advisory_xact_lock(81282,1);
  SELECT * INTO STRICT source FROM ops.seed_pilot_source FOR UPDATE;
  IF preview.request_key IS NULL THEN
    SELECT * INTO preview FROM ops.seed_pilot_previews WHERE request_key=request_key_input;
    IF preview.request_key IS NOT NULL AND
      (preview.grant_id,preview.grant_version,preview.session_id,preview.session_generation)
        IS DISTINCT FROM (p_grant,p_version,p_session,p_generation) THEN RETURN denied; END IF;
  END IF;
  IF preview.request_key IS NOT NULL AND operation_input IS DISTINCT FROM preview.operation THEN
    RETURN conflict;
  END IF;
  IF p_mode='commit' THEN
    IF p_input->>'confirmation' IS DISTINCT FROM source.username THEN RETURN invalid; END IF;
    SELECT c.response INTO receipt FROM ops.seed_commands c
      WHERE c.principal=p_grant AND c.request_key=request_key_input AND c.operation='pilot_'||preview.operation;
    IF receipt IS NOT NULL THEN RETURN receipt; END IF;
    IF preview.expires_at<=clock_timestamp() THEN RETURN '{"error":"expired"}'; END IF;
  END IF;
  IF source.username IS NULL OR (operation_input='publish' AND source.paused) THEN RETURN denied; END IF;
  IF operation_input='withdraw' THEN
    PERFORM FROM ops.seed_drafts d WHERE d.id=source.draft_id AND d.status='published' FOR UPDATE;
    IF NOT FOUND THEN RETURN conflict; END IF;
    SELECT * INTO publication FROM ops.seed_publications p
      WHERE p.draft_id=source.draft_id AND p.canonical_materialized AND p.claimed_at IS NULL
        AND p.withdrawn_at IS NULL AND p.username=source.username FOR UPDATE;
    IF NOT FOUND THEN RETURN conflict; END IF;
    SELECT * INTO account FROM public.creator_accounts a
      WHERE a.id=publication.account_id AND a.handle_key=source.username AND a.status='active'
        AND a.public_profile AND a.revision=publication.published_account_version FOR UPDATE;
    IF NOT FOUND OR EXISTS(SELECT FROM public.account_memberships m WHERE m.account_id=account.id)
      OR EXISTS(SELECT FROM public.initial_account_bindings b WHERE b.account_id=account.id)
      OR EXISTS(SELECT FROM ops.creator_milestones m WHERE m.account_id=account.id AND m.milestone='first_ownership')
      OR EXISTS(SELECT FROM ops.account_history h
        WHERE h.account_scope_ref=sha256(convert_to('account:'||account.id::text,'UTF8'))
          AND h.event_type IN ('member_added','member_removed','ownership_changed','claim_completed'))
      OR EXISTS(SELECT FROM ops.profile_provenance p WHERE p.account_id=account.id)
    THEN RETURN conflict; END IF;
  ELSIF source.draft_id IS NOT NULL THEN
    RETURN conflict;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('explorers-handle:'||source.username,0));
  site_url:='https://www.instagram.com/'||source.instagram_handle||'/';
  IF operation_input='publish' AND (
       EXISTS(SELECT FROM public.creator_accounts a WHERE a.handle_key=source.username)
    OR EXISTS(SELECT FROM public.account_handle_holds h WHERE h.handle_key=source.username AND h.held_until>clock_timestamp())
    OR EXISTS(SELECT FROM ops.seed_publications p WHERE p.username=source.username)
    OR EXISTS(SELECT FROM ops.seed_identities i WHERE i.platform='instagram'
         AND (i.handle=source.instagram_handle OR i.provider_id=source.instagram_provider_id))
    OR EXISTS(SELECT FROM public.account_presentation p, LATERAL jsonb_array_elements(p.social_links) link
         WHERE lower(link->>'platform')='instagram'
           AND (lower(ltrim(btrim(link->>'url'),'@'))=source.instagram_handle
             OR regexp_replace(split_part(split_part(lower(btrim(link->>'url')),'?',1),'#',1),
               '^https?://(www[.])?|/+$','','g')='instagram.com/'||source.instagram_handle))
    OR EXISTS(SELECT FROM public.person_entity_details p
         WHERE (p.primary_platform='instagram' AND lower(ltrim(btrim(p.username_handle),'@'))=source.instagram_handle)
           OR regexp_replace(split_part(split_part(lower(btrim(p.social_urls->>'instagram')),'?',1),'#',1),
             '^https?://(www[.])?|/+$','','g')='instagram.com/'||source.instagram_handle)
  ) THEN RETURN conflict; END IF;

  authority_fingerprint:=sha256(convert_to(jsonb_build_array(operation_input,source.configuration_version,source.username,
    source.display_name,source.account_type,source.bio,site_url,source.instagram_provider_id,source.attribution,
    publication.publication_id,account.id,account.revision)::text,'UTF8'));
  SELECT * INTO STRICT auth FROM ops.require_admin_session(
    p_grant,p_version,p_session,p_generation,p_token,p_environment,p_request);
  stamp:=clock_timestamp();
  IF auth.verified_at+interval '5 minutes'<=stamp THEN RETURN '{"error":"verification_required"}'; END IF;

  IF p_mode='preview' THEN
    IF preview.request_key IS NULL THEN
      INSERT INTO ops.seed_pilot_previews(request_key,operation,grant_id,grant_version,session_id,session_generation,fingerprint,expires_at)
      VALUES(request_key_input,operation_input,p_grant,p_version,p_session,p_generation,authority_fingerprint,stamp+interval '5 minutes')
      RETURNING * INTO preview;
    ELSIF preview.fingerprint<>authority_fingerprint OR preview.expires_at<=stamp THEN RETURN conflict;
    END IF;
    RETURN jsonb_build_object('previewId',preview.preview_id,'expiresAt',preview.expires_at,'operation',operation_input,
      'username',source.username,'displayName',source.display_name,'accountType',source.account_type,
      'bio',source.bio,'source',site_url,'attribution',source.attribution,'publicationId',publication.publication_id);
  END IF;
  IF preview.fingerprint<>authority_fingerprint OR preview.expires_at<=stamp THEN RETURN conflict; END IF;

  IF operation_input='publish' THEN
    -- No login, token, membership, onboarding sample or organic origin is created.
    INSERT INTO ops.seed_clients(id,environment) VALUES(gen_random_uuid(),'production') RETURNING id INTO edition_client;
    INSERT INTO ops.seed_drafts(client_id,external_key,revision,status)
      VALUES(edition_client,'founder_pilot',1,'published') RETURNING id INTO edition_draft;
    INSERT INTO ops.seed_editions(client_id,draft_id,revision,payload)
      VALUES(edition_client,edition_draft,1,jsonb_strip_nulls(jsonb_build_object(
        'username',source.username,'name',source.display_name,'accountType',source.account_type,'bio',source.bio)));
    INSERT INTO ops.seed_sources(client_id,draft_id,revision,ordinal,field_path,source_url)
      VALUES(edition_client,edition_draft,1,1,'name',site_url);
    IF source.bio IS NOT NULL THEN
      INSERT INTO ops.seed_sources(client_id,draft_id,revision,ordinal,field_path,source_url)
        VALUES(edition_client,edition_draft,1,2,'bio',site_url);
    END IF;
    INSERT INTO ops.seed_identities(client_id,draft_id,revision,platform,handle,profile_url,provider_id,input_digest)
      VALUES(edition_client,edition_draft,1,'instagram',source.instagram_handle,site_url,
        source.instagram_provider_id,authority_fingerprint);
    INSERT INTO public.creator_accounts(handle,display_name,account_type,bio_plain,onboarding_status,public_profile)
      VALUES(source.username,source.display_name,initcap(source.account_type),source.bio,'complete',true)
      RETURNING * INTO account;
    INSERT INTO public.account_presentation(account_id,social_links)
      VALUES(account.id,jsonb_build_array(jsonb_build_object('platform','instagram','url',site_url,'visible',true)));
    INSERT INTO ops.seed_publications(draft_id,client_id,revision,username,account_id,published_account_version,
      canonical_materialized,canonical_content_state)
      VALUES(edition_draft,edition_client,1,source.username,account.id,account.revision,true,
        '[{"category":"guides","revision":null,"visibility":null},{"category":"places","revision":null,"visibility":null}]')
      RETURNING * INTO publication;
    UPDATE ops.seed_pilot_source SET draft_id=edition_draft WHERE singleton;
    IF NOT EXISTS(SELECT FROM public.guest_creator_accounts a WHERE a.id=account.id) THEN
      RAISE SQLSTATE 'P0116' USING MESSAGE='Publication is gated';
    END IF;
    INSERT INTO ops.seed_review_events(client_id,draft_id,revision,event_type,founder_grant_id,occurred_at)
      VALUES(edition_client,edition_draft,1,'approved',p_grant,stamp);
  ELSE
    UPDATE public.creator_accounts SET public_profile=false,revision=revision+1,updated_at=stamp
      WHERE id=account.id RETURNING * INTO account;
    UPDATE ops.seed_publications SET withdrawn_at=stamp,published_account_version=account.revision
      WHERE draft_id=source.draft_id RETURNING * INTO publication;
    UPDATE ops.seed_drafts SET status='withdrawn',updated_at=stamp WHERE id=source.draft_id;
  END IF;

  INSERT INTO ops.seed_review_events(client_id,draft_id,revision,event_type,founder_grant_id,occurred_at)
    VALUES(publication.client_id,publication.draft_id,publication.revision,
      CASE operation_input WHEN 'publish' THEN 'published' ELSE 'withdrawn' END,p_grant,stamp);
  INSERT INTO ops.seed_audit(principal,operation,outcome,draft_id,revision,occurred_at)
    VALUES(p_grant,'pilot_'||operation_input,'success',publication.draft_id,publication.revision,stamp);
  receipt:=jsonb_build_object('requestKey',request_key_input,'operation',operation_input,
    'publicationId',publication.publication_id,'accountId',account.id,
    'draftId',publication.draft_id,'revision',publication.revision,'username',publication.username);
  IF operation_input='publish' THEN
    receipt:=receipt||jsonb_build_object('rightsConfirmed',true,'source',site_url,'attribution',source.attribution);
  END IF;
  INSERT INTO ops.seed_commands(principal,request_key,operation,digest,response,created_at)
    VALUES(p_grant,request_key_input,'pilot_'||operation_input,encode(authority_fingerprint,'hex'),receipt,stamp);
  RETURN receipt;
EXCEPTION
  WHEN invalid_text_representation THEN RETURN invalid;
  WHEN unique_violation OR SQLSTATE 'P0116' THEN RETURN conflict;
END;
$$;
REVOKE ALL ON FUNCTION ops.admin_seed_pilot(uuid,bigint,uuid,bigint,bytea,text,uuid,text,jsonb) FROM PUBLIC;
