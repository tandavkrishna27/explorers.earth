import { resetSessionBootstrapForTests } from "../../../lib/sessionBootstrap";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "../../../i18n";
import useAuthStore from "../../../store/store";
import { SharePanel } from "../SharePanel";
import { InvitationDecision } from "../InvitationDecision";
import { captureFragment, request } from "../shareEntry";
vi.mock("qrcode.react",()=>({QRCodeSVG:({value}:{value:string})=><svg data-testid="restricted-qr" data-value={value}/> }));

const id = "4566ea88-6ad4-474c-a743-e02d3197f138";
const path = "/recommendations/access/" + id;
const token = "a".repeat(43);
const api = vi.fn();
beforeEach(() => {
  vi.stubGlobal("fetch", api.mockReset());
  const generation = useAuthStore.getState().beginVerification();
  useAuthStore.getState().acceptViewer(generation, "viewer", {id:"viewer", email:"me@example.invalid"});
});
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await act(async () => useAuthStore.getState().logout());
  history.replaceState(null, "", "/");
});
function open(route: string, secret: string) {
  history.replaceState(null, "", route + "#" + secret);
  captureFragment();
  expect(location.hash).toBe("");
  render(<MemoryRouter initialEntries={[route]}><Routes>
    <Route path="/recommendations/access/:id" element={<InvitationDecision />} />
    <Route path="/recommendations/invite" element={<InvitationDecision />} />
  </Routes></MemoryRouter>);
}

it("strips fragments before rendering and uses only the exchanged proof to read", async () => {
  api.mockResolvedValueOnce(Response.json({proof:"short"}))
    .mockResolvedValueOnce(Response.json({title:"Best of Bali",category:"places",items:[]}));
  open(path, token);
  expect(await screen.findByText("Best of Bali")).toBeVisible();
  expect(api.mock.calls[0][0]).toMatch("links/exchange");
  expect(new Headers(api.mock.calls[1][1].headers).get("X-View-Proof")).toBe("short");
  expect(api.mock.calls[1][1].cache).toBe("no-store");
  await act(async () => useAuthStore.getState().logout());
  expect(screen.queryByText("Best of Bali")).toBeNull();
});

it("sends the verified session binding only as a viewer-intent header for Guide Save",async()=>{
  api.mockResolvedValueOnce(Response.json({savedId:id}));
  const intent="v".repeat(43);
  const input={kind:"collection",scope:"public-guide"};
  await request("viewer/saved/"+id,input,undefined,"PUT",id,{viewerIntent:intent});
  const [url,init]=api.mock.calls[0];
  expect(url).toBe("/api/explorers/v1/viewer/saved/"+id);
  expect(JSON.parse(init.body)).toEqual(input);
  const headers=new Headers(init.headers);
  expect(headers.get("X-Viewer-Intent")).toBe(intent);
  expect(headers.get("Idempotency-Key")).toBe(id);
  expect(headers.has("X-View-Proof")).toBe(false);
});
it("never accepts on preview or reveals details for a wrong account", async () => {
  api.mockResolvedValueOnce(Response.json({reference:"opaque"}))
    .mockResolvedValueOnce(Response.json({title:"Secret list"}, {status:404}));
  open("/recommendations/invite", id.replaceAll("-", "") + token);
  expect(await screen.findByRole("alert")).toBeVisible();
  expect(screen.queryByText("Secret list")).toBeNull();
  expect(api.mock.calls.map(c => c[0].split("/").pop())).toEqual(["exchange","preview"]);
});
it("requires an explicit decision after verified preview", async () => {
  api.mockResolvedValueOnce(Response.json({reference:"opaque"}))
    .mockResolvedValueOnce(Response.json({title:"Bali",role:"viewer",targetId:id}))
    .mockResolvedValueOnce(Response.json({state:"accepted",targetId:id}));
  open("/recommendations/invite", id.replaceAll("-", "") + token);
  fireEvent.click(await screen.findByRole("button",{name:"Accept"}));
  await waitFor(() => expect(api).toHaveBeenCalledTimes(3));
  expect(JSON.parse(api.mock.calls[2][1].body)).toEqual({action:"accept",reference:"opaque"});
});
it("withdraws link and QR immediately when rotating", async () => {
  const url = location.origin + path + "#" + token;
  api.mockResolvedValueOnce(Response.json({url})).mockResolvedValueOnce(new Response(null,{status:409}));
  render(<SharePanel data={{targetId:id,revision:3,published:true,audience:"link"}} reload={vi.fn()} />);
  fireEvent.click(screen.getByRole("button",{name:"Get link"}));
  expect(await screen.findByDisplayValue(url)).toBeVisible();
  fireEvent.click(screen.getByRole("button",{name:"Rotate link"}));
  expect(screen.queryByDisplayValue(url)).toBeNull();
  expect(await screen.findByRole("alert")).toBeVisible();
});

it("shares the exact authorized link URL in Copy and QR for a Trip",async()=>{
  const url=location.origin+path+"#"+token,writeText=vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator,"clipboard",{value:{writeText},configurable:true});
  api.mockResolvedValueOnce(Response.json({url}));
  render(<SharePanel data={{targetId:id,revision:3,published:true,audience:"link"}} reload={vi.fn()} subject="trip"/>);
  fireEvent.click(screen.getByRole("button",{name:"Get link"}));
  expect(api).not.toHaveBeenCalled();
  fireEvent.click(within(screen.getByRole("dialog",{name:"Create Trip viewer link?"})).getByRole("button",{name:"Create link"}));
  expect(await screen.findByDisplayValue(url)).toBeVisible();
  expect(screen.getByTestId("restricted-qr")).toHaveAttribute("data-value",url);
  fireEvent.click(screen.getByRole("button",{name:"Copy link"}));
  await waitFor(()=>expect(writeText).toHaveBeenCalledWith(url));
  expect(screen.queryByLabelText("List link")).toBeNull();
});

it("keeps the active Guide link on cancel and revokes it only after confirmation",async()=>{
  const url=location.origin+path+"#"+token;
  api.mockResolvedValueOnce(Response.json({url})).mockResolvedValueOnce(new Response(null,{status:204}));
  render(<SharePanel data={{targetId:id,revision:3,published:true,audience:"link"}} reload={vi.fn()} subject="guide"/>);
  fireEvent.click(screen.getByRole("button",{name:"Get link"}));
  fireEvent.click(within(screen.getByRole("dialog",{name:"Create Guide viewer link?"})).getByRole("button",{name:"Create link"}));
  expect(await screen.findByDisplayValue(url)).toBeVisible();

  const rotate=screen.getByRole("button",{name:"Rotate link"});
  fireEvent.click(rotate);
  const rotation=within(screen.getByRole("dialog",{name:"Rotate Guide viewer link?"}));
  expect(rotation.getByText("Earlier viewer links and QR codes will stop working.")).toBeVisible();
  fireEvent.click(rotation.getByRole("button",{name:"Cancel"}));
  expect(rotate).toHaveFocus();
  expect(screen.getByDisplayValue(url)).toBeVisible();
  expect(screen.getByTestId("restricted-qr")).toHaveAttribute("data-value",url);
  expect(api).toHaveBeenCalledOnce();

  fireEvent.click(screen.getByRole("button",{name:"Revoke link"}));
  expect(api).toHaveBeenCalledOnce();
  fireEvent.click(within(screen.getByRole("dialog",{name:"Revoke Guide viewer link?"})).getByRole("button",{name:"Revoke link"}));
  expect(screen.queryByDisplayValue(url)).toBeNull();
  expect(screen.queryByTestId("restricted-qr")).toBeNull();
  expect(await screen.findByRole("status")).toHaveTextContent("Previous links and QR codes are disabled.");
  expect(JSON.parse(api.mock.calls[1][1].body)).toEqual({action:"revoke",expectedRevision:3});
});

it("boots a signed-out recipient without reading the invitation", async () => {
  resetSessionBootstrapForTests();
  useAuthStore.getState().beginVerification();
  api.mockResolvedValueOnce(new Response(null,{status:401})).mockResolvedValueOnce(Response.json({reference:"opaque"}));
  open("/recommendations/invite",id.replaceAll("-","")+token);
  expect(await screen.findByRole("button",{name:"Sign in with Google"})).toBeVisible();
  expect(api.mock.calls.map(c => c[0].split("/").pop())).toEqual(["get-session","exchange"]);
  expect(JSON.stringify(sessionStorage)).not.toContain(token);
});

it("resumes a short-lived invitation using only the opaque reference", async () => {
  sessionStorage.setItem("invite-return-"+id,JSON.stringify({reference:"opaque",expires:Date.now()+60000}));
  api.mockResolvedValueOnce(Response.json({title:"Shared",role:"editor",targetId:id}));
  open(path+"?ref=invite","");
  expect(await screen.findByText("Shared")).toBeVisible();
  expect(sessionStorage.getItem("invite-return-"+id)).toBeNull();
  expect(JSON.parse(api.mock.calls[0][1].body)).toEqual({reference:"opaque"});
});
it("keeps unpublished drafts restricted to editors and rotates the current generation", async () => {
  const row={id,role:"editor",email:"recipient@example.invalid",state:"pending",generation:2,expiresAt:"2027-01-01"};
  api.mockResolvedValueOnce(Response.json({invitations:[row]}))
     .mockResolvedValueOnce(Response.json({})).mockResolvedValueOnce(Response.json({invitations:[{...row,generation:3}]}));
  render(<SharePanel data={{targetId:id,revision:9,published:false,audience:"invited"}} reload={vi.fn()} />);
  expect(screen.queryByRole("option",{name:"Viewer"})).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"Manage invitations"}));
  fireEvent.click(await screen.findByRole("button",{name:"Resend"}));
  await waitFor(()=>expect(api).toHaveBeenCalledTimes(3));
  expect(JSON.parse(api.mock.calls[1][1].body)).toEqual({email:row.email,generation:2,role:"editor",expectedRevision:9,invitationId:id});
});
it("does not expose a public copy action during an audience change", () => {
  render(<SharePanel data={{targetId:id,revision:3,published:true,audience:"public"}} reload={vi.fn()}><button>Copy link</button></SharePanel>);
  fireEvent.change(screen.getByRole("combobox",{name:"Audience"}),{target:{value:"private"}});
  expect(screen.queryByText("Copy link")).toBeNull();
  expect(api).not.toHaveBeenCalled();
});

it("surrenders only a returned grant and clears the view", async () => {
  api.mockResolvedValueOnce(Response.json({title:"Shared",category:"places",items:[],grants:[{id,role:"editor"}]}))
    .mockResolvedValueOnce(Response.json({state:"revoked"}));
  open(path,"");
  fireEvent.click(await screen.findByRole("button",{name:"Give up editor access"}));
  expect(await screen.findByText(/gave up this role/)).toBeVisible();
  expect(screen.queryByText("Shared")).toBeNull();
  expect(api.mock.calls[1][0]).toContain("/grants/"+id+"/revoke");
});

it("publishes an editor draft for invited viewers without leaving the audience", async()=>{
  const reload=vi.fn();
  api.mockResolvedValueOnce(Response.json({}));
  render(<SharePanel data={{targetId:id,revision:7,published:false,audience:"invited"}} reload={reload} />);
  fireEvent.click(screen.getByRole("button",{name:"Publish for invited viewers"}));
  await waitFor(()=>expect(reload).toHaveBeenCalledOnce());
  expect(JSON.parse(api.mock.calls[0][1].body)).toEqual({expectedRevision:7,audience:"invited",published:true});
});

it("keeps invitation management out of a link-only list",()=>{
  render(<SharePanel data={{targetId:id,revision:7,published:true,audience:"link"}} reload={vi.fn()} />);
  expect(screen.queryByRole("button",{name:"Manage invitations"})).toBeNull();
  expect(screen.queryByRole("button",{name:"Rotate link"})).toBeNull();
});


it("rechecks a participant invitation that changed after preview and confirms the exact date",async()=>{
  vi.stubEnv("VITE_PHASE1_TIMELINE","true");
  const preview={title:"Bali sunrise hike",role:"participant",targetId:id,scheduleRevision:4,accessRevision:7};
  api.mockResolvedValueOnce(Response.json({reference:"opaque"}))
    .mockResolvedValueOnce(Response.json(preview))
    .mockResolvedValueOnce(Response.json({}, {status:409}))
    .mockResolvedValueOnce(Response.json({...preview,scheduleRevision:5}))
    .mockResolvedValueOnce(Response.json({state:"accepted",targetId:id}));
  open("/recommendations/invite",id.replaceAll("-","")+token);
  expect(await screen.findByText(preview.title)).toBeVisible();
  expect(api).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole("button",{name:"Accept"}));
  await waitFor(()=>expect(screen.getByRole("button",{name:"Accept"})).toBeEnabled());
  expect(await screen.findByRole("alert")).toHaveTextContent("Review again before accepting");
  expect(api).toHaveBeenCalledTimes(4);
  fireEvent.click(screen.getByRole("button",{name:"Accept"}));
  expect(await screen.findByRole("link",{name:"View in Timeline"})).toHaveAttribute("href","/timeline?target="+id);
  expect(JSON.parse(api.mock.calls[4][1].body)).toEqual({
    action:"accept",reference:"opaque",expectedScheduleRevision:5,expectedAccessRevision:7
  });
  expect(api.mock.calls[4][1].headers["Idempotency-Key"]).not.toBe(api.mock.calls[2][1].headers["Idempotency-Key"]);
});
