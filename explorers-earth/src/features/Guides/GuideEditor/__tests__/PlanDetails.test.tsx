import {fireEvent,render,screen,waitFor} from "@testing-library/react";
import {expect,it,vi} from "vitest";
import {guideEmptySectionBlocks,type GuideSectionDto,type GuideDayPlace,type GuideCollectionDetails} from "../../../../../../tunes/shared/explorersGuideContract";
import PlanDetails from "../PlanDetails";

const details:GuideCollectionDetails={guideType:null,multiCity:false,numberOfDays:null,estimatedBudget:"35.00",
 budgetCurrency:"EUR",budgetEstimatePublic:false,publicSections:{transport:true,stay:true,tips:true},budgetType:"per-person",budgetTier:"budget",startDate:null,bestTimeToVisit:[],categories:[],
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

it("saves section visibility and Guide estimate consent",async()=>{
 const saveDetails=vi.fn(async()=>true);
 const {rerender}=render(<PlanDetails section="tips" day={day} details={details} saveDay={vi.fn()} saveDetails={saveDetails}/>);
 fireEvent.click(screen.getByRole("checkbox",{name:"Show on public page"}));
 await waitFor(()=>expect(saveDetails).toHaveBeenCalledWith({...details,publicSections:{transport:true,stay:true,tips:false}}));
 rerender(<PlanDetails section="budget" day={day} details={details} saveDay={vi.fn()} saveDetails={saveDetails}/>);
 fireEvent.click(screen.getByRole("checkbox",{name:"Show estimate on public page"}));
 await waitFor(()=>expect(saveDetails).toHaveBeenLastCalledWith({...details,budgetEstimatePublic:true}));
});

it("saves a Trip visibility choice from its own Plan section",async()=>{
 const onPublicVisibilityChange=vi.fn();
 render(<PlanDetails section="transport" day={day} publicVisible={false}
  onPublicVisibilityChange={onPublicVisibilityChange} saveDay={vi.fn()}/>);
 const toggle=screen.getByRole("checkbox",{name:"Show on public page"});
 expect(toggle).not.toBeChecked();
 fireEvent.click(toggle);
 expect(onPublicVisibilityChange).toHaveBeenCalledWith(true);
});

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

it("adds and edits a standalone expense without a place and keeps exact currency subtotals",async()=>{
 const base={placeId:"same-google-place",name:"Bali Beach",priceLevel:null,priceRange:null,customBudget:null};
 const entries=[
  {...base,localId:"one",budgetAmount:"0.005",budgetCurrency:"KWD"},
  {...base,localId:"two",budgetAmount:"0",budgetCurrency:"JPY"},
 ];
 const initial={...day,blocks:{...day.blocks,budget:{entries}}};
 const saveDay=vi.fn(async (_id:string,_blocks:GuideSectionDto["blocks"])=>true);
 const {rerender}=render(<PlanDetails section="budget" day={initial} saveDay={saveDay}/>);
 fireEvent.change(screen.getByRole("textbox",{name:"Expense name"}),{target:{value:"City fee"}});
 fireEvent.change(screen.getByRole("textbox",{name:"Expense amount"}),{target:{value:"0.006"}});
 fireEvent.change(screen.getByRole("textbox",{name:"Expense currency"}),{target:{value:"JPY"}});
 fireEvent.click(screen.getByRole("button",{name:"Add expense"}));
 expect(screen.getByRole("alert")).toHaveTextContent("JPY has no decimal places");
 expect(saveDay).not.toHaveBeenCalled();
 fireEvent.change(screen.getByRole("textbox",{name:"Expense currency"}),{target:{value:"kwd"}});
 fireEvent.click(screen.getByRole("button",{name:"Add expense"}));
 await waitFor(()=>expect(saveDay).toHaveBeenCalledTimes(1));
 const saved=saveDay.mock.calls[0][1];
 expect(saved.budget.standalone).toEqual([{
  localId:expect.any(String),name:"City fee",budgetAmount:"0.006",budgetCurrency:"KWD",
 }]);
 expect(saved.budget.entries).toEqual(entries);
 rerender(<PlanDetails section="budget" day={{...day,blocks:saved}} saveDay={saveDay}/>);
 expect(screen.getByText(/Day subtotal.*KWD 0.011.*JPY 0/)).toBeVisible();
 fireEvent.change(screen.getByRole("textbox",{name:"City fee amount"}),{target:{value:""}});
 fireEvent.click(screen.getByRole("button",{name:"Save expense"}));
 await waitFor(()=>expect(saveDay).toHaveBeenCalledTimes(2));
 expect(saveDay.mock.calls[1][1].budget.standalone).toEqual([{
  ...saved.budget.standalone![0],budgetAmount:null,budgetCurrency:null,
 }]);
});

it("keeps the estimate basis and tier independent from a retried zero base charge",async()=>{
 const base={...place("one",""),name:"Bali Beach"};
 const saveDay=vi.fn(async (_id:string,_blocks:GuideSectionDto["blocks"])=>true).mockResolvedValueOnce(false);
 const saveDetails=vi.fn(async()=>true);
 const {rerender}=render(<PlanDetails section="budget" day={day} details={details} saveDay={saveDay} saveDetails={saveDetails}/>);
 fireEvent.change(screen.getByRole("textbox",{name:"Guide estimate"}),{target:{value:"0"}});
 fireEvent.change(screen.getByRole("combobox",{name:"Estimate basis"}),{target:{value:"total"}});
 fireEvent.change(screen.getByRole("combobox",{name:"Budget tier"}),{target:{value:"luxury"}});
 fireEvent.click(screen.getByRole("button",{name:"Save estimate"}));
 await waitFor(()=>expect(saveDetails).toHaveBeenCalledWith({...details,estimatedBudget:"0",budgetType:"total",budgetTier:"luxury"}));
 const amount=screen.getAllByRole("textbox",{name:"Bali Beach amount"})[0];
 const currency=screen.getAllByRole("textbox",{name:"Bali Beach currency"})[0];
 const save=screen.getAllByRole("button",{name:"Save cost"})[0];
 await waitFor(()=>expect(save).toBeEnabled());
 fireEvent.change(amount,{target:{value:"0"}});
 fireEvent.change(currency,{target:{value:"JPY"}});
 fireEvent.click(save);
 expect(await screen.findByRole("alert")).toHaveTextContent(/edits are still here/);
 fireEvent.click(save);
 await waitFor(()=>expect(saveDay).toHaveBeenCalledTimes(2));
 const saved=saveDay.mock.calls[1][1];
 expect(saved).toEqual(saveDay.mock.calls[0][1]);
 expect(saved.budget.entries).toEqual([{
  localId:base.localId,placeId:base.placeId,name:base.name,budgetAmount:"0",budgetCurrency:"JPY",
  priceLevel:null,priceRange:null,customBudget:null,
 }]);
 rerender(<PlanDetails section="budget" day={{...day,blocks:saved}} details={details} saveDay={saveDay} saveDetails={saveDetails}/>);
 fireEvent.click(save);
 await waitFor(()=>expect(saveDay).toHaveBeenCalledTimes(3));
 expect(saveDay.mock.calls[2][1].budget.entries).toEqual(saved.budget.entries);
});
