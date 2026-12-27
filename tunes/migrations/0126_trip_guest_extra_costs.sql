-- Guest-facing expectations are written separately from the private Trip plan budget.
CREATE OR REPLACE FUNCTION public.phase1_trip_overview_valid(value jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_typeof(value)='object'
   AND value ?& ARRAY['summary','relatedPostUrl','included','excluded','optional']
   AND (value-ARRAY['summary','relatedPostUrl','included','excluded','optional','estimatedExtraCosts']::text[])='{}'::jsonb
   AND (NOT (value ? 'estimatedExtraCosts') OR value->'estimatedExtraCosts'='null'::jsonb
      OR (jsonb_typeof(value->'estimatedExtraCosts')='string'
        AND length(btrim(value->>'estimatedExtraCosts')) BETWEEN 1 AND 2000))
   AND jsonb_typeof(value->'summary')='string' AND length(value->>'summary')<=3000
   AND (value->'relatedPostUrl'='null'::jsonb OR (jsonb_typeof(value->'relatedPostUrl')='string'
     AND length(value->>'relatedPostUrl')<=2048 AND value->>'relatedPostUrl' ~ '^https://[^[:space:]]+$'))
   AND jsonb_typeof(value->'included')='array' AND jsonb_array_length(value->'included')<=20
   AND jsonb_typeof(value->'excluded')='array' AND jsonb_array_length(value->'excluded')<=20
   AND jsonb_typeof(value->'optional')='array' AND jsonb_array_length(value->'optional')<=20
   AND NOT EXISTS(SELECT FROM jsonb_array_elements(value->'included') x
      WHERE jsonb_typeof(x)<>'string' OR length(btrim(x#>>'{}')) NOT BETWEEN 1 AND 200)
   AND NOT EXISTS(SELECT FROM jsonb_array_elements(value->'excluded') x
      WHERE jsonb_typeof(x)<>'string' OR length(btrim(x#>>'{}')) NOT BETWEEN 1 AND 200)
   AND NOT EXISTS(SELECT FROM jsonb_array_elements(value->'optional') x
      WHERE jsonb_typeof(x)<>'string' OR length(btrim(x#>>'{}')) NOT BETWEEN 1 AND 200)
$$;
