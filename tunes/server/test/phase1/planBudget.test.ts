import {expect,it} from "vitest";
import {sumCosts} from "../../../shared/phase1/planBudget";

it("sums visible costs by currency in exact minor units",()=>{
  expect(sumCosts([
    {currency:"KWD",amount:"0.005"},{currency:"KWD",amount:"0.006"},
    {currency:"JPY",amount:"90071992547"},{currency:"JPY",amount:"0"},
    {currency:"USD",amount:"0"},{currency:null,amount:null},
  ])).toEqual({KWD:"0.011",JPY:"90071992547",USD:"0.00"});
  expect(sumCosts([])).toEqual({});
});

it("rejects fractional JPY and negative or exponential input",()=>{
  for(const amount of ["1.00","-5","1e2"]){
    expect(()=>sumCosts([{currency:"JPY",amount}])).toThrow(RangeError);
  }
});
