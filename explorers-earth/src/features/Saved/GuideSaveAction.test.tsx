import {cleanup, render, screen, waitFor} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {MemoryRouter, Route, Routes, useLocation} from "react-router-dom";
import {afterEach, beforeEach, expect, it, vi} from "vitest";
import useAuthStore from "../../store/store";
import {GuideSaveAction} from "./GuideSaveAction";
import SavedPage from "./SavedPage";

const {detail,request,startGoogleSignIn}=vi.hoisted(()=>({detail:vi.fn(),request:vi.fn(),startGoogleSignIn:vi.fn()}));
vi.mock("../PublicHome/api/publicProfileGatewayClient",()=>({publicProfileGatewayClient:{detail}}));
vi.mock("../Phase1/shareEntry",()=>({request}));
vi.mock("../../lib/authClient",()=>({authClient:{startGoogleSignIn}}));
vi.mock("../../lib/sessionBootstrap",()=>({useSessionBootstrap:()=>{}}));

const path="/coastal-host/guides/weekend";
const id="30bcfce7-8fb4-40a4-b40d-94ae39012bf9";
const selection="?day=day-2&section=stay";
const data={guides:[{documentId:id,Title:"A coastal weekend"}]};
const arrival=()=>({targetId:id,path,generation:8,expiresAt:Date.now()+60000});
function Guide(){
  const location=useLocation();
  return <><GuideSaveAction id={id} handle="coastal-host" slug="weekend" day="day-2" section="stay" label="Save Guide"/>
    <output data-testid="route">{location.pathname+location.search}</output>
    <output data-testid="return-state">{location.state?.guideSave?"pending":"consumed"}</output></>;
}
function mount(entry:string|{pathname:string;search:string;state:unknown}={pathname:path,search:selection,state:{guideSave:arrival()}}){
  return render(<MemoryRouter initialEntries={[entry]}><Routes>
    <Route path="/:username/guides/:guideSlug" element={<Guide/>}/>
    <Route path="/recommendations/saved" element={<SavedPage/>}/>
  </Routes></MemoryRouter>);
}

beforeEach(()=>{
  vi.stubEnv("VITE_PHASE1_SAVED","true");
  useAuthStore.setState({generation:8,status:"viewer",isAuthenticated:true});
  detail.mockResolvedValue(data);
  startGoogleSignIn.mockResolvedValue(undefined);
});
afterEach(()=>{cleanup();vi.unstubAllEnvs();vi.resetAllMocks();});

it("starts sign-in with only the exact Guide and its safe selection",async()=>{
  useAuthStore.setState({status:"signed-out",isAuthenticated:false});
  mount(path+selection+"&entry=visit-id&view=map&proof=private#secret");
  await userEvent.click(screen.getByRole("button",{name:"Save Guide"}));
  await waitFor(()=>expect(startGoogleSignIn).toHaveBeenCalledExactlyOnceWith(false,{
    route:path+selection,action:"save-guide",target:id,
  }));
  expect(request).not.toHaveBeenCalled();
});

it("confirms on the same Guide and consumes history state before cancel or reload",async()=>{
  const mounted=mount();
  expect(await screen.findByRole("button",{name:"Confirm save"})).toBeVisible();
  expect(screen.getByRole("heading",{name:"Save this Guide?"})).toHaveFocus();
  expect(screen.getByTestId("route")).toHaveTextContent(path+selection);
  expect(screen.getByTestId("return-state")).toHaveTextContent("consumed");
  expect(request).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button",{name:"Cancel"}));
  await waitFor(()=>expect(screen.getByRole("button",{name:"Save Guide"})).toHaveFocus());
  expect(screen.queryByRole("button",{name:"Confirm save"})).toBeNull();
  expect(request).not.toHaveBeenCalled();
  mounted.unmount();
  mount(path+selection);
  expect(screen.queryByRole("button",{name:"Confirm save"})).toBeNull();
  expect(request).not.toHaveBeenCalled();
});

it("reuses the confirmed Save key on retry and reads the exact Guide from Saved",async()=>{
  request.mockRejectedValueOnce(new Error("interrupted response")).mockResolvedValueOnce({savedId:"bookmark"}).mockResolvedValueOnce({
    items:[{savedId:"bookmark",category:"guides",title:"A coastal weekend",note:null,sources:[],url:path}],copies:[],
  });
  mount();
  await userEvent.click(await screen.findByRole("button",{name:"Confirm save"}));
  expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t save this Guide.");
  await userEvent.click(screen.getByRole("button",{name:"Retry"}));
  expect(await screen.findByText("Guide saved.")).toBeVisible();
  expect(screen.getByTestId("route")).toHaveTextContent(path+selection);
  expect(request.mock.calls).toHaveLength(2);
  expect(request.mock.calls[0]).toEqual(["viewer/saved/"+id,{kind:"collection"},undefined,"PUT",expect.any(String)]);
  expect(request.mock.calls[1]).toEqual(request.mock.calls[0]);
  await userEvent.click(screen.getByRole("link",{name:"View saved"}));
  expect(await screen.findByRole("heading",{name:"A coastal weekend"})).toBeVisible();
  expect(request.mock.calls[2]).toEqual(["viewer/saved"]);
});

it("rechecks before the confirmed write and rejects a Guide that changed or was revoked",async()=>{
  detail.mockResolvedValueOnce(data).mockResolvedValueOnce({guides:[{documentId:"different-guide"}]});
  mount();
  await userEvent.click(await screen.findByRole("button",{name:"Confirm save"}));
  expect(await screen.findByRole("alert")).toHaveTextContent("This Guide is no longer available to save.");
  expect(detail).toHaveBeenCalledTimes(2);
  expect(request).not.toHaveBeenCalled();
});

it.each([{generation:7},{targetId:"different-guide"},{path:"/coastal-host/guides/other"},{expiresAt:0}])(
  "discards mismatched or expired history state %j",async invalid=>{
    mount({pathname:path,search:selection,state:{guideSave:{...arrival(),...invalid}}});
    await waitFor(()=>expect(screen.getByTestId("return-state")).toHaveTextContent("consumed"));
    expect(screen.queryByRole("button",{name:"Confirm save"})).toBeNull();
    expect(detail).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  },
);
