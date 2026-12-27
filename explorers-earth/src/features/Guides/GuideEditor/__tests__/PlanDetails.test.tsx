import {fireEvent,render,screen,waitFor,within} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {expect,it,vi} from "vitest";
import {guideEmptySectionBlocks,type GuideSectionDto,type GuideDayPlace,type GuideCollectionDetails} from "../../../../../../tunes/shared/explorersGuideContract";
import PlanDetails,{GuidePracticalDay} from "../PlanDetails";

vi.mock("react-i18next",()=>({useTranslation:()=>({t:(_key:string,fallback:string)=>fallback})}));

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

it("opens per-day practical editing in a dialog and restores focus without saving on Escape",async()=>{
 const user=userEvent.setup();
 const saveDay=vi.fn();
 const {rerender}=render(<GuidePracticalDay section="tips" day={day} heading="Day 1" readOnly={false}
  allowStandaloneExpenses saveDay={saveDay}/>);
 const opener=screen.getByRole("button",{name:"Edit visit tips"});
 expect(screen.queryByRole("textbox")).toBeNull();
 await user.click(opener);
 const dialog=screen.getByRole("dialog",{name:"Edit visit tips · Day 1"});
 const tip=within(dialog).getAllByRole("textbox",{name:"Bali Beach visit tip"})[0];
 expect(tip).toHaveFocus();
 expect(tip).toHaveValue("Park early");
 await user.type(tip,". Unsaved");
 await user.keyboard("{Escape}");
 expect(screen.queryByRole("dialog")).toBeNull();
 expect(opener).toHaveFocus();
 expect(saveDay).not.toHaveBeenCalled();
 await user.click(opener);
 expect(screen.getAllByRole("textbox",{name:"Bali Beach visit tip"})[0]).toHaveValue("Park early");
 rerender(<GuidePracticalDay section="tips" day={day} heading="Day 1" readOnly
  allowStandaloneExpenses saveDay={saveDay}/>);
 expect(opener).not.toBeInTheDocument();
 expect(screen.queryByRole("dialog")).toBeNull();
});

it("preserves existing stay endpoints when editing older transport legs",async()=>{
 const stay={...place("lodge",""),name:"Old lodge"};
 const leg={fromLocalId:"one",toLocalId:"lodge",mode:"drive" as const,estimatedMinutes:18,distanceKm:null};
 const saved={...day,blocks:{...day.blocks,items:day.blocks.items.slice(0,1),stay:{accommodations:[stay]},transport:{segments:[leg]}}};
 const saveDay=vi.fn(async()=>true);
 const user=userEvent.setup();
 render(<GuidePracticalDay section="transport" day={saved} heading="Day 1" readOnly={false}
  allowStandaloneExpenses saveDay={saveDay}/>);
 await user.click(screen.getByRole("button",{name:"Edit legs"}));
 const form=within(screen.getByRole("dialog",{name:"Edit legs · Day 1"}));
 await user.click(form.getByRole("button",{name:"Edit leg",exact:true}));
 expect(form.getByRole("combobox",{name:"To"})).toHaveDisplayValue("Old lodge");
 fireEvent.change(form.getByRole("spinbutton",{name:"Minutes"}),{target:{value:"21"}});
 await user.click(form.getByRole("button",{name:"Save leg"}));
 expect(saveDay).toHaveBeenCalledExactlyOnceWith("day-1",{
  ...saved.blocks,transport:{segments:[{...leg,estimatedMinutes:21}]},
 });
});

it("adds, edits and removes a day tip without linking it to a visit",async()=>{
 const user=userEvent.setup();
 const dayWithoutVisits={...day,blocks:{...day.blocks,items:[]}};
 const saveDay=vi.fn(async (_id:string,_blocks:GuideSectionDto["blocks"])=>true);
 const view=render(<GuidePracticalDay section="tips" day={dayWithoutVisits} heading="Day 1" readOnly={false}
  allowDayTips allowStandaloneExpenses saveDay={saveDay}/>);
 const opener=screen.getByRole("button",{name:"Edit tips"});
 await user.click(opener);
 let editor=within(screen.getByRole("dialog",{name:"Edit tips · Day 1"}));
 expect(editor.getByRole("textbox",{name:"Tip title"})).toHaveFocus();
 await user.type(editor.getByRole("textbox",{name:"Tip title"}),"Early check-in");
 await user.keyboard("{Escape}");
 expect(opener).toHaveFocus();
 expect(saveDay).not.toHaveBeenCalled();
 await user.click(opener);
 editor=within(screen.getByRole("dialog",{name:"Edit tips · Day 1"}));
 await user.type(editor.getByRole("textbox",{name:"Tip title"}),"Early check-in");
 await user.type(editor.getByRole("textbox",{name:"Applies to (optional)"}),"Before breakfast");
 await user.type(editor.getByRole("textbox",{name:"Tip advice"}),"Leave bags at reception");
 await user.click(editor.getByRole("button",{name:"Add day tip"}));
 const saved=saveDay.mock.calls[0][1];
 expect(saved).toEqual({...dayWithoutVisits.blocks,dayTips:[{
  localId:expect.any(String),title:"Early check-in",scope:"Before breakfast",advice:"Leave bags at reception",
 }]});
 view.rerender(<GuidePracticalDay section="tips" day={{...dayWithoutVisits,blocks:saved}} heading="Day 1" readOnly={false}
  allowDayTips allowStandaloneExpenses saveDay={saveDay}/>);
 fireEvent.change(editor.getAllByRole("textbox",{name:"Tip advice"})[0],{target:{value:"Leave bags with the host"}});
 await user.click(editor.getByRole("button",{name:"Save day tip"}));
 expect(saveDay.mock.calls[1][1].dayTips).toEqual([{...saved.dayTips![0],advice:"Leave bags with the host"}]);
 await user.click(editor.getByRole("button",{name:"Remove tip Early check-in"}));
 expect(saveDay.mock.calls[2][1].dayTips).toEqual([]);
});

it("edits a Stay checkout only on Save and retains its section identity when the day label changes",async()=>{
 const user=userEvent.setup();
 const lodge={...place("lodge","One booking"),name:"Lodge"};
 const original={...day,id:"arrival",blocks:{...day.blocks,stay:{accommodations:[lodge]}}};
 const departure="6becb526-1d36-4094-8634-1a464e881967";
 const stayDays=[{id:"earlier",label:"Day 1"},{id:"arrival",label:"Day 2"},{id:departure,label:"Day 3"}];
 const saveDay=vi.fn(async (_id:string,_blocks:GuideSectionDto["blocks"])=>true);
 const renderDay=(value:GuideSectionDto,choices=stayDays)=><GuidePracticalDay section="stay" day={value} heading="Day 2" readOnly={false}
  stayDays={choices} allowStandaloneExpenses saveDay={saveDay}/>;
 const view=render(renderDay(original));
 const edit=async()=>{
  await user.click(screen.getByRole("button",{name:"Edit stays"}));
  const dialog=within(screen.getByRole("dialog",{name:"Edit stays · Day 2"}));
  const editForm=within(dialog.getByRole("button",{name:"Save stay"}).closest("form")!);
  return {editForm,picker:editForm.getByRole("combobox",{name:"Checkout day (optional)"})};
 };
 let {picker}=await edit();
 expect(within(picker).queryByRole("option",{name:"Day 1"})).not.toBeInTheDocument();
 await user.selectOptions(picker,departure);
 await user.keyboard("{Escape}");
 expect(saveDay).not.toHaveBeenCalled();
 let {editForm,picker:restored}=await edit();
 expect(restored).toHaveValue("");
 await user.selectOptions(restored,departure);
 await user.click(editForm.getByRole("button",{name:"Save stay"}));
 const saved=saveDay.mock.calls[0][1];
 expect(saved.stay).toEqual({accommodations:[lodge],checkoutDays:[{localId:"lodge",sectionId:departure}]});
 await user.keyboard("{Escape}");
 view.rerender(renderDay({...original,blocks:saved},[...stayDays.slice(0,2),{id:"new-day",label:"Day 3"},{id:departure,label:"Day 4"}]));
 expect(screen.getByText(/Check out Day 4/)).toBeVisible();
 ({editForm,picker}=await edit());
 expect(picker).toHaveValue(departure);
 await user.selectOptions(picker,"");
 await user.click(editForm.getByRole("button",{name:"Save stay"}));
 expect(saveDay.mock.calls[1][1].stay.checkoutDays).toEqual([]);
});

it("edits an existing transport leg by visit IDs and rejects a nonconsecutive change",async()=>{
 const leg={fromLocalId:"one",toLocalId:"two",mode:"walk" as const,estimatedMinutes:12,distanceKm:0.4};
 const nextLeg={fromLocalId:"two",toLocalId:"three",mode:"drive" as const,estimatedMinutes:null,distanceKm:null};
 const linkedDay={...day,blocks:{...day.blocks,transport:{segments:[leg,nextLeg]},items:[...day.blocks.items,
  {kind:"place" as const,timeLabel:null,localId:"three",place:{...place("three",""),name:"Morning market"}},
 ]}};
 const saveDay=vi.fn(async()=>true);
 const user=userEvent.setup();
 render(<GuidePracticalDay section="transport" day={linkedDay} heading="Day 1" readOnly={false}
  allowStandaloneExpenses saveDay={saveDay}/>);
 await user.click(screen.getByRole("button",{name:"Edit legs"}));
 const form=within(screen.getByRole("dialog",{name:"Edit legs · Day 1"}));
 await user.click(form.getAllByRole("button",{name:"Edit leg",exact:true})[0]);
 const from=form.getByRole("combobox",{name:"From"});
 expect(within(from).getByRole("option",{name:"Bali Beach · Stop 1"})).toHaveValue("one");
 expect(within(from).getByRole("option",{name:"Bali Beach · Stop 2"})).toHaveValue("two");
 expect(from).toHaveValue("one");
 expect(form.getByRole("combobox",{name:"To"})).toHaveValue("two");
 expect(form.getByRole("combobox",{name:"Mode"})).toHaveValue("walk");
 expect(form.getByRole("spinbutton",{name:"Minutes"})).toHaveValue(12);
 expect(form.getByRole("spinbutton",{name:"Distance (km)"})).toHaveValue(0.4);
 fireEvent.change(form.getByRole("combobox",{name:"To"}),{target:{value:"three"}});
 await user.click(form.getByRole("button",{name:"Save leg"}));
 expect(form.getByRole("alert")).toHaveTextContent("Choose consecutive itinerary stops in travel order.");
 expect(saveDay).not.toHaveBeenCalled();
 fireEvent.change(form.getByRole("combobox",{name:"From"}),{target:{value:"two"}});
 await user.click(form.getByRole("button",{name:"Save leg"}));
 expect(form.getByRole("alert")).toHaveTextContent("A leg already connects these stops.");
 expect(saveDay).not.toHaveBeenCalled();
 fireEvent.change(form.getByRole("combobox",{name:"From"}),{target:{value:"one"}});
 fireEvent.change(form.getByRole("combobox",{name:"To"}),{target:{value:"two"}});
 fireEvent.change(form.getByRole("spinbutton",{name:"Minutes"}),{target:{value:"18"}});
 await user.click(form.getByRole("button",{name:"Save leg"}));
 expect(saveDay).toHaveBeenCalledExactlyOnceWith("day-1",{
  ...linkedDay.blocks,transport:{segments:[{...leg,estimatedMinutes:18},nextLeg]},
 });
});

it("keeps Guide estimate consent outside the modal and closes only after an accepted edit",async()=>{
 const user=userEvent.setup();
 const saveDetails=vi.fn(async()=>true).mockResolvedValueOnce(false);
 render(<PlanDetails section="budget" presentation="overview" details={details} saveDetails={saveDetails} saveDay={vi.fn()}/>);
 const header=screen.getByRole("heading",{name:"Budget"}).parentElement!;
 const consent=within(header).getByRole("checkbox",{name:"Show estimate on public page"});
 const opener=screen.getByRole("button",{name:"Edit estimate"});
 expect(consent).not.toBeChecked();
 await user.click(opener);
 const form=within(screen.getByRole("dialog",{name:"Edit estimate"}));
 const amount=form.getByRole("textbox",{name:"Guide estimate"});
 expect(amount).toHaveFocus();
 expect(form.queryByRole("checkbox")).toBeNull();
 fireEvent.change(amount,{target:{value:"40.00"}});
 await user.click(form.getByRole("button",{name:"Save estimate"}));
 expect(await form.findByRole("alert")).toHaveTextContent("Your edits are still here.");
 expect(amount).toHaveValue("40.00");
 await user.click(form.getByRole("button",{name:"Save estimate"}));
 await waitFor(()=>expect(screen.queryByRole("dialog")).toBeNull());
 expect(opener).toHaveFocus();
 expect(saveDetails).toHaveBeenCalledTimes(2);
 expect(saveDetails).toHaveBeenLastCalledWith({...details,estimatedBudget:"40.00"});
 expect(consent).not.toBeChecked();
});
