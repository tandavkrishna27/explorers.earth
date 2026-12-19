-- Expose captured account origins and first claims through the existing audited
-- report. The version 2 capture definitions and role grants stay the same.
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
    'accounts',jsonb_build_object('value',a.value,'coverage',coalesce(a.coverage,'missing'),'capturedAt',a.captured_at),
    'breakdowns',breakdowns.captures
  ) ORDER BY d.day)
  INTO result
  FROM requested_days d
  LEFT JOIN ops.daily_snapshots u ON u.snapshot_day=d.day AND u.definition_version=2
    AND u.metric='users' AND u.dimension='total' AND u.bucket='all'
  LEFT JOIN ops.daily_snapshots a ON a.snapshot_day=d.day AND a.definition_version=2
    AND a.metric='accounts' AND a.dimension='total' AND a.bucket='all'
  CROSS JOIN LATERAL (
    SELECT jsonb_object_agg(m.metric,jsonb_build_object(
      'value',s.value,'coverage',coalesce(s.coverage,'missing'),'capturedAt',s.captured_at)) AS captures
    FROM (VALUES ('organicCreated'),('seededCreated'),('unknownOrigin'),('handovers')) m(metric)
    LEFT JOIN ops.daily_snapshots s ON s.snapshot_day=d.day AND s.definition_version=2
      AND s.metric=m.metric AND s.dimension='total' AND s.bucket='all'
  ) breakdowns;

  RETURN jsonb_build_object('asOf',checked,'definitionVersion',2,'from',p_from,
    'toExclusive',p_to_exclusive,'rows',result,
    'activation',ops.report_retained_activation(p_from,p_to_exclusive,checked));
END;
$$;

-- Provision the routine only for ops_reader through the reviewed role map.
REVOKE ALL ON FUNCTION ops.admin_growth_series(uuid,bigint,uuid,bigint,bytea,text,uuid,date,date) FROM PUBLIC,music_runtime;
