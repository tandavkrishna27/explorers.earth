import {expect,it} from "vitest";
import {handleRuleViolations} from "../../../shared/explorersReservedHandles";
import {usernameCandidates} from "../../application/seedUsername";

it("normalizes social usernames and makes suffixes fit the application's URL rules",()=>{
  expect(usernameCandidates("@Ana_Travel.1","Demo").slice(0,3)).toEqual(["ana-travel-1","ana-travel-1-2","ana-travel-1-3"]);
  for(const preferred of ["a".repeat(30),"a".repeat(27)+"-xx","123","super-admin","admin","💫","my-ass-1"]){
    const options=usernameCandidates(preferred,"Explore Ana");
    expect(options.length).toBeGreaterThan(10);
    expect(new Set(options).size).toBe(options.length);
    expect(options.flatMap(handleRuleViolations)).toEqual([]);
  }
  expect(usernameCandidates("admin","Explore Ana")[0]).toBe("explore-ana");
});
