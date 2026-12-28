import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import useAuthStore from "../../../store/store";
import { ParticipationPanel } from "../ParticipationPanel";

const id = "30bcfce7-8fb4-40a4-b40d-94ae39012bf9";
const base = {targetId: id, scheduleRevision: 1, accessRevision: 2};
const fetchMock = vi.fn();
const signIn = vi.hoisted(() => vi.fn());
vi.mock("../../../lib/authClient", () => ({authClient:{startGoogleSignIn:signIn}}));
const reply = (data: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(data),{status}));
const show = (extra: Partial<React.ComponentProps<typeof ParticipationPanel>> = {}) =>
  render(<MemoryRouter><ParticipationPanel targetId={id} {...extra} /></MemoryRouter>);
const writes = () => fetchMock.mock.calls.filter(([url]) => url.endsWith("/decision"));

beforeEach(() => {
  vi.stubEnv("VITE_PHASE1_TIMELINE", "true");
  vi.stubGlobal("fetch", fetchMock);
  useAuthStore.setState({status:"viewer", isAuthenticated:true,generation:1});
});
afterEach(() => {
  cleanup();
  fetchMock.mockReset();
  signIn.mockReset();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("visitor_requires_confirm and signs in without making a decision", async () => {
  useAuthStore.setState({ status:"signed-out", isAuthenticated:false });
  signIn.mockResolvedValue(undefined);
  const guest=show({publicAction:"join"});
  await act(async()=>fireEvent.click(screen.getByRole("button",{name:"Sign in to join"})));
  expect(signIn).toHaveBeenCalledWith(false,expect.objectContaining({action:"visit",target:id}));
  expect(fetchMock).not.toHaveBeenCalled();
  guest.unmount();

  useAuthStore.setState({status:"viewer",isAuthenticated:true});
  fetchMock.mockImplementation((url:string) => reply(url.endsWith("/decision") ? {} :
    {...base,status:"available",nextActions:["join"]}));
  show({publicAction:"join"});
  fireEvent.click(await screen.findByRole("button",{name:"Join"}));
  expect(writes()).toHaveLength(0);
  await act(async()=>fireEvent.click(screen.getByRole("button",{name:"Confirm join"})));
  expect(writes()).toHaveLength(1);
  expect(JSON.parse(writes()[0][1].body)).toEqual({action:"join",expectedScheduleRevision:1,expectedAccessRevision:2});
});

it.each([["join","Confirm join"],["request","Confirm request to join"]] as const)(
  "returns from Google sign-in to a Trip %s confirmation without submitting",async(action,confirmation)=>{
    useAuthStore.setState({status:"signed-out",isAuthenticated:false});
    signIn.mockResolvedValue(undefined);
    const tripReturn={returnTo:"/guide/trips/"+id,scheduleRevision:3};
    const guest=show({trip:true,publicAction:action,tripReturn});
    fireEvent.click(screen.getByRole("button",{name:action==="join"?"Join":"Request to join"}));
    await act(async()=>fireEvent.click(screen.getByRole("button",{name:"Sign in with Google"})));
    expect(signIn).toHaveBeenCalledWith(false,expect.objectContaining({
      route:tripReturn.returnTo,action,target:id,scheduleRevision:3,
    }));
    expect(fetchMock).not.toHaveBeenCalled();
    guest.unmount();

    useAuthStore.setState({status:"viewer",isAuthenticated:true});
    fetchMock.mockImplementation((url:string)=>reply(url.endsWith("/decision")?{}:
      {...base,scheduleRevision:3,status:"available",nextActions:[action]}));
    show({trip:true,publicAction:action,tripReturn:{...tripReturn,resume:{targetId:id,action,scheduleRevision:3}}});
    expect(await screen.findByRole("button",{name:confirmation})).toBeVisible();
    expect(writes()).toHaveLength(0);
    fireEvent.click(screen.getByRole("button",{name:"Back"}));
    expect(writes()).toHaveLength(0);
  },
);

it("keeps a failed Trip Google launch visible through the verification generation",async()=>{
  useAuthStore.setState({status:"signed-out",isAuthenticated:false});
  signIn.mockImplementationOnce(async()=>{
    const generation=useAuthStore.getState().beginVerification();
    useAuthStore.getState().verificationFailed(generation,"error");
    throw Error("Fixture provider unavailable");
  });
  show({trip:true,publicAction:"request",tripReturn:{returnTo:"/guide/trips/"+id,scheduleRevision:3}});
  fireEvent.click(screen.getByRole("button",{name:"Request to join"}));
  fireEvent.click(screen.getByRole("button",{name:"Sign in with Google"}));
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not start Google sign-in");
  expect(screen.getByRole("button",{name:"Retry Google sign-in"})).toBeEnabled();
  expect(writes()).toHaveLength(0);
});

it("shows the server-confirmed pending request and exact Trip Timeline target after confirmation",async()=>{
  let decisionCount=0;
  fetchMock.mockImplementation((url:string)=>{
    if(url.endsWith("/decision")){decisionCount++;return reply({});}
    return reply({...base,status:decisionCount>0?"requested":"available",nextActions:decisionCount>0?[]:["request"]});
  });
  show({trip:true,publicAction:"request"});
  fireEvent.click(await screen.findByRole("button",{name:"Request to join"}));
  fireEvent.click(screen.getByRole("button",{name:"Confirm request to join"}));
  await waitFor(()=>expect(screen.getByRole("status")).toHaveTextContent("Your request is pending."));
  expect(screen.getByRole("link",{name:"View in Timeline"})).toHaveAttribute("href","/timeline?target="+id);
  expect(writes()).toHaveLength(1);
  expect(JSON.parse(writes()[0][1].body)).toEqual({action:"request",expectedScheduleRevision:1,expectedAccessRevision:2});
});

it("uses one key for a failed response retry and resets confirmation on a schedule conflict", async () => {
  let postCount=0;
  fetchMock.mockImplementation((url:string) => {
    if (url.endsWith("/decision")) return reply({}, ++postCount === 1 ? 503 : 409);
    return reply({...base,scheduleRevision:postCount===2?2:1,status:postCount===2?"unavailable":"available",
      nextActions:postCount===2?[]:["join"]});
  });
  show();
  fireEvent.click(await screen.findByRole("button",{name:"Join"}));
  fireEvent.click(screen.getByRole("button",{name:"Confirm join"}));
  expect(await screen.findByText("Could not confirm the change. Try again.")).toBeVisible();
  fireEvent.click(screen.getByRole("button",{name:"Confirm join"}));
  expect(await screen.findByText("Registration is unavailable.")).toBeVisible();
  expect(writes()[1][1].headers["Idempotency-Key"]).toBe(writes()[0][1].headers["Idempotency-Key"]);
  expect(screen.queryByRole("button",{name:/Confirm join/})).toBeNull();
});

it("owners see a roster and invite controls, never a join action", async () => {
  fetchMock.mockImplementation((url:string) => {
    if(url.endsWith("/roster")) return reply({items:[],nextCursor:null,scheduleRevision:1,accessRevision:2});
    if(url.endsWith("/logistics")) return reply({targetId:id,logistics:{}});
    return reply({...base,status:"manage",nextActions:[]});
  });
  show({publicAction:"request"});
  expect(await screen.findByRole("heading",{name:"Manage participants"})).toBeVisible();
  expect(screen.queryByRole("button",{name:"Request to join"})).toBeNull();
  expect(screen.getByRole("button",{name:"Invite participant"})).toBeDisabled();
});

it("preview and guests cannot read status, roster, or logistics", () => {
  const preview=show({preview:true,publicAction:"join"});
  expect(preview.container).toBeEmptyDOMElement();
  preview.unmount();
  useAuthStore.setState({status:"signed-out",isAuthenticated:false});
  show();
  expect(fetchMock).not.toHaveBeenCalled();
});

it("owner capacity and cancellation require an impact review, and invites use the exact target",async()=>{
  const writes: {url:string;body:Record<string,unknown>}[]=[];
  fetchMock.mockImplementation((url:string,options:RequestInit)=>{
    const body=options.body?JSON.parse(options.body as string):undefined;
    if(body) writes.push({url,body});
    if(url.endsWith("/roster")) return reply({items:[],nextCursor:null,scheduleRevision:1,accessRevision:2});
    if(url.endsWith("/logistics")) return reply({targetId:id,logistics:{}});
    if(url.endsWith("/change-preview")) return reply({token:"impact",confirmed:2,requested:1,pendingInvitations:0,
      conflicts:body.change.action==="capacity"?["BELOW_CONFIRMED_COUNT"]:[]});
    if(url.endsWith("/change")||url.endsWith("/invitations")) return reply({});
    return reply({...base,status:"manage",nextActions:[]});
  });
  show();
  const invite=await screen.findByRole("textbox",{name:"Invite by email"});
  fireEvent.change(invite,{target:{value:"a@example.invalid"}});
  fireEvent.click(screen.getByRole("button",{name:"Invite participant"}));
  expect(await screen.findByText("Invitation created.")).toBeVisible();
  expect(writes[0]).toEqual({url:"/api/explorers/v1/targets/"+id+"/invitations",
    body:{email:"a@example.invalid",expectedRevision:2,role:"participant"}});
  screen.getByText("Capacity and cancellation").click();
  fireEvent.change(screen.getByRole("spinbutton",{name:"New capacity"}),{target:{value:"1"}});
  fireEvent.click(screen.getByRole("button",{name:"Review capacity change"}));
  expect(await screen.findByRole("button",{name:"Confirm capacity change"})).toBeDisabled();
  expect(writes.some(write=>write.url.endsWith("/change"))).toBe(false);
  fireEvent.click(screen.getByRole("button",{name:"Back"}));
  fireEvent.click(screen.getByRole("button",{name:"Review cancellation"}));
  expect(await screen.findByText("2 confirmed · 1 pending requests · 0 pending invitations")).toBeVisible();
  await act(async()=>fireEvent.click(screen.getByRole("button",{name:"Confirm cancellation"})));
  expect(writes[writes.length-1]).toEqual({url:"/api/explorers/v1/targets/"+id+"/change",body:{change:{action:"cancel"},token:"impact"}});
});

it("resends and revokes a pending participant invitation on the exact date",async()=>{
  const inviteId="ca35a099-e406-42d2-9c15-0e36117027a4";
  const pending={id:inviteId,role:"participant",email:"b@example.invalid",state:"pending",generation:2,
    expiresAt:"2035-01-10T08:00:00Z"};
  let revoked=false;
  const commands:Record<string,unknown>[]=[];
  fetchMock.mockImplementation((url:string,options:RequestInit)=>{
    if(url.endsWith("/roster")) return reply({items:[],nextCursor:null,scheduleRevision:1,accessRevision:2});
    if(url.endsWith("/logistics")) return reply({targetId:id,logistics:{}});
    if(url.endsWith("/invitations") && !options.body) return reply({invitations:[revoked?{...pending,state:"revoked",email:null}:pending]});
    if(options.body){
      const body=JSON.parse(options.body as string);
      commands.push(body);
      if(body.action==="revoke") revoked=true;
      return reply({});
    }
    return reply({...base,status:"manage",nextActions:[]});
  });
  show();
  fireEvent.click(await screen.findByRole("button",{name:"Manage invitations"}));
  const resend=await screen.findByRole("button",{name:"Resend"});
  await act(async()=>fireEvent.click(resend));
  expect(commands[0]).toEqual({email:pending.email,expectedRevision:2,role:"participant",invitationId:inviteId,generation:2});
  fireEvent.click(screen.getByRole("button",{name:"Revoke invitation"}));
  expect(await screen.findByText("Invitation · revoked")).toBeVisible();
  expect(commands[1]).toEqual({action:"revoke"});
});
