CREATE INDEX analytics_events_report_time ON public.analytics_events USING brin (occurred_at);

CREATE FUNCTION ops.admin_traffic_report(
  p_grant uuid,p_version bigint,p_session uuid,p_generation bigint,p_token_digest bytea,
  p_environment text,p_request uuid,p_start timestamptz,p_end timestamptz,
  p_mode text,p_target text,p_category text,p_source text,p_account uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  checked timestamptz := statement_timestamp();
  midnight timestamptz := date_trunc('day',checked,'UTC');
  cutoff timestamptz := checked-interval '8784 hours';
  row_budget constant integer := 250000;
  tagged boolean := p_mode IN ('qr','geo_qr');
  geography boolean := p_mode IN ('geo_views','geo_qr');
  result jsonb;
BEGIN
  PERFORM 1 FROM ops.require_admin_session(p_grant,p_version,p_session,p_generation,p_token_digest,p_environment,p_request);
  IF p_mode IS NULL OR p_mode NOT IN ('traffic','qr','geo_views','geo_qr')
    OR p_target NOT IN ('profile','list','guide','recommendation','category','other')
    OR p_category NOT IN ('places','guides','books','movies','games','apps','products','people')
    OR p_source NOT IN ('direct','referral','campaign','instagram','facebook','google','youtube','linkedin','newsletter','whatsapp','qr_code_scan')
    OR (tagged AND p_source IS NOT NULL)
    OR p_start IS NULL OR p_end IS NULL OR NOT isfinite(p_start) OR NOT isfinite(p_end)
    OR p_start<>date_trunc('day',p_start,'UTC') OR p_end<p_start OR p_end>checked
    OR p_end-p_start>interval '2160 hours'
    OR (p_start<>midnight AND (p_start=p_end OR p_end<>date_trunc('day',p_end,'UTC')))
  THEN RAISE EXCEPTION 'Unsupported traffic report' USING ERRCODE='22023'; END IF;

  IF p_account IS NOT NULL AND NOT EXISTS (
      SELECT FROM ops.admin_account_state(p_account) WHERE account_id=p_account AND guest_visible
  ) THEN RAISE EXCEPTION 'Traffic report access denied' USING ERRCODE='28000'; END IF;

  INSERT INTO ops.audit_events
    (environment,actor,actor_grant_id,request_id,event_type,target_type,target_ref,reason_code,outcome_code)
    VALUES (p_environment,'founder',p_grant,p_request,'report_read',
      CASE WHEN p_account IS NULL THEN 'report' ELSE 'account' END,
      coalesce(p_account::text,'traffic_' || p_mode),'dashboard','allowed');
  IF NOT FOUND THEN RAISE EXCEPTION 'Report audit unavailable'; END IF;

  IF p_end<=cutoff THEN
    RETURN jsonb_build_object('version',1,'asOf',checked,'status','outside','coverage','partial');
  END IF;

  WITH accepted AS MATERIALIZED (
    -- Exceeding the cap withholds the response instead of reporting a sample.
    SELECT e.account_id,e.event_type,e.page,e.category,e.collection_id,e.recommendation_id,e.occurred_at,
      e.country_code,e.consent_version,e.utm,e.referrer_origin
    FROM public.analytics_events e
    WHERE e.occurred_at>=greatest(p_start,cutoff) AND e.occurred_at<p_end
      AND (p_account IS NULL OR e.account_id=p_account)
    LIMIT row_budget+1
  ), classified AS (
    SELECT (occurred_at AT TIME ZONE 'UTC')::date AS day,account_id,event_type,category,
      CASE WHEN page='public-profile' THEN 'profile'
        WHEN recommendation_id IS NOT NULL OR page='recommendation-detail' THEN 'recommendation'
        WHEN collection_id IS NOT NULL AND category='guides' THEN 'guide'
        WHEN collection_id IS NOT NULL THEN 'list'
        WHEN category IS NOT NULL THEN 'category'
        ELSE 'other' END AS target,
      coalesce(event_type='view' AND utm->>'utm_source'='qr_code_scan' AND utm->>'utm_medium'='qr_code',false) AS qr,
      ops.report_alpha2(upper(country_code)) AS country,
      CASE consent_version WHEN 'explorers-anonymous-v1' THEN 'anonymous'
        WHEN 'explorers-analytics-v1' THEN 'consented' ELSE 'unknown' END AS basis,
      CASE
        WHEN lower(trim(utm->>'utm_source')) IN ('qr_code_scan','instagram','facebook','google','youtube','linkedin','newsletter','whatsapp')
          THEN lower(trim(utm->>'utm_source'))
        WHEN nullif(trim(utm->>'utm_source'),'') IS NOT NULL THEN 'campaign'
        WHEN nullif(trim(referrer_origin),'') IS NULL THEN 'direct'
        WHEN lower(referrer_origin) ~ '^https?://(www[.])?(instagram|facebook|google|youtube|linkedin|whatsapp)[.]com/?$'
          THEN split_part(regexp_replace(lower(referrer_origin),'^https?://(www[.])?',''),'.',1)
        ELSE 'referral'
      END AS source
    FROM accepted WHERE category IS DISTINCT FROM 'music' AND page<>'public-music'
  ), population AS MATERIALIZED (
    SELECT * FROM classified
    WHERE (p_target IS NULL OR target=p_target)
      AND (p_category IS NULL OR category=p_category)
      AND (p_source IS NULL OR source=p_source)
  ), scoped AS MATERIALIZED (
    SELECT * FROM population
    WHERE (NOT tagged OR qr) AND (NOT geography OR event_type='view')
  ), totals AS (
    SELECT count(*) FILTER (WHERE event_type='view') AS views,count(*) FILTER (WHERE qr) AS qr,
      count(*) FILTER (WHERE event_type='click') AS clicks,count(*) FILTER (WHERE event_type='interaction') AS interactions,
      count(*) FILTER (WHERE event_type='view' AND country IS NOT NULL) AS known
    FROM scoped
  ), days AS (
    SELECT day,count(*) FILTER (WHERE event_type='view') AS views,count(*) FILTER (WHERE qr) AS qr,
      count(*) FILTER (WHERE event_type='click') AS clicks,count(*) FILTER (WHERE event_type='interaction') AS interactions
    FROM scoped WHERE NOT geography GROUP BY day
  ), groups AS (
    SELECT dimension,coalesce(name,'Unknown') AS name,count(*) AS count
    FROM scoped CROSS JOIN LATERAL (VALUES ('country',country),('target',target),('source',source),('basis',basis)) d(dimension,name)
    WHERE event_type='view' AND (geography = (dimension='country'))
    GROUP BY dimension,coalesce(name,'Unknown')
  ), group_window AS (
    SELECT *, sum(count) FILTER (WHERE count<5) OVER (PARTITION BY dimension) AS hidden,
      row_number() OVER (PARTITION BY dimension ORDER BY count,name) AS rank,
      count(*) FILTER (WHERE count<5) OVER (PARTITION BY dimension) AS hidden_groups
    FROM groups
  ), visible_groups AS (
    SELECT dimension,name,count FROM group_window CROSS JOIN totals
    WHERE count>=5 AND (views-count NOT BETWEEN 1 AND 4)
      AND NOT (coalesce(hidden,0) BETWEEN 1 AND 4 AND rank=hidden_groups+1)
  ), account_counts AS (
    SELECT account_id,count(*) AS views
    FROM scoped WHERE p_account IS NULL AND NOT geography AND event_type='view'
    GROUP BY account_id HAVING count(*)>=5
    ORDER BY views DESC,account_id LIMIT 10
  ), ranked AS (
    SELECT jsonb_build_object('id',a.id,'handle',a.handle,'count',ac.views) AS record
    FROM account_counts ac JOIN public.creator_accounts a ON a.id=ac.account_id
    CROSS JOIN totals
    WHERE totals.views-ac.views NOT BETWEEN 1 AND 4 AND EXISTS (
      SELECT FROM ops.admin_account_state(ac.account_id) s WHERE s.account_id=ac.account_id AND s.guest_visible
    )
    ORDER BY ac.views DESC,a.handle,a.id
  ), comparable AS (
    SELECT count(*) AS views FROM population WHERE event_type='view'
  ), budget AS (
    SELECT count(*) AS rows FROM accepted
  )
  SELECT CASE WHEN budget.rows>row_budget THEN jsonb_build_object('status','limited')
    WHEN budget.rows=0 THEN jsonb_build_object('status','no_coverage')
    ELSE jsonb_build_object(
      'status','available','views',CASE WHEN totals.views NOT BETWEEN 1 AND 4 THEN totals.views END,
      'qr',CASE WHEN totals.qr NOT BETWEEN 1 AND 4 AND totals.views-totals.qr NOT BETWEEN 1 AND 4 THEN totals.qr END,
      'clicks',CASE WHEN NOT tagged AND NOT geography AND totals.clicks NOT BETWEEN 1 AND 4 THEN totals.clicks END,
      'interactions',CASE WHEN NOT tagged AND NOT geography AND totals.interactions NOT BETWEEN 1 AND 4 THEN totals.interactions END,
      'known',CASE WHEN geography AND totals.known NOT BETWEEN 1 AND 4 AND totals.views-totals.known NOT BETWEEN 1 AND 4 THEN totals.known END,
      'comparable',CASE WHEN tagged AND comparable.views NOT BETWEEN 1 AND 4 AND comparable.views-totals.views NOT BETWEEN 1 AND 4
        AND totals.views NOT BETWEEN 1 AND 4 THEN comparable.views END,
      'daily',coalesce((SELECT jsonb_agg(jsonb_build_object('day',day,
        'views',CASE WHEN NOT EXISTS (SELECT FROM days WHERE views BETWEEN 1 AND 4) THEN d.views END,
        'qr',CASE WHEN NOT EXISTS (SELECT FROM days WHERE qr BETWEEN 1 AND 4 OR views-qr BETWEEN 1 AND 4)
            AND totals.views-totals.qr NOT BETWEEN 1 AND 4 THEN d.qr END,
        'clicks',CASE WHEN NOT tagged AND NOT EXISTS (SELECT FROM days WHERE clicks BETWEEN 1 AND 4) THEN d.clicks END,
        'interactions',CASE WHEN NOT tagged AND NOT EXISTS (SELECT FROM days WHERE interactions BETWEEN 1 AND 4) THEN d.interactions END
      ) ORDER BY day) FROM days d),'[]'::jsonb),
      'accounts',coalesce((SELECT jsonb_agg(record) FROM ranked),'[]'::jsonb),
      'groups',coalesce((SELECT jsonb_agg(to_jsonb(g) ORDER BY dimension,count DESC,name) FROM visible_groups g),'[]'::jsonb)
    ) END INTO result FROM totals CROSS JOIN comparable CROSS JOIN budget;

  RETURN result || jsonb_build_object('version',1,'asOf',checked,'coverage','partial');
END;
$$;
REVOKE ALL ON FUNCTION ops.admin_traffic_report(uuid,bigint,uuid,bigint,bytea,text,uuid,timestamptz,timestamptz,text,text,text,text,uuid) FROM PUBLIC,music_runtime;
