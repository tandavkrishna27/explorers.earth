-- Seven-day activation is a cohort measure, independent of aggregate growth
-- event counts. Keep the private helper inaccessible to runtime and readers.
CREATE FUNCTION ops.report_retained_activation(p_from date,p_to_exclusive date,p_asof timestamptz)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  source_start timestamptz;
  first_covered_day date;
  mature_to_exclusive date;
  observed_from date;
  observed_to_exclusive date;
  observed_window boolean;
  starters bigint;
  activated bigint;
  excluded_uncovered bigint;
  younger bigint;
  excluded_deleted bigint;
  excluded_source_gap bigint;
  coverage_state text;
  rate_state text;
BEGIN
  IF p_from IS NULL OR p_to_exclusive IS NULL OR p_asof IS NULL
    OR NOT isfinite(p_from) OR NOT isfinite(p_to_exclusive) OR NOT isfinite(p_asof)
    OR p_from>=p_to_exclusive OR p_to_exclusive>(p_asof AT TIME ZONE 'UTC')::date THEN
    RAISE EXCEPTION 'Unsupported report' USING ERRCODE='22023';
  END IF;
  IF p_to_exclusive-p_from>90 THEN
    RAISE EXCEPTION 'Unsupported report' USING ERRCODE='22023';
  END IF;

  -- A missing source marker leaves activation unavailable. The publication
  -- source only attests origin of creator records created under its rollout.
  SELECT CASE WHEN count(*)=2 THEN max(applied_at) END INTO source_start
  FROM public.music_schema_migrations
  WHERE id IN ('0089_super_admin_activation_sources','0090_super_admin_first_guest_publication');
  first_covered_day:=(source_start AT TIME ZONE 'UTC')::date;
  IF source_start>(first_covered_day::timestamp AT TIME ZONE 'UTC') THEN
    first_covered_day:=first_covered_day+1;
  END IF;
  mature_to_exclusive:=(p_asof AT TIME ZONE 'UTC')::date-7;
  observed_from:=greatest(p_from,first_covered_day);
  observed_to_exclusive:=least(p_to_exclusive,mature_to_exclusive);
  observed_window:=first_covered_day IS NOT NULL AND observed_from<observed_to_exclusive;

  WITH organic AS MATERIALIZED (
    SELECT b.account_id,b.created_at AS started,(b.created_at AT TIME ZONE 'UTC')::date AS day,
      a.status='deleted' AS deleted
    FROM public.initial_account_bindings b
    JOIN public.creator_accounts a ON a.id=b.account_id
    WHERE b.created_at>=(p_from::timestamp AT TIME ZONE 'UTC')
      AND b.created_at<(p_to_exclusive::timestamp AT TIME ZONE 'UTC')
      AND NOT EXISTS (SELECT FROM ops.profile_provenance p
        WHERE p.account_id=b.account_id AND p.event_type IN ('create_draft','claim_completed'))
      AND NOT EXISTS (SELECT FROM ops.creator_milestones m
        WHERE m.account_id=b.account_id AND m.milestone='first_ownership' AND m.occurred_at<b.created_at)
  ), eligibility AS (
    SELECT count(*) FILTER (WHERE first_covered_day IS NULL OR day<first_covered_day) AS uncovered,
      count(*) FILTER (WHERE day>=first_covered_day AND day>=mature_to_exclusive) AS younger,
      count(*) FILTER (WHERE deleted AND day>=first_covered_day AND day<mature_to_exclusive) AS erased
    FROM organic
  ), mature_retained AS (
    SELECT account_id,started FROM organic
    WHERE NOT deleted AND day>=first_covered_day AND day<mature_to_exclusive
  ), outcomes AS (
    SELECT c.started,f.setup_at,f.save_at,f.published_at,
      coalesce(f.latest_coverage>c.started,false) AS source_gap
    FROM mature_retained c
    CROSS JOIN LATERAL (
      SELECT max(m.occurred_at) FILTER (WHERE m.milestone='onboarding_complete') AS setup_at,
        max(m.occurred_at) FILTER (WHERE m.milestone='first_original_save') AS save_at,
        max(m.occurred_at) FILTER (WHERE m.milestone='first_publication') AS published_at,
        max(m.coverage_start) AS latest_coverage
      FROM ops.creator_milestones m
      WHERE m.account_id=c.account_id
        AND m.milestone IN ('onboarding_complete','first_original_save','first_publication')
        AND m.observed_at<=p_asof
    ) f
  ), outcome_counts AS (
    SELECT count(*) FILTER (WHERE NOT source_gap) AS starters,
      count(*) FILTER (WHERE NOT source_gap AND started<=setup_at AND setup_at<=save_at
        AND save_at<=published_at AND published_at<=started+interval '168 hours') AS activated,
      count(*) FILTER (WHERE source_gap) AS gaps
    FROM outcomes
  )
  SELECT o.starters,o.activated,e.uncovered,e.younger,e.erased,o.gaps
    INTO starters,activated,excluded_uncovered,younger,excluded_deleted,excluded_source_gap
  FROM outcome_counts o CROSS JOIN eligibility e;

  coverage_state:=CASE
    WHEN NOT observed_window THEN 'unavailable'
    WHEN observed_from>p_from OR observed_to_exclusive<p_to_exclusive
      OR excluded_deleted>0 OR excluded_source_gap>0 THEN 'partial'
    ELSE 'complete'
  END;
  rate_state:=CASE
    WHEN first_covered_day IS NULL THEN 'source_unavailable'
    WHEN p_to_exclusive<=first_covered_day THEN 'before_coverage'
    WHEN NOT observed_window THEN 'awaiting_maturity'
    WHEN starters>0 THEN 'available'
    WHEN excluded_source_gap>0 THEN 'source_gap'
    WHEN excluded_deleted>0 THEN 'only_deleted'
    ELSE 'empty'
  END;

  RETURN jsonb_build_object(
    'definitionVersion',1,'cohort','retained_organic','coverage',coverage_state,'rateStatus',rate_state,
    'sourceCoverageStart',source_start,'firstCoveredDay',first_covered_day,
    'matureThroughExclusive',mature_to_exclusive,
    'observedFrom',CASE WHEN observed_window THEN observed_from END,
    'observedToExclusive',CASE WHEN observed_window THEN observed_to_exclusive END,
    'starters',CASE WHEN observed_window THEN starters END,
    'activated',CASE WHEN observed_window THEN activated END,
    'excludedUncovered',excluded_uncovered,'younger',younger,
    'excludedDeleted',excluded_deleted,'excludedSourceGap',excluded_source_gap
  );
END;
$$;

REVOKE ALL ON FUNCTION ops.report_retained_activation(date,date,timestamptz) FROM PUBLIC,music_runtime;

-- Restrict daily growth reads to two versioned aggregate metrics.
CREATE OR REPLACE FUNCTION ops.admin_growth_series(
  p_grant uuid,p_version bigint,p_session uuid,p_generation bigint,p_token_digest bytea,
  p_environment text,p_request uuid,p_from date,p_to_exclusive date
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  checked timestamptz := statement_timestamp();
  today_utc date := (checked AT TIME ZONE 'UTC')::date;
  result jsonb;
BEGIN
  PERFORM 1 FROM ops.require_admin_session(
    p_grant,p_version,p_session,p_generation,p_token_digest,p_environment,p_request);
  IF p_from IS NULL OR p_to_exclusive IS NULL
    OR NOT isfinite(p_from) OR NOT isfinite(p_to_exclusive)
    OR p_from>=p_to_exclusive OR p_to_exclusive>today_utc THEN
    RAISE EXCEPTION 'Unsupported report' USING ERRCODE='22023';
  END IF;
  IF p_to_exclusive-p_from>90 THEN
    RAISE EXCEPTION 'Unsupported report' USING ERRCODE='22023';
  END IF;

  INSERT INTO ops.audit_events
    (environment,actor,actor_grant_id,request_id,event_type,target_type,target_ref,reason_code,outcome_code)
  VALUES (p_environment,'founder',p_grant,p_request,'report_read','report','growth_series','dashboard','allowed');
  IF NOT FOUND THEN RAISE EXCEPTION 'Report audit unavailable'; END IF;

  WITH requested_days AS (
    SELECT p_from+d.day_offset AS day
    FROM generate_series(0,p_to_exclusive-p_from-1) d(day_offset)
  )
  SELECT jsonb_agg(jsonb_build_object(
    'day',d.day,
    'users',jsonb_build_object('value',u.value,'coverage',coalesce(u.coverage,'missing'),'capturedAt',u.captured_at),
    'accounts',jsonb_build_object('value',a.value,'coverage',coalesce(a.coverage,'missing'),'capturedAt',a.captured_at)
  ) ORDER BY d.day)
  INTO result
  FROM requested_days d
  LEFT JOIN ops.daily_snapshots u ON u.snapshot_day=d.day AND u.definition_version=2
    AND u.metric='users' AND u.dimension='total' AND u.bucket='all'
  LEFT JOIN ops.daily_snapshots a ON a.snapshot_day=d.day AND a.definition_version=2
    AND a.metric='accounts' AND a.dimension='total' AND a.bucket='all';

  RETURN jsonb_build_object('asOf',checked,'definitionVersion',2,'from',p_from,
    'toExclusive',p_to_exclusive,'rows',result,
    'activation',ops.report_retained_activation(p_from,p_to_exclusive,checked));
END;
$$;

-- Provision the routine only for ops_reader through the reviewed role map.
REVOKE ALL ON FUNCTION ops.admin_growth_series(uuid,bigint,uuid,bigint,bytea,text,uuid,date,date) FROM PUBLIC,music_runtime;
