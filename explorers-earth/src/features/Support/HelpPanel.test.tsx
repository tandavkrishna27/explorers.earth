import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import useAuthStore from "../../store/store";
import { HelpPanel } from "./HelpPanel";

const context={intent:"bound-form",expiresAt:new Date(Date.now()+900000).toISOString(),intake:true,signedIn:false};
const reference="12345678-1234-4678-aced-123456789abc";
const retainedAfter="2026-09-18T00:00:00Z";
const root="/api/explorers/v1/support";
afterEach(()=>{vi.unstubAllGlobals();});

it("keeps the same key and typed draft when a guest retries an interrupted submission",async()=>{
  const requests:{path:string;body:Record<string,unknown>}[]=[];
  vi.stubGlobal("fetch",async(path:string,init:RequestInit)=>{
    const body=JSON.parse(String(init.body));
    requests.push({path,body});
    if(path===root+"/context")return Response.json(context);
    if(requests.length===2)throw Error("interrupted");
    return Response.json({reference,receivedAt:new Date().toISOString()});
  });
  render(<HelpPanel source="contact" email="help@example.invalid"/>);
  fireEvent.change(await screen.findByLabelText("Reply email"),{target:{value:"private@example.invalid"}});
  fireEvent.change(screen.getByLabelText("Subject"),{target:{value:"Missing guide"}});
  fireEvent.change(screen.getByLabelText("Description"),{target:{value:"Saved description"}});
  fireEvent.click(screen.getByRole("button",{name:"Send request"}));
  expect(await screen.findByRole("alert")).toHaveTextContent(/retry/i);
  expect(screen.getByLabelText("Subject")).toHaveValue("Missing guide");
  fireEvent.click(screen.getByRole("button",{name:"Send request"}));
  expect(await screen.findByText(reference)).toBeInTheDocument();
  expect(requests.map(r=>r.path)).toEqual([root+"/context",root+"/tickets",root+"/tickets"]);
  expect(requests[1].body.requestKey).toBeTruthy();
  expect(requests[2].body.requestKey).toBe(requests[1].body.requestKey);
  expect(screen.queryByRole("button",{name:"My tickets"})).toBeNull();
  expect(screen.getByRole("link",{name:"help@example.invalid"})).toHaveAttribute("href","mailto:help@example.invalid");
});

it("never loads /me and ignores late requester messages across logout",async()=>{
  let finish!:(response:Response)=>void;
  const called:string[]=[];
  vi.stubGlobal("fetch",async(path:string)=>{
    called.push(path);
    if(path===root+"/context")return Response.json({...context,signedIn:true,intake:false});
    if(path===root+"/tickets")return Response.json({items:[{reference,subject:"Open issue",status:"new",version:1}],next:null});
    return new Promise<Response>(resolve=>{finish=resolve;});
  });
  render(<HelpPanel source="dashboard" email="help@example.invalid"/>);
  fireEvent.click(await screen.findByRole("button",{name:"My tickets"}));
  fireEvent.click(await screen.findByText("Open issue"));
  await waitFor(()=>expect(called).toContain(root+"/tickets/"+reference));
  act(()=>useAuthStore.getState().logout());
  await act(async()=>finish(Response.json({reference,subject:"Open issue",messages:[{sequence:1,body:"Late response"}]})));
  expect(screen.queryByText("Late response")).toBeNull();
  expect(called.every(path=>path.startsWith(root+"/"))).toBe(true);
  expect(called).not.toContain(root+"/notices");
});

it("requires a deliberate retry when support is unavailable and preserves email",async()=>{
  vi.stubGlobal("fetch",async()=>new Response("",{status:503}));
  render(<HelpPanel source="contact" email="help@example.invalid"/>);
  expect(await screen.findByRole("alert")).toHaveTextContent(/retry/i);
  expect(screen.getByRole("link",{name:"help@example.invalid"})).toBeInTheDocument();
  expect(screen.queryByRole("button",{name:"Send request"})).toBeNull();
});

it("acknowledges rendered replies and lets the requester appeal with intake paused", async () => {
  const detail = root + "/tickets/" + reference;
  const summary = {reference, subject:"Old request", status:"resolved", version:3, updatedAt:new Date().toISOString(), unread:true};
  const writes:Record<string,unknown>[] = [];
  vi.stubGlobal("fetch", async (path:string, init:RequestInit) => {
    if (path === root+"/context") return Response.json({...context, signedIn:true, intake:false});
    if (path === root+"/tickets") return Response.json({items:[summary], next:null});
    if (path === detail) return Response.json({...summary, acknowledgement:"signed-cursor", next:null,
      messages:[{sequence:2, sender:"founder", body:"Public reply", at:summary.updatedAt}]});
    if (path === detail+"/ack") {
      writes.push({visible:!!screen.queryByText("Public reply"), ...JSON.parse(String(init.body))});
      return new Response(null,{status:204});
    }
    if (path === detail+"/messages") {
      writes.push(JSON.parse(String(init.body)));
      return Response.json({...summary, version:4, status:"in_review", unread:false, next:null,
        messages:[{sequence:3, sender:"requester", body:"Please review", at:summary.updatedAt}]});
    }
    throw Error("Unexpected endpoint");
  });
  render(<HelpPanel source="dashboard" email="help@example.invalid"/>);
  fireEvent.click(await screen.findByRole("button",{name:"My tickets"}));
  fireEvent.click(await screen.findByText("Old request"));
  await waitFor(() => expect(writes[0]).toEqual({visible:true, acknowledgement:"signed-cursor"}));
  expect(screen.queryByRole("button",{name:"New ticket"})).toBeNull();
  fireEvent.change(screen.getByLabelText("Reply"), {target:{value:"Please review"}});
  fireEvent.click(screen.getByLabelText("Appeal this decision"));
  fireEvent.click(screen.getByRole("button",{name:"Send reply"}));
  expect(await screen.findByText(/In review/)).toBeInTheDocument();
  expect(writes[1]).toEqual({body:"Please review", version:3, appeal:true, requestKey:expect.any(String)});
});

it("shows an owner notice and starts an appeal only when asked, preserving the draft",async()=>{
  const writes:Record<string,unknown>[]=[];
  const notices:RequestInit[]=[];
  vi.stubGlobal("fetch",async(path:string,init:RequestInit)=>{
    if(path===root+"/context")return Response.json({...context,signedIn:true,notices:true});
    if(path===root+"/notices"){
      notices.push(init);
      return Response.json({items:[{id:reference,type:"list",notice:"under_review",imposedAt:"2026-12-15T09:31:00Z"}],more:true});
    }
    if(path===root+"/tickets"){writes.push(JSON.parse(String(init.body)));return Response.json({reference});}
    throw Error("Unexpected request");
  });
  render(<HelpPanel source="dashboard" email="help@example.invalid"/>);
  expect(await screen.findByText("List under review")).toBeVisible();
  expect(screen.getByText(/more items/i)).toBeVisible();
  expect(notices).toEqual([expect.objectContaining({method:"GET",cache:"no-store",headers:{"X-Support-Intent":context.intent}})]);
  fireEvent.change(screen.getByLabelText("Description"),{target:{value:"Please check this list."}});
  fireEvent.click(screen.getByRole("button",{name:/Request a review/}));
  expect(writes).toHaveLength(0);
  expect(screen.getByRole("combobox")).toHaveValue("appeal");
  expect(screen.getByLabelText("Description")).toHaveValue("Please check this list.");
  fireEvent.click(screen.getByRole("button",{name:"Send request"}));
  await screen.findByText("Request received");
  expect(writes).toEqual([expect.objectContaining({topic:"appeal",link:reference,body:"Please check this list."})]);
});

it("discards a late owner notice when the requester signs out",async()=>{
  let finish!:(response:Response)=>void;
  vi.stubGlobal("fetch",async(path:string)=>{
    if(path===root+"/context")return Response.json({...context,signedIn:true,notices:true});
    if(path===root+"/notices")return new Promise<Response>(resolve=>{finish=resolve;});
    throw Error("Unexpected request");
  });
  render(<HelpPanel source="dashboard" email="help@example.invalid"/>);
  await waitFor(()=>expect(finish).toBeDefined());
  expect(screen.getByRole("button",{name:"My tickets"})).toBeEnabled();
  act(()=>useAuthStore.getState().logout());
  await act(async()=>finish(Response.json({
    items:[{id:reference,type:"list",notice:"under_review",imposedAt:"2026-12-15T09:31:00Z"}],more:false,
  })));
  expect(screen.queryByText("List under review")).toBeNull();
});

it("keeps ordinary help usable when the notice check is unavailable",async()=>{
  vi.stubGlobal("fetch",async(path:string)=>path===root+"/context"
    ? Response.json({...context,signedIn:true,notices:true}) : new Response("",{status:503}));
  render(<HelpPanel source="dashboard" email="help@example.invalid"/>);
  expect(await screen.findByText(/could not load account notices/i)).toBeVisible();
  expect(screen.getByLabelText("Description")).toBeVisible();
  expect(screen.getByRole("button",{name:"My tickets"})).toBeEnabled();
});

it("preserves the server ticket order when paging alongside general messages",async()=>{
  const at="2026-12-17T11:00:00.000Z";
  const ticket={reference,subject:"Example issue",status:"new",version:3,updatedAt:at,unread:false};
  const message=(id:string,body:string,sequence:number)=>({id,body,sequence,at,ticketReference:reference,sender:"founder"});
  vi.stubGlobal("fetch",async(path:string)=>{
    if(path===root+"/context")return Response.json({...context,signedIn:true,chat:true});
    if(path===root+"/chat/sync")return Response.json({state:"open",more:false,snapshot:true,pending:false,retainedAfter,cursor:"test-cursor",
      messages:[{id:"general",body:"General chat message",kind:"reply",at,edited:false,version:1}]});
    if(path===root+"/conversation")return Response.json({tickets:[ticket],
      items:[message("z","First ticket message",2),message("a","Second ticket message",3)],
      next:"older-boundary",more:true,coverage:"complete"});
    if(path===root+"/conversation?cursor=older-boundary")return Response.json({tickets:[ticket],
      items:[message("b","Earlier ticket message",1)],next:null,more:false,coverage:"complete"});
    throw Error("Unexpected endpoint");
  });
  render(<HelpPanel source="dashboard" email="help@example.invalid"/>);
  fireEvent.click(await screen.findByRole("button",{name:"Support chat"}));
  fireEvent.click(await screen.findByRole("button",{name:"Earlier ticket messages"}));
  await screen.findByText("Earlier ticket message");
  const rendered=screen.getAllByRole("listitem").map(item=>item.querySelector("article:last-child p:last-child")?.textContent);
  expect(rendered).toEqual(["Earlier ticket message","First ticket message","Second ticket message","General chat message"]);
});

it("retries the same general message and clears an explicit ticket target after delivery",async()=>{
  const writes:{path:string;body:Record<string,unknown>}[]=[];
  const summary={reference,subject:"Printer issue",status:"in_review",version:2,updatedAt:new Date().toISOString(),unread:false};
  vi.stubGlobal("fetch",async(path:string,init:RequestInit)=>{
    if(path===root+"/context")return Response.json({...context,signedIn:true,chat:true});
    if(path===root+"/conversation")return Response.json({items:[],tickets:[summary],next:null,unread:false,more:false,coverage:"complete"});
    if(!init.body&&path.startsWith(root+"/chat/sync"))return Response.json({state:"open",messages:[],more:false,
      cursor:"test-cursor",snapshot:!path.includes("?"),pending:false,retainedAfter});
    writes.push({path,body:JSON.parse(String(init.body))});
    if(writes.length===1)throw Error("lost acknowledgement");
    return Response.json({ok:true,id:reference,version:1});
  });
  render(<HelpPanel source="dashboard" email="help@example.invalid"/>);
  fireEvent.click(await screen.findByRole("button",{name:"Support chat"}));
  fireEvent.change(await screen.findByLabelText("Message to support"),{target:{value:"General message"}});
  fireEvent.click(screen.getByRole("button",{name:"Send",exact:true}));
  fireEvent.click(await screen.findByRole("button",{name:"Retry send"}));
  await waitFor(()=>expect(screen.getByLabelText("Message to support")).toHaveValue(""));
  expect(writes[1]).toEqual(writes[0]);
  expect(writes[0]).toEqual({path:root+"/chat",body:{key:expect.any(String),body:"General message"}});

  fireEvent.click(screen.getByRole("button",{name:"Reply to Printer issue"}));
  fireEvent.change(screen.getByLabelText("Message to support"),{target:{value:"Targeted reply"}});
  fireEvent.click(screen.getByRole("button",{name:"Send",exact:true}));
  await waitFor(()=>expect(screen.queryByText("Replying to Printer issue")).toBeNull());
  expect(writes[2]).toEqual({path:root+"/tickets/"+reference+"/messages",
    body:{requestKey:expect.any(String),body:"Targeted reply",version:2,appeal:false}});
  fireEvent.change(screen.getByLabelText("Message to support"),{target:{value:"Another general message"}});
  fireEvent.click(screen.getByRole("button",{name:"Send",exact:true}));
  await waitFor(()=>expect(writes[3]?.path).toBe(root+"/chat"));
});

it("catches up on reconnect and replaces a visible correction without discarding the draft",async()=>{
  const at="2026-12-17T11:00:00.000Z";
  let afterReconnect=false;
  let syncs=0;
  vi.stubGlobal("fetch",async(path:string)=>{
    if(path===root+"/context")return Response.json({...context,signedIn:true,chat:true});
    if(path===root+"/conversation")return Response.json({items:[],tickets:[],next:null,unread:false,more:false,coverage:"complete"});
    if(path===root+"/chat/sync"&&!afterReconnect){
      syncs++;
      return Response.json({cursor:"first-boundary",state:"open",more:false,snapshot:true,pending:false,retainedAfter,
        messages:[{id:"expired",body:"About to expire",kind:"reply",at:"2026-09-18T00:00:00.001Z",edited:false,version:1},
          {id:"general",body:"Original chat reply",kind:"reply",at,edited:false,version:1}]});
    }
    if(path===root+"/chat/sync?cursor=first-boundary"&&afterReconnect){
      syncs++;
      return Response.json({cursor:"next-boundary",state:"closed",more:false,snapshot:false,pending:false,retainedAfter:"2026-09-18T00:00:00.001Z",
        messages:[{id:"general",body:"Corrected chat reply",kind:"reply",at,edited:true,version:2}]});
    }
    throw Error("Unexpected endpoint");
  });
  render(<HelpPanel source="dashboard" email="help@example.invalid"/>);
  fireEvent.click(await screen.findByRole("button",{name:"Support chat"}));
  expect(await screen.findByText("Original chat reply")).toBeVisible();
  expect(screen.getByText("About to expire")).toBeVisible();
  fireEvent.change(screen.getByLabelText("Message to support"),{target:{value:"Draft in this tab"}});
  afterReconnect=true;
  fireEvent(window,new Event("online"));
  expect(await screen.findByText("Corrected chat reply")).toBeVisible();
  expect(screen.queryByText("Original chat reply")).toBeNull();
  expect(screen.queryByText("About to expire")).toBeNull();
  expect(screen.getByText(/Chat closed/)).toBeVisible();
  expect(screen.getByLabelText("Message to support")).toHaveValue("Draft in this tab");
  expect(syncs).toBe(2);
});

it("drops expired legacy plaintext and restarts pagination after an expired cursor",async()=>{
  const at="2026-12-17T11:00:00.000Z";
  const tickets=[{reference,subject:"Retained issue",status:"new",version:3,updatedAt:at,unread:false}];
  const message=(id:string,body:string|null,sequence:number)=>({id,body,sequence,at,ticketReference:reference,sender:"founder"});
  const first={tickets,items:[message("first","Current answer",3)],coverage:"complete",unread:false,more:true};
  let reads=0;
  let pages=0;
  vi.stubGlobal("fetch",async(path:string)=>{
    if(path===root+"/context")return Response.json({...context,signedIn:true,chat:true});
    if(path.startsWith(root+"/chat/sync"))return Response.json({state:"open",messages:[],more:false,cursor:"same",
      snapshot:!path.includes("?"),pending:false,retainedAfter});
    if(path===root+"/conversation")return Response.json({...first,next:"cursor-"+(++reads)});
    if(path===root+"/conversation?cursor=cursor-1"){
      if(pages++>0)return Response.json({},{status:422});
      return Response.json({...first,items:[message("old","Previously available text",2)],next:"original-cursor"});
    }
    if(path===root+"/conversation?cursor=original-cursor")return Response.json({},{status:422});
    if(path===root+"/conversation?cursor=cursor-2")return Response.json({...first,items:[message("old",null,2)],next:null});
    throw Error("Unexpected endpoint "+path);
  });
  render(<HelpPanel source="dashboard" email="help@example.invalid"/>);
  fireEvent.click(await screen.findByRole("button",{name:"Support chat"}));
  fireEvent.click(await screen.findByRole("button",{name:"Earlier ticket messages"}));
  expect(await screen.findByText("Previously available text")).toBeVisible();
  fireEvent.click(screen.getByRole("button",{name:"Earlier ticket messages"}));
  await waitFor(()=>expect(screen.queryByText("Previously available text")).toBeNull());
  await waitFor(()=>expect(screen.getByRole("button",{name:"Earlier ticket messages"})).toBeEnabled());
  fireEvent.click(screen.getByRole("button",{name:"Earlier ticket messages"}));
  expect(await screen.findByText("Message no longer available")).toBeVisible();
  expect(screen.queryByRole("alert")).toBeNull();
});

it("renews the same-session intent before retrying an unconfirmed send after a disconnect",async()=>{
  let now=Date.now();
  const clock=vi.spyOn(Date,"now").mockImplementation(()=>now);
  try {
    const initial={...context,signedIn:true,chat:true,expiresAt:new Date(now+1_000).toISOString()};
    const renewed={...initial,intent:"renewed",expiresAt:new Date(now+15*60_000).toISOString()};
    const writes:{body:unknown;intent:string|null}[]=[];
    vi.stubGlobal("fetch",async(path:string,init:RequestInit)=>{
      const intent=new Headers(init.headers).get("X-Support-Intent");
      if(path===root+"/context")return Response.json(initial);
      if(path===root+"/conversation")return Response.json({items:[],tickets:[],next:null,unread:false,more:false,coverage:"complete"});
      if(path===root+"/chat/sync")return Response.json({state:"open",messages:[],more:false,
        cursor:"test-cursor",snapshot:true,pending:false,retainedAfter});
      if(path===root+"/chat/sync?cursor=test-cursor")return Response.json({state:"open",messages:[],more:false,
        cursor:"test-cursor",snapshot:false,pending:false,retainedAfter,context:intent===initial.intent?renewed:undefined});
      if(path===root+"/chat"&&init.body){
        writes.push({body:JSON.parse(String(init.body)),intent});
        if(writes.length===1)throw Error("disconnected after sending");
        return Response.json({ok:true,id:reference,version:1});
      }
      throw Error("Unexpected endpoint");
    });
    render(<HelpPanel source="dashboard" email="help@example.invalid"/>);
    fireEvent.click(await screen.findByRole("button",{name:"Support chat"}));
    fireEvent.change(await screen.findByLabelText("Message to support"),{target:{value:"Recover this send"}});
    fireEvent.click(screen.getByRole("button",{name:"Send",exact:true}));
    const retry=await screen.findByRole("button",{name:"Retry send"});
    now+=2_000;
    fireEvent.click(retry);
    await waitFor(()=>expect(screen.getByLabelText("Message to support")).toHaveValue(""));
    expect(writes.map(write=>write.intent)).toEqual([initial.intent,renewed.intent]);
    expect(writes[0].body).toEqual(writes[1].body);
  } finally {clock.mockRestore();}
});
