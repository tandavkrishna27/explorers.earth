import {render,screen,waitFor} from "@testing-library/react";
import {MemoryRouter,Route,Routes,useLocation} from "react-router-dom";
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {rememberReturnIntent} from "../../features/Authentication/returnIntent";
import useAuthStore from "../../store/store";
import GoogleAuthRedirect from "../GoogleAuthRedirect";

vi.mock("../../lib/authClient",()=>({authClient:{refresh:vi.fn(()=>Promise.resolve())}}));
vi.mock("../../components/EarthLoader",()=>({EarthLoader:()=>null}));
function Arrival(){const location=useLocation();return <><p>{location.pathname}</p><p data-testid="arrival-search">{location.search}</p>
  {location.state?.participation&&<p data-testid="participation">{JSON.stringify(location.state.participation)}</p>}
  {location.state?.save&&<p data-testid="save-intent">{location.state.save}</p>}</>;}
function mount(){return render(<MemoryRouter initialEntries={["/google-auth/callback"]}><Routes>
  <Route path="/google-auth/callback" element={<GoogleAuthRedirect/>}/>
  <Route path="/home" element={<Arrival/>}/><Route path="/:username/trips/:targetId" element={<Arrival/>}/>
  <Route path="/recommendations/guides/trips" element={<Arrival/>}/>
  <Route path="/recommendations/saved" element={<Arrival/>}/>
</Routes></MemoryRouter>);}
const target="30bcfce7-8fb4-40a4-b40d-94ae39012bf9";
beforeEach(()=>{sessionStorage.clear();useAuthStore.setState({status:"viewer",isAuthenticated:true,generation:8});});
afterEach(()=>{sessionStorage.clear();vi.restoreAllMocks();});

describe("Trip participation OAuth return",()=>{
  it.each(["join","request"] as const)("returns a %s intent to the exact Trip without a write",async action=>{
    rememberReturnIntent({route:"/alpha/trips/"+target,action,target,scheduleRevision:7});
    mount();
    await waitFor(()=>expect(screen.getByText("/alpha/trips/"+target)).toBeInTheDocument());
    expect(JSON.parse(screen.getByTestId("participation").textContent??"null")).toEqual({
      targetId:target,action,scheduleRevision:7,
    });
    expect(sessionStorage.getItem("explorers-return-intent")).toBeNull();
  });

  it("does not resume a participation action onto an unrelated route",async()=>{
    rememberReturnIntent({route:"/home",action:"join",target,scheduleRevision:7});
    mount();
    await waitFor(()=>expect(screen.getByText("/home")).toBeInTheDocument());
    expect(screen.queryByTestId("participation")).toBeNull();
  });

  it("preserves validated Trip day and section state through Google reauthorization",async()=>{
    const route="/alpha/trips/"+target+"?day=00000000-0000-4000-8000-000000000001&section=transport";
    rememberReturnIntent({route,action:"join",target,scheduleRevision:7});
    mount();
    await waitFor(()=>expect(screen.getByText("/alpha/trips/"+target)).toBeInTheDocument());
    expect(screen.getByTestId("arrival-search")).toHaveTextContent("day=00000000-0000-4000-8000-000000000001&section=transport");
    expect(screen.getByTestId("participation")).toBeInTheDocument();
  });

  it("returns a public Guide Create Trip entry to its same source without creating a Trip",async()=>{
    const source="6d3b1e95-5807-4524-a32b-c274e8c08a85";
    rememberReturnIntent({route:"/recommendations/guides/trips?source="+source,action:"visit"});
    mount();
    await waitFor(()=>expect(screen.getByText("/recommendations/guides/trips")).toBeInTheDocument());
    expect(screen.getByTestId("arrival-search")).toHaveTextContent("source="+source);
    expect(screen.queryByTestId("participation")).toBeNull();
    expect(sessionStorage.getItem("explorers-return-intent")).toBeNull();
  });
  it("returns the exact Guide save target to the Saved confirmation without writing",async()=>{
    const guide="guide-original";
    rememberReturnIntent({route:"/recommendations/saved",action:"save",target:"collection."+guide+".."});
    mount();
    await waitFor(()=>expect(screen.getByTestId("save-intent")).toHaveTextContent("collection."+guide+".."));
    expect(sessionStorage.getItem("explorers-return-intent")).toBeNull();
  });
});
