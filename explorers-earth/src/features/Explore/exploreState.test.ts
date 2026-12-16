import {expect,it} from "vitest";
import {acceptsExploreResponse,initialExplore,reduceExplore} from "./exploreState";

it("clears a profile filter while Books stays selected",()=>{
  const books=reduceExplore(initialExplore,{type:"setCategories",categories:["books"]});
  const maya=reduceExplore(books,{type:"setAuthor",author:"maya"});
  const everyone=reduceExplore(maya,{type:"clearAuthor"});
  expect(everyone).toMatchObject({categories:["books"],author:null});
  expect(acceptsExploreResponse(everyone,maya.requestVersion)).toBe(false);
});

it("keeps a named area's list and opened detail while moving the map",()=>{
  const first=reduceExplore(initialExplore,{type:"setArea",area:"IN",viewport:[68,6,98,37]});
  const selected=reduceExplore(first,{type:"open",target:"app"});
  const pan=reduceExplore(selected,{type:"mapSettled",viewport:[70,8,85,22]});
  expect(pan.selection).toEqual(["app"]);
  expect(pan.listViewport).toEqual(first.viewport);
  const nearby=reduceExplore(pan,{type:"searchThisArea"});
  expect(nearby.listViewport).toEqual(pan.viewport);
  expect(nearby.area).toBeNull();
});

it("restores the selected result and viewport across list mode and back",()=>{
  const location=reduceExplore(initialExplore,{type:"mapSettled",viewport:[-5,-5,5,5]});
  const preview=reduceExplore(location,{type:"preview",target:"book"});
  expect(preview.selection).toEqual([]);
  const detail=reduceExplore(reduceExplore(preview,{type:"open",target:"book"}),{type:"open",target:"profile"});
  const list=reduceExplore(detail,{type:"setLayout",layout:"list"});
  const back=reduceExplore(reduceExplore(list,{type:"back"}),{type:"setLayout",layout:"map"});
  expect(back).toMatchObject({layout:"map",viewport:location.viewport,selection:["book"]});
});
