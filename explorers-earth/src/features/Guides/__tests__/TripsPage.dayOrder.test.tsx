import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
import {fireEvent,render,screen,waitFor,within} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {MemoryRouter,Route,Routes,useLocation} from "react-router-dom";
import {afterEach,expect,it,vi} from "vitest";
import {guideEmptySectionBlocks} from "../../../../../tunes/shared/explorersGuideContract";
import TripsPage from "../TripsPage";
import {publicTripDepartureRange} from "../../shared/publicJourneyCoverMetadata";
import {TripCreateLink} from "../TripCreateLink";

const {request,getAllMyCollections}=vi.hoisted(()=>({request:vi.fn(),getAllMyCollections:vi.fn()}));
vi.mock("../../Phase1/shareEntry",()=>({request}));
vi.mock("../../../lib/explorersApiClient",()=>({explorersApiClient:{getAllMyCollections}}));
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
  getAllMyCollections.mockReset();
});

it("previews copied dates, preserves a manual end on source and date changes, and cancels without creating",async()=>{
  vi.stubEnv("VITE_PHASE1_TRIPS","true");
  getAllMyCollections.mockResolvedValue({items:[{id:"guide",title:"Route with three days"}]});
  request.mockImplementation(async(route:string)=>{
    if(route==="trips")return {items:[]};
    if(route==="trips/sources/guide")return {title:"Route with three days",dayCount:3,expectedRevision:5,expectedLegacyRevision:2};
    throw new Error("Unexpected request: "+route);
  });
  const user=userEvent.setup();
  render(<MemoryRouter initialEntries={["/recommendations/guides/trips?new=1"]}>
    <Routes><Route path="/recommendations/guides/trips" element={<TripsPage/>}/></Routes>
  </MemoryRouter>);
  const dialog=screen.getByRole("dialog",{name:"Create Trip"});
  const form=within(dialog);
  await user.type(form.getByLabelText("Trip title"),"Coastal weekend");
  const start=form.getByLabelText("Start date");
  fireEvent.change(start,{target:{value:"2035-03-10"}});
  expect(form.getByText("End date follows the itinerary: 2035-03-10")).toBeVisible();
  await user.click(form.getByLabelText("Start from one of my Guides"));
  await user.selectOptions(await form.findByLabelText("Choose a Guide"),await form.findByRole("option",{name:"Route with three days"}));
  expect(await form.findByText("End date follows the itinerary: 2035-03-12")).toBeVisible();
  const end=form.getByLabelText("End date");
  fireEvent.change(end,{target:{value:"2035-03-16"}});
  await user.click(form.getByLabelText("Blank Trip"));
  fireEvent.change(start,{target:{value:"2035-03-14"}});
  expect(end).toHaveValue("2035-03-16");
  fireEvent.change(start,{target:{value:"2035-03-17"}});
  expect(form.getByRole("alert")).toHaveTextContent("End date must be on or after the start date.");
  expect(form.getByRole("button",{name:"Create trip",exact:true})).toBeDisabled();
  await user.click(form.getByRole("button",{name:"Cancel"}));
  expect(screen.queryByRole("dialog",{name:"Create Trip"})).toBeNull();
  expect(request.mock.calls.filter(([,body])=>body!==undefined)).toEqual([]);
});

it("passes a reviewed public Guide identity without inventing an explicit end date",async()=>{
  vi.stubEnv("VITE_PHASE1_TRIPS","true");
  request.mockImplementation(async(route:string,body:unknown)=>{
    if(route==="trips"&&!body)return {items:[]};
    if(route==="trips/sources/public-guide")return {title:"Public route",dayCount:3,expectedRevision:5,expectedLegacyRevision:2};
    if(route==="trips"&&body)return {tripId:"new-trip"};
    throw new Error("Unexpected request: "+route);
  });
  const user=userEvent.setup();
  render(<MemoryRouter initialEntries={["/recommendations/guides/trips?source=public-guide"]}>
    <Routes>
      <Route path="/recommendations/guides/trips" element={<TripsPage/>}/>
      <Route path="/recommendations/guides/trips/:tripId" element={<p>Private Trip workspace</p>}/>
    </Routes>
  </MemoryRouter>);
  await waitFor(()=>expect(screen.getByRole("button",{name:"Create trip",exact:true})).toBeEnabled());
  await user.type(screen.getByLabelText("Trip title"),"Coastal weekend");
  fireEvent.change(screen.getByLabelText("Start date"),{target:{value:"2035-03-10"}});
  await user.selectOptions(screen.getByLabelText("Time zone"),"America/New_York");
  expect(screen.getByText("End date follows the itinerary: 2035-03-12")).toBeVisible();
  await user.click(screen.getByRole("button",{name:"Create trip",exact:true}));
  expect(await screen.findByText("Private Trip workspace")).toBeVisible();
  expect(request.mock.calls.filter(([,body])=>body!==undefined)).toEqual([[ "trips",{
    title:"Coastal weekend",startDate:"2035-03-10",timeZone:"America/New_York",
    source:{kind:"guide",guideId:"public-guide",expectedRevision:5,expectedLegacyRevision:2},
  },undefined,"POST",expect.any(String)]]);
});

it("stages an optional departure and retries the same complete create command after a network failure",async()=>{
  vi.stubEnv("VITE_PHASE1_TRIPS","true");
  let writes=0;
  request.mockImplementation(async(route:string,body:unknown)=>{
    if(route==="trips"&&!body)return {items:[]};
    if(route==="trips"&&body){
      if(++writes===1)throw new Error("Network failure");
      return {tripId:"new-trip"};
    }
    throw new Error("Unexpected request: "+route);
  });
  const user=userEvent.setup();
  render(<MemoryRouter initialEntries={["/recommendations/guides/trips?new=1"]}>
    <Routes>
      <Route path="/recommendations/guides/trips" element={<TripsPage/>}/>
      <Route path="/recommendations/guides/trips/:tripId" element={<p>Private Trip workspace</p>}/>
    </Routes>
  </MemoryRouter>);
  const form=within(screen.getByRole("dialog",{name:"Create Trip"}));
  const timeLabel="Departure time (optional)";
  const originLabel="Group departure area (optional)";
  expect(form.queryByLabelText(timeLabel)).not.toBeInTheDocument();
  expect(form.queryByLabelText(originLabel)).not.toBeInTheDocument();
  await user.type(form.getByLabelText("Trip title"),"New York Trip");
  fireEvent.change(form.getByLabelText("Start date"),{target:{value:"2027-11-07"}});
  await user.selectOptions(form.getByLabelText("Time zone"),"America/New_York");
  fireEvent.change(form.getByLabelText(timeLabel),{target:{value:"01:30"}});
  await user.type(form.getByLabelText("UTC offset for repeated local times"),"-05:00");
  await user.type(form.getByLabelText(originLabel),"  New York  ");
  expect(writes).toBe(0);
  const submit=form.getByRole("button",{name:"Create trip",exact:true});
  await user.click(submit);
  await form.findByRole("alert");
  await user.click(submit);
  expect(await screen.findByText("Private Trip workspace")).toBeVisible();
  const commands=request.mock.calls.filter(([,body])=>body!==undefined);
  expect(commands).toHaveLength(2);
  expect(commands[0]).toEqual(["trips",{title:"New York Trip",source:{kind:"blank"},
    startDate:"2027-11-07",timeZone:"America/New_York",groupOrigin:"New York",
    departure:{date:"2027-11-07",time:"01:30",zone:"America/New_York",offset:"-05:00"},
  },undefined,"POST",expect.any(String)]);
  expect(commands[1]).toEqual(commands[0]);
});

it("returns to the invoking Guide Trips tab and link when canceling after changing source",async()=>{
  vi.stubEnv("VITE_PHASE1_TRIPS","true");
  request.mockImplementation(async(route:string)=>{
    if(route==="trips")return {items:[]};
    if(route==="trips/sources/guide")return {title:"Coastal route",dayCount:3,expectedRevision:5,expectedLegacyRevision:2};
    throw new Error("Unexpected request: "+route);
  });
  function Guide(){
    const {state}=useLocation();
    return <>
      <h1>Guide {state?.tab??"plan"}</h1>
      <TripCreateLink origin={{kind:"guide",guideId:"guide",tab:"trips",trigger:"guide-cover"}}>Cover action</TripCreateLink>
      <TripCreateLink origin={{kind:"guide",guideId:"guide",tab:"trips",trigger:"guide-trips"}}>Trips action</TripCreateLink>
    </>;
  }
  const user=userEvent.setup();
  render(<MemoryRouter initialEntries={[{pathname:"/recommendations/guides/guide",state:{tab:"trips"}}]}>
    <Routes>
      <Route path="/recommendations/guides/guide" element={<Guide/>}/>
      <Route path="/recommendations/guides/trips" element={<TripsPage/>}/>
    </Routes>
  </MemoryRouter>);
  await user.click(screen.getByRole("link",{name:"Trips action"}));
  const dialog=within(screen.getByRole("dialog",{name:"Create Trip"}));
  await waitFor(()=>expect(dialog.getByRole("button",{name:"Create trip",exact:true})).toBeEnabled());
  await user.click(dialog.getByRole("button",{name:"Change source"}));
  await user.click(dialog.getByRole("button",{name:"Cancel"}));
  expect(await screen.findByRole("heading",{name:"Guide trips"})).toBeVisible();
  expect(screen.getByRole("link",{name:"Trips action"})).toHaveFocus();
  expect(request.mock.calls.filter(([,body])=>body!==undefined)).toEqual([]);
});

it("returns to the Guides listing action when canceling a new Trip",async()=>{
  vi.stubEnv("VITE_PHASE1_TRIPS","true");
  request.mockResolvedValue({items:[]});
  const user=userEvent.setup();
  render(<MemoryRouter initialEntries={["/recommendations/guides"]}>
    <Routes>
      <Route path="/recommendations/guides" element={<TripCreateLink origin={{kind:"guides"}}>Create Trip</TripCreateLink>}/>
      <Route path="/recommendations/guides/trips" element={<TripsPage/>}/>
    </Routes>
  </MemoryRouter>);
  await user.click(screen.getByRole("link",{name:"Create Trip"}));
  const dialog=within(screen.getByRole("dialog",{name:"Create Trip"}));
  await user.click(dialog.getByRole("button",{name:"Cancel"}));
  expect(screen.getByRole("link",{name:"Create Trip"})).toHaveFocus();
  expect(request.mock.calls.filter(([,body])=>body!==undefined)).toEqual([]);
});

it("selects a checkout beyond the loaded itinerary page and writes only on Save stay",async()=>{
  vi.stubEnv("VITE_PHASE1_TRIPS","true");
  const stay={localId:"lodge",placeId:"lodge",name:"Harbor Lodge",formattedAddress:null,geometry:null,types:[],tips:null,
    photos:[],priceLevel:null,priceRange:null,customBudget:null,budgetAmount:null,budgetCurrency:null,source:"manual",verified:false};
  const stayDays=Array.from({length:16},(_,index)=>({id:`ca6d03f1-be52-4558-ab52-${String(index).padStart(12,"0")}`,
    displayOrder:index,title:index===15?"Departure":""}));
  const arrival=stayDays[1];
  const departure=stayDays[15];
  const day={...arrival,description:null,blocks:{...guideEmptySectionBlocks,stay:{accommodations:[stay]}}};
  const plan={tripId:"trip",targetId:"target",canManage:true,title:"Harbor Trip",sectionCount:16,nextOrder:14,
    tripRevision:2,collectionRevision:5,startDate:null,endDate:null,timeZone:null,sections:[day],stayDays,
    publicSections:{transport:true,stay:true,tips:true}};
  request.mockImplementation(async(route:string)=>{
    if(route==="trips/trip/plan")return plan;
    if(route==="trips/targets/target")return {targetId:"target",owner:true,revision:2,accessRevision:1,mode:"view"};
    if(route===`trips/trip/days/${arrival.id}/blocks`)return {collectionRevision:6};
    throw new Error("Unexpected request: "+route);
  });
  const user=userEvent.setup();
  renderTrip("?tab=plan");
  await user.click(await screen.findByRole("button",{name:"Stay",exact:true}));
  const edit=async()=>{
    await user.click(screen.getByRole("button",{name:"Edit stays"}));
    const dialog=within(screen.getByRole("dialog",{name:"Edit stays · Day 2"}));
    const form=within(dialog.getByRole("button",{name:"Save stay"}).closest("form")!);
    return {form,picker:form.getByRole("combobox",{name:"Checkout day (optional)"})};
  };
  let {picker}=await edit();
  expect(within(picker).queryByRole("option",{name:"Day 1",exact:true})).not.toBeInTheDocument();
  await user.selectOptions(picker,await within(picker).findByRole("option",{name:"Day 16 · Departure"}));
  await user.keyboard("{Escape}");
  expect(request.mock.calls.filter(([,body])=>body!==undefined)).toEqual([]);
  const {form,picker:reopened}=await edit();
  expect(reopened).toHaveValue("");
  await user.selectOptions(reopened,departure.id);
  await user.click(form.getByRole("button",{name:"Save stay"}));
  await user.keyboard("{Escape}");
  expect(await screen.findByText("Check out Day 16 · Departure")).toBeVisible();
  expect(request.mock.calls.filter(([,body])=>body!==undefined)).toEqual([[`trips/trip/days/${arrival.id}/blocks`,{
    expectedRevision:2,expectedPlanRevision:5,blocks:{...day.blocks,stay:{accommodations:[stay],
      checkoutDays:[{localId:stay.localId,sectionId:departure.id}]}},
  },undefined,"PUT"]]);
});

it("saves a Trip place and visit time together while keeping the quick Time action",async()=>{
  vi.stubEnv("VITE_PHASE1_TRIPS","true");
  const place={localId:"visit",placeId:"provider",name:"Harbor",formattedAddress:"Old address",geometry:null,types:["park"],tips:null,
    photos:[],priceLevel:null,priceRange:null,customBudget:null,budgetAmount:null,budgetCurrency:null,source:"google",verified:true};
  const visit={kind:"place",localId:place.localId,timeLabel:"morning",place};
  const blocks={...guideEmptySectionBlocks,items:[visit]};
  const plan={tripId:"trip",targetId:"target",canManage:true,title:"Harbor Trip",sectionCount:1,nextOrder:null,
    tripRevision:2,collectionRevision:5,startDate:null,endDate:null,timeZone:null,
    sections:[{id:"day",displayOrder:0,title:"Arrival",description:null,blocks}],publicSections:{transport:true,stay:true,tips:true}};
  const path="trips/trip/days/day/blocks";
  let writes=0;
  request.mockImplementation(async(route:string)=>{
    if(route==="trips/trip/plan")return plan;
    if(route==="trips/targets/target")return {targetId:"target",owner:true,revision:2,accessRevision:1,mode:"view"};
    if(route===path)return {collectionRevision:5+(++writes)};
    throw new Error("Unexpected request: "+route);
  });
  const user=userEvent.setup();
  renderTrip("?tab=plan");
  await user.click(await screen.findByLabelText("Options for Harbor"));
  const edit=screen.getByRole("button",{name:"Edit place"});
  await user.click(edit);
  let dialog=within(screen.getByRole("dialog",{name:"Edit place"}));
  const time=dialog.getByLabelText("Time (optional)");
  expect(time).toHaveValue("morning");
  await user.clear(time);
  await user.type(time,"night");
  await user.click(dialog.getByRole("button",{name:"Cancel"}));
  expect(writes).toBe(0);
  expect(edit).toHaveFocus();

  await user.click(edit);
  dialog=within(screen.getByRole("dialog",{name:"Edit place"}));
  expect(dialog.getByLabelText("Time (optional)")).toHaveValue("morning");
  fireEvent.change(dialog.getByLabelText("Time (optional)"),{target:{value:"6.45pm"}});
  fireEvent.change(dialog.getByLabelText("Place name"),{target:{value:"New harbor"}});
  await user.click(dialog.getByRole("button",{name:"Save place"}));
  await waitFor(()=>expect(screen.queryByRole("dialog",{name:"Edit place"})).not.toBeInTheDocument());
  expect(screen.getByText(/18:45 · Place/)).toBeVisible();
  expect(request.mock.calls.filter(([,body])=>body!==undefined)).toEqual([[path,{
    expectedRevision:2,expectedPlanRevision:5,blocks:{...blocks,items:[{...visit,timeLabel:"18:45",place:{...place,name:"New harbor"}}]},
  },undefined,"PUT"]]);

  const quickTime=screen.getByLabelText("Time",{exact:true});
  expect(quickTime).toHaveValue("18:45");
  fireEvent.change(quickTime,{target:{value:"Evening"}});
  fireEvent.blur(quickTime);
  expect(await screen.findByText(/evening · Place/)).toBeVisible();
  expect(request).toHaveBeenLastCalledWith(path,{expectedRevision:2,expectedPlanRevision:6,
    blocks:{...blocks,items:[{...visit,timeLabel:"evening",place:{...place,name:"New harbor"}}]}},undefined,"PUT");
});

it("reads Trip summary cards first and saves the meeting from its own editor",async()=>{
  vi.stubEnv("VITE_PHASE1_TRIPS","true");
  const plan={tripId:"trip",targetId:"target",canManage:true,title:"Coastal Trip",sectionCount:2,nextOrder:null,
    tripRevision:8,collectionRevision:13,startDate:"2035-01-10",endDate:"2035-01-11",timeZone:"Asia/Makassar",startsAt:"2035-01-10T02:00:00Z",
    sections:[],publicSections:{transport:true,stay:true,tips:true}};
  const summary={targetId:"target",owner:true,revision:8,accessRevision:4,audience:"link",published:true,mode:"request",
    capacity:8,guestCounts:{confirmed:2,pending:1},destinationLabels:["Ubud","Amed"],overview:{summary:"Coastal walks",relatedPostUrl:null,
      included:["Local guide"],excluded:[],optional:[]},meeting:{generalArea:"Central Ubud",detailAudience:"confirmed",
      placeName:"Private gate",latitude:null,longitude:null,instructions:"See the organizer."}};
  let saved=false;
  request.mockImplementation(async(path:string)=>{
    if(path==="trips/trip/plan")return saved?{...plan,tripRevision:9}:plan;
    if(path==="trips/targets/target")return saved?{...summary,revision:9,meeting:{...summary.meeting,generalArea:"Amed"}}:summary;
    if(path==="trips/trip"){saved=true;return {};}
    throw new Error("Unexpected request: "+path);
  });
  const user=userEvent.setup();
  renderTrip();
  const workspace=await screen.findByRole("region",{name:"Trip",exact:true});
  expect(await within(workspace).findByText("Coastal walks")).toBeVisible();
  expect(within(workspace).getByText("2 confirmed · 1 pending")).toBeVisible();
  expect(within(workspace).queryByText(/^;$/)).toBeNull();
  expect(within(workspace).getAllByRole("heading",{level:2}).map(heading=>heading.textContent)).toEqual([
    "Trip summary","Departure","Meeting details","What to expect","Participation",
  ]);
  expect(screen.queryByLabelText("Overview summary")).not.toBeInTheDocument();
  expect(screen.getByRole("heading",{name:"Coastal Trip"}).closest("header"))
    .toContainElement(screen.getByRole("button",{name:"Trip visibility: Anyone with the link"}));
  const edit=within(workspace).getByRole("button",{name:"Edit meeting details"});
  await user.click(edit);
  let dialog=screen.getByRole("dialog",{name:"Edit meeting details"});
  await user.clear(within(dialog).getByLabelText("General area"));
  await user.click(within(dialog).getByRole("button",{name:"Cancel"}));
  expect(request.mock.calls.filter(([,body])=>body!==undefined)).toEqual([]);
  await user.click(edit);
  dialog=screen.getByRole("dialog",{name:"Edit meeting details"});
  const area=within(dialog).getByLabelText("General area");
  expect(area).toHaveValue("Central Ubud");
  expect(within(dialog).queryByLabelText("Overview summary")).not.toBeInTheDocument();
  await user.clear(area);
  await user.type(area,"Amed");
  await user.click(within(dialog).getByRole("button",{name:"Save meeting details"}));
  expect(await within(workspace).findByText("Amed",{exact:true})).toBeVisible();
  expect(request.mock.calls.filter(([,body])=>body!==undefined)).toEqual([[
    "trips/trip",{title:plan.title,expectedTripRevision:8,expectedCollectionRevision:13,
      schedule:{startDate:plan.startDate,endDate:plan.endDate,timeZone:plan.timeZone},
      meeting:{...summary.meeting,generalArea:"Amed"}},undefined,"PATCH",expect.any(String),
  ]]);
  expect(within(workspace).getByText("Coastal walks")).toBeVisible();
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
  await user.click(screen.getByRole("button",{name:"Edit departure"}));
  const area=screen.getByLabelText("Group departure area (optional)");
  expect(area).toHaveValue("North Bali");
  await user.clear(area);
  await user.click(screen.getByRole("button",{name:"Cancel",exact:true}));
  expect(request.mock.calls.filter(([,body])=>body!==undefined)).toEqual([]);
  await user.click(screen.getByRole("button",{name:"Edit departure"}));
  expect(screen.getByLabelText("Group departure area (optional)")).toHaveValue("North Bali");
  await user.clear(screen.getByLabelText("Group departure area (optional)"));
  await user.click(screen.getByRole("button",{name:"Save schedule"}));
  await waitFor(()=>expect(screen.queryByText("Group departure from North Bali")).toBeNull());
  expect(request.mock.calls.filter(([,body])=>body!==undefined)).toEqual([[
    "trips/trip",{title:"Coastal Trip",expectedTripRevision:8,expectedCollectionRevision:13,schedule,groupOrigin:null},
    undefined,"PATCH",expect.any(String),
  ]]);
});

it("keeps loaded itinerary pages when a guest approval refreshes the owner counts",async()=>{
  vi.stubEnv("VITE_PHASE1_TRIPS","true");
  const first={id:"first",title:"Arrival",description:null,displayOrder:0,blocks:guideEmptySectionBlocks};
  const second={id:"second",title:"Remote harbor",description:null,displayOrder:1,blocks:guideEmptySectionBlocks};
  const plan={tripId:"trip",targetId:"target",canManage:true,title:"Island Trip",sectionCount:2,nextOrder:0,
    tripRevision:8,collectionRevision:13,startDate:"2035-01-10",endDate:"2035-01-11",timeZone:"Asia/Makassar",
    startsAt:"2035-01-10T02:00:00Z",sections:[first],publicSections:{transport:true,stay:true,tips:true}};
  const summary={targetId:"target",owner:true,revision:8,accessRevision:4,audience:"public",published:true,mode:"request"};
  let approved=false;
  request.mockImplementation(async(route:string)=>{
    if(route==="trips/trip/plan")return plan;
    if(route.startsWith("trips/trip/plan?"))return {...plan,nextOrder:null,sections:[second]};
    if(route==="trips/targets/target")return {...summary,guestCounts:approved?{confirmed:1,pending:0}:{confirmed:0,pending:1}};
    if(route==="participation/target/roster")return {items:[{
      rosterSubjectId:"9458cb06-3f97-4f3f-a10e-ca531397bda8",displayName:"Fixture guest",participationRevision:1,
      status:approved?"confirmed":"requested",nextActions:approved?["remove"]:["approve","decline"],
    }],nextCursor:null,scheduleRevision:1,accessRevision:4};
    if(route==="participation/target/decision"){approved=true;return {};}
    throw Error("Unexpected request: "+route);
  });
  const user=userEvent.setup();
  renderTrip("?tab=plan");
  await user.click(await screen.findByRole("button",{name:"Load more days"}));
  expect(await screen.findByRole("heading",{name:"Remote harbor"})).toBeVisible();
  await user.click(screen.getByRole("tab",{name:"Guests"}));
  await user.click(await screen.findByRole("button",{name:"Approve",exact:true}));
  await user.click(screen.getByRole("button",{name:"Confirm approve"}));
  await waitFor(()=>expect(request.mock.calls.filter(([route])=>route==="trips/targets/target")).toHaveLength(2));
  await user.click(screen.getByRole("tab",{name:"Trip",exact:true}));
  expect(await screen.findByText("1 confirmed · 0 pending")).toBeVisible();
  await user.click(screen.getByRole("tab",{name:"Plan"}));
  expect(screen.getByRole("heading",{name:"Remote harbor"})).toBeVisible();
  expect(request.mock.calls.filter(([route])=>route==="trips/trip/plan")).toHaveLength(1);
});

it("restores an archived Trip into an editable private summary with its original departure and guest history",async()=>{
  vi.stubEnv("VITE_PHASE1_TRIPS","true");
  const start={startDate:"2035-01-10",endDate:"2035-01-12",timeZone:"Asia/Makassar",
    startsAt:"2035-01-09T22:00:00Z",departureTime:"06:00",departureOffset:"+08:00"};
  const plan={...start,tripId:"trip",targetId:"target",canManage:true,title:"Coastal Trip",sectionCount:1,nextOrder:null,
    tripRevision:8,collectionRevision:13,sections:[],publicSections:{transport:true,stay:true,tips:true}};
  let restored=false;
  request.mockImplementation(async(path:string)=>{
    if(path==="trips/targets/target")return {...start,title:plan.title,targetId:"target",owner:true,cancelled:true,
      archived:!restored,restored,canRestore:!restored,revision:restored?9:8,accessRevision:restored?4:3,
      audience:"private",published:false,openForParticipation:false};
    if(path==="trips/targets/target/lifecycle"){restored=true;return {targetId:"target",revision:9,action:"restore"};}
    if(path==="trips/trip/plan")return {...plan,tripRevision:restored?9:8};
    if(path==="participation/target/roster")return {items:[{rosterSubjectId:"137f9f7a-a60d-481c-8377-feb0ddd4c886",
      displayName:"Past guest",status:"cancelled",participationRevision:2,nextActions:[]}],
      nextCursor:null,scheduleRevision:9,accessRevision:4};
    throw new Error("Unexpected request: "+path);
  });
  const user=userEvent.setup();
  renderTrip("?tab=manage");
  expect(await screen.findByText("Archived Trip")).toBeVisible();
  await user.click(await screen.findByRole("button",{name:"Restore Trip"}));
  await user.click(screen.getByRole("button",{name:"Confirm Restore Trip"}));
  expect(await screen.findByText("This Trip is a private draft.")).toBeVisible();
  expect(screen.queryByText("Archived Trip")).not.toBeInTheDocument();
  await user.click(screen.getByRole("tab",{name:"Trip",exact:true}));
  expect(screen.getByRole("button",{name:"Edit Trip details"})).toBeVisible();
  expect(screen.queryByRole("button",{name:"Edit departure"})).not.toBeInTheDocument();
  expect(within(screen.getByRole("region",{name:"Departure",exact:true})).getByText(publicTripDepartureRange("2035-01-10","2035-01-12")!)).toBeVisible();
  await user.click(screen.getByRole("tab",{name:"Guests",exact:true}));
  expect(await screen.findByText("Past guest")).toBeVisible();
  expect(screen.queryByRole("button",{name:"Invite participant"})).not.toBeInTheDocument();
  expect(request.mock.calls.filter(([,body])=>body!==undefined)).toEqual([[
    "trips/targets/target/lifecycle",{action:"restore",expectedRevision:8,expectedAccessRevision:3,confirm:true},
    undefined,"POST",expect.any(String),
  ]]);
});

it("shows repairable day rows, preserves exact IDs, and only writes through the selected day's picker",async()=>{
  vi.stubEnv("VITE_PHASE1_TRIPS","true");
  const plan={tripId:"trip",targetId:"target",canManage:true,title:"Coastal Trip",sectionCount:2,nextOrder:null,
    tripRevision:8,collectionRevision:13,startDate:"2035-03-10",endDate:"2035-03-11",timeZone:"America/New_York",
    publicSections:{transport:true,stay:true,tips:true},relatedListBindings:[],
    sections:[
      {id:"arrival",title:"Arrival",displayOrder:0,description:null,blocks:{...guideEmptySectionBlocks,
        items:[{kind:"note",text:"Bring water",localId:"stable-note",timeLabel:"09:00"}]}},
      {id:"second",title:"Harbor",displayOrder:1,description:null,blocks:guideEmptySectionBlocks},
    ]};
  request.mockImplementation(async(route:string)=>{
    if(route==="trips/trip/plan")return plan;
    if(route==="trips/targets/target")return {targetId:"target",owner:true};
    if(route==="trips/trip/days/second/blocks")return {collectionRevision:14};
    throw new Error("Unexpected request: "+route);
  });
  const user=userEvent.setup();
  renderTrip("?tab=plan");
  expect(await screen.findByText("Bring water")).toBeVisible();
  expect(screen.getByText("09:00 · Note")).toBeVisible();
  expect(screen.getByText("Bring water").closest("li")).toHaveAttribute("id","trip-stop-arrival-stable-note");
  const firstDay=screen.getByRole("heading",{name:"Arrival"}).closest("li")!;
  expect(within(firstDay).getByText("1 entry")).toBeVisible();
  expect(within(firstDay).getByText(/Day 1 · .*Mar/)).toBeVisible();
  const secondDay=screen.getByRole("heading",{name:"Harbor"}).closest("li")!;
  const related=screen.getByRole("region",{name:"Related lists"});
  expect(secondDay.compareDocumentPosition(related)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  const opener=within(secondDay).getByRole("button",{name:"Add to Day 2"});
  await user.click(opener);
  const picker=()=>within(screen.getByRole("dialog",{name:"Add to Day 2"}));
  await user.type(picker().getByLabelText("Place name or note"),"Borrow a bike");
  await user.keyboard("{Escape}");
  expect(opener).toHaveFocus();
  expect(request.mock.calls.filter(([,body])=>body!==undefined)).toEqual([]);
  await user.click(opener);
  await user.type(picker().getByLabelText("Place name or note"),"Read the tide chart");
  await user.click(picker().getByRole("button",{name:"Add itinerary entry"}));
  expect(await within(secondDay).findByText("Read the tide chart")).toBeVisible();
  expect(within(firstDay).queryByText("Read the tide chart")).not.toBeInTheDocument();
  expect(request.mock.calls.filter(([,body])=>body!==undefined)).toEqual([[
    "trips/trip/days/second/blocks",{
      expectedRevision:8,expectedPlanRevision:13,
      blocks:{...guideEmptySectionBlocks,items:[{kind:"note",text:"Read the tide chart",localId:expect.any(String),timeLabel:null}]},
    },undefined,"PUT",
  ]]);
  await user.click(within(screen.getByRole("group",{name:"Plan sections"})).getByRole("button",{name:"Budget"}));
  expect(screen.queryByRole("button",{name:"Add to Day 2"})).not.toBeInTheDocument();
  expect(screen.queryByText("Bring water")).not.toBeInTheDocument();
  const expenses = within(secondDay).getByRole("button",{name:"Edit expenses"});
  await user.click(expenses);
  expect(screen.getByRole("dialog",{name:"Edit expenses · Day 2"})).toBeVisible();
  await user.keyboard("{Escape}");
  expect(expenses).toHaveFocus();
  expect(request.mock.calls.filter(([,body])=>body!==undefined)).toHaveLength(1);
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
    await user.click(await screen.findByRole("button",{name:"Day options",exact:true}));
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
  const savedHeading=within(screen.getByRole("list",{name:"Itinerary days"})).getAllByRole("heading",{level:3});
  expected.forEach((source,index)=>{
    expect(savedHeading[index]).toHaveAccessibleName(days[source].title);
    expect(savedHeading[index]).toHaveAccessibleDescription(new RegExp("Day "+(index+1)+" ·"));
  });
});
