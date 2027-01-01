import { constants,closeSync,openSync,readFileSync,fstatSync,realpathSync } from "node:fs";
import { z } from "zod";
import { validateKeys } from "./auth/keys";
import { adminRedirect } from "./auth/attempts";
import { capabilities } from "../../shared/admin/capabilities";
import { isR2Endpoint } from "../services/s3Endpoint";

const keyRing=z.record(z.string(),z.string());
const secret=z.string().regex(/^\S+$/);
const mediaBucket=z.string().min(3).max(63).regex(/^[a-z0-9][a-z0-9.-]*[a-z0-9]$/).refine(v=>!v.includes("..")&&!/^[0-9.]+$/.test(v));
const input=z.strictObject({
  origin:secret,clientId:secret,creatorClientId:secret,clientSecret:secret,
  reader:secret,command:secret,
  keys:z.strictObject({environment:z.enum(["test","production"]),pinVersion:z.number(),encryptionVersion:z.number(),
    pins:keyRing,encryption:keyRing}),
  supportKeys:z.strictObject({environment:z.enum(["test","production"]),encryptionVersion:z.number().int().positive(),encryption:keyRing}).optional(),
  mediaS3:z.union([z.strictObject({
    bucket:mediaBucket,
    region:z.string().min(8).max(32).regex(/^[a-z]{2}-[a-z-]+-[0-9]$/),
    accessKeyId:z.string().regex(/^[A-Z0-9]{16,128}$/),
    secretAccessKey:z.string().regex(/^[a-zA-Z0-9/+]{40}$/),
  }),z.strictObject({
    provider:z.literal("r2"),bucket:mediaBucket,region:z.literal("auto"),
    endpoint:z.string().refine(isR2Endpoint),
    accessKeyId:z.string().regex(/^[a-f0-9]{32}$/),
    secretAccessKey:z.string().regex(/^[a-f0-9]{64}$/),
  })]).optional(),
  mediaRoot:z.string().min(1).optional(),
  capabilities:z.array(z.enum(capabilities)).default([]),
});
export type AdminConfig=z.output<typeof input>;

function database(url:string,role:string){
  const u=new URL(url);
  if(!["postgres:","postgresql:"].includes(u.protocol)||u.username!=="ops_"+role+"_login"||
    !u.password||!u.hostname||!/^\/[\w-]+$/.test(u.pathname)||u.hash||u.search)throw Error("Invalid database configuration");
  return u;
}
export function parseConfig(value:unknown):AdminConfig{
  const c=input.parse(value);
  if(process.env.NODE_ENV==="production" && c.keys.environment!=="production")throw Error("Production keys required");
  validateKeys(c.keys);adminRedirect(c.keys.environment,c.origin);
  const a=database(c.reader,"reader"), b=database(c.command,"command");
  if(a.host!==b.host||a.pathname!==b.pathname||decodeURIComponent(a.password)===decodeURIComponent(b.password)||
    c.clientId===c.creatorClientId||new Set(c.capabilities).size!==c.capabilities.length||
    c.capabilities.includes("privateInspection")&&!c.capabilities.includes("records"))throw Error("Invalid workspace configuration");
  if(c.capabilities.includes("seeding")&&(process.env.NODE_ENV!=="test"||!c.capabilities.includes("decisions")))throw Error("Seeding unavailable");
  if(c.capabilities.includes("contentUndo")&&(process.env.NODE_ENV!=="test"||!c.capabilities.includes("decisions")))throw Error("Content undo unavailable");
  if(c.capabilities.includes("moderation")&&!c.capabilities.includes("decisions"))throw Error("Moderation unavailable");
  if(c.capabilities.includes("decisions")&&(new URL(c.origin).hostname!=="127.0.0.1"||c.keys.environment!=="test"||
    !c.capabilities.includes("records")||!c.capabilities.includes("audit")))throw Error("Decisions unavailable");
  if(c.capabilities.includes("profileCorrections")&&
    (c.keys.environment!=="production"||!c.capabilities.includes("records")||!c.capabilities.includes("audit")))
    throw Error("Profile corrections unavailable");
  if(c.capabilities.includes("seedPilot")&&
    (c.keys.environment!=="production"||!c.capabilities.includes("records")||!c.capabilities.includes("audit")))
    throw Error("Seed pilot unavailable");
  if(c.capabilities.includes("support")){
    const sk=c.supportKeys;
    if(!sk||sk.environment!==c.keys.environment||!sk.encryption[sk.encryptionVersion])throw Error("Support keys unavailable");
    const values=new Set([...Object.values(c.keys.pins),...Object.values(c.keys.encryption)]);
    for(const [version,key] of Object.entries(sk.encryption)){
      if(!/^[1-9]\d*$/.test(version)||!Number.isSafeInteger(+version)||+version>2147483647||!(/^[0-9a-f]{64}$/).test(key)||
        Object.hasOwn(c.keys.encryption,version)||values.has(key))throw Error("Separate support keys required");
      values.add(key);
    }
  }
  if(c.mediaS3 && (c.keys.environment!=="production"||!c.capabilities.includes("records")||
    c.mediaS3.secretAccessKey===c.clientSecret))throw Error("Separate production media configuration required");
  if(c.mediaRoot && c.keys.environment!=="test")throw Error("Local media is test-only");
  // The production network is private to the Compose project.
  if(c.keys.environment==="production" && a.host!=="postgres:5432")throw Error("Private database required");
  return c;
}

export function readConfig():AdminConfig{
  const file="/run/secrets/admin.json";
  if(realpathSync(file)!==file)throw Error("Invalid secret file");
  const fd=openSync(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try{
    const stat=fstatSync(fd);
    if(!stat.isFile()||stat.nlink!==1||stat.uid!==process.getuid?.()||(stat.mode&0o077)!==0||stat.size>65536)throw Error("Invalid secret file permissions");
    return parseConfig(JSON.parse(readFileSync(fd,"utf8")));
  }finally{closeSync(fd);}
}
