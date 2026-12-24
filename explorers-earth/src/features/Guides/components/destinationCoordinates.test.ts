import {describe,expect,it} from "vitest";
import {parseDestinationCoordinates} from "./destinationCoordinates";

describe("pasted Guide destination coordinates",()=>{
  it.each([["-16.409, -71.537",{lat:-16.409,lng:-71.537}],["90,180",{lat:90,lng:180}],[".5, -0.75",{lat:0.5,lng:-0.75}]] as const)("parses %s",(value,expected)=>{
    expect(parseDestinationCoordinates(value)).toEqual(expected);
  });
  it.each(["91,0","0,181","abc,12","12","1,2,3","Infinity,2","1e2,3"]) ("rejects %s",value=>{
    expect(parseDestinationCoordinates(value)).toBeNull();
  });
});
