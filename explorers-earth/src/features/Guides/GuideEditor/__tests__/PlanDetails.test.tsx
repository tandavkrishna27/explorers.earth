import {fireEvent,render,screen,waitFor} from "@testing-library/react";
import {expect,it,vi} from "vitest";
import {guideEmptySectionBlocks,type GuideSectionDto,type GuideDayPlace,type GuideCollectionDetails} from "../../../../../../tunes/shared/explorersGuideContract";
import PlanDetails from "../PlanDetails";

const details:GuideCollectionDetails={guideType:null,multiCity:false,numberOfDays:null,estimatedBudget:"35.00",
 budgetCurrency:"EUR",budgetType:"per-person",budgetTier:"budget",startDate:null,bestTimeToVisit:[],categories:[],
 tags:["Coast"],tipsNotes:null,place:{name:null,address:null,placeId:null,rating:null,ratingsCount:null,lat:null,lng:null},
 locationEntityId:null};
const place=(localId:string,tips:string):GuideDayPlace=>({localId,placeId:"same-google-place",name:"Bali Beach",
 formattedAddress:null,geometry:null,types:[],tips,photos:[],priceLevel:null,priceRange:null,customBudget:null,
 budgetAmount:null,budgetCurrency:null,source:"google",verified:true});
const day:GuideSectionDto={id:"day-1",collectionId:"guide-1",title:"Day 1",description:"Travel day",displayOrder:0,
 archived:false,createdAt:"2026-10-01T00:00:00Z",updatedAt:"2026-10-01T00:00:00Z",
 blocks:{...guideEmptySectionBlocks,items:[
  {kind:"place",timeLabel:"06:15",localId:"one",place:place("one","Park early")},
  {kind:"note",timeLabel:"07:30",localId:"note",text:"Meet at reception"},
  {kind:"place",timeLabel:"afternoon",localId:"two",place:place("two","Bring cash")},
 ]}};

it("two_visits_preserve_two_tips and tips_exclude_schedule",async()=>{
 const saveDay=vi.fn(async()=>true);
 const saveDetails=vi.fn(async()=>true);
 render(<PlanDetails section="tips" day={day} details={details} saveDay={saveDay} saveDetails={saveDetails}/>);
 expect(screen.queryByText("Meet at reception")).toBeNull();
 fireEvent.change(screen.getAllByRole("textbox",{name:"Bali Beach visit tip"})[0],{target:{value:"Park after 8"}});
 fireEvent.click(screen.getAllByRole("button",{name:"Save visit tip"})[0]);
 await waitFor(()=>expect(saveDay).toHaveBeenCalledWith("day-1",{
  ...day.blocks,items:[{...day.blocks.items[0],place:place("one","Park after 8")},...day.blocks.items.slice(1)],
 }));
 expect(saveDetails).not.toHaveBeenCalled();
});

it("shows exact itemized subtotals separately from the Guide estimate",()=>{
 const entries=[["one","0.005"],["two","0.006"]].map(([localId,budgetAmount])=>({
  localId,placeId:"same-google-place",name:"Bali Beach",priceLevel:null,priceRange:null,
  customBudget:null,budgetAmount,budgetCurrency:"KWD",
 }));
 render(<PlanDetails section="budget" day={{...day,blocks:{...day.blocks,budget:{entries}}}} details={details}
  saveDay={vi.fn()} saveDetails={vi.fn()}/>);
 expect(screen.getByText(/Day subtotal.*KWD 0.011/)).toBeVisible();
 expect(screen.getByRole("textbox",{name:"Guide estimate"})).toHaveValue("35.00");
});

it("preserves a failed draft and disables saving once the plan is read-only",async()=>{
 const saveDay=vi.fn(async()=>false);
 const {rerender}=render(<PlanDetails section="tips" day={day} details={details} saveDay={saveDay} saveDetails={vi.fn()}/>);
 const tip=screen.getAllByRole("textbox",{name:"Bali Beach visit tip"})[0];
 fireEvent.change(tip,{target:{value:"Draft tip"}});
 fireEvent.click(screen.getAllByRole("button",{name:"Save visit tip"})[0]);
 expect(await screen.findByRole("alert")).toHaveTextContent(/edits are still here/);
 rerender(<PlanDetails section="tips" day={day} details={details} readOnly saveDay={saveDay} saveDetails={vi.fn()}/>);
 expect(tip).toHaveValue("Draft tip");
 expect(screen.getAllByRole("button",{name:"Save visit tip"})[0]).toBeDisabled();
});
