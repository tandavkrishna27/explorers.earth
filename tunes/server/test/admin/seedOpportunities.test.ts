import { expect, it, vi } from "vitest";
import type { PoolClient } from "pg";
import { aggregateOpportunities, linkSeedLocation, type Signal } from "../../application/seedOpportunities";

const signal = (account: string, placeId = "Indiranagar"): Signal => ({
  account, handle: account, category: "places", placeId, entity: "catalog-" + placeId,
});
it("counts branches separately despite repeats and different links", () => {
  const rows = [signal("a"), signal("a"), signal("b"), signal("c", "Koramangala")];
  expect(aggregateOpportunities(rows, {}, [])).toEqual([]);
  expect(aggregateOpportunities([...rows,signal("c")], {}, [])).toEqual([
    {category:"places",subject:"Indiranagar",count:3,status:"research",evidence:["/a","/b","/c"],displayName:null,threshold:3,existingMatches:[],privateMatchCount:0},
  ]);
});
it("excludes seeded, known self and withdrawn signals and preserves dismissals", () => {
  const rows = [{...signal("a"),seeded:true},{...signal("b"),match:"b"},signal("c")];
  const prior = {category:"places",subject:"Indiranagar",status:"research"} as const;
  expect(aggregateOpportunities(rows,{},[prior])[0]).toMatchObject({count:1,status:"paused",evidence:["/c"]});
  expect(aggregateOpportunities(rows,{places:1},[])[0]).toMatchObject({status:"account_review"});
  expect(aggregateOpportunities([],{places:1},[{...prior,status:"dismissed"}])[0])
    .toMatchObject({count:0,status:"dismissed",evidence:[]});
});
it("holds manual locations for review and separates products at the same reseller", () => {
  const rows = [signal("a",""),signal("b","")];
  expect(aggregateOpportunities(rows,{places:2},[])[0].status).toBe("manual_review");
  expect(aggregateOpportunities(rows.map(r=>({...r,category:"products",entity:r.account})),{products:2},[])).toEqual([]);
});
it("groups Play listings by package independently of developer and tracking", () => {
  const rows = ["one","two","one"].map((id,i)=>({...signal(String(i)),category:"apps",
    appUrl:"https://play.google.com/store/apps/details?id="+id+"&hl="+i}));
  expect(aggregateOpportunities(rows,{apps:2},[])).toMatchObject([{count:2,subject:"play:one"}]);
});
it("retains a reviewed branch name and exact profile matches alongside the threshold", () => {
  const rows = [
    {...signal("one"),title:"Same store",branchLabel:"North storefront",match:"public",matchHandle:"north-market"},
    {...signal("two"),title:"Same store",branchLabel:"North storefront",match:"hidden"},
  ];
  expect(aggregateOpportunities(rows,{places:2},[])).toMatchObject([{
    subject:"Indiranagar",displayName:"North storefront",threshold:2,count:2,
    existingMatches:["north-market"],privateMatchCount:1,status:"account_review",
  }]);
});
it("requires explicit review before linking a branch",async()=>{
  const query=vi.fn();
  await expect(linkSeedLocation({query} as unknown as PoolClient,{placeId:"id",accountId:"acct",
    label:"West",address:"Street",mapsUrl:"https://maps.google.com/",primary:false,operatorReviewed:false})).rejects.toThrow();
  expect(query).not.toHaveBeenCalled();
});
