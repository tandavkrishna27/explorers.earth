import {it} from "vitest";
import {attendanceSuite} from "./attendanceFixture";

const fixture=attendanceSuite();

it("guards rehearsal activation when a preserved profile or alias occupies Explore",async()=>{
  const {get,sql,host}=await fixture();
  await get("public/explore/availability").expect(204);
  await get("public/explore?categories=books").expect(200);
  await get("public/explore?categories=unknown").expect(422);
  await sql.query("UPDATE creator_accounts SET handle='explore' WHERE id=$1",[host.accountId]);
  try {
    await get("public/explore/availability").expect(404);
    await get("public/explore").expect(404);
  } finally {
    await sql.query("UPDATE creator_accounts SET handle='maya' WHERE id=$1",[host.accountId]);
  }
  await sql.query("INSERT INTO account_handle_holds(handle_key,account_id,held_until) VALUES('explore',$1,now()+interval '1 day')",[host.accountId]);
  await get("public/explore/availability").expect(404);
  await sql.query("DELETE FROM account_handle_holds WHERE handle_key='explore'");
  await get("public/explore/availability").expect(204);
});
