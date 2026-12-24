import {describe,expect,it} from "vitest";
import {browserTimeZone,tripTimeZoneOptions} from "./tripTimeZones";

describe("Trip time zone choices",()=>{
  it("uses the browser IANA zone as the creation default",()=>{
    expect(browserTimeZone("Asia/Makassar")).toBe("Asia/Makassar");
    expect(browserTimeZone("")).toBe("UTC");
  });

  it("provides sorted IANA choices and preserves a current legacy zone",()=>{
    const values=tripTimeZoneOptions("Factory/Legacy");
    expect(values).toContain("Factory/Legacy");
    expect(values).toContain("Asia/Makassar");
    expect(values).toEqual([...values].sort((a,b)=>a.localeCompare(b)));
  });
});
