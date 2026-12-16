import type {Pool} from "pg";
import {guideReadableBlocksSchema,GUIDE_SECTION_BLOCK_VERSION} from "../shared/explorersGuideContract";

type Finding={guideId:string;sectionId:string;reason:string};

export async function qualifyGuideV3(pool:Pick<Pool,"connect">){
  const client=await pool.connect();
  const findings:Finding[]=[];
  let after:string|null=null;
  let examined=0;
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    for(;;){
      const {rows}=await client.query<{id:string;collection_id:string;blocks:unknown;block_version:string}>(
        "SELECT id,collection_id,blocks,block_version FROM guide_sections "+
        "WHERE ($1::uuid IS NULL OR id>$1) ORDER BY id LIMIT 100",[after]);
      if(!rows.length) break;
      for(const row of rows){
        examined++;
        const parsed=guideReadableBlocksSchema.safeParse(row.blocks);
        const reason=!parsed.success?"invalid-block"
          :parsed.data.version!==row.block_version?"version-mismatch"
          :row.block_version===GUIDE_SECTION_BLOCK_VERSION&&parsed.data.items.some(item=>item.kind==="listItem")
            ?"legacy-membership-needs-resolution":null;
        if(reason) findings.push({guideId:row.collection_id,sectionId:row.id,reason});
      }
      after=rows[rows.length-1].id;
    }
    await client.query("COMMIT");
    return {examined,findings};
  }catch(error){
    await client.query("ROLLBACK");
    throw error;
  }finally{
    client.release();
  }
}
