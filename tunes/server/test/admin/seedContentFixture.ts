export const evidence={url:"https://example.org/post",attribution:"River Club",visibility:"public" as const};
const categories=["places","movies","books","games","apps","products","people"] as const;
export function editionFixture(){
  const lists=categories.map(category=>({
    category,key:category,slug:"my-"+category,title:"My "+category,
    items:[{key:"item",entity:{category,kind:"manual",details:{title:"Demo",
      ...(category==="apps"?{appUrl:"https://example.org/app"}:{}),
      ...(category==="products"?{productUrl:"https://example.org/product"}:{})}},evidence}],
  }));
  const guides=[{key:"weekend",slug:"weekend",title:"Weekend",evidence,
    sections:[{key:"day-1",title:"Day 1",items:[
      {kind:"listItem",key:"stop-1",listKey:"places",itemKey:"item",timeLabel:"morning"},
      {kind:"note",key:"note",text:"Take the morning train.",evidence},
      {kind:"place",key:"station",evidence,place:{placeId:"ChIJ123456789",name:"Station",geometry:{location:{lat:0,lng:0}}}},
    ]}]}];
  return {lists,guides};
}
