import {render,screen,within} from "@testing-library/react";
import {expect,it} from "vitest";
import DayNavigationView from "../DayNavigationView";

it("reads authorized v3 items in order and preserves their exact time labels",()=>{
  const section={documentId:"day",Sequence:1,Title:"Bali day",Plan_Items:[
    {kind:"experience",localId:"lesson",timeLabel:"06:15",snapshot:{title:"Surf lesson"},tip:"Bring a towel"},
    {kind:"note",localId:"taxi",timeLabel:"07:05",text:"Meet outside"},
  ]};
  render(<DayNavigationView sections={[section]} guide={{}} selectedDay="day-1"/>);
  const rows=within(screen.getByRole("list")).getAllByRole("listitem");
  expect(rows[0]).toHaveTextContent(/06:15.*Surf lesson.*Bring a towel/);
  expect(rows[1]).toHaveTextContent(/07:05.*Meet outside/);
  expect(screen.queryByText("No places available for this day.")).toBeNull();
});
