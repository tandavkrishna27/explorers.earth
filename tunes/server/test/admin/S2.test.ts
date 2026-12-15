import { expect, it } from "vitest";
import { supportConfiguration, startRequesterSupport } from "../../config/requesterSupport";

const env = {
  EXPLORERS_SUPPORT_INBOX_ENABLED:"true",
  EXPLORERS_SUPPORT_INTAKE_ENABLED:"true",
  EXPLORERS_SUPPORT_ENVIRONMENT:"test",
  EXPLORERS_SUPPORT_PASSWORD_FILE:"/secure/support.pass",
  EXPLORERS_SUPPORT_BINDING_FILE:"/secure/binding",
  EXPLORERS_SUPPORT_KEY_VERSIONS:"8,7",
  EXPLORERS_SUPPORT_KEY_8_FILE:"/secure/current",
  EXPLORERS_SUPPORT_KEY_7_FILE:"/secure/previous",
  MUSIC_DATABASE_HOST:"127.0.0.1",MUSIC_DATABASE_PORT:"55432",MUSIC_DATABASE_NAME:"fixture",
  MUSIC_DATABASE_PASSWORD_FILE:"/secure/public.pass",MUSIC_MODE:"fixture",
};
const values=[Buffer.alloc(32,4).toString("base64url"),"ba".repeat(32),"10".repeat(32),"20".repeat(32),"public-secret"];
it("never enables intake without an inbox or on invalid optional credentials",async()=>{
  expect(await startRequesterSupport({})).toBeUndefined();
  expect(await startRequesterSupport({...env,EXPLORERS_SUPPORT_INBOX_ENABLED:"false"})).toBeUndefined();
  expect(await startRequesterSupport({...env,EXPLORERS_SUPPORT_KEY_8_FILE:""})).toBeUndefined();
  expect(()=>supportConfiguration(env,[...values.slice(0,3),values[2],values[4]])).toThrow();
});
it("pins the support role to the creator database and never grants a founder key",()=>{
  const configured=supportConfiguration(env,values);
  expect(configured.connection).toMatchObject({user:"ops_support_login",host:"127.0.0.1",port:55432,database:"fixture"});
  expect(configured.keys).toEqual({environment:"test",encryptionVersion:8,encryption:{8:values[2],7:values[3]}});
  expect(configured.intake).toBe(true);
  expect(supportConfiguration({...env,EXPLORERS_SUPPORT_INTAKE_ENABLED:"1"},values).intake).toBe(false);
  expect(()=>supportConfiguration({...env,EXPLORERS_SUPPORT_KEY_VERSIONS:"7,7"},values)).toThrow();
});
