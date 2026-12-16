import {expect,it} from "vitest";
import {containsPoint,exploreQuery,publicRegionChoice} from "../../../shared/phase1/explore";

it("uses worldwide items and rejects impossible or partial map bounds",()=>{
  expect(exploreQuery.parse({})).toMatchObject({mode:"items",categories:[],sort:"relevant",limit:24});
  for(const bounds of [[1,40,2,-40],[1,0,2],[1,0,181,40]]){
    expect(exploreQuery.safeParse({bounds}).success).toBe(false);
  }
});

it("includes zero and normalizes wrapped longitude at the date line",()=>{
  expect(containsPoint([-10,-10,10,10],{latitude:0,longitude:0})).toBe(true);
  const bounds:[number,number,number,number]=[170,-10,-170,10];
  expect(containsPoint(bounds,{latitude:0,longitude:180})).toBe(true);
  expect(containsPoint(bounds,{latitude:0,longitude:185})).toBe(true);
  expect(containsPoint(bounds,{latitude:0,longitude:0})).toBe(false);
});

it("accepts explicit origin consent or withdrawal without private coordinates",()=>{
  expect(publicRegionChoice.safeParse({expectedRevision:0,region:{regionKey:"IN-DL",precision:"city"}}).success).toBe(true);
  expect(publicRegionChoice.safeParse({expectedRevision:1,region:null}).success).toBe(true);
  expect(publicRegionChoice.safeParse({
    expectedRevision:0,region:{regionKey:"IN",precision:"country",latitude:1}
  }).success).toBe(false);
});
