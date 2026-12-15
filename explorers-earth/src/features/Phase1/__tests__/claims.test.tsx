import { act,fireEvent,render,screen,waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import {afterEach,beforeEach,expect,it,vi} from "vitest";
import useAuthStore from "../../../store/store";
import {authClient} from "../../../lib/authClient";
import {ClaimProfile, PendingClaim} from "../ClaimProfile";
import {ReviewContent} from "../ReviewContent";

const accountId="4566ea88-6ad4-474c-a743-e02d3197f138";
const publicationId="5ff590a0-65fe-4c21-ae27-bcb6f2ae9399";
const id="4dfa6579-ad24-4bfc-9bea-fd27ee7ca8fc";
const observed={accountId,publicationId,revision:2};
const offer={publicationId,revision:2,handle:"maya"};
const pending={...observed,id,state:"pending"};
const api=vi.fn();
function login(status:"viewer"|"claim-pending"|"active-complete"|"active-incomplete"="viewer"){
  const store=useAuthStore.getState();
  const generation=store.beginVerification();
  const user={id:"u",email:"u@example.invalid"};
  if(status==="viewer"||status==="claim-pending") store.acceptViewer(generation,status,user);
  else store.acceptVerified(generation,{id:accountId,userId:user.id,username:"maya",email:user.email,
    onboardingStatus:status==="active-complete"?"complete":"incomplete",revision:1});
}
beforeEach(()=>{
  login();
  vi.stubGlobal("fetch",api.mockReset());
  vi.spyOn(authClient,"refresh").mockResolvedValue(undefined);
});
afterEach(()=>{
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  sessionStorage.clear();
  localStorage.clear();
  act(()=>useAuthStore.getState().logout());
});
const profile=()=>render(<MemoryRouter><ClaimProfile handle="maya" /></MemoryRouter>);
it("starts an observed private claim only after confirmation",async()=>{
  api.mockResolvedValueOnce(Response.json(offer)).mockResolvedValueOnce(Response.json(pending));
  profile();
  fireEvent.click(await screen.findByText("Claim this profile"));
  expect(api).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText("Start private claim"));
  await waitFor(()=>expect(authClient.refresh).toHaveBeenCalled());
  expect(JSON.parse(api.mock.calls[1][1].body)).toEqual(offer);
});
it("omits a mismatched public offer",async()=>{
  api.mockResolvedValueOnce(Response.json({...offer,handle:"other"}));
  await act(async()=>{profile();});
  expect(screen.queryByText("Claim this profile")).toBeNull();
});
it.each(["active-complete","active-incomplete"] as const)("prevents merge from %s",async status=>{
  login(status);
  api.mockResolvedValueOnce(Response.json(offer));
  profile();
  fireEvent.click(await screen.findByText("Claim this profile"));
  expect(screen.getByText(/You already manage a profile/)).toBeVisible();
  expect(api).toHaveBeenCalledTimes(1);
});
it("keeps pending private and cancels without requiring external proof",async()=>{
  login("claim-pending");
  api.mockResolvedValueOnce(Response.json(pending)).mockResolvedValueOnce(Response.json({...pending,state:"cancelled"}));
  render(<MemoryRouter><PendingClaim /></MemoryRouter>);
  fireEvent.click(await screen.findByText("Cancel claim"));
  await waitFor(()=>expect(authClient.refresh).toHaveBeenCalled());
  expect(api.mock.calls[1][0]).toContain("/claims/"+id+"/cancel");
  expect(screen.queryByText("Complete claim")).toBeNull();
});
it("does not send expired proof",async()=>{
  login("claim-pending");
  sessionStorage.setItem("ee-claim-proof-"+id,JSON.stringify({proofRef:"x".repeat(43),expires:Date.now()-10}));
  api.mockResolvedValueOnce(Response.json(pending));
  render(<MemoryRouter><PendingClaim /></MemoryRouter>);
  await screen.findByText("Cancel claim");
  expect(screen.queryByText("Complete claim")).toBeNull();
});
it("consumes fresh proof on explicit completion and requires reauthentication",async()=>{
  login("claim-pending");
  const proofRef="x".repeat(43);
  sessionStorage.setItem("ee-claim-proof-"+id,JSON.stringify({proofRef,expires:Date.now()+60000}));
  api.mockResolvedValueOnce(Response.json(pending)).mockResolvedValueOnce(Response.json({state:"approved",receipt:"receipt"}));
  render(<MemoryRouter><PendingClaim /></MemoryRouter>);
  fireEvent.click(await screen.findByText("Complete claim"));
  await waitFor(()=>expect(useAuthStore.getState().isAuthenticated).toBe(false));
  expect(JSON.parse(api.mock.calls[1][1].body)).toEqual({proofRef});
  expect(sessionStorage.getItem("ee-claim-proof-"+id)).toBeNull();
});
it("shows review only for the approved owner and dismisses without mutations",async()=>{
  login("active-complete");
  api.mockResolvedValueOnce(Response.json({...pending,state:"approved"}));
  render(<MemoryRouter><ReviewContent handle="maya" /></MemoryRouter>);
  fireEvent.click(await screen.findByText("Dismiss review"));
  expect(screen.queryByText("Review your profile")).toBeNull();
  expect(api).toHaveBeenCalledTimes(1);
});

it("keeps a mismatched identity pending without enabling review or reusing the proof",async()=>{
  login("claim-pending");
  sessionStorage.setItem("ee-claim-proof-"+id,JSON.stringify({proofRef:"x".repeat(43),expires:Date.now()+60000}));
  api.mockResolvedValueOnce(Response.json(pending)).mockResolvedValueOnce(Response.json(pending));
  render(<MemoryRouter><PendingClaim /></MemoryRouter>);
  fireEvent.click(await screen.findByText("Complete claim"));
  expect(await screen.findByText(/still pending/)).toBeVisible();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByText("Cancel claim")).toBeEnabled();
  expect(screen.queryByText("Complete claim")).toBeNull();
  expect(useAuthStore.getState().status).toBe("claim-pending");
  expect(sessionStorage.getItem("ee-claim-proof-"+id)).toBeNull();
});

it("keeps another owner's review out of the current dashboard",async()=>{
  login("active-complete");
  api.mockResolvedValueOnce(Response.json({...pending,accountId:publicationId,state:"approved"}));
  await act(async()=>{render(<MemoryRouter><ReviewContent handle="maya" /></MemoryRouter>);});
  expect(screen.queryByText("Review your profile")).toBeNull();
});

it("reuses the same command key and proof after a lost response",async()=>{
  login("claim-pending");
  const proofRef="a".repeat(43);
  sessionStorage.setItem("ee-claim-proof-"+id,JSON.stringify({proofRef,expires:Date.now()+60000}));
  api.mockResolvedValueOnce(Response.json(pending)).mockRejectedValueOnce(Error("timeout"))
    .mockResolvedValueOnce(Response.json(pending));
  render(<MemoryRouter><PendingClaim /></MemoryRouter>);
  fireEvent.click(await screen.findByText("Complete claim"));
  await screen.findByRole("alert");
  fireEvent.click(screen.getByText("Complete claim"));
  expect(await screen.findByText(/still pending/)).toBeVisible();
  expect(api.mock.calls[1][1].headers["Idempotency-Key"]).toBe(api.mock.calls[2][1].headers["Idempotency-Key"]);
  expect(api.mock.calls[2][1].body).toBe(JSON.stringify({proofRef}));
  expect(sessionStorage.getItem("ee-claim-proof-"+id)).toBeNull();
});
