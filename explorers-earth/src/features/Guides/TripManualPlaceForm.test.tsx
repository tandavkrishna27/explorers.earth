import {fireEvent,render,screen,waitFor} from "@testing-library/react";
import {describe,expect,it,vi} from "vitest";
import TripManualPlaceForm from "./TripManualPlaceForm";
import {explorersApiClient} from "../../lib/explorersApiClient";

const place={localId:"visit-1",placeId:"provider-1",name:"Old name",formattedAddress:"Old address",geometry:{location:{lat:15,lng:74}},types:["park"],tips:null,
 photos:[{mediaId:"00000000-0000-4000-8000-000000000001",fileName:"photo.jpg",width:400,height:300,aspectRatio:"4:3"}],priceLevel:null,priceRange:null,
 customBudget:null,budgetAmount:null,budgetCurrency:null,source:"google" as const,verified:true};

describe("TripManualPlaceForm",()=>{
 it("does not write on cancel and revision payload keeps identity, provider and photos on save",async()=>{
  const onSave=vi.fn(async()=>true),onCancel=vi.fn();
  const view=render(<TripManualPlaceForm initial={place} initialTime="morning" onSave={onSave} onCancel={onCancel}/>);
  fireEvent.change(screen.getByLabelText("Place name"),{target:{value:"Updated name"}});
  const time=screen.getByLabelText("Time (optional)");
  expect(time).toHaveValue("morning");
  fireEvent.change(time,{target:{value:"25:00"}});
  expect(screen.getByRole("button",{name:"Save place"})).toBeDisabled();
  fireEvent.click(screen.getByRole("button",{name:"Cancel"}));
  expect(onSave).not.toHaveBeenCalled();
  view.rerender(<TripManualPlaceForm initial={place} initialTime="morning" onSave={onSave} onCancel={onCancel}/>);
  fireEvent.change(screen.getByLabelText("Place name"),{target:{value:"Updated name"}});
  fireEvent.change(screen.getByLabelText("Time (optional)"),{target:{value:"Evening"}});
  fireEvent.click(screen.getByRole("button",{name:"Save place"}));
  await waitFor(()=>expect(onSave).toHaveBeenCalledWith(expect.objectContaining({localId:"visit-1",placeId:"provider-1",name:"Updated name",source:"google",verified:true,photos:place.photos}),"evening"));
 });
 it("adds a manual coordinate place only after explicit save",async()=>{
  const onSave=vi.fn(async()=>true),onCancel=vi.fn();
  render(<TripManualPlaceForm onSave={onSave} onCancel={onCancel}/>);
  fireEvent.change(screen.getByLabelText("Place name"),{target:{value:"Hidden cove"}});
  fireEvent.change(screen.getByLabelText("Coordinates (optional)"),{target:{value:"15.2, 74.1"}});
  expect(onSave).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button",{name:"Add place"}));
  await waitFor(()=>expect(onSave).toHaveBeenCalledWith(expect.objectContaining({name:"Hidden cove",source:"manual",verified:false,geometry:{location:{lat:15.2,lng:74.1}}})));
 });
 it("uploads on save and uses the same uploaded photo if the attachment needs a retry",async()=>{
  const upload=vi.spyOn(explorersApiClient,"createMedia").mockResolvedValue({id:"photo-2"} as Awaited<ReturnType<typeof explorersApiClient.createMedia>>);
  try{
   const onSave=vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
   render(<TripManualPlaceForm initial={place} canEditPhotos onSave={onSave} onCancel={vi.fn()}/>);
   const file=new File(["fixture"],"coast.jpg",{type:"image/jpeg"});
   fireEvent.change(screen.getByLabelText("Add a stop photo"),{target:{files:[file]}});
   expect(upload).not.toHaveBeenCalled();
   fireEvent.click(screen.getByRole("button",{name:"Save place"}));
   await screen.findByRole("alert");
   expect(upload).toHaveBeenCalledWith(file,"guide",expect.any(AbortSignal));
   expect(onSave).toHaveBeenCalledWith(expect.objectContaining({photos:[...place.photos,expect.objectContaining({mediaId:"photo-2"})]}),null);
   fireEvent.click(screen.getByRole("button",{name:"Show coast.jpg first"}));
   fireEvent.click(screen.getByRole("button",{name:"Save place"}));
   await waitFor(()=>expect(onSave).toHaveBeenCalledTimes(2));
   expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining({photos:[expect.objectContaining({mediaId:"photo-2"}),...place.photos]}),null);
   expect(upload).toHaveBeenCalledTimes(1);
  }finally{upload.mockRestore();}
 });
});
