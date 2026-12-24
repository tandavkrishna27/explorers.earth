import {fireEvent,render,screen,waitFor} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {expect,it,vi} from "vitest";
vi.mock("./GooglePlaceResults",()=>({useGooglePlaceResults:()=>[]}));
import GuideRouteDetailsEditor from "./GuideRouteDetailsEditor";
import type {GuideCollectionDetails} from "../../../../../tunes/shared/explorersGuideContract";

const details:GuideCollectionDetails={guideType:"itinerary",multiCity:false,numberOfDays:4,estimatedBudget:null,budgetCurrency:null,
 budgetEstimatePublic:false,publicSections:{transport:true,stay:true,tips:true},budgetType:null,budgetTier:null,startDate:null,bestTimeToVisit:[],categories:[],tags:[],tipsNotes:null,
 place:{name:"Goa",address:"Goa, India",placeId:"goa",rating:null,ratingsCount:null,lat:15.3,lng:74.1},locationEntityId:null};

it("saves and reloads ordered Guide destinations through complete details",async()=>{
 const saveDetails=vi.fn(async()=>true);
 const view=render(<GuideRouteDetailsEditor details={details} saveDetails={saveDetails}/>);
 fireEvent.click(screen.getByRole("button",{name:"Edit Guide details"}));
 fireEvent.click(screen.getByRole("checkbox",{name:"Ordered multi-destination route"}));
 fireEvent.click(screen.getByRole("button",{name:"Add route destination"}));
 fireEvent.change(screen.getAllByLabelText("Destination")[1],{target:{value:"Kochi"}});
 fireEvent.click(screen.getByRole("button",{name:"Save Guide details"}));
 await waitFor(()=>expect(saveDetails).toHaveBeenCalledWith(expect.objectContaining({multiCity:true,
  place:expect.objectContaining({isMultiCity:true,starting:expect.objectContaining({Place_Name:"Goa"}),ending:expect.objectContaining({Place_Name:"Kochi"}),intermediateCities:[]})})));
 view.rerender(<GuideRouteDetailsEditor details={saveDetails.mock.calls[0][0]} saveDetails={saveDetails}/>);
 fireEvent.click(screen.getByRole("button",{name:"Edit Guide details"}));
 expect(screen.getAllByLabelText("Destination").map(input=>(input as HTMLInputElement).value)).toEqual(["Goa","Kochi"]);
});

it("edits single destination and searchable metadata, while cancel performs no write",async()=>{
 const saveDetails=vi.fn(async()=>true);
 render(<GuideRouteDetailsEditor details={details} saveDetails={saveDetails}/>);
 fireEvent.click(screen.getByRole("button",{name:"Edit Guide details"}));
 fireEvent.change(screen.getByLabelText("Destination"),{target:{value:"15.3, 74.1"}});
 fireEvent.change(screen.getByLabelText("Categories"),{target:{value:"Hiking, Food"}});
 fireEvent.change(screen.getByLabelText("Tags"),{target:{value:"Coast, Family"}});
 fireEvent.change(screen.getByLabelText("Best time to visit"),{target:{value:"October, November"}});
 fireEvent.click(screen.getByRole("button",{name:"Cancel"}));
 expect(saveDetails).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole("button",{name:"Edit Guide details"}));
 expect((screen.getByLabelText("Destination") as HTMLInputElement).value).toBe("Goa");
 fireEvent.change(screen.getByLabelText("Categories"),{target:{value:"Hiking, Food"}});
 fireEvent.change(screen.getByLabelText("Tags"),{target:{value:"Coast, Family"}});
 fireEvent.change(screen.getByLabelText("Best time to visit"),{target:{value:"October, November"}});
 fireEvent.click(screen.getByRole("button",{name:"Save Guide details"}));
 await waitFor(()=>expect(saveDetails).toHaveBeenCalledWith(expect.objectContaining({
  place:expect.objectContaining({name:"Goa"}),categories:["Hiking","Food"],tags:["Coast","Family"],bestTimeToVisit:["October","November"],
 })));
});

it("uses current location in Edit Guide details but writes only on explicit Save",async()=>{
 const saveDetails=vi.fn(async()=>true);
 Object.defineProperty(navigator,"geolocation",{configurable:true,value:{getCurrentPosition:(success:PositionCallback)=>success({coords:{latitude:34.0522,longitude:-118.2437}} as GeolocationPosition)}});
 render(<GuideRouteDetailsEditor details={details} saveDetails={saveDetails}/>);
 await userEvent.click(screen.getByRole("button",{name:"Edit Guide details"}));
 await userEvent.click(screen.getByRole("button",{name:"Use my current location"}));
 expect(screen.getByLabelText("Destination")).toHaveValue("34.052200, -118.243700");
 expect(saveDetails).not.toHaveBeenCalled();
 await userEvent.click(screen.getByRole("button",{name:"Save Guide details"}));
 await waitFor(()=>expect(saveDetails).toHaveBeenCalledWith(expect.objectContaining({place:expect.objectContaining({
  name:"34.052200, -118.243700",lat:34.0522,lng:-118.2437,placeId:null,
 })})));
});
