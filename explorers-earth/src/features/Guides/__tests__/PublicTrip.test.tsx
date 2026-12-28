import {fireEvent,render,screen,waitFor,within} from "@testing-library/react";
import {MemoryRouter,Outlet,Route,Routes,useLocation,useNavigate} from "react-router-dom";
import {beforeEach,describe,expect,it,vi} from "vitest";
import PublicTrip from "../PublicTrip";
import {PublicCategoryThemeProvider} from "../../PublicHome/components/PublicCategoryThemeContext";

const state=vi.hoisted(()=>({request:vi.fn(),modal:vi.fn(),participation:vi.fn()}));
vi.mock("react-i18next",()=>({useTranslation:()=>({i18n:{resolvedLanguage:"en-US"},t:(key:string,fallback?:string)=>fallback??key})}));
vi.mock("../../Phase1/shareEntry",()=>({request:state.request}));
vi.mock("../../../lib/sessionBootstrap",()=>({useSessionBootstrap:()=>undefined}));
vi.mock("../../Participation/ParticipationPanel",()=>({ParticipationPanel:(props:any)=>{
  state.participation(props);
  return <section aria-label="Participation"/>;
}}));
vi.mock("../../shared/ScheduledStart",()=>({ScheduledStart:()=>null}));
vi.mock("../../PublicHome/components/PublicGuideViews/GooglePlaceModal",()=>({default:(props:any)=>{
  state.modal(props);
  return props.isOpen?<div role="dialog" aria-label={props.place.name}><button onClick={props.onClose}>Close place</button></div>:null;
}}));
vi.mock("@vis.gl/react-google-maps",()=>({
  Map:(props:any)=><div role="region" aria-label={props["aria-label"]}>{props.children}</div>,
  AdvancedMarker:(props:any)=><button type="button" aria-label={"Map stop: "+props.title}
    onClick={event=>props.onClick?.({domEvent:event.nativeEvent})}/> ,
  useMap:()=>null,
}));
vi.mock("../../../components/GoogleMapsProvider",()=>({GoogleMapsProvider:({children}:any)=>children,withGoogleMapsProvider:(component:any)=>component}));
vi.mock("../../PublicHome/components/useMapsUsable",()=>({useMapsUsable:()=>true}));

const trip={title:"Trip",handle:"guide",targetId:"target",revision:1,accessRevision:1,owner:false,startDate:null,endDate:null,
  startsAt:null,timeZone:null,departureOffset:null,audience:"public",published:true,mode:"view",capacity:null,cancelled:false,
  openForParticipation:false,items:[]};
const place={name:"Harbor",tips:null,placeId:"provider-harbor",geometry:null};
const plan={sections:[{id:"day",title:"Day one",displayOrder:0,description:null,
  items:[{localId:"harbor",kind:"place",timeLabel:null,place}],stays:[],activities:[],transport:[],packingList:[],preTasks:[]}],
  nextOrder:null,tripRevision:1,collectionRevision:1};
function SearchText(){return <output data-testid="search">{useLocation().search}</output>;}
function ExperienceRoute(){const navigate=useNavigate();return <><p>Experience route</p><button onClick={()=>navigate(-1)}>Back to Trip</button><SearchText/></>;}
function tree(entry="/guide/trips/target"){return <PublicCategoryThemeProvider styles={{"--category-page":"#102030","--category-card":"#203040",
  "--category-panel":"#304050","--category-text":"#F1F5F9","--category-muted":"#CBD5E1","--category-control-border":"#506070","--category-accent":"#1464D2","--category-accent-ink":"#FFFFFF"}}>
  <MemoryRouter initialEntries={[entry]}><Routes><Route element={<Outlet context={{}}/>}>
  <Route path="/:username/trips/:targetId" element={<><SearchText/><PublicTrip/></>}/><Route path="*" element={<ExperienceRoute/>}/></Route></Routes></MemoryRouter>
 </PublicCategoryThemeProvider>;}

beforeEach(()=>{state.request.mockReset();state.modal.mockReset();state.participation.mockReset();state.request.mockImplementation((path:string)=>
  Promise.resolve(path==="public/trips/target"?trip:plan));});
describe("PublicTrip place details",()=>{
  it("switches between repeated visits using the itinerary days",async()=>{
    const second={...plan.sections[0],id:"second",title:"Second day",displayOrder:1};
    state.request.mockImplementation((path:string)=>Promise.resolve(path==="public/trips/target"?trip:{
      ...plan,sections:[plan.sections[0],second],
    }));
    render(tree());
    const secondDay=await screen.findByRole("button",{name:"Second day"});
    expect(screen.queryByRole("button",{name:"Find a stop"})).not.toBeInTheDocument();
    fireEvent.click(secondDay);
    expect(await screen.findByRole("button",{name:"View details for Harbor"})).toBeVisible();
    expect(secondDay).toHaveAttribute("aria-pressed","true");
    expect(screen.getByTestId("search")).toHaveTextContent("day=second");
  });
  it("shows an eligible Stay checkout day number without requiring that day to be loaded",async()=>{
    const projected={...plan,nextOrder:0,sections:[{...plan.sections[0],stays:[{name:"Harbor Lodge",checkoutDay:16},{name:"Camp"}]}]};
    state.request.mockImplementation((path:string)=>Promise.resolve(path==="public/trips/target"?trip:projected));
    render(tree());
    fireEvent.click(await screen.findByRole("button",{name:"Stay",exact:true}));
    const checkout=await screen.findByText(/Check out Day 16/);
    expect(checkout.closest("li")).toHaveTextContent("Harbor Lodge · Check out Day 16");
    expect(screen.getByText("Camp").closest("li")).not.toHaveTextContent("Check out");
    expect(state.request.mock.calls.some(([path])=>path.includes("afterOrder"))).toBe(false);
  });
  it("opens only projected related lists and drops a revoked link on fresh continuation",async()=>{
    const relatedLists=[{title:"Coastal reading",handle:"guide",category:"books",slug:"coastal-reading"}];
    state.request.mockImplementation((path:string)=>Promise.resolve(path==="public/trips/target"?trip:
      path.includes("afterOrder")?{...plan,sections:[],relatedLists:[]}:{...plan,nextOrder:0,relatedLists}));
    render(tree());
    const related=await screen.findByRole("region",{name:"Related lists"});
    expect(within(related).getByRole("link",{name:/Coastal reading/})).toHaveAttribute("href","/guide/books/coastal-reading");
    fireEvent.click(screen.getByRole("button",{name:"Load more days"}));
    await waitFor(()=>expect(screen.queryByRole("region",{name:"Related lists"})).not.toBeInTheDocument());
  });

  it("renders the projected cover through the media route and falls back if it becomes unavailable",async()=>{
    const mediaId="00000000-0000-4000-8000-000000000001";
    state.request.mockImplementation((path:string)=>Promise.resolve(path==="public/trips/target"?{...trip,coverMediaId:mediaId}:plan));
    render(tree());
    const image=await screen.findByRole("img",{name:"Trip cover image"});
    expect(image).toHaveAttribute("src","/api/explorers/v1/media/"+mediaId+"/content");
    fireEvent.error(image);
    expect(screen.queryByRole("img",{name:"Trip cover image"})).toBeNull();
    expect(screen.getByRole("heading",{name:"Trip"})).toBeVisible();
  });

  it("leaves cover media absent when the public summary omits it",async()=>{
    render(tree());
    await screen.findByRole("heading",{name:"Trip"});
    expect(screen.queryByRole("img",{name:"Trip cover image"})).toBeNull();
  });

  it("renders the projected Trip hosts inside the cover",async()=>{
    const hosts=[{handle:"guide",displayName:"Maya Rivera",avatarMediaId:null},
      {handle:"guest-host",displayName:"Ari Moon",avatarMediaId:null}];
    state.request.mockImplementation((path:string)=>Promise.resolve(path==="public/trips/target"?{...trip,hosts}:plan));
    render(tree());
    const cover=within(await screen.findByRole("banner",{name:"Trip cover"}));
    expect(cover.getByRole("link",{name:"Hosted by @guide"})).toHaveAccessibleDescription("Maya Rivera");
    expect(cover.getByRole("link",{name:"Ari Moon (@guest-host)"})).toHaveAttribute("href","/guest-host");
  });

  it("shows the projected group departure area separately from the public meetup area",async()=>{
    const meeting={generalArea:"Coastal village",placeName:null,latitude:null,longitude:null,instructions:null};
    state.request.mockImplementation((path:string)=>Promise.resolve(path==="public/trips/target"?{...trip,groupOrigin:"North Bali",meeting}:plan));
    render(tree());
    const cover=within(await screen.findByRole("banner",{name:"Trip cover"}));
    expect(cover.queryByText("Group departure from North Bali")).toBeNull();
    fireEvent.click(screen.getByRole("button",{name:"Details",exact:true}));
    expect(within(screen.getByRole("region",{name:"Departure"})).getByText("Group departure from North Bali")).toBeVisible();
    expect(within(screen.getByRole("region",{name:"Meeting details"})).getByText("Coastal village")).toBeVisible();
    expect(screen.queryByRole("link",{name:"Open meeting point map"})).toBeNull();
  });

  it("shows the projected route and duration once, separately from the departure range",async()=>{
    const summary={...trip,destinationLabels:[" Ubud ","Amed","ubud","Kintamani"],durationDays:3,
      startDate:"2035-02-10",endDate:"2035-02-12",timeZone:"Asia/Makassar",groupOrigin:"North Bali"};
    state.request.mockImplementation((path:string)=>Promise.resolve(path==="public/trips/target"?summary:plan));
    render(tree());
    const cover=within(await screen.findByRole("banner",{name:"Trip cover"}));
    expect(cover.getAllByText("Ubud → Amed → Kintamani · 3 Days",{exact:true})).toHaveLength(1);
    expect(cover.getByText("Feb 10 – Feb 12, 2035")).toBeVisible();
    expect(cover.queryByText("Group departure from North Bali")).toBeNull();
    expect(cover.queryByText("Harbor")).toBeNull();
  });

  it("leaves cover metadata empty when the summary has no destinations or duration",async()=>{
    render(tree());
    const cover=within(await screen.findByRole("banner",{name:"Trip cover"}));
    expect(cover.queryByText(/\b\d+ Days?\b|Harbor/)).toBeNull();
    expect(await screen.findByRole("button",{name:"View details for Harbor"})).toBeVisible();
  });
  it("opens only a projected eligible Experience link and returns to the same Trip day and section",async()=>{
    const linked={...plan,sections:[{...plan.sections[0],items:[{localId:"hosted",kind:"experience",timeLabel:"06:00",
      path:"/maya/experiences/hosted/eligible",snapshot:{title:"Dawn paddle"}}]}]};
    state.request.mockImplementation((path:string)=>Promise.resolve(path==="public/trips/target"?trip:linked));
    render(tree("/guide/trips/target?day=day"));
    const link=await screen.findByRole("link",{name:"Dawn paddle"});
    expect(link).toHaveAttribute("href","/maya/experiences/hosted/eligible");
    fireEvent.click(link);
    expect(await screen.findByText("Experience route")).toBeTruthy();
    fireEvent.click(screen.getByRole("button",{name:"Back to Trip"}));
    expect(await screen.findByRole("link",{name:"Dawn paddle"})).toBeTruthy();
    expect(screen.getByTestId("search")).toHaveTextContent("day=day");
  });
  it("keeps a projected hosted snapshot without a public path noninteractive",async()=>{
    const unavailable={...plan,sections:[{...plan.sections[0],items:[{localId:"hosted",kind:"experience",timeLabel:null,
      snapshot:{title:"Unavailable session"}}]}]};
    state.request.mockImplementation((path:string)=>Promise.resolve(path==="public/trips/target"?trip:unavailable));
    render(tree());
    expect(await screen.findByText("Unavailable session")).toBeTruthy();
    expect(screen.queryByRole("link",{name:"Unavailable session"})).toBeNull();
  });
  it("shows the general meeting area but never restricted exact details in the public reader",async()=>{
    const meeting={generalArea:"Central Bali",detailAudience:"confirmed",placeName:null,latitude:null,longitude:null,instructions:null};
    state.request.mockImplementation((path:string)=>Promise.resolve(path==="public/trips/target"?{...trip,meeting}:plan));
    render(tree());
    fireEvent.click(await screen.findByRole("button",{name:"Details",exact:true}));
    const details=await screen.findByRole("region",{name:"Meeting details"});
    expect(within(details).getByText("Central Bali")).toBeVisible();
    expect(within(details).queryByText("North gate")).toBeNull();
    expect(within(details).queryByText("Secret code 8132")).toBeNull();
    expect(within(details).queryByRole("link",{name:"Open meeting point map"})).toBeNull();
  });

  it("renders exact meeting information only when the authorized projection supplies it",async()=>{
    const meeting={generalArea:"Central Bali",detailAudience:"viewers",placeName:"North gate",latitude:-8.65,longitude:115.2,
      instructions:"Use the public entrance."};
    state.request.mockImplementation((path:string)=>Promise.resolve(path==="public/trips/target"?{...trip,meeting}:plan));
    render(tree("/guide/trips/target?section=details"));
    const details=await screen.findByRole("region",{name:"Meeting details"});
    expect(within(details).getByText("North gate")).toBeVisible();
    expect(within(details).getByText(meeting.instructions)).toBeVisible();
    expect(within(details).getByRole("link",{name:"Open meeting point map"})).toHaveAttribute("href",expect.stringContaining("-8.65%2C115.2"));
  });

  it("renders only the public Trip overview and expectation cards",async()=>{
    const overview={summary:"Meet at the coastal trailhead.",relatedPostUrl:"https://example.invalid/route",
      included:["Local guide"],excluded:["International flights"],optional:["Surf lesson"],
      estimatedExtraCosts:"Allow 40 USD for meals."};
    state.request.mockImplementation((path:string)=>Promise.resolve(path==="public/trips/target"?{...trip,overview}:plan));
    render(tree());
    const introductory=await screen.findByRole("region",{name:"Overview"});
    expect(within(introductory).getByText(overview.summary)).toBeVisible();
    expect(within(introductory).getByRole("link",{name:"Related post"})).toHaveAttribute("href",overview.relatedPostUrl);
    expect(screen.queryByRole("region",{name:"Trip expectations"})).toBeNull();
    fireEvent.click(await screen.findByRole("button",{name:"Day one"}));
    expect(screen.queryByRole("region",{name:"Overview"})).toBeNull();
    fireEvent.click(await screen.findByRole("button",{name:"Details",exact:true}));
    expect(await screen.findByText(overview.summary)).toBeVisible();
    expect(screen.getByRole("link",{name:"Related post"})).toHaveAttribute("href",overview.relatedPostUrl);
    const expectations=screen.getByRole("region",{name:"Trip expectations"});
    expect(within(expectations).getByText("Local guide")).toBeVisible();
    expect(within(expectations).getByText("International flights")).toBeVisible();
    expect(within(expectations).getByText("Surf lesson")).toBeVisible();
    expect(within(expectations).getByRole("heading",{name:"Estimated extra costs"})).toBeVisible();
    expect(within(expectations).getByText(overview.estimatedExtraCosts)).toBeVisible();
    fireEvent.click(screen.getByRole("button",{name:"Journey"}));
    expect(screen.getByRole("button",{name:"Day one"})).toHaveAttribute("aria-pressed","true");
  });

  it("uses local calendar dates in the rail and places the compact map before navigation",async()=>{
    const dated={...trip,startDate:"2035-07-03",endDate:"2035-07-04",timeZone:"Pacific/Auckland"};
    const extra={...plan.sections[0],id:"next",displayOrder:1,title:"Coastal morning",items:[]};
    const mapped={...plan.sections[0],items:[{...plan.sections[0].items[0],place:{...place,geometry:{location:{lat:0,lng:115}}}}]};
    state.request.mockImplementation((path:string)=>Promise.resolve(path==="public/trips/target"?dated:{...plan,sections:[mapped,extra]}));
    render(tree("/guide/trips/target?day=day"));
    const map=await screen.findByRole("region",{name:"Itinerary map preview"});
    const navigation=screen.getByRole("navigation",{name:"Trip sections"});
    expect(map.compareDocumentPosition(navigation)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const dates=within(screen.getByRole("navigation",{name:"Trip itinerary days"}));
    expect(dates.getByRole("button",{name:/Jul 3/})).toHaveAttribute("aria-pressed","true");
    fireEvent.click(dates.getByRole("button",{name:/Jul 4/}));
    expect(screen.getByRole("heading",{name:"Coastal morning"})).toBeVisible();
    expect(screen.getByTestId("search")).toHaveTextContent("day=next");
  });

  it.each(["invited","private","link"])("does not offer a canonical cover Share action to %s viewers",async audience=>{
    state.request.mockImplementation((path:string)=>Promise.resolve(path==="public/trips/target"?{...trip,audience}:plan));
    render(tree());
    const cover=await screen.findByRole("banner",{name:"Trip cover"});
    expect(within(cover).queryByRole("button",{name:"Share Trip"})).toBeNull();
  });

  it("shares the public Trip without including selected day or unrelated query values",async()=>{
    render(tree("/guide/trips/target?day=day"));
    const trigger=await screen.findByRole("button",{name:"Share Trip"});
    trigger.focus();
    fireEvent.click(trigger);
    const share=screen.getByRole("dialog",{name:"Share Trip"});
    expect(within(share).getByLabelText("Page link")).toHaveValue(window.location.origin+"/guide/trips/target");
    fireEvent.keyDown(share,{key:"Escape"});
    await waitFor(()=>expect(trigger).toHaveFocus());
  });

  it("shows Trip Journey connectors by consecutive local visit IDs only when Transport is public",async()=>{
    const visits={...plan,sections:[{...plan.sections[0],items:[
      {localId:"harbor",kind:"place",timeLabel:null,place:{...place,name:"Harbor",placeId:"same-provider"}},
      {localId:"return",kind:"place",timeLabel:null,place:{...place,name:"Return visit",placeId:"same-provider"}},
    ],transport:[{fromLocalId:"harbor",toLocalId:"return",mode:"Walk",distanceKm:1.5,estimatedMinutes:18}]}]};
    state.request.mockImplementation((path:string)=>Promise.resolve(path==="public/trips/target"?trip:{...visits,publicSections:{transport:true,stay:true,tips:true}}));
    const first=render(tree());
    expect(await screen.findByLabelText("Transport from Harbor to Return visit")).toHaveTextContent("Walk · 1.5 km · 18 min");
    first.unmount();

    state.request.mockImplementation((path:string)=>Promise.resolve(path==="public/trips/target"?trip:{...visits,publicSections:{transport:false,stay:true,tips:true}}));
    const second=render(tree());
    await screen.findByRole("heading",{name:"Trip"});
    expect(screen.queryByLabelText("Transport from Harbor to Return visit")).toBeNull();
    expect(screen.queryByRole("button",{name:"Transport"})).toBeNull();
    second.unmount();

    const mismatched={...visits,sections:[{...visits.sections[0],transport:[{fromLocalId:"harbor",toLocalId:"unrelated",mode:"Walk",distanceKm:1.5,estimatedMinutes:18}]}]};
    state.request.mockImplementation((path:string)=>Promise.resolve(path==="public/trips/target"?trip:{...mismatched,publicSections:{transport:true,stay:true,tips:true}}));
    render(tree());
    await screen.findByRole("heading",{name:"Trip"});
    expect(screen.queryByLabelText("Transport from Harbor to Return visit")).toBeNull();
  });

  it("places the eligible participation action inside the cover and preserves the public return route",async()=>{
    state.request.mockImplementation((path:string)=>Promise.resolve(path==="public/trips/target"
      ?{...trip,startsAt:"2035-07-03T01:00:00.000Z",openForParticipation:true,mode:"instant"}
      :{...plan,publicSections:{transport:true,stay:true,tips:true}}));
    render(tree("/guide/trips/target?day=day&section=tips"));
    const cover=await screen.findByRole("banner",{name:"Trip cover"});
    expect(within(cover).getByRole("region",{name:"Participation"})).toBeTruthy();
    await waitFor(()=>expect(state.participation).toHaveBeenLastCalledWith(expect.objectContaining({
      publicAction:"join",tripReturn:expect.objectContaining({returnTo:"/guide/trips/target?day=day",scheduleRevision:1}),
    })));
  });

  it.each([{cancelled:true},{endedEarly:true}])("hides participation after lifecycle closure %#",async closure=>{
    state.request.mockImplementation((path:string)=>Promise.resolve(path==="public/trips/target"
      ?{...trip,startsAt:"2035-07-03T01:00:00.000Z",openForParticipation:true,...closure}:plan));
    render(tree());
    await screen.findByRole("heading",{name:"Trip"});
    expect(state.participation).not.toHaveBeenCalled();
  });

  it("keeps view-only Trip state out of public join and request actions",async()=>{
    state.request.mockImplementation((path:string)=>Promise.resolve(path==="public/trips/target"
      ?{...trip,startsAt:"2035-07-03T01:00:00.000Z",openForParticipation:true,mode:"view"}:plan));
    render(tree());
    await screen.findByRole("heading",{name:"Trip"});
    expect(state.participation).toHaveBeenLastCalledWith(expect.objectContaining({publicAction:undefined}));
  });

  it("opens the shared place viewer for a provider stop without coordinates and closes it",async()=>{
    render(tree("/guide/trips/target?day=day"));
    const selectedDay=await screen.findByRole("button",{name:"Day one"});
    expect(selectedDay).toHaveAttribute("aria-pressed","true");
    const open=await screen.findByRole("button",{name:"View details for Harbor"});
    expect(screen.queryByRole("link",{name:"Open map"})).toBeNull();
    fireEvent.click(open);
    expect(await screen.findByRole("dialog",{name:"Harbor"})).toBeTruthy();
    expect(state.modal.mock.calls.at(-1)?.[0].place).toEqual({place_id:"provider-harbor",name:"Harbor",geometry:null,photos:undefined});
    fireEvent.click(screen.getByRole("button",{name:"Close place"}));
    await waitFor(()=>expect(screen.queryByRole("dialog",{name:"Harbor"})).toBeNull());
    expect(screen.getByRole("button",{name:"View details for Harbor"})).toBeVisible();
    expect(selectedDay).toHaveAttribute("aria-pressed","true");
  });

  it("keeps a manual stop readable without inventing a provider viewer",async()=>{
    const manual={...plan,sections:[{...plan.sections[0],items:[{...plan.sections[0].items[0],place:{...place,placeId:null,
      geometry:{location:{lat:12.9,lng:77.6}},tips:"Use the east entrance"}}]}]};
    state.request.mockImplementation((path:string)=>Promise.resolve(path==="public/trips/target"?trip:manual));
    render(tree());
    const card=await screen.findByRole("button",{name:"View details for Harbor"});
    expect(screen.queryByRole("link",{name:/Open.*map/i})).toBeNull();
    fireEvent.click(card);
    const dialog=await screen.findByRole("dialog",{name:"Harbor"});
    expect(screen.getAllByText("Use the east entrance")).toHaveLength(2);
    expect(within(dialog).getByRole("link",{name:"Open in Google Maps"})).toHaveAttribute("href",expect.stringContaining("12.9%2C77.6"));
    expect(state.modal).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button",{name:"Close place"}));
    await waitFor(()=>expect(screen.queryByRole("dialog",{name:"Harbor"})).toBeNull());
    expect(screen.getByRole("button",{name:"View details for Harbor"})).toBeVisible();
  });

  it("opens the shared place viewer from anywhere in a mapped stop card",async()=>{
    const card={...plan,sections:[{...plan.sections[0],items:[{...plan.sections[0].items[0],timeLabel:"09:00",
      place:{...place,placeId:null,geometry:{location:{lat:12.9,lng:77.6}},tips:"Use the east entrance"}}]}]};
    state.request.mockImplementation((path:string)=>Promise.resolve(path==="public/trips/target"?trip:card));
    render(tree());
    fireEvent.click(await screen.findByText("09:00"));
    expect(await screen.findByRole("dialog",{name:"Harbor"})).toBeTruthy();
    expect(screen.getByRole("button",{name:"Close place"})).toBeTruthy();
  });

  it("closes a manual Place dialog on Escape and restores focus to its mapped stop",async()=>{
    const card={...plan,sections:[{...plan.sections[0],items:[{...plan.sections[0].items[0],place:{...place,placeId:null,
      geometry:{location:{lat:12.9,lng:77.6}}}}]}]};
    state.request.mockImplementation((path:string)=>Promise.resolve(path==="public/trips/target"?trip:card));
    render(tree());
    const stop=await screen.findByRole("button",{name:"View details for Harbor"});
    stop.focus();
    fireEvent.click(stop);
    expect(await screen.findByRole("dialog",{name:"Harbor"})).toBeTruthy();
    fireEvent.keyDown(document,{key:"Escape"});
    await waitFor(()=>expect(screen.queryByRole("dialog",{name:"Harbor"})).toBeNull());
    await waitFor(()=>expect(stop).toHaveFocus());
  });

  it("closes the full-screen Trip map on Escape and restores focus to its opener",async()=>{
    const mapped={...plan,sections:[{...plan.sections[0],items:[{...plan.sections[0].items[0],place:{...place,
      geometry:{location:{lat:12.9,lng:77.6}}}}]}]};
    state.request.mockImplementation((path:string)=>Promise.resolve(path==="public/trips/target"?trip:mapped));
    render(tree());
    const open=await screen.findByRole("button",{name:"Open trip map"});
    open.focus();
    fireEvent.click(open);
    expect(await screen.findByRole("dialog",{name:"Trip map"})).toBeTruthy();
    fireEvent.keyDown(document,{key:"Escape"});
    await waitFor(()=>expect(screen.queryByRole("dialog",{name:"Trip map"})).toBeNull());
    await waitFor(()=>expect(open).toHaveFocus());
  });

  it("keeps same-coordinate map visits distinct and returns from nested Place details to the selected Trip day",async()=>{
    const first={localId:"first-visit",kind:"place",timeLabel:null,place:{...place,name:"Harbor",geometry:{location:{lat:12.9,lng:77.6}}}};
    const second={localId:"second-visit",kind:"place",timeLabel:null,place:{...place,name:"Lookout",geometry:{location:{lat:12.9,lng:77.6}}}};
    const mapped={...plan,sections:[{...plan.sections[0],items:[first,second]}]};
    state.request.mockImplementation((path:string)=>Promise.resolve(path==="public/trips/target"?trip:mapped));
    render(tree("/guide/trips/target?day=day&section=journey"));
    const openMap=await screen.findByRole("button",{name:"Open trip map"});
    openMap.focus();
    fireEvent.click(openMap);
    const map=await screen.findByRole("dialog",{name:"Trip map"});
    expect(within(map).getAllByRole("button",{name:/Map stop:/})).toHaveLength(2);
    fireEvent.click(within(map).getByRole("button",{name:"Map stop: Lookout"}));
    const detailsButton=within(map).getAllByRole("button",{name:"View details"}).at(-1)!;
    fireEvent.click(detailsButton);
    expect(await screen.findByRole("dialog",{name:"Lookout"})).toBeTruthy();
    fireEvent.click(screen.getByRole("button",{name:"Close place"}));
    await waitFor(()=>expect(screen.queryByRole("dialog",{name:"Lookout"})).toBeNull());
    expect(screen.getByRole("dialog",{name:"Trip map"})).toBeTruthy();
    await waitFor(()=>expect(detailsButton).toHaveFocus());
    expect(screen.getByTestId("search")).toHaveTextContent("day=day");
    fireEvent.click(screen.getByRole("button",{name:"Close trip map"}));
    await waitFor(()=>expect(screen.queryByRole("dialog",{name:"Trip map"})).toBeNull());
    await waitFor(()=>expect(openMap).toHaveFocus());
  });

  it("only goes to a mapped visit's day after the explicit View day action",async()=>{
    const first={...plan.sections[0],transport:[{fromLocalId:"harbor",toLocalId:"harbor",mode:"Walk",estimatedMinutes:10}]};
    const second={...first,id:"next",title:"Day two",displayOrder:1,transport:[],items:[{...first.items[0],
      place:{...place,placeId:null,geometry:{location:{lat:12.9,lng:77.6}}}}]};
    state.request.mockImplementation((path:string)=>Promise.resolve(path==="public/trips/target"?trip:{...plan,sections:[first,second]}));
    render(tree("/guide/trips/target?section=transport"));
    fireEvent.click(await screen.findByRole("button",{name:"Open trip map"}));
    const map=screen.getByRole("dialog",{name:"Trip map"});
    const details=within(map).getByRole("button",{name:"View details"});
    fireEvent.click(details);
    expect(await screen.findByRole("dialog",{name:"Harbor"})).toBeVisible();
    fireEvent.keyDown(document,{key:"Escape"});
    await waitFor(()=>expect(details).toHaveFocus());
    expect(screen.getByTestId("search")).toHaveTextContent("?section=transport");
    fireEvent.click(within(map).getByRole("button",{name:"View day"}));
    await waitFor(()=>expect(screen.queryByRole("dialog",{name:"Trip map"})).toBeNull());
    expect(screen.getByTestId("search")).toHaveTextContent("?day=next");
    await waitFor(()=>expect(screen.getByRole("button",{name:"Day two"})).toHaveFocus());
  });

  it("switches between the full itinerary and one selected day",async()=>{
    const twoDays={...plan,sections:[plan.sections[0],{id:"day-two",title:"Day two",displayOrder:1,description:null,
      items:[],stays:[],activities:[],transport:[],packingList:[],preTasks:[]}]};
    state.request.mockImplementation((path:string)=>Promise.resolve(path==="public/trips/target"?trip:twoDays));
    render(tree());
    const secondDay=await screen.findByRole("button",{name:"Day two"});
    expect(screen.getByRole("button",{name:"Overview"})).toHaveAttribute("aria-pressed","true");
    expect(screen.getByText("Harbor")).toBeTruthy();
    fireEvent.click(secondDay);
    expect(secondDay).toHaveAttribute("aria-pressed","true");
    expect(screen.queryByText("Harbor")).toBeNull();
    fireEvent.click(screen.getByRole("button",{name:"Overview"}));
    expect(screen.getByText("Harbor")).toBeTruthy();
  });

  it("restores and updates the selected day and section in the URL",async()=>{
    const twoDays={...plan,publicSections:{transport:true,stay:true,tips:true},sections:[
      {...plan.sections[0],transport:[{fromLocalId:"harbor",toLocalId:"end",mode:"Walk",estimatedMinutes:12}],activities:[{name:"Kayak"}]},
      {id:"day-two",title:"Day two",displayOrder:1,description:null,items:[],stays:[],activities:[],transport:[],packingList:[],preTasks:[]},
    ]};
    state.request.mockImplementation((path:string)=>Promise.resolve(path==="public/trips/target"?trip:twoDays));
    render(tree("/guide/trips/target?day=day-two&section=transport"));
    expect((await screen.findByRole("button",{name:"Day two"}))).toHaveAttribute("aria-pressed","true");
    expect(screen.getByRole("button",{name:"Transport"})).toHaveAttribute("aria-pressed","true");
    const sections=screen.getByRole("navigation",{name:"Trip sections"});
    expect(sections).toHaveClass("overflow-x-auto");
    expect(screen.getByRole("button",{name:"Journey"}).querySelector("svg")).not.toBeNull();
    expect(screen.queryByText("Harbor")).toBeNull();
    fireEvent.click(screen.getByRole("button",{name:"Overview"}));
    await waitFor(()=>expect(screen.getByTestId("search")).toHaveTextContent("section=transport"));
    fireEvent.click(screen.getByRole("button",{name:"Tips"}));
    await waitFor(()=>expect(screen.getByTestId("search")).toHaveTextContent("section=tips"));
  });

  it("shows visible public sections and filters their content by the selected day",async()=>{
    const sectionPlan={...plan,publicSections:{transport:true,stay:false,tips:true},sections:[{...plan.sections[0],transport:[{fromLocalId:"harbor",toLocalId:"end",mode:"Walk",estimatedMinutes:12}],activities:[{name:"Kayak"}]}]};
    state.request.mockImplementation((path:string)=>Promise.resolve(path==="public/trips/target"?trip:sectionPlan));
    render(tree());
    const transport=await screen.findByRole("button",{name:"Transport"});
    expect(screen.queryByRole("button",{name:"Stay"})).toBeNull();
    fireEvent.click(transport);
    expect(screen.getByText(/Walk · 12 min/)).toBeTruthy();
    expect(screen.queryByText("Kayak")).toBeNull();
    fireEvent.click(screen.getByRole("button",{name:"Tips"}));
    expect(screen.getByText("Kayak")).toBeTruthy();
    expect(screen.queryByText(/Walk · 12 min/)).toBeNull();
  });

  it.each([true,false])("shows day-only tips only when the Tips section is visible (%s)",async(tips)=>{
    const withDayTip={...plan,publicSections:{transport:true,stay:true,tips},sections:[
      {...plan.sections[0],dayTips:[{title:"Bring a light",scope:"After sunset",advice:"Charge it before leaving."}]},
    ]};
    state.request.mockImplementation((path:string)=>Promise.resolve(path==="public/trips/target"?trip:withDayTip));
    render(tree("/guide/trips/target?day=day&section=tips"));
    if(tips){
      expect(await screen.findByRole("button",{name:"Tips"})).toHaveAttribute("aria-pressed","true");
      expect(screen.getByText("Bring a light")).toBeVisible();
      expect(screen.getByText("After sunset")).toBeVisible();
      expect(screen.getByText("Charge it before leaving.")).toBeVisible();
    }else{
      expect(await screen.findByRole("button",{name:"Day one"})).toHaveAttribute("aria-pressed","true");
      expect(screen.queryByRole("button",{name:"Tips"})).not.toBeInTheDocument();
      expect(screen.queryByText("Bring a light")).not.toBeInTheDocument();
    }
  });

  it("keeps the Trip title and dates clear in the no-image cover",async()=>{
    state.request.mockImplementation((path:string)=>Promise.resolve(path==="public/trips/target"
      ?{...trip,title:"Coastal weekend",startDate:"2035-07-03",endDate:"2035-07-05",timeZone:"Asia/Makassar"}:plan));
    render(tree());
    expect(await screen.findByRole("heading",{name:"Coastal weekend"})).toBeTruthy();
    expect(screen.getByText("Jul 3 – Jul 5, 2035")).toBeTruthy();
    expect(screen.getByRole("link",{name:"Hosted by @guide"})).toHaveAttribute("href","/guide");
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("carries public category theme tokens through the Trip cover, day rail, map and nested Place portal",async()=>{
    const mapped={...plan,sections:[{...plan.sections[0],items:[{localId:"harbor",kind:"place",timeLabel:null,place:{...place,placeId:null,
      geometry:{location:{lat:12.9,lng:77.6}}}}]}]};
    state.request.mockImplementation((path:string)=>Promise.resolve(path==="public/trips/target"?trip:mapped));
    render(tree());
    const cover=await screen.findByRole("banner",{name:"Trip cover"});
    expect(cover.className).toContain("bg-[var(--category-card,#111827)]");
    const days=await screen.findByRole("navigation",{name:"Trip itinerary days"});
    const day=within(days).getByRole("button",{name:"Day one"});
    expect(day.closest(".overflow-x-auto")?.className).toContain("border-[var(--category-border,#374151)]");
    expect(day.className).toContain("aria-pressed:bg-[var(--category-accent,#374151)]");
    fireEvent.click(await screen.findByRole("button",{name:"Open trip map"}));
    const map=await screen.findByRole("dialog",{name:"Trip map"});
    expect(map.className).toContain("bg-[var(--category-page,#111827)]");
    expect(map.parentElement?.style.getPropertyValue("--category-page")).toBe("#102030");
    fireEvent.click(screen.getByRole("button",{name:"View details"}));
    const placeDetails=await screen.findByRole("dialog",{name:"Harbor"});
    expect(placeDetails.className).toContain("bg-[var(--category-panel,#111827)]");
    expect(placeDetails.className).toContain("text-[var(--category-text,#F9FAFB)]");
  });

  it("keeps the Trip host byline and ignores a source credit on an older public payload",async()=>{
    const credited={...plan,sourceCredit:{title:"Coastal Guide",author:"Guide Maker",slug:"coastal-guide",handle:"guide-maker"}};
    state.request.mockImplementation((path:string)=>Promise.resolve(path==="public/trips/target"?trip:credited));
    render(tree());
    await screen.findByRole("button",{name:"View details for Harbor"});
    expect(screen.getByRole("link",{name:"Hosted by @guide"})).toHaveAttribute("href","/guide");
    expect(screen.queryByRole("link",{name:/Based on/})).toBeNull();
  });

  it("shows the first authorized stop photo on the whole card and falls back through later photos",async()=>{
    const hydrated={...plan,sections:[{...plan.sections[0],items:[{...plan.sections[0].items[0],place:{
      ...place,placeId:null,photos:[{mediaId:"first"},{mediaId:"second"}],
    }}]}]};
    state.request.mockImplementation((path:string)=>Promise.resolve(path==="public/trips/target"?trip:hydrated));
    render(tree());
    const card=await screen.findByRole("button",{name:"View details for Harbor"});
    const photo=within(card).getByRole("img",{name:"Harbor"});
    expect(photo).toHaveAttribute("src","/api/explorers/v1/media/first/content");
    fireEvent.error(photo);
    const fallback=within(card).getByRole("img",{name:"Harbor"});
    expect(fallback).toHaveAttribute("src","/api/explorers/v1/media/second/content");
    fireEvent.error(fallback);
    expect(within(card).queryByRole("img")).toBeNull();
    fireEvent.click(card);
    expect(within(await screen.findByRole("dialog",{name:"Harbor"})).getByRole("img",{name:"Harbor"})).toBeVisible();
  });

  it("shows an ended-early state while keeping the public itinerary available",async()=>{
    state.request.mockImplementation((path:string)=>Promise.resolve(path==="public/trips/target"
      ?{...trip,endedEarly:true}:plan));
    render(tree());
    expect(await screen.findByText(/This trip ended early/)).toBeTruthy();
    expect(screen.getByRole("heading",{name:"Itinerary"})).toBeTruthy();
  });

  it("opens a selected-day mapped-stop list and returns through the same place viewer",async()=>{
    const twoDays={...plan,sections:[{...plan.sections[0],items:[{...plan.sections[0].items[0],place:{...place,placeId:null,
      geometry:{location:{lat:12.9,lng:77.6}}}}]},{id:"day-two",title:"Day two",displayOrder:1,description:null,
      items:[],stays:[],activities:[],transport:[],packingList:[],preTasks:[]}]};
    state.request.mockImplementation((path:string)=>Promise.resolve(path==="public/trips/target"?trip:twoDays));
    render(tree("/guide/trips/target?day=day&section=journey"));
    fireEvent.click(await screen.findByRole("button",{name:"Open trip map"}));
    expect(await screen.findByRole("dialog",{name:"Trip map"})).toBeTruthy();
    fireEvent.click(screen.getByRole("button",{name:"View details"}));
    expect(screen.getByRole("dialog",{name:"Trip map"})).toBeTruthy();
    expect(await screen.findByRole("dialog",{name:"Harbor"})).toBeTruthy();
    expect(screen.getByRole("button",{name:"Day one"})).toHaveAttribute("aria-pressed","true");
    fireEvent.click(screen.getByRole("button",{name:"Close place"}));
    await waitFor(()=>expect(screen.queryByRole("dialog",{name:"Harbor"})).toBeNull());
    expect(screen.getByRole("dialog",{name:"Trip map"})).toBeTruthy();
    await waitFor(()=>expect(screen.getByRole("button",{name:"View details"})).toHaveFocus());
  });

  it("renders coordinate-backed stops on the shared map and opens the same place viewer from a pin",async()=>{
    const mapped={...plan,sections:[{...plan.sections[0],items:[{...plan.sections[0].items[0],place:{...place,
      geometry:{location:{lat:12.9,lng:77.6}}}}]}]};
    state.request.mockImplementation((path:string)=>Promise.resolve(path==="public/trips/target"?trip:mapped));
    render(tree());
    fireEvent.click(await screen.findByRole("button",{name:"Open trip map"}));
    expect(await screen.findByRole("region",{name:"Trip map"})).toBeTruthy();
    fireEvent.click(screen.getByRole("button",{name:"Map stop: Harbor"}));
    expect(await screen.findByRole("dialog",{name:"Harbor"})).toBeTruthy();
    expect(screen.getByRole("dialog",{name:"Trip map"})).toBeTruthy();
    fireEvent.click(screen.getByRole("button",{name:"Close place"}));
    expect(screen.getByRole("button",{name:"View details for Harbor"})).toBeVisible();
    expect(screen.getByRole("dialog",{name:"Trip map"})).toBeTruthy();
  });
});
