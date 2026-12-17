import { randomBytes,randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll,beforeAll,beforeEach } from "vitest";
import { validateIntegrationDatabaseTarget } from "../integration-global-setup";
import { migrateMusicDatabase } from "../../db/migrate";
import { provisionMusicRuntimeLogin } from "../../db/music-runtime-role";
import { provisionAdminRoles } from "../../db/adminRoles";
import { seedAdminScenario } from "./fixtures";
import { createAdminPool } from "../../admin/db";
import { createAdminContext } from "../../admin/context";

export function workspaceDatabase(){
  const name="admin_workspace_"+randomUUID().replaceAll("-","");
  const url=validateIntegrationDatabaseTarget(process.env.DATABASE_URL_TEST??"");
  const cluster=new pg.Pool({connectionString:url.href,max:1});
  let db:pg.Pool,guest:pg.Pool,command:pg.Pool,reader:pg.Pool,aggregate:pg.Pool;
  let fixture:Awaited<ReturnType<typeof seedAdminScenario>>;
  const roles:string[]=[];
  beforeAll(async()=>{
    await cluster.query("CREATE DATABASE "+name);
    const conn=new URL(url);conn.pathname="/"+name;
    db=new pg.Pool({connectionString:conn.href,max:3});
    await migrateMusicDatabase(db);
    // Synthetic account state belongs only to disposable workspace databases.
    await db.query(`CREATE TABLE ops.seed_fixture_accounts (
      draft_id uuid PRIMARY KEY REFERENCES ops.seed_drafts(id),
      account_id uuid NOT NULL UNIQUE REFERENCES public.creator_accounts(id),
      published_version bigint NOT NULL
    )`);
    const runtime="session_fixture_"+process.pid;
    const runtimePassword=randomBytes(32).toString("base64url");
    await provisionMusicRuntimeLogin(db,{loginRole:runtime,password:runtimePassword});
    const publicConnection = new URL(conn);
    publicConnection.username=runtime;
    publicConnection.password=runtimePassword;
    guest=new pg.Pool({connectionString:publicConnection.href,max:4});
    roles.push(runtime);
    const c=await db.connect();
    try{await provisionAdminRoles(c);}finally{c.release();}
    async function loginPool(role:string) {
      const password=randomBytes(32).toString("base64url");
      await db.query("CREATE ROLE "+role+"_login LOGIN INHERIT PASSWORD '"+password+"'");
      roles.push(role+"_login");
      await db.query("GRANT "+role+" TO "+role+"_login");
      conn.username=role+"_login";conn.password=password;
      return conn.href;
    }
    command = new pg.Pool({connectionString:await loginPool("ops_command"),max:3});
    const readerConnection = await loginPool("ops_reader");
    reader = createAdminPool(readerConnection,"interactive");
    aggregate = createAdminPool(readerConnection,"aggregate");

  },120000);
  let aggregateShutdown:Promise<void>|undefined;
  const closeAggregate = () => aggregateShutdown ??= aggregate?.end();
  afterAll(async()=>{
    await guest?.end();await closeAggregate();await reader?.end();await command?.end();await db?.end();
    await cluster.query("DROP DATABASE IF EXISTS "+name);
    for(const role of roles)await cluster.query("DROP ROLE "+role);
    await cluster.end();
  });
  beforeEach(async()=>{
    await db.query("TRUNCATE ops.tickets,ops.admin_grants,ops.creator_milestones,ops.profile_provenance,public.auth_user,public.creator_accounts CASCADE");
    const c=await db.connect();
    try{fixture=await seedAdminScenario(c,()=>new Date(Date.now()-1200));}finally{c.release();}
  });
  return ()=>({db,guest,reader,aggregate,closeAggregate,command,fixture,ctx:()=>createAdminContext(reader,{...fixture.founder,requestId:randomUUID(),
    now:new Date(),signal:new AbortController().signal})});
}
