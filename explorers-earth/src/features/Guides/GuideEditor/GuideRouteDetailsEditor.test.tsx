import {fireEvent,render,screen,waitFor,within} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {expect,it,vi} from "vitest";
vi.mock("./GooglePlaceResults",()=>({useGooglePlaceResults:()=>[]}));
import GuideRouteDetailsEditor from "./GuideRouteDetailsEditor";
import type {GuideCollectionDetails} from "../../../../../tunes/shared/explorersGuideContract";

const details:GuideCollectionDetails={guideType:"itinerary",multiCity:false,numberOfDays:4,estimatedBudget:null,budgetCurrency:null,
 budgetEstimatePublic:false,publicSections:{transport:true,stay:true,tips:true},budgetType:null,budgetTier:null,startDate:"2026-05-20",bestTimeToVisit:[],categories:[],tags:[],tipsNotes:null,
 place:{name:"Goa",address:"Goa, India",placeId:"goa",rating:null,ratingsCount:null,lat:15.3,lng:74.1},locationEntityId:null};

const identity={title:"Days in Goa",description:"A coastal plan"};

it("saves and reloads ordered Guide destinations through complete details",async()=>{
 const saveDetails=vi.fn<(details:GuideCollectionDetails,identity:{title:string;description:string|null})=>Promise<boolean>>().mockResolvedValue(true);
 const view=render(<GuideRouteDetailsEditor details={details} identity={identity} saveDetails={saveDetails}/>);
 fireEvent.click(screen.getByRole("button",{name:"Edit Guide details"}));
 fireEvent.change(screen.getByRole("combobox",{name:"Destination type"}),{target:{value:"route"}});
 fireEvent.click(screen.getByRole("button",{name:"Add route destination"}));
 fireEvent.change(screen.getAllByLabelText("Destination")[1],{target:{value:"Kochi"}});
 fireEvent.click(screen.getByRole("button",{name:"Save Guide details"}));
 await waitFor(()=>expect(saveDetails).toHaveBeenCalledWith(expect.objectContaining({multiCity:true,
  place:expect.objectContaining({isMultiCity:true,starting:expect.objectContaining({Place_Name:"Goa"}),ending:expect.objectContaining({Place_Name:"Kochi"}),intermediateCities:[]}),startDate:details.startDate}),identity));
 view.rerender(<GuideRouteDetailsEditor details={saveDetails.mock.calls[0][0]} identity={identity} saveDetails={saveDetails}/>);
 fireEvent.click(screen.getByRole("button",{name:"Edit Guide details"}));
 expect(screen.getAllByLabelText("Destination").map(input=>(input as HTMLInputElement).value)).toEqual(["Goa","Kochi"]);
});

it("searches Guide metadata into removable chips and saves only explicit selections",async()=>{
 const user=userEvent.setup();
 const saveDetails=vi.fn<(details:GuideCollectionDetails,identity:{title:string;description:string|null})=>Promise<boolean>>().mockResolvedValue(true);
 const savedDetails={...details,categories:["Hiking"],tags:["Family"],bestTimeToVisit:["अक्टूबर"]};
 const view=render(<GuideRouteDetailsEditor details={savedDetails} identity={identity} saveDetails={saveDetails}/>);
 await user.click(screen.getByRole("button",{name:"Edit Guide details"}));
 const categories=screen.getByRole("searchbox",{name:"Categories"});
 await user.type(categories,"food");
 expect(screen.queryByRole("button",{name:"Nature",exact:true})).not.toBeInTheDocument();
 await user.keyboard("{ArrowDown}");
 expect(screen.getByRole("button",{name:"Food & drink"})).toHaveFocus();
 await user.keyboard("{Enter}");
 expect(categories).toHaveFocus();
 expect(screen.getByRole("button",{name:"Remove Food & drink"})).toBeVisible();
 expect(screen.getByRole("button",{name:"Remove Hiking"})).toBeVisible();
 const months=screen.getByRole("searchbox",{name:"Best months to visit"});
 await user.type(months,"nov{Enter}");
 await user.type(months,"oct{Enter}");
 const tags=screen.getByRole("searchbox",{name:"Tags"});
 await user.type(tags,"Coast{Enter}");
 await user.type(tags,"family");
 expect(screen.queryByRole("button",{name:/Add.*family/i})).not.toBeInTheDocument();
 await user.keyboard("{Escape}");
 expect(screen.getByRole("dialog",{name:"Edit Guide details"})).toBeVisible();
 await user.click(screen.getByRole("button",{name:"Remove Family"}));
 expect(tags).toHaveFocus();
 await user.type(tags,"Unsaved search");
 expect(saveDetails).not.toHaveBeenCalled();
 await user.click(screen.getByRole("button",{name:"Save Guide details"}));
 await waitFor(()=>expect(saveDetails).toHaveBeenCalledWith(expect.objectContaining({
  place:savedDetails.place,categories:["Hiking","Food & drink"],tags:["Coast"],bestTimeToVisit:["October","November","अक्टूबर"],
  startDate:details.startDate,publicSections:details.publicSections,budgetEstimatePublic:false,
 }),identity));
 await waitFor(()=>expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
 view.rerender(<GuideRouteDetailsEditor details={saveDetails.mock.calls[0][0]} identity={identity} saveDetails={saveDetails}/>);
 await user.click(screen.getByRole("button",{name:"Edit Guide details"}));
 expect(within(screen.getByRole("group",{name:"Tags"})).getByRole("button",{name:"Remove Coast"})).toBeVisible();
 expect(screen.getByRole("button",{name:"Remove November"})).toBeVisible();
});

it("discards destination and metadata drafts on cancel without writing",async()=>{
 const user=userEvent.setup();
 const saveDetails=vi.fn().mockResolvedValue(true);
 render(<GuideRouteDetailsEditor details={{...details,tags:["Family"]}} identity={identity} saveDetails={saveDetails}/>);
 await user.click(screen.getByRole("button",{name:"Edit Guide details"}));
 fireEvent.change(screen.getByLabelText("Destination"),{target:{value:"15.3, 74.1"}});
 await user.click(screen.getByRole("button",{name:"Remove Family"}));
 await user.type(screen.getByRole("searchbox",{name:"Tags"}),"Coast{Enter}");
 await user.click(screen.getByRole("button",{name:"Cancel"}));
 expect(saveDetails).not.toHaveBeenCalled();
 await user.click(screen.getByRole("button",{name:"Edit Guide details"}));
 expect(screen.getByLabelText("Destination")).toHaveValue("Goa");
 expect(screen.getByRole("button",{name:"Remove Family"})).toBeVisible();
 expect(screen.queryByRole("button",{name:"Remove Coast"})).not.toBeInTheDocument();
});

it("uses current location in Edit Guide details but writes only on explicit Save",async()=>{
 const saveDetails=vi.fn<(details:GuideCollectionDetails,identity:{title:string;description:string|null})=>Promise<boolean>>().mockResolvedValue(true);
 Object.defineProperty(navigator,"geolocation",{configurable:true,value:{getCurrentPosition:(success:PositionCallback)=>success({coords:{latitude:34.0522,longitude:-118.2437}} as GeolocationPosition)}});
 render(<GuideRouteDetailsEditor details={details} identity={identity} saveDetails={saveDetails}/>);
 await userEvent.click(screen.getByRole("button",{name:"Edit Guide details"}));
 await userEvent.click(screen.getByRole("button",{name:"Use my current location"}));
 expect(screen.getByLabelText("Destination")).toHaveValue("34.052200, -118.243700");
 expect(saveDetails).not.toHaveBeenCalled();
 await userEvent.click(screen.getByRole("button",{name:"Save Guide details"}));
 await waitFor(()=>expect(saveDetails).toHaveBeenCalledWith(expect.objectContaining({place:expect.objectContaining({
  name:"34.052200, -118.243700",lat:34.0522,lng:-118.2437,placeId:null,
 })}),identity));
});

it("keeps the title, description and metadata input after a split failure and retries with the same content",async()=>{
 const saveDetails=vi.fn<(details:GuideCollectionDetails,identity:{title:string;description:string|null})=>Promise<boolean>>()
  .mockRejectedValueOnce(new Error("The route was saved. The name or description could not be saved."))
  .mockResolvedValueOnce(true);
 render(<GuideRouteDetailsEditor details={details} identity={identity} saveDetails={saveDetails}/>);
 await userEvent.click(screen.getByRole("button",{name:"Edit Guide details"}));
 const title=screen.getByLabelText("Guide name");
 expect(title).toHaveFocus();
 fireEvent.change(title,{target:{value:"  Three coastal days  "}});
 fireEvent.change(screen.getByLabelText("Description"),{target:{value:"New description"}});
 await userEvent.type(screen.getByRole("searchbox",{name:"Categories"}),"nature{Enter}");
 await userEvent.click(screen.getByRole("button",{name:"Save Guide details"}));
 expect(await screen.findByRole("alert")).toHaveTextContent("The route was saved");
 expect(title).toHaveValue("  Three coastal days  ");
 expect(screen.getByLabelText("Description")).toHaveValue("New description");
 await userEvent.click(screen.getByRole("button",{name:"Save Guide details"}));
 await waitFor(()=>expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
 expect(saveDetails).toHaveBeenNthCalledWith(2,expect.objectContaining({categories:["Nature"],startDate:details.startDate}),
  {title:"Three coastal days",description:"New description"});
 expect(screen.getByRole("button",{name:"Edit Guide details"})).toHaveFocus();
});

it("preserves the ID and date of an existing intermediate stop when editing its place",async()=>{
 const toPlace=(name:string)=>({Place_Id:name,Place_Name:name,Place_Address:"",Geometry:null});
 const dated={...details,multiCity:true,place:{isMultiCity:true as const,starting:toPlace("Goa"),ending:toPlace("Kochi"),
  intermediateCities:[{...toPlace("Udupi"),id:"legacy-stop",hasDate:true,date:"2026-05-21"}]}};
 const saveDetails=vi.fn().mockResolvedValue(true);
 render(<GuideRouteDetailsEditor details={dated} identity={identity} saveDetails={saveDetails}/>);
 fireEvent.click(screen.getByRole("button",{name:"Edit Guide details"}));
 fireEvent.change(screen.getAllByLabelText("Destination")[1],{target:{value:"Malpe"}});
 fireEvent.click(screen.getByRole("button",{name:"Save Guide details"}));
 await waitFor(()=>expect(saveDetails).toHaveBeenCalledWith(expect.objectContaining({
  startDate:details.startDate,
  place:expect.objectContaining({intermediateCities:[expect.objectContaining({
   id:"legacy-stop",hasDate:true,date:"2026-05-21",Place_Name:"Malpe",
  })]}),
 }),identity));
});

it("keeps a drafted name after the guide revision changes and disables stale submission",()=>{
 const saveDetails=vi.fn().mockResolvedValue(true);
 const view=render(<GuideRouteDetailsEditor details={details} identity={identity} version="4/2" saveDetails={saveDetails}/>);
 fireEvent.click(screen.getByRole("button",{name:"Edit Guide details"}));
 fireEvent.change(screen.getByLabelText("Guide name"),{target:{value:"My draft title"}});
 view.rerender(<GuideRouteDetailsEditor details={details} identity={{...identity,description:"A more recent note"}}
  version="5/2" saveDetails={saveDetails}/>);
 expect(screen.getByLabelText("Guide name")).toHaveValue("My draft title");
 expect(screen.getByRole("alert")).toHaveTextContent("The Guide changed");
 expect(screen.getByRole("button",{name:"Save Guide details"})).toBeDisabled();
 expect(saveDetails).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole("button",{name:"Cancel"}));
 fireEvent.click(screen.getByRole("button",{name:"Edit Guide details"}));
 expect(screen.getByLabelText("Description")).toHaveValue("A more recent note");
});

it("validates, persists and explicitly clears a related HTTPS post",async()=>{
 const saveDetails=vi.fn<(details:GuideCollectionDetails,identity:{title:string;description:string|null})=>Promise<boolean>>().mockResolvedValue(true);
 const view=render(<GuideRouteDetailsEditor details={details} identity={identity} saveDetails={saveDetails}/>);
 fireEvent.click(screen.getByRole("button",{name:"Edit Guide details"}));
 const link=screen.getByLabelText("Related reel or post (optional)");
 const save=screen.getByRole("button",{name:"Save Guide details"});
 fireEvent.change(link,{target:{value:"http://example.org/post"}});
 fireEvent.click(save);
 expect(await screen.findByRole("alert")).toHaveTextContent("Enter a full HTTPS link");
 expect(saveDetails).not.toHaveBeenCalled();
 fireEvent.change(link,{target:{value:"https://author:secret@example.org/post"}});
 fireEvent.click(save);
 expect(await screen.findByRole("alert")).toHaveTextContent("without credentials");
 expect(saveDetails).not.toHaveBeenCalled();
 fireEvent.change(link,{target:{value:"https://example.org/reel?post=5"}});
 fireEvent.click(save);
 await waitFor(()=>expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
 expect(saveDetails).toHaveBeenCalledWith(expect.objectContaining({relatedPostUrl:"https://example.org/reel?post=5"}),identity);
 view.rerender(<GuideRouteDetailsEditor details={saveDetails.mock.calls[0][0]} identity={identity} saveDetails={saveDetails}/>);
 fireEvent.click(screen.getByRole("button",{name:"Edit Guide details"}));
 const savedLink=screen.getByLabelText("Related reel or post (optional)");
 expect(savedLink).toHaveValue("https://example.org/reel?post=5");
 fireEvent.change(savedLink,{target:{value:""}});
 fireEvent.click(screen.getByRole("button",{name:"Cancel"}));
 expect(saveDetails).toHaveBeenCalledTimes(1);
 fireEvent.click(screen.getByRole("button",{name:"Edit Guide details"}));
 fireEvent.change(screen.getByLabelText("Related reel or post (optional)"),{target:{value:""}});
 fireEvent.click(screen.getByRole("button",{name:"Save Guide details"}));
 await waitFor(()=>expect(saveDetails).toHaveBeenNthCalledWith(2,expect.objectContaining({relatedPostUrl:null}),identity));
});
