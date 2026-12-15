// This module also ships next to the standalone backup program. No application imports.
import { createHash } from "node:crypto";

const foundation = ["admin_grants", "admin_sessions", "auth_attempts", "actions", "audit_events", "job_runs"];
const operations = [...foundation, "tickets", "ticket_contacts", "ticket_messages", "ticket_events",
  "visibility_holds", "account_lifecycle_reviews", "account_suspensions", "profile_provenance",
  "account_history", "account_verifications"];
const metrics = [...operations, "creator_milestones", "daily_snapshots"];

// Reviewed PostgreSQL 15 structures. Never learn a fingerprint from the database being checked.
const versions = new Map([
  ["0072_super_admin_foundation", [foundation, "87c825c689ea42b5996ff759b626ae9019240caeb28440782782ed20962ee0a6"]],
  ["0073_super_admin_operations", [operations, "3ea7d784d7578ff5a717b479c0e8550fd38dd3e044ee558344d64fce1e854cf1"]],
  ["0074_super_admin_metrics", [metrics, "e097b3e5d0a5f2fb843faf6a881bb6d508865d31540e79264a0c57d986f57bdb"]],
]);

export function adminTables(marker) {
  return [...(versions.get(marker)?.[0] ?? [])].sort();
}
export function expectedAdminFingerprint(marker) {
  return versions.get(marker)?.[1];
}
export function adminFingerprint(projection) {
  if (!Array.isArray(projection) || !projection.length || !projection.every(Array.isArray)) {
    throw new Error("Missing private schema projection");
  }
  return createHash("sha256").update(JSON.stringify(projection)).digest("hex");
}

// A single statement gives backup, deployment and readiness the same snapshot.
// Use logical definitions, never catalog OIDs or physical order. Privileges and
// ownership are verified separately after provisioning and after a restore.
export const ADMIN_SCHEMA_QUERY = `
WITH objects AS (
  SELECT c.* FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='ops'
), components(entry) AS (
  SELECT jsonb_build_array('relation',relname,relkind,relpersistence,relrowsecurity,relforcerowsecurity,
    CASE WHEN relkind IN ('v','m') THEN pg_get_viewdef(oid,false) END)
  FROM objects
  UNION ALL
  SELECT jsonb_build_array('column',c.relname,a.attnum,a.attname,format_type(a.atttypid,a.atttypmod),
    a.attnotnull,a.attidentity,a.attgenerated,pg_get_expr(d.adbin,d.adrelid),coll.collname)
  FROM objects c JOIN pg_catalog.pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
  LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum
  LEFT JOIN pg_catalog.pg_collation coll ON coll.oid=a.attcollation WHERE c.relkind IN ('r','p','v','m','f')
  UNION ALL
  SELECT jsonb_build_array('constraint',c.relname,k.conname,k.contype,k.convalidated,pg_get_constraintdef(k.oid,false))
  FROM objects c JOIN pg_catalog.pg_constraint k ON k.conrelid=c.oid
  UNION ALL
  SELECT jsonb_build_array('index',c.relname,i.indisvalid,i.indisready,pg_get_indexdef(i.indexrelid))
  FROM objects c JOIN pg_catalog.pg_index i ON i.indexrelid=c.oid
  UNION ALL
  SELECT jsonb_build_array('trigger',c.relname,t.tgname,t.tgenabled,pg_get_triggerdef(t.oid,false))
  FROM objects c JOIN pg_catalog.pg_trigger t ON t.tgrelid=c.oid
  -- Internal FK trigger names contain instance-specific OIDs. Surface only deviations.
  WHERE NOT t.tgisinternal OR (t.tgconstraint <> 0 AND t.tgenabled <> 'O')
  UNION ALL
  SELECT jsonb_build_array('routine',p.proname,pg_get_function_identity_arguments(p.oid),pg_get_functiondef(p.oid))
  FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON p.pronamespace=n.oid WHERE n.nspname='ops'
  UNION ALL
  SELECT jsonb_build_array('enum',t.typname,e.enumsortorder,e.enumlabel)
  FROM pg_catalog.pg_type t JOIN pg_catalog.pg_namespace n ON n.oid=t.typnamespace
    JOIN pg_catalog.pg_enum e ON e.enumtypid=t.oid WHERE n.nspname='ops'
  UNION ALL
  SELECT jsonb_build_array('sequence',c.relname,s.seqstart::text,s.seqincrement::text,
    s.seqmax::text,s.seqmin::text,s.seqcache::text,s.seqcycle)
  FROM objects c JOIN pg_catalog.pg_sequence s ON s.seqrelid=c.oid
  UNION ALL
  SELECT jsonb_build_array('policy',c.relname,p.polname,p.polcmd,p.polpermissive,pg_get_expr(p.polqual,c.oid),pg_get_expr(p.polwithcheck,c.oid))
  FROM objects c JOIN pg_catalog.pg_policy p ON p.polrelid=c.oid
)
SELECT jsonb_agg(entry ORDER BY entry::text COLLATE "C") AS admin_projection FROM components`;
