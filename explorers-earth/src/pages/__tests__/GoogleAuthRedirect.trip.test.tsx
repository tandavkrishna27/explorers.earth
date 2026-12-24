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
function mount(callback="/google-auth/callback"){return render(<MemoryRouter initialEntries={[callback]}><Routes>
  <Route path="/google-auth/callback" element={<GoogleAuthRedirect/>}/>
  <Route path="/home" element={<Arrival/>}/><Route path="/login" element={<Arrival/>}/>
  <Route path="/:username/guides/trips/:targetId" element={<Arrival/>}/>
  <Route path="/recommendations/guides/trips/:tripId" element={<Arrival/>}/>
  <Route path="/recommendations/guides/trips" element={<Arrival/>}/>
  <Route path="/recommendations/saved" element={<Arrival/>}/>
</Routes></MemoryRouter>);}
const target="30bcfce7-8fb4-40a4-b40d-94ae39012bf9";
const tripPath="/coastal-host/guides/trips/"+target;
beforeEach(()=>{sessionStorage.clear();useAuthStore.setState({status:"viewer",isAuthenticated:true,generation:8});});
afterEach(()=>{sessionStorage.clear();vi.restoreAllMocks();});

describe("Trip participation OAuth return",()=>{
  it.each(["join","request"] as const)("returns a %s intent to the exact Trip without a write",async action=>{
    rememberReturnIntent({route:tripPath,action,target,scheduleRevision:7});
    mount();
    await waitFor(()=>expect(screen.getByText(tripPath)).toBeInTheDocument());
    expect(JSON.parse(screen.getByTestId("participation").textContent??"null")).toEqual({
      targetId:target,action,scheduleRevision:7,
    });
    expect(sessionStorage.getItem("explorers-return-intent")).toBeNull();
  });

  it.each([
    "/home",
    "/recommendations/guides/trips/"+target,
    "/coastal-host/guides/trips/00000000-0000-4000-8000-000000000001",
  ])("does not resume a participation action on %s",async route=>{
    rememberReturnIntent({route,action:"join",target,scheduleRevision:7});
    mount();
    await waitFor(()=>expect(screen.getByText(route)).toBeInTheDocument());
    expect(screen.queryByTestId("participation")).toBeNull();
  });

  it("preserves validated Trip day and section state through Google reauthorization",async()=>{
    const route=tripPath+"?day=00000000-0000-4000-8000-000000000001&section=transport";
    rememberReturnIntent({route,action:"join",target,scheduleRevision:7});
    mount();
    await waitFor(()=>expect(screen.getByText(tripPath)).toBeInTheDocument());
    expect(screen.getByTestId("arrival-search")).toHaveTextContent("day=00000000-0000-4000-8000-000000000001&section=transport");
    expect(screen.getByTestId("participation")).toBeInTheDocument();
  });

  it("discards a cancelled Trip join before a fresh sign-in",async()=>{
    rememberReturnIntent({route:tripPath,action:"join",target,scheduleRevision:7});
    mount("/google-auth/callback?error=access_denied");
    expect(await screen.findByText("/login")).toBeVisible();
    expect(screen.getByTestId("arrival-search")).toHaveTextContent("error=oauth_failed");
    expect(screen.queryByTestId("participation")).toBeNull();
    expect(sessionStorage.getItem("explorers-return-intent")).toBeNull();
  });

  it("discards a Trip join intent at exactly ten minutes",async()=>{
    const now=Date.now();
    const clock=vi.spyOn(Date,"now").mockReturnValue(now);
    rememberReturnIntent({route:tripPath,action:"join",target,scheduleRevision:7});
    clock.mockReturnValue(now+10*60_000);
    mount();
    expect(await screen.findByText("/home")).toBeVisible();
    expect(screen.queryByTestId("participation")).toBeNull();
    expect(sessionStorage.getItem("explorers-return-intent")).toBeNull();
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
