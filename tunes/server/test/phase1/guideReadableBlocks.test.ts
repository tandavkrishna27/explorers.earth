import {randomUUID} from "node:crypto";
import {expect,it} from "vitest";
import {GUIDE_SECTION_BLOCK_V3,guideEmptySectionBlocks,guideReadableBlocksSchema,guideSectionBlocksSchema} from "../../../shared/explorersGuideContract";
import {prepareGuideSectionBudget,toPlanSectionDto} from "../../repositories/guideRepository";

it("reads v2 and v3 with exact clock labels and keeps legacy writes v2-only",()=>{
 const entry={kind:"experience",timeLabel:"06:15",localId:"stop",targetId:randomUUID(),snapshot:{title:"Sunrise hike"}};
 const blocks={...guideEmptySectionBlocks,version:GUIDE_SECTION_BLOCK_V3,items:[entry]};
 expect(guideReadableBlocksSchema.parse(blocks).items).toEqual([entry]);
 expect(guideReadableBlocksSchema.parse(guideEmptySectionBlocks)).toEqual(guideEmptySectionBlocks);
 expect(guideSectionBlocksSchema.safeParse(blocks).success).toBe(false);
});

it("unknown_version_is_recoverable and row and payload versions must match",()=>{
 const row={blocks:guideEmptySectionBlocks,block_version:GUIDE_SECTION_BLOCK_V3};
 expect(()=>toPlanSectionDto(row)).toThrow(expect.objectContaining({status:422,code:"UNSUPPORTED_GUIDE_VERSION"}));
 expect(()=>toPlanSectionDto({...row,blocks:{...guideEmptySectionBlocks,version:"future"}}))
  .toThrow(expect.objectContaining({status:422,code:"UNSUPPORTED_GUIDE_VERSION"}));
});

it("reads a standalone expense without a linked entry and rejects duplicate IDs or fractional JPY",()=>{
 const expense={localId:"city-fee",name:"City fee",budgetAmount:"0",budgetCurrency:"JPY"};
 const blocks={...guideEmptySectionBlocks,budget:{entries:[],standalone:[expense]}};
 expect(guideSectionBlocksSchema.parse(blocks)).toEqual(blocks);
 expect(()=>prepareGuideSectionBudget(blocks,undefined,false)).toThrow("Standalone Guide expenses are unavailable");
 expect(prepareGuideSectionBudget(guideEmptySectionBlocks,[expense],false)).toEqual(blocks);
 expect(prepareGuideSectionBudget(blocks,[{budgetCurrency:"JPY",name:"City fee",localId:"city-fee",budgetAmount:"0"}],false))
  .toEqual(blocks);
 const removal={...blocks,budget:{entries:[],standalone:[]}};
 expect(()=>prepareGuideSectionBudget(removal,[expense],false)).toThrow("Standalone Guide expenses are unavailable");
 expect(prepareGuideSectionBudget(removal,[expense],true)).toEqual(guideEmptySectionBlocks);
 expect(prepareGuideSectionBudget(removal,undefined,false)).toEqual(guideEmptySectionBlocks);
 expect(guideSectionBlocksSchema.safeParse({...blocks,budget:{entries:[],standalone:[expense,expense]}}).success).toBe(false);
 expect(guideSectionBlocksSchema.safeParse({
  ...blocks,budget:{entries:[],standalone:[{...expense,budgetAmount:"0.001"}]},
 }).success).toBe(false);
});
