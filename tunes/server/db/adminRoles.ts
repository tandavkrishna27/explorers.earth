import type { PoolClient } from "pg";

// Login issuance and rotation are operator-only. Each optional <role>_login
// must inherit exactly its named capability, with no other incoming edges.
const capabilities = ["ops_reader", "ops_command", "ops_support", "ops_retention", "ops_seed_mcp"] as const;
const principals = [...capabilities, ...capabilities.map(name => name + "_login")];
const functions = {
  "ops.admin_content_creation(uuid,bigint,uuid,bigint,bytea,text,uuid,text,jsonb)": ["ops_command"],
  "ops.admin_content_action(uuid,bigint,uuid,bigint,bytea,text,uuid,text,jsonb)": ["ops_command"],
  "ops.admin_recommendation_rating_action(uuid,bigint,uuid,bigint,bytea,text,uuid,text,jsonb)": ["ops_command"],
  "ops.admin_decision(uuid,bigint,uuid,bigint,bytea,text,uuid,text,jsonb)": ["ops_command"],
  "ops.admin_seed_pilot(uuid,bigint,uuid,bigint,bytea,text,uuid,text,jsonb)": ["ops_command"],
  "ops.founder_inbox_workspace(uuid,bigint,uuid,bigint,bytea,text,uuid,text,uuid,jsonb)": ["ops_command"],
  "ops.erase_deleted_support_account_notes()": [],
  "ops.expire_support_account_notes(integer)": ["ops_retention"],
  "ops.founder_support(uuid,bigint,uuid,bigint,bytea,text,uuid,text,uuid,jsonb)": ["ops_command"],
  "ops.requester_support(text,text,text,text,uuid,jsonb)": ["ops_support"],
  "ops.shutdown_workspace(text)": ["ops_command"],
  "ops.read_admin_records(uuid,bigint,uuid,bigint,bytea,text,uuid,text,jsonb)": ["ops_reader"],
  "ops.admin_report(uuid,bigint,uuid,bigint,bytea,text,uuid,text,timestamp with time zone,timestamp with time zone,text,text,text)": ["ops_reader"],
  "ops.capture_metrics(text)": ["ops_retention"],
  "ops.capture_growth(date)": ["ops_retention"],
  "ops.admin_growth_series(uuid,bigint,uuid,bigint,bytea,text,uuid,date,date)": ["ops_reader"],
  "ops.admin_traffic_report(uuid,bigint,uuid,bigint,bytea,text,uuid,timestamp with time zone,timestamp with time zone,text,text,text,text,uuid)": ["ops_reader"],
  "ops.requester_chat(text,text,text,text,uuid,jsonb)": ["ops_support"],
  "ops.founder_chat(uuid,bigint,uuid,bigint,bytea,text,uuid,text,uuid,jsonb)": ["ops_command"],
  "ops.expire_support_chat(integer)": ["ops_retention"],
  "ops.expire_metrics()": ["ops_retention"],
  "ops.expire_content_revisions(integer)": ["ops_retention"],
  "ops.erase_deleted_content_revisions()": [],
  "ops.capture_creator_activation()": [],
  "ops.associate_new_support_contact()": [],
  "ops.reference_new_support_message()": [],
  "ops.support_conversation_preview(uuid,bigint,uuid,bigint,bytea,text,uuid,uuid)": ["ops_reader"],
  "ops.snapshot_creator_publication()": [],
  "ops.record_creator_publication_origin()": [],
  "ops.finalize_creator_publication()": [],
  "ops.erase_creator_publication_origins()": [],
  "ops.issue_admin_session(text,uuid,uuid,bigint,text,uuid,bigint,bytea,uuid,bytea,uuid,uuid,bytea,text,text,uuid)": ["ops_command"],
  "ops.workspace_session(text,bytea,text,uuid,uuid)": ["ops_command"],
  "ops.workspace_access(uuid,bigint,uuid,bigint,bytea,text,uuid)": ["ops_reader"],
  "ops.workspace_audit(uuid,bigint,uuid,bigint,bytea,text,uuid,text,uuid,jsonb)": ["ops_reader"],
  "ops.begin_admin_auth(text,uuid,bytea,bytea,bytea,bytea,text,text,uuid,bigint,bytea,uuid,uuid,uuid,bytea)": ["ops_command"],
  "ops.take_admin_auth(text,bytea,bytea,uuid,bigint,bytea)": ["ops_command"],
  "ops.finish_admin_auth(text,uuid,bytea,bytea,bytea,integer,bytea,bytea,boolean)": ["ops_command"],
  "ops.admin_session_projection(uuid,bigint,uuid,bigint,bytea,text,uuid)": ["ops_reader"],
  "ops.append_admin_audit(uuid,bigint,uuid,bigint,bytea,text,uuid,text,text,text)": ["ops_reader", "ops_command"],
  "ops.expire_admin_attempts()": ["ops_retention"],
  "ops.lookup_hosted_seed_mcp_grant(bytea)": ["ops_seed_mcp"],
  "ops.reserve_hosted_seed_mcp_call(bytea,uuid,text,text)": ["ops_seed_mcp"],
  "ops.audit_hosted_seed_mcp_call(uuid,text,text)": ["ops_seed_mcp"],
  "ops.stage_hosted_seed_profile(uuid,bytea,uuid,jsonb)": ["ops_seed_mcp"],
} as const;

// Requester credentials are isolated from all private workspace roles.
const expected = new Set([
  ...capabilities.flatMap(role => [role + ":database:CONNECT", role + ":ops:USAGE"]),
  ...Object.entries(functions).flatMap(([signature, roles]) => roles.map(role => role + ":" + signature + ":EXECUTE")),
]);

async function assertRoleGraph(db: PoolClient): Promise<void> {
  const { rows } = await db.query<{ safe: boolean }>(`
    WITH managed AS (
      SELECT r.*, r.rolname = ANY($1::name[]) AS capability
      FROM pg_catalog.pg_roles r WHERE r.rolname = ANY($2::name[])
    ), edges AS (
      SELECT granted.rolname AS parent, member.rolname AS child, m.admin_option
      FROM pg_catalog.pg_auth_members m
      JOIN pg_catalog.pg_roles granted ON granted.oid = m.roleid
      JOIN pg_catalog.pg_roles member ON member.oid = m.member
      WHERE m.roleid IN (SELECT oid FROM managed) OR m.member IN (SELECT oid FROM managed)
    )
    SELECT (SELECT count(*) FROM managed WHERE capability) = cardinality($1::name[])
      AND NOT EXISTS (
        SELECT FROM managed r WHERE r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication
          OR r.rolbypassrls OR r.rolcanlogin = capability OR r.rolinherit = capability
          OR (NOT capability AND NOT EXISTS (SELECT FROM edges e WHERE e.child = r.rolname))
          OR pg_catalog.has_database_privilege(r.oid,current_database(),'CREATE,TEMP')
          OR pg_catalog.has_schema_privilege(r.oid,'public','USAGE,CREATE')
      )
      AND NOT EXISTS (
        SELECT FROM edges WHERE admin_option OR NOT (parent = ANY($1::name[])) OR child <> parent || '_login'
      ) AS safe`, [capabilities, principals]);
  if (rows[0]?.safe !== true) throw new Error("Unsafe admin role attributes or membership");
}

async function checkPrivileges(db: PoolClient, requireComplete: boolean): Promise<void> {
  await assertRoleGraph(db);
  // Per-schema ACLs can only add privileges. The creating role must also
  // remove PostgreSQL's global default function EXECUTE for PUBLIC.
  const defaults = await db.query<{ safe: boolean }>(`
    SELECT n.nspowner = r.oid AND d.datdba = r.oid
      AND EXISTS (
        SELECT FROM pg_catalog.pg_default_acl a
        WHERE a.defaclrole = r.oid AND a.defaclnamespace = 0 AND a.defaclobjtype = 'f'
      )
      AND NOT EXISTS (
        SELECT FROM pg_catalog.pg_default_acl a CROSS JOIN LATERAL pg_catalog.aclexplode(a.defaclacl) acl
        WHERE a.defaclrole = r.oid AND a.defaclnamespace IN (0,n.oid)
          AND a.defaclobjtype IN ('r','S','f') AND acl.grantee <> r.oid
      )
      AND NOT EXISTS (
        SELECT FROM pg_catalog.pg_proc p
        WHERE p.pronamespace = n.oid AND (p.proowner <> r.oid
          OR p.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog, pg_temp']
          OR p.prosecdef IS DISTINCT FROM (p.oid = ANY($1::regprocedure[])))
      )
      AND NOT EXISTS (
        SELECT FROM pg_catalog.pg_class c WHERE c.relnamespace = n.oid AND c.relowner <> r.oid
      ) AS safe
    FROM pg_catalog.pg_namespace n, pg_catalog.pg_database d, pg_catalog.pg_roles r
    WHERE n.nspname = 'ops' AND d.datname = current_database() AND r.rolname = current_user`,
    [Object.keys(functions)]);
  if (defaults.rows[0]?.safe !== true) throw new Error("Unsafe admin ownership, routine or default privileges");

  // Check grant *sources* as well as effective access. A login with a direct
  // duplicate grant could otherwise keep it after its membership is revoked.
  const grants = await db.query<{
    grantee: string | null; privilege: string; object_name: string; grantable: boolean; owner_grant: boolean;
  }>(`
    WITH objects AS (
      SELECT 'database' AS object_name, false AS private, d.datdba AS owner,
        coalesce(d.datacl,acldefault('d',d.datdba)) AS acl
      FROM pg_database d WHERE d.datname = current_database()
      UNION ALL
      SELECT n.nspname::text, n.nspname = 'ops', n.nspowner, coalesce(n.nspacl,acldefault('n',n.nspowner))
      FROM pg_namespace n WHERE n.nspname IN ('public','ops')
      UNION ALL
      SELECT n.nspname || '.' || c.relname, n.nspname = 'ops', c.relowner, c.relacl
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname IN ('public','ops')
      UNION ALL
      SELECT 'column', n.nspname = 'ops', c.relowner, a.attacl
      FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname IN ('public','ops') AND a.attacl IS NOT NULL
      UNION ALL
      SELECT n.nspname || '.' || p.proname || '(' || replace(oidvectortypes(p.proargtypes),', ', ',') || ')',
        n.nspname = 'ops', p.proowner, coalesce(p.proacl,acldefault('f',p.proowner))
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname IN ('public','ops')
    )
    SELECT grantee.rolname AS grantee, acl.privilege_type AS privilege, o.object_name,
      acl.is_grantable AS grantable, acl.grantor = o.owner AS owner_grant
    FROM objects o CROSS JOIN LATERAL aclexplode(o.acl) acl
    LEFT JOIN pg_roles grantee ON grantee.oid = acl.grantee
    WHERE (o.private AND acl.grantee <> o.owner) OR acl.grantee = 0 OR grantee.rolname = ANY($1::name[])`,
    [principals]);
  const missing = new Set(expected);
  for (const row of grants.rows) {
    const key = [row.grantee, row.object_name, row.privilege].join(":");
    if (!row.owner_grant || row.grantable || !missing.delete(key)) {
      throw new Error("Unexpected admin privilege grant");
    }
  }
  if (requireComplete && missing.size) throw new Error("Required admin privilege missing");
}

export async function verifyAdminRoles(db: PoolClient): Promise<void> {
  await checkPrivileges(db, true);
}

// The deployment gate or quarantined restore owns the surrounding transaction.
// Never normalize a hostile role, silently remove unexpected grants or issue
// login credentials as a side effect of provisioning.
export async function provisionAdminRoles(db: PoolClient): Promise<void> {
  for (const role of capabilities) {
    await db.query(`DO $bootstrap$ BEGIN
      IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = '${role}') THEN
        CREATE ROLE ${role} NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
      END IF;
    END $bootstrap$`);
  }
  await checkPrivileges(db, false);
  const { rows: [target] } = await db.query<{ database: string }>("SELECT pg_catalog.quote_ident(current_database()) AS database");
  const roles = capabilities.join(",");
  await db.query(`GRANT CONNECT ON DATABASE ${target.database} TO ${roles}`);
  await db.query(`GRANT USAGE ON SCHEMA ops TO ${roles}`);
  for (const [signature, allowed] of Object.entries(functions)) {
    if (allowed.length) await db.query(`GRANT EXECUTE ON FUNCTION ${signature} TO ${allowed.join(",")}`);
  }
  await verifyAdminRoles(db);
}
