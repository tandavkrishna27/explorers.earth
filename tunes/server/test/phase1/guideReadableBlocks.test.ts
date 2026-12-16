import {randomUUID} from "node:crypto";
import {expect,it} from "vitest";
import {GUIDE_SECTION_BLOCK_V3,guideEmptySectionBlocks,guideReadableBlocksSchema,guideSectionBlocksSchema} from "../../../shared/explorersGuideContract";
import {toPlanSectionDto} from "../../repositories/guideRepository";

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
