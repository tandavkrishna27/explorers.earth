import type {Pool} from "pg";
import {resolveMusicDatabaseConnection} from "../config/music-database-config";

// Provision only the NOLOGIN capability in migration 0076. The deployment
// supplies a dedicated secret-file login. Never reuse the web or owner pool.
export async function deliveryConnection(env:Record<string,string|undefined>) {
  const user=env.EXPLORERS_DELIVERY_DATABASE_USER;
  if (!user || user===env.MUSIC_RUNTIME_DATABASE_USER || user===env.MUSIC_DATABASE_USER ||
    user==="phase1_delivery") throw Error("Dedicated delivery login required");
  return resolveMusicDatabaseConnection({...env,DATABASE_URL:undefined,MUSIC_DATABASE_USER:user,
    MUSIC_DATABASE_PASSWORD_FILE:env.EXPLORERS_DELIVERY_DATABASE_PASSWORD_FILE},"runtime");
}

export async function verifyDeliveryPool(pool:Pick<Pool,"query">) {
  const {rows:[row]}=await pool.query(`SELECT
    l.rolcanlogin AND l.rolinherit AND NOT w.rolcanlogin
    AND NOT EXISTS(SELECT FROM pg_roles r WHERE r.oid IN(l.oid,w.oid)
      AND (r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls))
    AND current_user=session_user
    AND EXISTS(SELECT FROM pg_auth_members WHERE member=l.oid AND roleid=w.oid AND NOT admin_option)
    AND NOT EXISTS(SELECT FROM pg_auth_members WHERE member=w.oid OR (member=l.oid AND roleid<>w.oid)
      OR (roleid=w.oid AND member<>l.oid) OR roleid=l.oid)
    AND NOT has_database_privilege(current_database(),'CREATE,TEMP')
    AND NOT has_schema_privilege('public','CREATE')
    AND has_function_privilege('public.phase1_dispatch(text,jsonb)','EXECUTE')
    AND NOT has_function_privilege('public.phase1_dispatch(text,jsonb)','EXECUTE WITH GRANT OPTION')
    AND NOT EXISTS(SELECT FROM pg_proc WHERE pronamespace='public'::regnamespace
      AND oid<>'public.phase1_dispatch(text,jsonb)'::regprocedure AND has_function_privilege(oid,'EXECUTE'))
    AND NOT EXISTS(SELECT FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind IN ('r','p','v','m','f')
      AND (has_table_privilege(oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
        OR has_any_column_privilege(oid,'SELECT,INSERT,UPDATE,REFERENCES')))
    AND NOT EXISTS(SELECT FROM pg_class WHERE relnamespace='public'::regnamespace AND CASE WHEN relkind='S' THEN has_sequence_privilege(oid,'USAGE,SELECT,UPDATE') ELSE false END) AS safe
    FROM pg_roles l, pg_roles w WHERE l.rolname=current_user AND w.rolname='phase1_delivery'`);
  if(row?.safe!==true) throw Error("Unsafe delivery pool");
}
