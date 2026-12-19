import pg from "pg";
import { readSecureMusicSecretFile } from "./secure-music-secret-file";

type Environment=Record<string,string|undefined>;

function versions(env:Environment) {
  const values=(env.EXPLORERS_SUPPORT_KEY_VERSIONS??"").split(",");
  if (!values.length||values.length>8||new Set(values).size!==values.length||
    values.some(value=>!/^[1-9]\d{0,9}$/.test(value)||Number(value)>2147483647)) throw new Error("Invalid versions");
  return values;
}

export function supportConfiguration(env:Environment,values:readonly string[]) {
  const ordered=versions(env);
  const [password,bindingKey]=values;
  const environment=env.EXPLORERS_SUPPORT_ENVIRONMENT;
  const host=env.MUSIC_DATABASE_HOST, database=env.MUSIC_DATABASE_NAME;
  const port=Number(env.MUSIC_DATABASE_PORT??"5432");
  const decoded=Buffer.from(password,"base64url");
  if(env.EXPLORERS_SUPPORT_INBOX_ENABLED!=="true"||!host||!database||
    !/^[a-z0-9][a-z0-9.-]{0,252}$/.test(host)||!/^[a-z_][a-z0-9_]{1,62}$/.test(database)||
    !Number.isInteger(port)||port<1||port>65535||!["live","fixture"].includes(env.MUSIC_MODE??"")||
    (environment!=="test"&&environment!=="production")||
    (environment==="production")!==(env.EXPLORERS_DEPLOYMENT_TIER==="production")||
    (environment==="production"&&(env.MUSIC_MODE!=="live"||host!=="postgres"||port!==5432))||
    decoded.length<32||decoded.toString("base64url")!==password||
    values.length!==ordered.length+3||new Set(values).size!==values.length||
    values.slice(1,-1).some(value=>!/^[0-9a-f]{64}$/.test(value)))throw Error("Invalid support configuration");
  const encryption=Object.fromEntries(ordered.map((version,i)=>[version,values[i+2]]));
  return {
    connection:{user:"ops_support_login",host,port,database,password},
    keys:{environment:environment as "test"|"production",encryptionVersion:Number(ordered[0]),encryption},
    bindingKey,inbox:true,intake:env.EXPLORERS_SUPPORT_INTAKE_ENABLED==="true",
  };
}

// Independent, lazy pool. A disabled or incomplete configuration does not
// depend on a running founder service and cannot break creator startup.
export async function startRequesterSupport(env:Environment) {
  if (env.EXPLORERS_SUPPORT_INBOX_ENABLED!=="true"||env.EXPLORERS_MAINTENANCE_PAUSED!==undefined) return;
  try {
    const paths=[env.EXPLORERS_SUPPORT_PASSWORD_FILE,env.EXPLORERS_SUPPORT_BINDING_FILE,
      ...versions(env).map(version=>env["EXPLORERS_SUPPORT_KEY_"+version+"_FILE"]),env.MUSIC_DATABASE_PASSWORD_FILE];
    if(!paths.every((path):path is string=>!!path))return;
    const secrets=await Promise.all(paths.map(path=>readSecureMusicSecretFile(path,{
      mode:env.MUSIC_MODE==="fixture"?"fixture":"live",
    })));
    const {connection,...settings}=supportConfiguration(env,secrets);
    const pool=new pg.Pool({...connection,max:2,connectionTimeoutMillis:1500,
      idleTimeoutMillis:10_000,statement_timeout:3000,query_timeout:4000});
    pool.on("error",()=>console.error("Support database connection unavailable"));
    return {...settings,pool};
  } catch {
    console.error("Support disabled because requester credentials are unavailable");
    return undefined;
  }
}
