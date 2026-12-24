import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
import {fireEvent,render,screen,waitFor,within} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {MemoryRouter,Route,Routes} from "react-router-dom";
import {afterEach,expect,it,vi} from "vitest";
import {guideEmptySectionBlocks} from "../../../../../tunes/shared/explorersGuideContract";
import TripsPage from "../TripsPage";

const {request}=vi.hoisted(()=>({request:vi.fn()}));
vi.mock("../../Phase1/shareEntry",()=>({request}));
vi.mock("../../navigation/CategoryNavigationProvider",()=>({useCategoryNavigation:()=>({})}));
vi.mock("../GuideEditor/GooglePlaceResults",()=>({useGooglePlaceResults:()=>[]}));

function renderTrip(tab = "") {
  const queryClient = new QueryClient();
  return render(<QueryClientProvider client={queryClient}>
    <MemoryRouter initialEntries={["/recommendations/guides/trips/trip"+tab]}>
      <Routes><Route path="/recommendations/guides/trips/:tripId" element={<TripsPage/>}/></Routes>
    </MemoryRouter>
  </QueryClientProvider>);
}

afterEach(()=>{
  vi.unstubAllEnvs();
  request.mockReset();
});

it("edits the group departure area through the owner schedule without changing its dates or zone",async()=>{
  vi.stubEnv("VITE_PHASE1_TRIPS","true");
  const schedule={startDate:"2035-01-10",endDate:"2035-01-12",timeZone:"Asia/Makassar"};
  const plan={...schedule,tripId:"trip",targetId:"target",canManage:true,title:"Coastal Trip",sectionCount:1,nextOrder:null,
    tripRevision:8,collectionRevision:13,groupOrigin:"North Bali",sections:[],
    publicSections:{transport:true,stay:true,tips:true}};
  let saved=false;
  request.mockImplementation(async(path:string)=>{
    if(path==="trips/targets/target")return {};
    if(path==="trips/trip"){saved=true;return {};}
    if(path==="trips/trip/plan")return saved?{...plan,tripRevision:9,groupOrigin:null}:plan;
    throw new Error("Unexpected request: "+path);
  });
  const user=userEvent.setup();
  renderTrip();
  expect(await screen.findByText("Group departure from North Bali")).toBeVisible();
  await user.click(screen.getByRole("button",{name:"Edit schedule"}));
  const area=screen.getByLabelText("Group departure area (optional)");
  expect(area).toHaveValue("North Bali");
  await user.clear(area);
  await user.click(screen.getByRole("button",{name:"Cancel",exact:true}));
  expect(request.mock.calls.filter(([,body])=>body!==undefined)).toEqual([]);
  await user.click(screen.getByRole("button",{name:"Edit schedule"}));
  expect(screen.getByLabelText("Group departure area (optional)")).toHaveValue("North Bali");
  await user.clear(screen.getByLabelText("Group departure area (optional)"));
  await user.click(screen.getByRole("button",{name:"Save schedule"}));
  await waitFor(()=>expect(screen.queryByText("Group departure from North Bali")).toBeNull());
  expect(request.mock.calls.filter(([,body])=>body!==undefined)).toEqual([[
    "trips/trip",{title:"Coastal Trip",expectedTripRevision:8,expectedCollectionRevision:13,schedule,groupOrigin:null},
    undefined,"PATCH",expect.any(String),
  ]]);
});

it.each([
  {via:"menu",change:"move",title:"Move to day",confirm:"Move day",from:0,to:2,expected:[1,2,0]},
  {via:"menu",change:"swap",title:"Swap with another day",confirm:"Swap days",from:0,to:2,expected:[2,1,0]},
  {via:"drag",change:"move",title:"Move to day",confirm:"Move day",from:0,to:2,expected:[1,2,0]},
  {via:"drag",change:"move",title:"Move to day",confirm:"Move day",from:2,to:0,expected:[2,0,1]},
  {via:"touch",change:"move",title:"Move to day",confirm:"Move day",from:0,to:2,expected:[1,2,0]},
  {via:"menu",change:"duplicate",title:"Duplicate day",confirm:"Duplicate day",from:0,to:1,expected:[0,0,1,2]},
])("previews $change via $via from $from to $to, cancels without writing, then saves",async({via,change,title,confirm,from,to,expected})=>{
  vi.stubEnv("VITE_PHASE1_TRIPS","true");
  const days=["Coastal walk","Beach day","Paddle day"].map((title,displayOrder)=>({
    id:"day-"+displayOrder,title,displayOrder,description:null,blocks:guideEmptySectionBlocks,
  }));
  const plan={
    tripId:"trip",targetId:"target",canManage:true,title:"Coastal Trip",sectionCount:3,nextOrder:via==="menu"?0:null,
    tripRevision:8,collectionRevision:13,startDate:"2035-01-10",endDate:"2035-01-12",timeZone:"Asia/Makassar",
    sections:via==="menu"?[days[0]]:days,publicSections:{transport:true,stay:true,tips:true},hostedDates:[{
      sectionId:days[0].id,localId:"walk",targetId:"walk-target",title:"Guided walk",handle:null,
      startsAt:"2035-01-10T01:00:00Z",endsAt:"2035-01-10T02:00:00Z",
    }],
  };
  let saved=false;
  request.mockImplementation(async(path:string)=>{
    if(path==="trips/targets/target")return {};
    if(path==="trips/trip/plan?afterOrder=0&tripRevision=8&collectionRevision=13")
      return {...plan,nextOrder:null,sections:days.slice(1),hostedDates:[]};
    if(path==="trips/trip/days/day-"+from+"/order"){
      saved=true;
      return {collectionRevision:14};
    }
    if(path==="trips/trip/plan")return saved?{...plan,collectionRevision:14,nextOrder:null,
      sections:expected.map((source,displayOrder)=>({...days[source],displayOrder,
        id:change==="duplicate"&&displayOrder===1?"copied-day":days[source].id})),
    }:plan;
    throw new Error("Unexpected request: "+path);
  });
  const user=userEvent.setup();
  renderTrip("?tab=plan");
  let opener:HTMLElement;
  if(via==="menu"){
    await user.click(await screen.findByText("Day options",{exact:true}));
    opener=screen.getByRole("button",{name:title+"…"});
  }else{
    opener=await screen.findByRole("button",{name:"Reorder "+days[from].title});
  }
  async function preview(){
    if(via==="menu")await user.click(opener);
    else if(via==="touch")await user.pointer([{keys:"[TouchA>]",target:opener},{keys:"[/TouchA]",target:opener}]);
    else{
      const data=new Map<string,string>();
      const dataTransfer={setData:(type:string,value:string)=>data.set(type,value),getData:(type:string)=>data.get(type)??""};
      const target=screen.getByRole("heading",{name:days[to].title}).closest("li")!;
      fireEvent.dragStart(opener,{dataTransfer});
      fireEvent.dragOver(target,{dataTransfer});
      fireEvent.drop(target,{dataTransfer});
      fireEvent.dragEnd(opener,{dataTransfer});
    }
    const dialog=within(await screen.findByRole("dialog",{name:title}));
    if(change!=="duplicate"){
      const destination=await dialog.findByLabelText("Destination day");
      if(via!=="drag")await user.selectOptions(destination,days[to].id);
      else expect(destination).toHaveValue(days[to].id);
    }
    expect(await dialog.findByText((change==="duplicate"?"Copy of ":"")+days[from].title+" → Day "+(to+1)+" · 2035-01-"+(10+to))).toBeVisible();
    if(change==="duplicate")expect(dialog.getByText("Paddle day → Day 4 · Unscheduled")).toBeVisible();
    else if(change==="move")expect(dialog.getByText("Beach day → Day "+(expected.indexOf(1)+1)+" · 2035-01-"+(10+expected.indexOf(1)))).toBeVisible();
    else{
      expect(dialog.getByText("Paddle day → Day 1 · 2035-01-10")).toBeVisible();
      expect(dialog.queryByText(/Beach day →/)).toBeNull();
    }
    expect(dialog.getByText("Guided walk · On a different itinerary day")).toBeVisible();
    return dialog;
  }
  await user.click((await preview()).getByRole("button",{name:"Cancel"}));
  expect(screen.queryByRole("dialog",{name:title})).toBeNull();
  expect(opener).toHaveFocus();
  expect(request.mock.calls.filter(([,body])=>body!==undefined)).toEqual([]);

  fireEvent.click((await preview()).getByRole("button",{name:confirm,exact:true}));
  await waitFor(()=>expect(screen.queryByRole("dialog",{name:title})).toBeNull());
  expect(request.mock.calls.filter(([,body])=>body!==undefined)).toEqual([[
    "trips/trip/days/day-"+from+"/order",{expectedRevision:8,expectedPlanRevision:13,change,...(change!=="duplicate"&&{toOrder:to})},
    undefined,"POST",expect.any(String),
  ]]);
  expect(within(screen.getByRole("list",{name:"Itinerary days"})).getAllByRole("heading",{level:3}).map(heading=>heading.textContent))
    .toEqual(expected.map(source=>days[source].title));
});
