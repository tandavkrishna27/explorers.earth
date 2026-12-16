import {randomUUID} from "node:crypto";
import {afterAll,beforeAll,expect,it} from "vitest";
import {PlanReader} from "../../application/phase1/planReader";
import type {Actor} from "../../application/actor";
import {guideEmptySectionBlocks} from "../../../shared/explorersGuideContract";
import {updateGuideSection} from "../../repositories/guideRepository";
import {phaseDatabase} from "./database";

let db:Awaited<ReturnType<typeof phaseDatabase>>;
let actor:Actor;
let reader:PlanReader;
beforeAll(async()=>{
 db=await phaseDatabase();
 const accountId=(await db.owner.query("INSERT INTO creator_accounts DEFAULT VALUES RETURNING id")).rows[0].id;
 const userId=randomUUID();
 await db.owner.query("INSERT INTO auth_user(id,name,email,email_verified) VALUES($1,'Guide owner',$2,true)",[userId,userId+"@example.invalid"]);
 await db.owner.query("INSERT INTO user_security_state(user_id) VALUES($1) ON CONFLICT DO NOTHING",[userId]);
 await db.owner.query("INSERT INTO account_memberships(account_id,user_id,role) VALUES($1,$2,'owner')",[accountId,userId]);
 actor={accountId,userId,role:"owner",credential:{kind:"oauth",grantId:randomUUID(),scopes:["collections:read"]}};
 reader=new PlanReader(db.runtime,"guide-reader-test-fixture");
},60000);
afterAll(async()=>await db?.close());

async function makeGuide(numberOfDays:number){
 const {rows:[guide]}=await db.owner.query(
  "INSERT INTO collections(account_id,category,title,slug,display_order) VALUES($1,'guides','Guide',$2,0) RETURNING id",
  [actor.accountId,randomUUID()]);
 const {rows}=await db.owner.query(
  "INSERT INTO guide_sections(collection_id,account_id,display_order,block_version,title,blocks) "+
  "SELECT $1,$2,n,$3,'Day '||(n+1),$4 FROM generate_series(0,$5::int-1) n ORDER BY n RETURNING id,display_order",
  [guide.id,actor.accountId,guideEmptySectionBlocks.version,guideEmptySectionBlocks,numberOfDays]);
 return {id:guide.id as string,days:rows.sort((a,b)=>a.display_order-b.display_order).map(row=>row.id as string)};
}

it("day25_survives_paging",async()=>{
 const {id,days}=await makeGuide(25);
 const page=await reader.readPlan(actor,id);
 expect(page.sections).toHaveLength(20);
 expect(page.sectionCount).toBe(25);
 const last=await reader.readPlan(actor,id,{cursor:page.nextCursor});
 expect([...page.sections,...last.sections].at(24)?.id).toBe(days[24]);
 expect(last.collectionRevision).toBe(page.collectionRevision);
 expect(last.nextCursor).toBeNull();
});

it("legacy v2 writer changing Day 2 invalidates old cursor",async()=>{
 const {id,days}=await makeGuide(25);
 const page=await reader.readPlan(actor,id);
 const writer=await db.runtime.connect();
 try{
  await writer.query("BEGIN");
  await updateGuideSection(writer,id,actor.accountId,page.legacyRevision,days[1],
   {title:"Revised",description:null,blocks:guideEmptySectionBlocks});
  await writer.query("COMMIT");
 }finally{writer.release();}
 await expect(reader.readPlan(actor,id,{cursor:page.nextCursor})).rejects.toMatchObject({status:409});
 expect((await reader.readPlan(actor,id)).sections[1]?.title).toBe("Revised");
});

it("a cursor cannot be reused with another Guide",async()=>{
 const {id}=await makeGuide(21);
 const second=await makeGuide(1);
 const page=await reader.readPlan(actor,id);
 await expect(reader.readPlan(actor,second.id,{cursor:page.nextCursor})).rejects.toMatchObject({status:409});
});

it("oversized_page_stops_before_limit without losing a section",async()=>{
 const {id,days}=await makeGuide(22);
 const blocks={...guideEmptySectionBlocks,items:Array.from({length:120},(_,index)=>({
  kind:"note",localId:"note-"+index,timeLabel:null,text:"N".repeat(1950)
 }))};
 await db.owner.query("UPDATE guide_sections SET blocks=$2 WHERE collection_id=$1",[id,blocks]);
 const first=await reader.readPlan(actor,id);
 expect(first.sections.length).toBeLessThan(20);
 expect(first.sections.length).toBeGreaterThan(0);
 expect(Buffer.byteLength(JSON.stringify({plan:first}))).toBeLessThan(4*1024*1024);
 const second=await reader.readPlan(actor,id,{cursor:first.nextCursor});
 expect([...first.sections,...second.sections].map(day=>day.id)).toEqual(days);
});
