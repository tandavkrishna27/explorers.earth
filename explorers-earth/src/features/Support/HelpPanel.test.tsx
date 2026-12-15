import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import useAuthStore from "../../store/store";
import { HelpPanel } from "./HelpPanel";

const context={intent:"bound-form",expiresAt:new Date(Date.now()+900000).toISOString(),intake:true,signedIn:false};
const reference="12345678-1234-4678-aced-123456789abc";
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
