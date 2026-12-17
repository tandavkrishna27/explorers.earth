import {expect,it} from "vitest";
import {countExploreOrigins,type ExploreOriginRegion} from "./exploreOriginOracle";

const india:ExploreOriginRegion={regionKey:"IN",precision:"country",parentKey:null};
const delhi:ExploreOriginRegion={regionKey:"IN-DL-DELHI",precision:"city",parentKey:"IN"};
const mumbai:ExploreOriginRegion={regionKey:"IN-MH-MUMBAI",precision:"city",parentKey:"IN"};
const sweden:ExploreOriginRegion={regionKey:"SE",precision:"country",parentKey:null};
const regions=new Map([india,delhi,mumbai,sweden].map(region=>[region.regionKey,region]));

it("counts eligible authors once per target within a region and leaves country-only choices at country precision",()=>{
  const paths=[
    {targetId:"swiggy",listId:"delhi-list",authorId:"asha",publicRegion:delhi},
    {targetId:"swiggy",listId:"second-delhi-list",authorId:"asha",publicRegion:delhi},
    {targetId:"rapido",listId:"delhi-list",authorId:"asha",publicRegion:delhi},
    {targetId:"swiggy",listId:"another-delhi-list",authorId:"aditi",publicRegion:delhi},
    {targetId:"swiggy",listId:"mumbai-list",authorId:"rahul",publicRegion:mumbai},
    {targetId:"swiggy",listId:"india-list",authorId:"neha",publicRegion:india},
    {targetId:"swiggy",listId:"sweden-list",authorId:"sven",publicRegion:sweden},
    {targetId:"swiggy",listId:"no-region-list",authorId:"visitor",publicRegion:null},
  ];

  expect(countExploreOrigins(paths,regions,"items",delhi.regionKey)).toEqual([
    {targetId:"rapido",authorCount:1},{targetId:"swiggy",authorCount:2},
  ]);
  expect(countExploreOrigins(paths,regions,"items",india.regionKey)).toEqual([
    {targetId:"rapido",authorCount:1},{targetId:"swiggy",authorCount:4},
  ]);
  expect(countExploreOrigins(paths,regions,"items",sweden.regionKey)).toEqual([{targetId:"swiggy",authorCount:1}]);
  expect(countExploreOrigins(paths,regions,"items")).toContainEqual({targetId:"swiggy",authorCount:6});
  expect(countExploreOrigins(paths,regions,"lists",delhi.regionKey)).toEqual([
    {targetId:"another-delhi-list",authorCount:1},{targetId:"delhi-list",authorCount:1},
    {targetId:"second-delhi-list",authorCount:1},
  ]);
});

it("removes withdrawn and unqualified choices from regional counts while retaining their public recommendations worldwide",()=>{
  const paths=[
    {targetId:"swiggy",listId:"withdrawn",authorId:"a",publicRegion:null},
    {targetId:"swiggy",listId:"mismatch",authorId:"b",publicRegion:{regionKey:"IN",precision:"city" as const}},
    {targetId:"swiggy",listId:"unknown",authorId:"c",publicRegion:{regionKey:"IN-UNKNOWN",precision:"city" as const}},
  ];
  expect(countExploreOrigins(paths,regions,"items","IN")).toEqual([]);
  expect(countExploreOrigins(paths,regions,"items")).toEqual([{targetId:"swiggy",authorCount:3}]);
});
