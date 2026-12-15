import { randomUUID } from "node:crypto";
import {describe,expect,it} from "vitest";
import { sealSupport } from "../../application/supportCrypto";
import { createInbox } from "../../admin/inbox";
import { workspaceDatabase } from "./workspaceDatabase";

describe.sequential("S3 private founder correspondence",()=>{
  const state=workspaceDatabase();
  const keys={environment:"test" as const,encryptionVersion:7,encryption:{7:"77".repeat(32)}};
  const api=()=>createInbox(state().command,keys);
  async function thread(urgent=false,guest=false){
    const {db,fixture}=state();
    const id=randomUUID(),message=randomUUID();
    await db.query(`INSERT INTO ops.tickets(id,source,type,subject_ciphertext,priority,last_requester_at,
      received_at,first_review_due_at) VALUES($1,'contact','complaint',$2,$3,now(),now(),now()+interval '4 hours')`,
      [id,sealSupport(keys,"tickets.subject_ciphertext",id,"Help with River Club"),urgent?"urgent":"routine"]);
    await db.query(`INSERT INTO ops.ticket_contacts(ticket_id,auth_user_id,reply_address_ciphertext) VALUES($1,$2,$3)`,
      [id,guest?null:fixture.creator,guest?sealSupport(keys,"ticket_contacts.reply_address_ciphertext",id,"guest@example.invalid"):null]);
    await db.query(`INSERT INTO ops.ticket_messages(id,ticket_id,source,sender,audience,requester_sequence,body_ciphertext,
      opening_intent_digest,dedupe_digest,payload_digest,received_at)
      VALUES($1,$2,'contact','requester','requester',1,$3,sha256($4),sha256($4),sha256($4),now())`,
      [message,id,sealSupport(keys,"ticket_messages.body_ciphertext",message,"I need help"),Buffer.from(message)]);
    return id;
  }
  it("separates internal and requester messages and rejects stale or conflicting retries",async()=>{
    const id=await thread(),desk=api(),{ctx,db}=state();
    const note={version:"1",key:randomUUID(),operation:"note",body:"Private deliberation"};
    expect((await desk.detail(ctx(),id)).email).toBe("river-club@example.invalid");
    await desk.update(ctx(),id,note);
    await desk.update(ctx(),id,note);
    await expect(desk.update(ctx(),id,{...note,body:"Changed"})).rejects.toMatchObject({status:409});
    await expect(desk.update(ctx(),id,{...note,key:randomUUID()})).rejects.toMatchObject({status:409});
    await desk.update(ctx(),id,{version:"2",key:randomUUID(),operation:"reply",body:"Thanks for writing"});
    expect((await desk.detail(ctx(),id)).messages.map((m:{kind:string})=>m.kind)).toEqual(["requester","note","reply"]);
    expect((await db.query("SELECT FROM ops.ticket_messages WHERE audience='requester' AND ticket_id=$1",[id])).rowCount).toBe(2);
    expect((await db.query("SELECT FROM ops.actions")).rowCount).toBe(0);
  });
  it("keeps urgent children in the same investigation without merging any messages",async()=>{
    const id=await thread(),child=await thread(true),desk=api(),{ctx}=state();
    await desk.update(ctx(),child,{version:"1",key:randomUUID(),operation:"link",primaryId:id});
    await expect(desk.update(ctx(),id,{version:"1",key:randomUUID(),operation:"link",primaryId:child})).rejects.toMatchObject({status:409});
    const queue=await desk.queue(ctx(),{status:"needs_review"});
    expect(queue.needsReviewCount).toBe(1);
    expect(queue.items).toMatchObject([{threadCount:2,priority:"urgent"}]);
    expect((await desk.detail(ctx(),child)).messages).toHaveLength(1);
  });
  it("preserves an unread guest deadline when linking, filtering and adding notes",async()=>{
    const id=await thread(),child=await thread(false,true),desk=api(),{ctx,db,fixture}=state();
    await desk.update(ctx(),id,{version:"1",key:randomUUID(),operation:"acknowledge"});
    const due=(await db.query("UPDATE ops.tickets SET first_review_due_at=received_at+interval '10 minutes' WHERE id=$1 RETURNING first_review_due_at",[child])).rows[0].first_review_due_at;
    await desk.update(ctx(),child,{version:"1",key:randomUUID(),operation:"link",primaryId:id});
    await desk.update(ctx(),child,{version:"2",key:randomUUID(),operation:"note",body:"Cross reference only"});
    const queue=await desk.queue(ctx(),{userId:fixture.creator,status:"needs_review"});
    expect(queue.items).toMatchObject([{id,threadCount:2,needsReview:true}]);
    expect(Date.parse(queue.items[0].firstReviewDueAt)).toBe(due.getTime());
    expect((await desk.detail(ctx(),child)).status).toBe("new");
    await desk.update(ctx(),child,{version:"3",key:randomUUID(),operation:"acknowledge"});
    expect((await desk.queue(ctx(),{status:"needs_review"})).items).toHaveLength(0);
  });
  it("finds an appeal on an existing complaint",async()=>{
    const id=await thread(),desk=api(),{ctx,db}=state();
    await desk.update(ctx(),id,{version:"1",key:randomUUID(),operation:"in_review"});
    await db.query("UPDATE ops.ticket_events SET event_type='ticket_appealed' WHERE ticket_id=$1",[id]);
    expect((await desk.queue(ctx(),{status:"appeals"})).items).toMatchObject([{id}]);
  });
  it("never delivers guest correspondence and cancels erasure on reopen",async()=>{
    const id=await thread(false,true),desk=api(),{ctx,db}=state();
    await expect(desk.update(ctx(),id,{version:"1",key:randomUUID(),operation:"reply",body:"hello"})).rejects.toMatchObject({status:409});
    await desk.update(ctx(),id,{version:"1",key:randomUUID(),operation:"resolved",resolution:"answered",body:"Done"});
    expect((await db.query("SELECT FROM ops.ticket_messages WHERE erase_after IS NULL")).rowCount).toBe(0);
    await desk.update(ctx(),id,{version:"2",key:randomUUID(),operation:"reopen"});
    expect((await db.query("SELECT FROM ops.ticket_messages WHERE erase_after IS NOT NULL")).rowCount).toBe(0);
  });
});
