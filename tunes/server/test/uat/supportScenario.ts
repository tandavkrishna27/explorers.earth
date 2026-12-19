import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { createSupport } from "../../application/support";
import { validateIntegrationDatabaseTarget } from "../integration-global-setup";
import type { workspaceDatabase } from "../admin/workspaceDatabase";

type Fixture = ReturnType<ReturnType<typeof workspaceDatabase>>;

// Submit through the same restricted requester service as the public app.
// The browser receives neither the requester login nor the test support keys.
export async function pilotIntake(db:Fixture['db'],origin:string) {
  const url = new URL(validateIntegrationDatabaseTarget(process.env.DATABASE_URL_TEST ?? ""));
  url.pathname = "/" + (await db.query("SELECT current_database() AS name")).rows[0].name;
  url.username = "ops_support_login";
  url.password = randomBytes(32).toString("base64url");
  const keys = {environment:"test" as const,encryptionVersion:8,encryption:{8:randomBytes(32).toString("hex")}};
  const pool = new pg.Pool({connectionString:url.href,max:2});
  const optionsForOrigin = (origin:string)=>({pool,keys,origin,bindingKey:randomBytes(32).toString("hex"),inbox:true,intake:true});
  const forOrigin = (origin:string)=>createSupport(optionsForOrigin(origin));

  async function close() {
    await pool.end();
    await db.query("DROP ROLE ops_support_login");
  }

  await db.query("CREATE ROLE ops_support_login LOGIN INHERIT PASSWORD '"+url.password+"'");
  try {
    await db.query("GRANT ops_support TO ops_support_login");
    return {support:forOrigin(origin),forOrigin,optionsForOrigin,keys,close};
  } catch (error) { await close(); throw error; }
}

export async function supportScenario({db,fixture}:Fixture) {
  const {support,forOrigin,keys,close}=await pilotIntake(db,"https://test.invalid");
  async function signedIn(userId:string) {
    const caller = {userId,sessionToken:randomUUID()};
    await db.query("INSERT INTO auth_account(id,account_id,provider_id,user_id,updated_at) VALUES ($1,$1,'google',$1,now()) ON CONFLICT (id) DO NOTHING",[userId]);
    await db.query("INSERT INTO auth_session(id,token,user_id,expires_at,updated_at) VALUES ($1,$2,$3,now()+interval '1 hour',now())",
      [randomUUID(),caller.sessionToken,userId]);
    const {intent} = await support.context(caller,"dashboard");
    return {caller,intent};
  }
  try {
    await db.query("INSERT INTO account_presentation(account_id) VALUES ($1) ON CONFLICT (account_id) DO NOTHING",[fixture.linked]);
    const creator = await signedIn(fixture.creator);
    const unrelated = await signedIn(fixture.emptySignup.userId);
    const complaint = {topic:"complaint",subject:"Missing reading list",body:"My club listing disappeared."};
    const {reference} = await support.submitTicket(creator.caller,creator.intent,{...complaint,requestKey:randomUUID()});
    // A contact message alone is not proof. Supply a separately verified account
    // association only for the signed-in ticket, as in the S2 integration fixture.
    const primary = await db.query("UPDATE ops.tickets SET target_type='account',target_id=$2 WHERE reference=$1 RETURNING id",
      [reference,fixture.linked]);
    const visitor = {guest:randomBytes(32).toString("base64url")};
    const {intent} = await support.context(visitor,"contact");
    const report = {topic:"feedback",subject:"Guest reading list report",body:"Guest-only details",email:"guest@example.invalid"};
    const submitted = await support.submitTicket(visitor,intent,{...report,requestKey:randomUUID(),link:"/river-club"});
    const guest = await db.query("SELECT id FROM ops.tickets WHERE reference=$1",[submitted.reference]);
    async function submitAnotherTicket() {
      const report = {topic:"complaint", subject:"Duplicate club listing", body:"I see two entries for my club."};
      const {intent: secondIntent} = await support.context(creator.caller,"dashboard");
      const {reference} = await support.submitTicket(creator.caller,secondIntent,{...report,requestKey:randomUUID()});
      const ticket = await db.query("SELECT id FROM ops.tickets WHERE reference=$1",[reference]);
      return {...report,id:ticket.rows[0].id as string,read:()=>support.readThread(creator.caller,secondIntent,reference)};
    }
    return {
      submitAnotherTicket,keys,close,forOrigin,primary:{...complaint,id:primary.rows[0].id as string},guest:{...report,id:guest.rows[0].id as string},
      reader:()=>support.readThread(creator.caller,creator.intent,reference),
      requesterPreview:()=>support.previewConversation(creator.caller,creator.intent),
      otherPreview:()=>support.previewConversation(unrelated.caller,unrelated.intent),
      requesterChat:()=>support.readChat(creator.caller,creator.intent),
      otherChat:()=>support.readChat(unrelated.caller,unrelated.intent),
      catchUp:(cursor?:string)=>support.syncChat(creator.caller,creator.intent,cursor),
      otherCatchUp:(cursor:string)=>support.syncChat(unrelated.caller,unrelated.intent,cursor),
      secondSession:async()=>{
        const {caller,intent}=await signedIn(fixture.creator);
        return (cursor:string)=>support.syncChat(caller,intent,cursor);
      },
      revokeRequester:()=>db.query("DELETE FROM auth_session WHERE token=$1",[creator.caller.sessionToken]),
      sendOtherChat:(body:string)=>support.sendChat(unrelated.caller,unrelated.intent,{body,key:randomUUID()}),
      sendChat:(body:string,key:string)=>support.sendChat(creator.caller,creator.intent,{body,key}),
      other:()=>support.readThread(unrelated.caller,unrelated.intent,reference),
    };
  } catch (error) { await close(); throw error; }
}
