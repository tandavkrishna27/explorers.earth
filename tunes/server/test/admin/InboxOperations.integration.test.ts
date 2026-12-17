import {randomUUID} from "node:crypto";
import {describe,expect,it} from "vitest";
import {createInbox} from "../../admin/inbox";
import {supportScenario} from "../uat/supportScenario";
import {workspaceDatabase} from "./workspaceDatabase";

describe("Founder Inbox operations",()=>{
  const state=workspaceDatabase();

  it("retains account notes across tickets and keeps the text within the founder account scope",async()=>{
    const env=state();
    const scenario=await supportScenario(env);
    try {
      const inbox=createInbox(env.command,scenario.keys);
      const account=env.fixture.linked;
      const note={key:randomUUID(),body:"Founder operations context",ticketId:scenario.primary.id};
      const write=(target:string,input:unknown)=>inbox.endpoints.find(r=>r.path==="/inbox/accounts/:id/notes")!.handler(env.ctx(),input,{id:target});
      const read=(target:string,input:unknown)=>inbox.endpoints.find(r=>r.path==="/inbox/accounts/:id/notes/read")!.handler(env.ctx(),input,{id:target});
      const first=await write(account,note);
      expect(first).toEqual({id:expect.any(String)});
      expect(await write(account,note)).toEqual(first);
      await expect(write(account,{...note,body:"Changed"})).rejects.toMatchObject({status:409});
      await expect(read(account,{ticketId:scenario.guest.id})).rejects.toMatchObject({status:404});
      const another=await scenario.submitAnotherTicket();
      await expect(read(account,{ticketId:another.id})).rejects.toMatchObject({status:404});
      await env.db.query("UPDATE ops.tickets SET target_type='account',target_id=$2 WHERE id=$1",[another.id,account]);
      expect(await read(account,{ticketId:another.id})).toMatchObject({items:[{...first,body:note.body,ticketId:note.ticketId}]});
      expect(await read(account,{})).toMatchObject({items:[{...first,body:note.body}]});
      expect(JSON.stringify(await scenario.requesterPreview())).not.toContain(note.body);
      await expect(env.guest.query("SELECT FROM ops.support_account_notes")).rejects.toMatchObject({code:"42501"});
      const {rows}=await env.db.query("SELECT encode(body_ciphertext,'hex') AS sealed FROM ops.support_account_notes");
      expect(rows).toHaveLength(1);
      expect(rows[0].sealed).not.toContain(Buffer.from(note.body).toString("hex"));
      await env.db.query("UPDATE ops.support_account_notes SET created_at=now()-interval '91 days',erase_after=now()-interval '1 day'");
      expect(await read(account,{})).toEqual({items:[],more:false});
      expect(await write(account,note)).toEqual(first);
      await env.db.query("UPDATE public.creator_accounts SET status='deleted',deleted_at=now() WHERE id=$1",[account]);
      expect((await env.db.query("SELECT FROM ops.support_account_notes WHERE account_id=$1",[account])).rowCount).toBe(0);
    }finally{await scenario.close();}
  });

  it("creates a requester-visible ticket in the verified conversation once",async()=>{
    const env=state();
    const scenario=await supportScenario(env);
    try {
      const inbox=createInbox(env.command,scenario.keys);
      const open=(anchor:string,input:unknown)=>inbox.endpoints.find(r=>r.path==="/inbox/:id/create-ticket")!.handler(env.ctx(),input,{id:anchor});
      const command={key:randomUUID(),topic:"technical",subject:"Founder created support ticket",body:"We are investigating the reported issue."};
      await expect(open(scenario.guest.id,command)).rejects.toMatchObject({status:404});
      await scenario.sendChat("A message in the existing chat.",randomUUID());
      const getChat=inbox.endpoints.find(r=>r.path==="/inbox/:id/chat")!;
      const before=await getChat.handler(env.ctx(),undefined,{id:scenario.primary.id}) as {version:number};
      const founderChat=inbox.endpoints.find(r=>r.path==="/inbox/:id/chat/commands")!;
      await founderChat.handler(env.ctx(),{key:randomUUID(),operation:"close",version:before.version},{id:scenario.primary.id});
      expect((await scenario.requesterChat()).state).toBe("closed");
      const first=await open(scenario.primary.id,command);
      expect((await scenario.requesterChat()).state).toBe("open");
      const created=(first as {id:string}).id;
      expect(await inbox.detail(env.ctx(),created)).toMatchObject({accountId:env.fixture.linked});
      expect(first).toEqual({id:expect.any(String)});
      expect(await open(scenario.primary.id,command)).toEqual(first);
      await expect(open(scenario.primary.id,{...command,subject:"Changed"})).rejects.toMatchObject({status:409});
      const timeline=await scenario.requesterPreview();
      expect(timeline.tickets).toContainEqual(expect.objectContaining({subject:command.subject,status:"in_review"}));
      expect(timeline.items).toContainEqual(expect.objectContaining({body:command.body}));
      expect((await scenario.otherPreview()).items).toEqual([]);
      const {rows}=await env.db.query("SELECT actor,event_type FROM ops.ticket_events WHERE ticket_id=$1",
        [(first as {id:string}).id]);
      expect(rows).toEqual([{actor:"founder",event_type:"founder_ticket_created"}]);
      for(let index=0;index<18;index++) await open(scenario.primary.id,{...command,key:randomUUID()});
      await expect(open(scenario.primary.id,{...command,key:randomUUID()})).rejects.toMatchObject({status:409});
      expect(await open(scenario.primary.id,command)).toEqual(first);
    }finally{await scenario.close();}
  });
});
