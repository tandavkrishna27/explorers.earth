import {createHash,randomUUID} from "node:crypto";
import {describe,expect,it} from "vitest";
import {fixtureAccess} from "../../mcp/seedTools";
import {workspaceDatabase} from "./workspaceDatabase";

describe("shared seed quota",()=>{
  const state=workspaceDatabase();
  async function grant(){
    const {db}=state();
    const token=randomUUID(),id=randomUUID();
    await db.query("UPDATE ops.seed_settings SET paused=false");
    await db.query(`INSERT INTO ops.seed_clients(id,environment,write_enabled,scopes,expires_at,credential_digest)
      VALUES($1,'test',true,ARRAY['seed:read'],now()+interval '1 hour',$2)`,
      [id,createHash("sha256").update(token).digest("hex")]);
    return {id,token};
  }

  it("admits just one concurrent request for the last slot across independent instances",async()=>{
    const {db}=state();
    const {id,token}=await grant();
    const a=await fixtureAccess(db)(token),b=await fixtureAccess(db)(token);
    await db.query(`INSERT INTO ops.seed_audit(principal,operation,outcome,occurred_at)
      SELECT $1::uuid,'list','attempt',now() FROM generate_series(1,58)
      UNION ALL SELECT $1::uuid,'list','attempt',now()-interval '61 seconds'`,[id]);
    await expect(a.authorize("create_list","seed:write")).rejects.toThrow("denied");
    const results=await Promise.allSettled([a.authorize("list"),b.authorize("get_seed_status","seed:read")]);
    expect(results.filter(r=>r.status==="fulfilled")).toHaveLength(1);
    expect(results.find(r=>r.status==="rejected")?.reason.message).toBe("limited");
    await expect((await fixtureAccess(db)(token)).authorize("list")).rejects.toThrow("limited");
    const other=await grant();
    expect(await (await fixtureAccess(db)(other.token)).authorize("list")).toEqual(["seed:read"]);
    const {rows}=await db.query(`SELECT outcome,count(*)::int AS n FROM ops.seed_audit
      WHERE principal=$1 GROUP BY outcome ORDER BY outcome`,[id]);
    expect(rows).toEqual([{outcome:"attempt",n:60},{outcome:"denied",n:1},{outcome:"limited",n:2}]);
  });

  it("rechecks pause, expiry and revocation for an open session",async()=>{
    const {db}=state();
    const {id,token}=await grant();
    const session=await fixtureAccess(db)(token);
    await db.query("UPDATE ops.seed_settings SET paused=true");
    await expect(session.authorize("list")).rejects.toThrow("denied");
    await db.query("UPDATE ops.seed_settings SET paused=false");
    await db.query("UPDATE ops.seed_clients SET expires_at=now()-interval '1 second' WHERE id=$1",[id]);
    await expect(session.authorize("list")).rejects.toThrow("denied");
    await db.query("UPDATE ops.seed_clients SET revoked_at=now(),expires_at=now()+interval '1 hour' WHERE id=$1",[id]);
    await expect(session.authorize("list")).rejects.toThrow("denied");
  });
});
