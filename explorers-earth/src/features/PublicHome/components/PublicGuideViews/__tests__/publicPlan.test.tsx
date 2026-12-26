import {render,screen,within} from "@testing-library/react";
import {expect,it} from "vitest";
import DayNavigationView from "../DayNavigationView";
import PublicGuideBudgetView from "../PublicGuideBudgetView";

it("reads authorized v3 items in order and preserves their exact time labels",()=>{
  const section={documentId:"day",Sequence:1,Title:"Bali day",Plan_Budget:{subtotals:{USD:"123.45"}},Plan_Items:[
    {kind:"experience",localId:"lesson",timeLabel:"06:15",snapshot:{title:"Surf lesson"},tip:"Bring a towel"},
    {kind:"note",localId:"taxi",timeLabel:"07:05",text:"Meet outside"},
  ]};
  render(<DayNavigationView sections={[section]} guide={{}} selectedDay="day-1"/>);
  const rows=within(screen.getByRole("list")).getAllByRole("listitem");
  expect(rows[0]).toHaveTextContent(/Surf lesson.*06:15.*Bring a towel/);
  expect(rows[1]).toHaveTextContent(/Meet outside.*07:05/);
  expect(screen.queryByText("No places available for this day.")).toBeNull();
  expect(screen.queryByText("123.45")).toBeNull();
  expect(screen.queryByRole("link",{name:"Surf lesson"})).toBeNull();
});

it("shows standalone expense names, exact cross-day subtotals, zero and unknown costs",()=>{
  const expenses=[
    {localId:"one",name:"Locker",budgetAmount:"0.005",budgetCurrency:"KWD"},
    {localId:"two",name:"Towel",budgetAmount:"0.006",budgetCurrency:"KWD"},
    {localId:"three",name:"Rail pass",budgetAmount:"0",budgetCurrency:"JPY"},
    {localId:"four",name:"Luggage fee",budgetAmount:null,budgetCurrency:null},
  ];
  const sections=[
    {Title:"Day 1",Sequence:1,Plan_Budget:{entries:[],standalone:expenses.slice(0,1)}},
    {Title:"Day 2",Sequence:2,Plan_Items:[],Plan_Budget:{entries:[],standalone:expenses.slice(1)}},
  ];
  const {rerender}=render(<PublicGuideBudgetView sections={sections} guide={{}}/>);
  for(const {name} of expenses) expect(screen.getByText(name)).toBeVisible();
  expect(screen.getByText("KWD 0.011")).toBeVisible();
  expect(screen.getAllByText("JPY 0")).toHaveLength(2);
  expect(screen.getByText("Amount unknown")).toBeVisible();
  rerender(<PublicGuideBudgetView sections={sections} guide={{}} selectedDay="day-2"/>);
  expect(screen.queryByText("Locker")).toBeNull();
  expect(screen.queryByText("KWD 0.011")).toBeNull();
  expect(screen.getAllByText("KWD 0.006")).toHaveLength(2);
});
