import {expect, it} from "vitest";
import {mergeSettings} from "../../application/phase1/categories";
import {categoryKeys} from "../../../shared/explorersContract";

const eight = categoryKeys.map((category,displayOrder)=>({category,displayOrder,pinnedOrder:null,isPublic:true}));
const hidden = {category:"experiences",displayOrder:8,pinnedOrder:null,isPublic:false};
const nine = [...eight,hidden];
const music = {...hidden,category:"music",isPublic:true};
const current = {accountId:"owner",revision:7,categories:nine};
const incoming = {accountId:"owner",categories:eight};

it("keeps the hidden ninth setting through an old-tab reorder and a retired Music echo",()=>{
  const reordered = eight.slice().reverse().map((item,displayOrder)=>({...item,displayOrder}));
  for(const categories of [reordered,[...reordered,music]]){
    expect(mergeSettings(current,{...incoming,categories},7)).toEqual([...reordered,hidden]);
  }
  expect(mergeSettings({...current,categories:eight},incoming,7)).toEqual(eight);
});
it("requires an exact set, publisher and revision",()=>{
  for(const categories of [eight.slice(1),[...eight,eight[0]],[...eight,{...music,category:"unknown"}],
    [...eight,music,music],[...eight,music,hidden]]) {
    expect(()=>mergeSettings(current,{...incoming,categories},7)).toThrow();
  }
  expect(()=>mergeSettings(current,{...incoming,accountId:"other"},7)).toThrow();
  expect(()=>mergeSettings(current,incoming,6)).toThrow();
});
it("requires refresh for conflicting order, visible or pinned missing rows",()=>{
  for(const overrides of [{displayOrder:1},{isPublic:true},{pinnedOrder:0}]){
    expect(()=>mergeSettings({...current,categories:[...eight,{...hidden,...overrides}]},incoming,7)).toThrow("revision");
  }
});
it("allows explicit ninth-category edits only after the row exists",()=>{
  const categories = [...eight,{...hidden,isPublic:true}];
  expect(mergeSettings(current,{...incoming,categories},7)).toEqual(categories);
  expect(()=>mergeSettings({...current,categories:eight},{...incoming,categories},7)).toThrow("revision");
});
