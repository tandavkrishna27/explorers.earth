import { describe,it,expect } from "vitest";
import { workspaceDatabase } from "./workspaceDatabase";
import { readRecord,configureRecordReads } from "../../admin/lookup";
import { HANDLE_CHANGE_COOLDOWN_DAYS } from "../../../shared/explorersContract";

describe.sequential("H1 founder manager evidence",()=>{
  const state=workspaceDatabase();
  configureRecordReads({publicOrigin:"https://management.test.invalid",privateInspection:false});
  it("distinguishes a matching login from a membership missing the initial binding",async()=>{
    const {fixture,db,ctx}=state();
    const read=()=>readRecord(ctx(),"account",fixture.linked);
    expect(await read()).toMatchObject({managerState:"connected",managerEvidence:{binding:"matched",deactivated:false,suspended:false}});
    await db.query("DELETE FROM public.initial_account_bindings WHERE user_id=$1",[fixture.creator]);
    expect(await read()).toMatchObject({managerState:"conflict",managerEvidence:{binding:"missing"}});
    expect((await db.query("SELECT FROM public.account_memberships WHERE account_id=$1",[fixture.linked])).rowCount).toBe(1);
  });
  it("uses the owner handle hold window and treats previously owned profiles as reserved",async()=>{
    const {fixture,db,ctx}=state();
    const held=await db.query(`INSERT INTO public.account_handle_holds(handle_key,account_id,held_until,created_at)
      VALUES ('river-old',$1,now()+make_interval(days=>$2),now()) RETURNING held_until`,[fixture.linked,HANDLE_CHANGE_COOLDOWN_DAYS]);
    const current=await readRecord(ctx(),"account",fixture.linked);
    expect(new Date(current.handleChangeAllowedAt!).toISOString()).toBe(held.rows[0].held_until.toISOString());
    expect(await readRecord(ctx(),"account",fixture.disconnected)).toMatchObject({managerState:"disconnected",managerEvidence:{binding:"unknown"}});
    expect(await readRecord(ctx(),"account",fixture.unclaimed)).toMatchObject({managerState:"unknown"});
  });
});
