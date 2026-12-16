-- Version 2 stores daily growth events. Version 1 point-in-time inventory
-- and queue captures retain their original close and immutability semantics.
CREATE INDEX growth_auth_user_created_at_idx ON public.auth_user(created_at);
CREATE INDEX growth_initial_binding_created_at_idx ON public.initial_account_bindings(created_at,account_id);

CREATE FUNCTION ops.capture_growth(p_day date) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  captured timestamptz := statement_timestamp();
  today_utc date := (captured AT TIME ZONE 'UTC')::date;
  day_start timestamptz;
  day_end timestamptz;
  changed integer;
BEGIN
  IF p_day IS NULL OR p_day>=today_utc OR p_day<today_utc-14 THEN
    RAISE EXCEPTION 'Use one of the previous 14 closed UTC days' USING ERRCODE='22023';
  END IF;
  IF NOT pg_try_advisory_xact_lock(44091,p_day-DATE '2000-01-01') THEN RETURN 0; END IF;
  day_start:=p_day::timestamp AT TIME ZONE 'UTC';
  day_end:=(p_day+1)::timestamp AT TIME ZONE 'UTC';

  WITH coverage AS MATERIALIZED (
    SELECT
      max(applied_at) FILTER (WHERE id='0022_explorers_identity') AS identity_start,
      max(applied_at) FILTER (WHERE id='0073_super_admin_operations') AS provenance_start,
      max(applied_at) FILTER (WHERE id='0089_super_admin_activation_sources') AS source_start,
      max(applied_at) FILTER (WHERE id='0090_super_admin_first_guest_publication') AS publication_start
    FROM public.music_schema_migrations
    WHERE id IN ('0022_explorers_identity','0073_super_admin_operations',
      '0089_super_admin_activation_sources','0090_super_admin_first_guest_publication')
  ), users_created AS (
    SELECT count(*) AS users
    FROM public.auth_user u CROSS JOIN coverage f
    WHERE f.identity_start IS NOT NULL AND u.created_at>=(greatest(day_start,f.identity_start) AT TIME ZONE 'UTC')
      AND u.created_at<(day_end AT TIME ZONE 'UTC')
  ), accounts_created AS MATERIALIZED (
    SELECT a.id,a.created_at
    FROM public.creator_accounts a CROSS JOIN coverage f
    WHERE f.identity_start IS NOT NULL AND a.created_at>=greatest(day_start,f.identity_start) AND a.created_at<day_end
  ), account_origins AS (
    SELECT a.created_at,
      CASE WHEN EXISTS (SELECT FROM ops.profile_provenance p
        WHERE p.account_id=a.id AND p.event_type='create_draft') THEN 'seeded'
        WHEN b.account_id IS NOT NULL THEN 'organic'
        ELSE 'unknown' END AS origin
    FROM accounts_created a LEFT JOIN public.initial_account_bindings b ON b.account_id=a.id
  ), creation_counts AS (
    SELECT count(*) AS accounts,
      count(*) FILTER (WHERE created_at>=provenance_start AND origin='organic') AS organic,
      count(*) FILTER (WHERE created_at>=provenance_start AND origin='seeded') AS seeded,
      count(*) FILTER (WHERE created_at>=provenance_start AND origin='unknown') AS unknown
    FROM account_origins CROSS JOIN coverage
  ), claims_for_day AS MATERIALIZED (
    SELECT DISTINCT p.account_id
    FROM ops.profile_provenance p CROSS JOIN coverage f
    WHERE f.provenance_start IS NOT NULL AND p.event_type='claim_completed'
      AND p.occurred_at>=greatest(day_start,f.provenance_start) AND p.occurred_at<day_end
  ), ownership_candidates AS (
    SELECT b.account_id FROM public.initial_account_bindings b CROSS JOIN coverage f
    WHERE f.identity_start IS NOT NULL AND b.created_at>=greatest(day_start,f.identity_start) AND b.created_at<day_end
    UNION
    SELECT m.account_id FROM ops.creator_milestones m CROSS JOIN coverage f
    WHERE f.identity_start IS NOT NULL AND m.milestone='first_ownership'
      AND m.occurred_at>=greatest(day_start,f.identity_start) AND m.occurred_at<day_end
    UNION
    SELECT account_id FROM claims_for_day
  ), ownership_dates AS (
    SELECT least(b.created_at,m.occurred_at,claim.occurred_at) AS first_owned
    FROM ownership_candidates c
    JOIN public.creator_accounts a ON a.id=c.account_id
    LEFT JOIN public.initial_account_bindings b ON b.account_id=c.account_id
    LEFT JOIN ops.creator_milestones m ON m.account_id=c.account_id AND m.milestone='first_ownership'
    LEFT JOIN LATERAL (
      SELECT min(p.occurred_at) AS occurred_at
      FROM ops.profile_provenance p WHERE p.account_id=c.account_id AND p.event_type='claim_completed'
    ) claim ON true
  ), ownership_counts AS (
    SELECT count(*) FILTER (WHERE first_owned>=greatest(day_start,f.identity_start) AND first_owned<day_end) AS first_owned,
      (SELECT count(*) FROM claims_for_day) AS handovers
    FROM ownership_dates CROSS JOIN coverage f
  ), milestone_counts AS (
    SELECT
      count(*) FILTER (WHERE m.milestone='onboarding_complete' AND m.occurred_at>=f.source_start) AS onboarded,
      count(*) FILTER (WHERE m.milestone='first_original_save' AND m.occurred_at>=f.source_start) AS saved,
      count(*) FILTER (WHERE m.milestone='first_publication' AND m.occurred_at>=f.publication_start) AS published
    FROM ops.creator_milestones m CROSS JOIN coverage f
    WHERE m.milestone IN ('onboarding_complete','first_original_save','first_publication')
      AND m.occurred_at>=day_start AND m.occurred_at<day_end
  ), metric_counts AS (
    SELECT metric.key,metric.value,
      CASE
        WHEN metric.source_start IS NULL OR metric.source_start>=day_end THEN 'unavailable'
        WHEN metric.source_start>day_start OR metric.provisional THEN 'partial'
        ELSE 'complete'
      END AS coverage
    FROM coverage f CROSS JOIN users_created u CROSS JOIN creation_counts a
    CROSS JOIN ownership_counts o CROSS JOIN milestone_counts m
    CROSS JOIN LATERAL (VALUES
      ('users',u.users,f.identity_start,true),
      ('accounts',a.accounts,f.identity_start,false),
      ('organicCreated',a.organic,f.provenance_start,true),
      ('seededCreated',a.seeded,f.provenance_start,true),
      ('unknownOrigin',a.unknown,f.provenance_start,true),
      ('firstOwned',o.first_owned,f.identity_start,true),
      ('handovers',o.handovers,f.provenance_start,false),
      ('onboardingCompleted',m.onboarded,f.source_start,true),
      ('firstOriginalSaves',m.saved,f.source_start,true),
      ('firstPublications',m.published,f.publication_start,true)
    ) metric(key,value,source_start,provisional)
  )
  INSERT INTO ops.daily_snapshots AS previous(snapshot_day,definition_version,metric,dimension,bucket,value,coverage,captured_at)
  SELECT p_day,2,key,'total','all',CASE WHEN coverage<>'unavailable' THEN value END,coverage,captured
  FROM metric_counts
  ON CONFLICT (snapshot_day,definition_version,metric,dimension,bucket) DO UPDATE
  SET value=EXCLUDED.value,coverage=EXCLUDED.coverage,captured_at=EXCLUDED.captured_at
  WHERE (previous.value,previous.coverage) IS DISTINCT FROM (EXCLUDED.value,EXCLUDED.coverage);
  GET DIAGNOSTICS changed=ROW_COUNT;
  RETURN changed;
END;
$$;

-- The admin-role provisioner grants only the isolated reporting worker access.
REVOKE ALL ON FUNCTION ops.capture_growth(date) FROM PUBLIC,music_runtime;
