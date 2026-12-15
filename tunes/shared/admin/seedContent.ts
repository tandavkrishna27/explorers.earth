import { z } from "zod/v3";
import { createCollectionSchema, recommendationCategorySchema } from "../explorersContract";
import { GUIDE_DAY_ITEM_LIMIT, GUIDE_SECTION_LIMIT, guideTimeLabelSchema } from "../explorersGuideContract";
import { seedEntitySchema } from "./seedRecommendation";
import { isPublicSeedUrl } from "./seedEvidence";

const key = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/);
const plain = (max:number) => z.string().trim().min(1).max(max)
  .refine(value => !/[<>\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value),"Expected plain text");
const evidence = z.object({
  url:z.string().max(2048).refine(isPublicSeedUrl,"Expected a public HTTPS source"),
  visibility:z.literal("public"),
  attribution:plain(200),
}).strict();

const item = z.object({
  key, entity:seedEntitySchema, evidence, note:plain(2000).optional(),
  // Never treat a provider aggregate as the creator's own rating.
  rating:z.object({value:z.number().int().min(1).max(10),scale:z.literal(10),
    kind:z.literal("explicit_creator_rating"),evidence}).strict().optional(),
}).strict();
const metadata = {
  key, title:plain(200), slug:z.string().max(200).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
  description:plain(5000).optional(),
};
const list = z.object({...metadata, category:recommendationCategorySchema,
  items:z.array(item).max(500),
}).strict();

const entry = {key, timeLabel:guideTimeLabelSchema.optional()};
const coordinate=(max:number)=>z.number().finite().min(-max).max(max);
const dayItem = z.discriminatedUnion("kind",[
  z.object({...entry, kind:z.literal("listItem"),listKey:key,itemKey:key}).strict(),
  z.object({...entry, kind:z.literal("note"),text:plain(2000),evidence}).strict(),
  z.object({...entry, kind:z.literal("place"),evidence,place:z.object({
    placeId:z.string().regex(/^[A-Za-z0-9_-]{10,200}$/),name:plain(500),
    formattedAddress:plain(1000).optional(),tips:plain(4000).optional(),
    geometry:z.object({location:z.object({lat:coordinate(90),lng:coordinate(180)}).strict()}).strict().optional(),
  }).strict()}).strict(),
]);
const guide = z.object({...metadata,evidence,sections:z.array(z.object({
  key,title:plain(200),description:plain(20000).optional(),items:z.array(dayItem).max(GUIDE_DAY_ITEM_LIMIT),
}).strict()).min(1).max(GUIDE_SECTION_LIMIT)}).strict();

// Array order is authoritative. Keys refer only to elements in this document.
export const seedContentSchema=z.object({lists:z.array(list).max(100),guides:z.array(guide).max(100)})
  .strict().superRefine(({lists,guides},ctx)=>{
    type Path=(number|string)[];
    const fail=(path:Path,message:string)=>ctx.addIssue({code:"custom",path,message});
    const unique=(seen:Set<string>,value:string,path:Path)=>{
      if (seen.has(value)) fail(path,"Duplicate key or slug");
      seen.add(value);
    };
    const keys=new Set<string>(),slugs=new Set<string>();
    const members=new Map<string,Set<string>>();
    for(const [type,rows] of [["lists",lists],["guides",guides]] as const){
      rows.forEach((row,i)=>{
        const category="category" in row ? row.category : "guides";
        unique(keys,row.key,[type,i,"key"]);
        unique(slugs,category+"/"+row.slug,[type,i,"slug"]);
        const {title,slug,description}=row;
        const parsed=createCollectionSchema.safeParse({title,slug,description,category});
        if (!parsed.success) fail([type,i],"Invalid collection metadata");
      });
    }
    lists.forEach((row,i)=>{
      const ids=new Set<string>();
      members.set(row.key,ids);
      row.items.forEach((value,j)=>{
        unique(ids,value.key,["lists",i,"items",j,"key"]);
        if (value.entity.category==="people" && value.rating) fail(["lists",i,"items",j,"rating"],"People are not rated");
        if(value.entity.category!==row.category) fail(["lists",i,"items",j,"entity","category"],"Category differs from list");
      });
    });
    guides.forEach((row,i)=>{
      const sections=new Set<string>();
      row.sections.forEach((section,j)=>{
        const base=["guides",i,"sections",j];
        unique(sections,section.key,[...base,"key"]);
        const entries=new Set<string>();
        section.items.forEach((value,k)=>{
          const path=[...base,"items",k];
          unique(entries,value.key,[...path,"key"]);
          if(value.kind!=="listItem") return;
          const ids=members.get(value.listKey);
          if(!ids) fail([...path,"listKey"],"List outside this edition");
          else if(!ids.has(value.itemKey)) fail([...path,"itemKey"],"Item outside this list");
        });
      });
    });
  });

export type SeedContent = z.input<typeof seedContentSchema>;
export type ValidationReport = {valid:boolean;errors:{path:string;message:string}[]};
