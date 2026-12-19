import {expect,it} from "vitest";
import {validateContent} from "../../application/seedContent";
import {editionFixture,evidence} from "./seedContentFixture";

it("accepts all eight categories in author order with local references and no owner IDs",()=>{
  const data=editionFixture();
  const report=validateContent(data);
  expect(report.errors).toEqual([]);
  expect(report.valid).toBe(true);
  expect(validateContent({lists:[],guides:[]})).toEqual({valid:true,errors:[]});
});
it.each([
  ["category mismatch","lists.0.items.0.entity.category",(x:any)=>x.lists[0].category="books"],
  ["missing item source","lists.0.items.0.evidence",(x:any)=>delete x.lists[0].items[0].evidence],
  ["private source","lists.0.items.0.evidence.visibility",(x:any)=>x.lists[0].items[0].evidence={...evidence,visibility:"private"}],
  ["unsafe attribution","guides.0.evidence.attribution",(x:any)=>x.guides[0].evidence={...evidence,attribution:"<script>no</script>"}],
  ["private URL","lists.0.items.0.evidence.url",(x:any)=>x.lists[0].items[0].evidence={...evidence,url:"https://127.0.0.1/"}],
  ["invented rating","lists.0.items.0.rating",(x:any)=>x.lists[0].items[0].rating=10],
  ["foreign ref","guides.0.sections.0.items.0.itemKey",(x:any)=>x.guides[0].sections[0].items[0].itemKey="foreign"],
  ["foreign list","guides.0.sections.0.items.0.listKey",(x:any)=>x.guides[0].sections[0].items[0].listKey="foreign"],
  ["duplicate item","lists.0.items.1.key",(x:any)=>x.lists[0].items.push(x.lists[0].items[0])],
  ["duplicate list","lists.7.key",(x:any)=>x.lists.push(x.lists[0])],
  ["duplicate guide day","guides.0.sections.1.key",(x:any)=>x.guides[0].sections.push(x.guides[0].sections[0])],
  ["unknown category","lists.0.category",(x:any)=>x.lists[0].category="music"],
  ["unsafe media","lists.0.items.0",(x:any)=>x.lists[0].items[0].mediaIds=["private"]],
  ["flat guide coordinates","guides.0.sections.0.items.2.place.geometry",(x:any)=>x.guides[0].sections[0].items[2].place.geometry={lat:0,lng:0}],
] as const)("blocks %s with a field path",(_,path,change)=>{
  const data=editionFixture();
  change(data);
  const report=validateContent(data);
  expect(report.valid).toBe(false);
  expect(report.errors.some(e=>e.path===path||e.path.startsWith(path+".")),JSON.stringify(report.errors)).toBe(true);
});

it("allows a sourced explicit score for a book but never for a person",()=>{
  const data=editionFixture();
  const rating={value:9,scale:10,kind:"explicit_creator_rating",evidence};
  Object.assign(data.lists[2].items[0],{rating});
  expect(validateContent(data)).toEqual({valid:true,errors:[]});
  Object.assign(data.lists[6].items[0],{rating});
  expect(validateContent(data).errors.map(e=>e.path)).toContain("lists.6.items.0.rating");
});
it("requires evidence on a score even when the recommendation has a source",()=>{
  const data=editionFixture();
  Object.assign(data.lists[2].items[0],{rating:{value:9,scale:10,kind:"explicit_creator_rating"}});
  expect(validateContent(data).errors.map(e=>e.path)).toContain("lists.2.items.0.rating.evidence");
});
it("limits content before parsing and rejects unsupported root keys",()=>{
  expect(validateContent({lists:[],guides:[],ownerId:"foreign"}).valid).toBe(false);
  expect(validateContent({lists:[],guides:[],oversized:"x".repeat(1024*1024)}).errors[0].path).toBe("content");
});

it("checks normalized size after movie defaults are applied",()=>{
  const movie=editionFixture().lists[1];
  const items=Array.from({length:500},(_,i)=>({...movie.items[0],key:"m"+i,note:"x"}));
  const doc={lists:[{...movie,items}],guides:[]};
  let room=1024*1024-Buffer.byteLength(JSON.stringify(doc))-1;
  for (const entry of items) {
    const count=Math.min(room,1999);
    entry.note+="x".repeat(count);
    room-=count;
  }
  expect(room).toBe(0);
  expect(validateContent(doc).errors.map(e=>e.path)).toContain("content");
});
