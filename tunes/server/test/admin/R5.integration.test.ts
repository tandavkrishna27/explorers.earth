import { randomUUID } from "node:crypto";
import { describe,it,expect } from "vitest";
import { auditEndpoint } from "../../admin/settings";
import { workspaceDatabase } from "./workspaceDatabase";

describe.sequential("R5a scoped audit history",()=>{
  const get=workspaceDatabase();
  it("filters scoped access, keeps historical decisions, hides foreign cursors and never reveals another environment",async()=>{
    const {db,ctx}=get();
    const other=(await db.query("SELECT id FROM ops.admin_grants WHERE revoked_at IS NOT NULL LIMIT 1")).rows[0].id;
    const foreign=randomUUID();
    await db.query(`INSERT INTO ops.audit_events(id,environment,actor,actor_grant_id,request_id,event_type,target_type,target_ref,outcome_code)
      VALUES ($1,'production','system',NULL,gen_random_uuid(),'not_here','account','other','applied'),
        (gen_random_uuid(),'test','founder',$2,gen_random_uuid(),'private_item_read','list','inScope','allowed'),
        (gen_random_uuid(),'test','founder',$2,gen_random_uuid(),'auth_denied','account','notInScope','denied')`,
      [foreign,other]);
    const active=ctx();
    const access:any=await auditEndpoint.handler(active,{filter:"access",action:"private_item_read",outcome:"allowed",target:"inScope"},{});
    expect(access.items).toMatchObject([{targetId:"inScope",event:"private_item_read",environment:"test",actor:"founder"}]);
    const all:any=await auditEndpoint.handler(active,{filter:"all"},{});
    expect(all.items.some((r:{targetId:string})=>r.targetId==="notInScope")).toBe(true);
    expect(JSON.stringify(all)).not.toContain("not_here");
    await expect(auditEndpoint.handler(active,{cursor:foreign},{})).rejects.toMatchObject({status:409});
    expect(await auditEndpoint.handler(active,{filter:"pending"},{})).toMatchObject({items:[]});
    await expect(auditEndpoint.handler(active,{from:"not-a-date"},{})).rejects.toMatchObject({status:422});
  });
});
