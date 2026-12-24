import {describe,expect,it} from "vitest";
import {publicJourneyDestinations,publicJourneyDuration,publicTripDepartureRange} from "./publicJourneyCoverMetadata";

describe("public journey cover metadata",()=>{
  it("keeps sparse ordered destinations, trims labels and removes duplicate places",()=>{
    expect(publicJourneyDestinations(["  Porto ",undefined,"Lisbon","porto"," ","Sintra"])).toEqual(["Porto","Lisbon","Sintra"]);
    expect(publicJourneyDestinations([null,""])).toEqual([]);
  });

  it("formats only valid positive whole-day Guide durations",()=>{
    expect(publicJourneyDuration(1)).toBe("1 Day");
    expect(publicJourneyDuration(3)).toBe("3 Days");
    expect(publicJourneyDuration(0)).toBeUndefined();
    expect(publicJourneyDuration(1.5)).toBeUndefined();
    expect(publicJourneyDuration(null)).toBeUndefined();
  });

  it("formats a Trip departure range only when its start date is projected",()=>{
    expect(publicTripDepartureRange("2035-07-03","2035-07-05","Asia/Makassar")).toBe("2035-07-03 – 2035-07-05 · Asia/Makassar");
    expect(publicTripDepartureRange("2035-07-03",null,null)).toBe("2035-07-03 – 2035-07-03");
    expect(publicTripDepartureRange(null,"2035-07-05","Asia/Makassar")).toBeUndefined();
  });
});
