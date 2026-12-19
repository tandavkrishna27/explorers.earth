import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { workspaceDatabase } from "../admin/workspaceDatabase";
import { supportScenario } from "./supportScenario";

describe("requester chat HTTPS catch-up",()=>{
  const state=workspaceDatabase();

  it("pages committed changes independently in each tab and binds cursors to the live session",async()=>{
    const scenario=await supportScenario(state());
    try {
      const first=await scenario.catchUp();
      expect(first).toMatchObject({snapshot:true,pending:false,messages:[]});
      const key=randomUUID();
      const [receipt,retry]=await Promise.allSettled([
        scenario.sendChat("Initial message",key),scenario.sendChat("Initial message",key),
      ]);
      expect(receipt).toEqual(retry);
      expect(receipt.status).toBe("fulfilled");
      for(let index=0;index<26;index++)await scenario.sendChat("Message "+index,randomUUID());
      const page=await scenario.catchUp(first.cursor);
      expect(page).toMatchObject({snapshot:false,pending:true});
      expect(page.messages).toHaveLength(25);
      expect(page.messages[0].body).toBe("Initial message");
      const replay=await scenario.catchUp(first.cursor);
      expect(replay.messages).toEqual(page.messages);
      const last=await scenario.catchUp(page.cursor);
      expect(last).toMatchObject({snapshot:false,pending:false});
      expect(last.messages.map(message=>message.body)).toEqual(["Message 24","Message 25"]);
      expect(await scenario.catchUp(last.cursor)).toMatchObject({cursor:last.cursor,messages:[]});
      await expect(scenario.otherCatchUp(first.cursor)).rejects.toMatchObject({status:422});
      const second=await scenario.secondSession();
      await expect(second(first.cursor)).rejects.toMatchObject({status:422});
      await scenario.revokeRequester();
      await expect(scenario.catchUp(last.cursor)).rejects.toMatchObject({status:401});
    }finally{await scenario.close();}
  },90_000);

  it("returns a bounded snapshot if the committed stream rotated past the saved position",async()=>{
    const fixture=state();
    const scenario=await supportScenario(fixture);
    try {
      const first=await scenario.catchUp();
      await scenario.sendChat("Retained message",randomUUID());
      const {rows:[{id}]}=await fixture.db.query("SELECT id FROM ops.support_chat_threads WHERE user_id=$1",[fixture.fixture.creator]);
      await fixture.db.query("SELECT ops.record_support_chat_delivery($1,NULL) FROM generate_series(1,256)",[id]);
      expect(await scenario.catchUp(first.cursor)).toMatchObject({
        snapshot:true,pending:false,messages:[{body:"Retained message"}],
      });
      const retained=await fixture.db.query("SELECT count(*)::int AS records FROM ops.support_chat_delivery WHERE thread_id=$1",[id]);
      expect(retained.rows[0].records).toBe(256);
    }finally{await scenario.close();}
  },90_000);
});
