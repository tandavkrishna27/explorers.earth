import {fireEvent,render,screen,waitFor,within} from "@testing-library/react";
import {useState} from "react";
import {emptyTripOverview} from "../../../../tunes/shared/phase1/trips";
import {afterEach,expect,it,vi} from "vitest";
import {TripDetailsEditor} from "./TripDetailsEditor";

const {request,useGooglePlaceResults}=vi.hoisted(()=>({request:vi.fn(),useGooglePlaceResults:vi.fn()}));
vi.mock("../Phase1/shareEntry",()=>({request}));
vi.mock("./GuideEditor/GooglePlaceResults",()=>({useGooglePlaceResults:(query:string)=>useGooglePlaceResults(query)??[]}));
afterEach(()=>vi.resetAllMocks());

const props={tripId:"75536e77-1a72-4cb7-a96c-9b7937642aa1",tripRevision:4,collectionRevision:8,destinations:["Ubud","Amed"]};
const receipt={tripId:props.tripId,itineraryId:"0b03c16f-6ef3-4d91-a0c3-853c317efcdd",targetId:"ae19eed2-efa5-40c9-8e80-9bbc14263926",tripRevision:5,collectionRevision:9};
const dialog=()=>within(screen.getByRole("dialog",{name:"Edit Trip details"}));
const initial={title:"Coastal weekend",overview:emptyTripOverview,destinations:props.destinations,schedule:null,
  tripRevision:props.tripRevision,collectionRevision:props.collectionRevision};

function Workspace({destinations=props.destinations,canEditDestinations=true,tripRevision=props.tripRevision,onSaved=vi.fn()}:
  {destinations?:string[];canEditDestinations?:boolean;tripRevision?:number;onSaved?:ReturnType<typeof vi.fn>}){
  const [open,setOpen]=useState(false);
  const [current,setCurrent]=useState(initial);
  const actual=tripRevision>current.tripRevision?{...current,tripRevision,destinations}:current;
  return <>
    <button type="button" onClick={()=>setOpen(true)}>Edit Trip details</button>
    <p>{actual.destinations.join(" → ")}</p>
    <p>{actual.title}</p>
    {open&&<TripDetailsEditor tripId={props.tripId} current={actual} canEditDestinations={canEditDestinations}
      reload={async()=>actual} onClose={()=>setOpen(false)} onDestinationsSaved={(receipt,nextDestinations)=>{
        onSaved(receipt,nextDestinations);
        setCurrent({...current,...receipt,destinations:nextDestinations});
      }} onOverviewSaved={(receipt,title,overview)=>setCurrent({...current,...receipt,title,overview})}/>}
  </>;
}

it("reorders saved destinations and stores only names after an eligible provider pick",async()=>{
  const onSaved=vi.fn();
  request.mockResolvedValue(receipt);
  useGooglePlaceResults.mockImplementation(query=>query==="side"?[{placeId:"provider-id",name:"Sidemen",
    formattedAddress:"Private provider address",lat:-8.5,lng:115.4}]:[]);
  const view=render(<Workspace onSaved={onSaved}/>);
  expect(screen.getByText("Ubud → Amed")).toBeVisible();
  fireEvent.click(screen.getByRole("button",{name:"Edit Trip details"}));
  expect(dialog().getByRole("button",{name:"Save Trip details"})).toBeDisabled();
  fireEvent.click(dialog().getByRole("button",{name:"Add destination"}));
  fireEvent.change(dialog().getByLabelText("Destination 3"),{target:{value:"side"}});
  fireEvent.click(dialog().getByRole("button",{name:"Sidemen, Private provider address"}));
  fireEvent.click(dialog().getByRole("button",{name:"Move destination 3 up"}));
  expect(dialog().getByLabelText("Destination 2")).toHaveValue("Sidemen");
  fireEvent.click(dialog().getByRole("button",{name:"Save Trip details"}));
  const destinations=["Ubud","Sidemen","Amed"];
  await waitFor(()=>expect(onSaved).toHaveBeenCalledExactlyOnceWith(receipt,destinations));
  expect(request).toHaveBeenCalledExactlyOnceWith(`trips/${props.tripId}/destinations`,{
    expectedTripRevision:4,expectedCollectionRevision:8,destinations,
  },undefined,"PATCH",expect.any(String));
  view.rerender(<Workspace destinations={destinations} onSaved={onSaved}/>);
  expect(screen.getByText("Ubud → Sidemen → Amed")).toBeVisible();
});

it("restores focus and retains the authoritative route on Cancel, then explicitly clears it on Save",async()=>{
  const onSaved=vi.fn();
  request.mockResolvedValue(receipt);
  render(<Workspace onSaved={onSaved}/>);
  const opener=screen.getByRole("button",{name:"Edit Trip details"});
  opener.focus();
  fireEvent.click(opener);
  fireEvent.click(dialog().getByRole("button",{name:"Remove destination 1"}));
  fireEvent.click(dialog().getByRole("button",{name:"Cancel"}));
  expect(opener).toHaveFocus();
  expect(screen.getByText("Ubud → Amed")).toBeVisible();
  expect(request).not.toHaveBeenCalled();
  fireEvent.click(opener);
  fireEvent.click(dialog().getByRole("button",{name:"Remove destination 1"}));
  fireEvent.click(dialog().getByRole("button",{name:"Remove destination 1"}));
  fireEvent.click(dialog().getByRole("button",{name:"Save Trip details"}));
  await waitFor(()=>expect(onSaved).toHaveBeenCalledExactlyOnceWith(receipt,[]));
  expect(request).toHaveBeenCalledExactlyOnceWith(`trips/${props.tripId}/destinations`,{
    expectedTripRevision:4,expectedCollectionRevision:8,destinations:[],
  },undefined,"PATCH",expect.any(String));
});

it("retains a failed draft for the same-command retry and keeps a newer revision from accepting old edits",async()=>{
  const onSaved=vi.fn();
  request.mockRejectedValueOnce(new Error("Offline"));
  const view=render(<Workspace onSaved={onSaved}/>);
  fireEvent.click(screen.getByRole("button",{name:"Edit Trip details"}));
  fireEvent.change(dialog().getByLabelText("Destination 1"),{target:{value:"Sanur"}});
  fireEvent.click(dialog().getByRole("button",{name:"Save Trip details"}));
  expect(await dialog().findByRole("alert")).toHaveTextContent("Try again");
  expect(dialog().getByLabelText("Destination 1")).toHaveValue("Sanur");
  expect(screen.getByText("Ubud → Amed")).toBeVisible();
  request.mockRejectedValueOnce(Object.assign(new Error("Conflict"),{status:409}));
  fireEvent.click(dialog().getByRole("button",{name:"Save Trip details"}));
  await waitFor(()=>expect(dialog().getByRole("alert")).toHaveTextContent("Load the latest saved details"));
  expect(request.mock.calls[1]).toEqual(request.mock.calls[0]);
  view.rerender(<Workspace tripRevision={5} destinations={["Sidemen","Amed"]} onSaved={onSaved}/>);
  expect(dialog().getByLabelText("Destination 1")).toHaveValue("Sanur");
  expect(dialog().getByRole("button",{name:"Save Trip details"})).toBeDisabled();
  expect(screen.getByText("Sidemen → Amed")).toBeVisible();
  expect(onSaved).not.toHaveBeenCalled();
  expect(request).toHaveBeenCalledTimes(2);
});

it("rejects a raw coordinate pair and keeps closed-trip destination editing unavailable",async()=>{
  const view=render(<Workspace/>);
  fireEvent.click(screen.getByRole("button",{name:"Edit Trip details"}));
  fireEvent.change(dialog().getByLabelText("Destination 1"),{target:{value:"40.71, -74.00"}});
  fireEvent.click(dialog().getByRole("button",{name:"Save Trip details"}));
  expect(await dialog().findByRole("alert")).toHaveTextContent("in place of coordinates");
  expect(request).not.toHaveBeenCalled();
  fireEvent.click(dialog().getByRole("button",{name:"Cancel"}));
  view.rerender(<Workspace canEditDestinations={false}/>);
  fireEvent.click(screen.getByRole("button",{name:"Edit Trip details"}));
  expect(dialog().queryByRole("button",{name:"Add destination"})).not.toBeInTheDocument();
  expect(dialog().getByText("Destinations · Ubud → Amed")).toBeVisible();
});


it("reports a partial summary save, keeps route edits and retries only the unsaved step",async()=>{
  request.mockResolvedValueOnce({...receipt,collectionRevision:8})
    .mockRejectedValueOnce(new Error("Offline")).mockResolvedValueOnce({...receipt,tripRevision:6});
  render(<Workspace/>);
  fireEvent.click(screen.getByRole("button",{name:"Edit Trip details"}));
  fireEvent.change(dialog().getByLabelText("Trip title"),{target:{value:"New coast trip"}});
  fireEvent.change(dialog().getByLabelText("Destination 1"),{target:{value:"Sanur"}});
  fireEvent.click(dialog().getByRole("button",{name:"Save Trip details"}));
  expect(await dialog().findByRole("status")).toHaveTextContent("Trip summary saved. Destinations still need to be saved.");
  expect(dialog().getByLabelText("Destination 1")).toHaveValue("Sanur");
  expect(screen.getByText("New coast trip")).toBeVisible();
  expect(screen.getByText("Ubud → Amed")).toBeVisible();
  expect(request.mock.calls[1]).toEqual([`trips/${props.tripId}/destinations`,{
    expectedTripRevision:5,expectedCollectionRevision:8,destinations:["Sanur","Amed"],
  },undefined,"PATCH",expect.any(String)]);
  fireEvent.click(dialog().getByRole("button",{name:"Save Trip details"}));
  await waitFor(()=>expect(screen.queryByRole("dialog")).toBeNull());
  expect(request).toHaveBeenCalledTimes(3);
  expect(request.mock.calls[2]).toEqual(request.mock.calls[1]);
  expect(screen.getByText("Sanur → Amed")).toBeVisible();
});
