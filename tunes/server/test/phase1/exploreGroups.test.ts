import {expect,it} from "vitest";
import {groupExploreAnchors} from "../../../shared/phase1/exploreGroups";

it("keeps a target unique inside a cluster and splits separate cities as the map zooms",()=>{
  const anchors=[
    {targetId:"swiggy",latitude:28.614,longitude:77.209},
    {targetId:"swiggy",latitude:28.614,longitude:77.209},
    {targetId:"rapido",latitude:19.076,longitude:72.878},
  ];
  const wholeWorld:[number,number,number,number]=[-180,-90,180,90];
  expect(groupExploreAnchors(anchors,wholeWorld,0)).toMatchObject([{targetIds:["rapido","swiggy"]}]);
  expect(groupExploreAnchors(anchors,wholeWorld,8)).toHaveLength(2);
});

it("groups valid coordinates on both sides of the date line without repeating memberships",()=>{
  const result=groupExploreAnchors([
    {targetId:"east",latitude:0,longitude:179},
    {targetId:"west",latitude:0,longitude:181},
    {targetId:"hidden",latitude:0,longitude:0},
  ],[170,-10,-170,10],5);
  expect(result.flatMap(group=>group.targetIds).sort()).toEqual(["east","west"]);
});

it("keeps a marker inside narrow bounds and independent of source row order",()=>{
  const bounds:[number,number,number,number]=[77.1,28.5,77.3,28.8];
  const anchors=[
    {targetId:"a",latitude:28.6,longitude:77.2},
    {targetId:"b",latitude:28.5,longitude:77.1},
  ];
  const [group]=groupExploreAnchors(anchors,bounds,0);
  expect(groupExploreAnchors([...anchors].reverse(),bounds,0)).toEqual([group]);
  expect(group.latitude).toBeGreaterThanOrEqual(bounds[1]);
  expect(group.latitude).toBeLessThanOrEqual(bounds[3]);
});
