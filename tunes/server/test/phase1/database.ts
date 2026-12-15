import {randomBytes} from 'node:crypto';
import pg from 'pg';
import {migrateMusicDatabase} from '../../db/migrate';
import {provisionMusicRuntimeLogin} from '../../db/music-runtime-role';
import {validateIntegrationDatabaseTarget} from '../integration-global-setup';
import {MusicMigrationTestResources} from '../migrations/music-migration-test-resources';

// Each suite owns one database and login inside the already attested disposable cluster.
export async function isolatedDatabase() {
  if (process.env.MUSIC_INTEGRATION_SETUP !== '1') throw Error('Requires attested integration setup');
  const target = validateIntegrationDatabaseTarget(process.env.DATABASE_URL_TEST ?? '');
  const resources = new MusicMigrationTestResources();
  const admin = new pg.Pool({connectionString:target.href, max:1});
  const name = 'music_c3_p1_' + randomBytes(10).toString('hex');
  const login = {loginRole:name+'_user', password:randomBytes(32).toString('base64url')};
  await admin.query('CREATE DATABASE '+name);
  target.pathname='/'+name;
  const owner=resources.trackPool(new pg.Pool({connectionString:target.href,max:6}));
  async function runtimeLogin() {
    await provisionMusicRuntimeLogin(owner,login);
    const url=new URL(target);
    url.username=login.loginRole;
    url.password=login.password;
    return resources.trackPool(new pg.Pool({connectionString:url.href,max:8}));
  }
  const worker=name+"_mail";
  async function deliveryLogin(){
    const password=randomBytes(32).toString("base64url");
    await owner.query("CREATE ROLE "+worker+" LOGIN PASSWORD '"+password+"' IN ROLE phase1_delivery");
    const url=new URL(target);
    url.username=worker;
    url.password=password;
    return resources.trackPool(new pg.Pool({connectionString:url.href,max:3}));
  }
  async function close() {
    try {
      await resources.closeAllPools();
      await admin.query('DROP DATABASE '+name);
      await admin.query('DROP ROLE IF EXISTS '+worker);
      await admin.query('DROP ROLE IF EXISTS '+login.loginRole);
    } finally { await admin.end(); }
  }
  return {owner, runtimeLogin, deliveryLogin, login, close};
}

export async function phaseDatabase() {
  const database = await isolatedDatabase();
  try {
    await migrateMusicDatabase(database.owner);
    return {...database, runtime:await database.runtimeLogin()};
  } catch (error) {
    await database.close();
    throw error;
  }
}
