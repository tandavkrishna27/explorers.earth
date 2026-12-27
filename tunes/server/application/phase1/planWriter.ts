import type {Pool,PoolClient} from "pg";
import type {z} from "zod";
import type {createPlan,updatePlan} from "../../../shared/phase1/planWriter";
import {GUIDE_SECTION_BLOCK_VERSION,GUIDE_SECTION_BLOCK_V3,GUIDE_SECTION_LIMIT,guideCollectionDetailsSchema,guideEmptySectionBlocks,guideReadableBlocksSchema,type GuideDayItem,type GuideStayCheckout} from "../../../shared/explorersGuideContract";
import {assertGuideStayCheckout,attachGuideCover,countGuideSections,createGuideSection,prepareGuideSectionBudget,preserveGuideStayCheckout,syncSectionPhotos,updateGuideSection,writeGuideDetails} from "../../repositories/guideRepository";
import {RecommendationFailure} from "../../repositories/explorersRecommendationRepository";
import {authorize} from "./access";
import {tripExportPlan,tripPlan} from "./tripCopy";
import {TripCopyNeedsReview} from "./tripPlanCopy";
import {emptyGuideDetails,resolveOwnedGuideListItem} from "../guides";
import {readHosted} from "../../publicProfile/publicHostingProjection";
import {readCatalogExperienceTitle} from "./catalog";
import {violatesGuidePublication} from "./guidePublication";
import {CommandError,commandDigest,runCommand,type CommandActor,type CommandTx} from "./command";

type Create=z.output<typeof createPlan>;
type Update=z.output<typeof updatePlan>;
type Change=Update["changes"][number];

const phase1GuideScope="a47a7a69-efe1-4c7f-a11f-ffa72fa15130";

async function guideAccount(db:Pick<Pool,"query">,actor:CommandActor,collectionId?:string){
  const {rows:[owner]}=await db.query<{account_id:string}>("SELECT b.account_id "+
    "FROM initial_account_bindings b JOIN creator_accounts a ON a.id=b.account_id AND a.status='active' "+
    "JOIN account_memberships m ON m.account_id=b.account_id AND m.user_id=b.user_id AND m.role='owner' "+
    "WHERE b.user_id=$1 AND ($2::uuid IS NULL OR EXISTS(SELECT FROM collections c WHERE c.id=$2 "+
    "AND c.account_id=b.account_id AND c.category='guides' AND c.archived_at IS NULL))",[actor.userId,collectionId??null]);
  if(!owner) throw new CommandError("NOT_FOUND");
  return owner.account_id;
}

async function legacyRevision(db:PoolClient,accountId:string){
  const {rows:[row]}=await db.query(
    "SELECT coalesce((SELECT revision FROM account_category_content_state WHERE account_id=$1 AND category='guides'),0)::float8 revision",
    [accountId]);
  return row.revision as number;
}

async function collectionRevision(db:PoolClient,accountId:string,collectionId:string){
  const {rows:[row]}=await db.query(
    "SELECT revision::float8 FROM collections WHERE id=$1 AND account_id=$2 AND category='guides' AND archived_at IS NULL FOR UPDATE",
    [collectionId,accountId]);
  if(!row) throw new CommandError("NOT_FOUND");
  return row.revision as number;
}

function translate(error:unknown):never{
  if(error instanceof TripCopyNeedsReview)throw new CommandError("CONFLICT");
  if(error instanceof RecommendationFailure){
    if(error.code==="STAY_CHECKOUT_CONFLICT")throw new CommandError("STAY_CHECKOUT_CONFLICT");
    const status=error.status;
    if(status===409) throw new CommandError("CONFLICT");
    if(status===404) throw new CommandError("NOT_FOUND");
    throw new CommandError("INVALID_INPUT");
  }
  const code=(error as {code?:string}).code;
  if(code==="P4228") throw new CommandError("MAPPED_STOP_REQUIRED");
  if(code==="23505") throw new CommandError("CONFLICT");
  if(code==="23514"||code==="23503") throw new CommandError("INVALID_INPUT");
  throw error;
}

type Section=Create["sections"][number];
type CopiedRef={localId:string;sourceListId:string|null;sourceRecommendationId:string|null;sourceRequired:boolean};
type OwnedListItem=Extract<GuideDayItem,{kind:"listItem"}>;

function ownedListItems(blocks:unknown):OwnedListItem[]{
  const parsed=guideReadableBlocksSchema.safeParse(blocks);
  return parsed.success&&parsed.data.version==="guide-section-blocks/v3"
    ?parsed.data.items.filter((item):item is OwnedListItem=>item.kind==="listItem"):[];
}

function sameOwnedListItem(a:OwnedListItem,b:OwnedListItem){
  return a.localId===b.localId&&commandDigest({ref:a.ref,snapshot:a.snapshot},{}).equals(commandDigest({ref:b.ref,snapshot:b.snapshot},{}));
}


async function storeSection(tx:CommandTx,actor:CommandActor,accountId:string,collectionId:string,section:Section,existingId?:string,
  copiedRefs:readonly CopiedRef[]=[],allowStandaloneExpenses=true,ownedItems:readonly OwnedListItem[]=[],newId?:string){
  const {client}=tx;
  if(section.blocks.version===GUIDE_SECTION_BLOCK_VERSION){
    const revision=await legacyRevision(client,accountId);
    if(existingId){
      await updateGuideSection(client,collectionId,accountId,revision,existingId,
        {...section,blocks:section.blocks,deferCheckoutValidation:true},allowStandaloneExpenses);
      return existingId;
    }
    return createGuideSection(client,collectionId,accountId,revision,
      {...section,blocks:section.blocks,id:newId,deferCheckoutValidation:true},allowStandaloneExpenses);
  }
  let priorExpenses:Section["blocks"]["budget"]["standalone"];
  let dayTips=section.blocks.dayTips;
  let priorCheckout:GuideStayCheckout[]|undefined;
  if(existingId&&(section.blocks.budget.standalone===undefined||!allowStandaloneExpenses||dayTips===undefined||section.blocks.stay.checkoutDays===undefined)){
    const {rows:[row]}=await client.query(
      "SELECT blocks#>'{budget,standalone}' AS standalone,blocks->'dayTips' AS day_tips,blocks#>'{stay,checkoutDays}' AS checkout_days "+
      "FROM guide_sections WHERE id=$1 AND collection_id=$2 AND account_id=$3",
      [existingId,collectionId,accountId]);
    priorExpenses=row?.standalone??undefined;
    dayTips??=row?.day_tips??undefined;
    priorCheckout=row?.checkout_days??undefined;
  }
  const prepared=preserveGuideStayCheckout(prepareGuideSectionBudget(section.blocks,priorExpenses,allowStandaloneExpenses),priorCheckout);
  const validated=guideReadableBlocksSchema.safeParse(dayTips===undefined?prepared:{...prepared,dayTips});
  if(!validated.success||validated.data.version===GUIDE_SECTION_BLOCK_VERSION) throw new CommandError("INVALID_INPUT");
  const blocks=validated.data;
  if(await countGuideSections(client,collectionId,accountId)>=GUIDE_SECTION_LIMIT&&!existingId)
    throw new CommandError("INVALID_INPUT");
  const current=existingId?await client.query(
    "SELECT local_id,target_id,target_key,source_required FROM guide_entry_refs WHERE section_id=$1 FOR UPDATE",[existingId]):null;
  const prior=new Map(current?.rows.map(row=>[row.local_id,row]));
  const selected=[];
  for(const entry of blocks.items){
    if(entry.kind==="listItem"){
      const trusted=ownedItems.find(item=>sameOwnedListItem(item,entry));
      if(!trusted)throw new CommandError("INVALID_INPUT");
      entry.snapshot=trusted.snapshot;
      continue;
    }
    if(!("targetId" in entry)) continue;
    const saved=prior.get(entry.localId);
    if(saved&&saved.target_key!==entry.targetId) throw new CommandError("INVALID_INPUT");
    if(saved&&(!saved.target_id||saved.source_required)) {
      // Keep the tombstone or source binding and reject attempts to substitute a live snapshot.
      const {rows:[row]}=await client.query("SELECT blocks FROM guide_sections WHERE id=$1",[existingId]);
      const oldEntry=row?.blocks.items.find((item:{localId:string})=>item.localId===entry.localId);
      if(!oldEntry)throw new CommandError("FORBIDDEN");
      const digest=commandDigest(entry,{});
      if(!commandDigest(oldEntry,{}).equals(digest)){
        const placeholder={kind:oldEntry.kind,localId:oldEntry.localId,timeLabel:oldEntry.timeLabel,
          targetId:oldEntry.targetId,snapshot:{title:"Unavailable item"}};
        if(!saved.source_required||!commandDigest(placeholder,{}).equals(digest))
          throw new CommandError("FORBIDDEN");
        entry.snapshot=oldEntry.snapshot;
      }
      selected.push({id:entry.localId,targetId:entry.targetId});
      continue;
    }
    let title:string|undefined;
    if(entry.kind==="list"){
      if(!(await authorize(client,actor,entry.targetId,"read")).allowed) throw new CommandError("NOT_FOUND");
      const {rows:[row]}=await client.query(
        "SELECT title FROM collections WHERE id=(public.phase1_policy('target',$1,$2,$3,NULL)->>'parentId')::uuid",
        [entry.targetId,actor.userId,actor.sessionId]);
      title=row?.title;
    }else if(entry.kind==="experience"){
      title=(await readHosted(client,entry.targetId))?.title;
      if(!title){
        await client.query("SELECT public.phase1_lock_experience($1)",[entry.targetId]);
        title=await readCatalogExperienceTitle(client,entry.targetId);
      }
      if(!title&&saved&&existingId){
        // Keep the trusted snapshot of an already authored catalog entry on unrelated edits.
        // New references still require current eligibility and revoked items stay out of public views.
        const {rows:[previous]}=await client.query(
          "SELECT item FROM public.guide_sections s "+
          "CROSS JOIN LATERAL jsonb_array_elements(s.blocks->'items') item "+
          "JOIN public.experience_entity_details d ON d.target_id=$3 "+
          "WHERE s.id=$1 AND item->>'localId'=$2",[existingId,entry.localId,entry.targetId]);
        if(previous&&commandDigest(previous.item,{}).equals(commandDigest(entry,{}))) title=previous.item.snapshot.title;
      }
    }else {
      const {rows:[row]}=await client.query("SELECT public.phase1_guide_catalog_title($1) AS title",[entry.targetId]);
      title=row?.title;
    }
    if(!title) throw new CommandError("NOT_FOUND");
    entry.snapshot={title};
    selected.push({id:entry.localId,targetId:entry.targetId});
  }
  if(!guideReadableBlocksSchema.safeParse(blocks).success) throw new CommandError("INVALID_INPUT");
  const id=existingId??(await client.query(
    "INSERT INTO guide_sections(collection_id,account_id,display_order,block_version,title,description,blocks,id) "+
    "SELECT $1,$2,coalesce(max(display_order)+1,0),$3,$4,$5,$6,coalesce($7::uuid,gen_random_uuid()) "+
    "FROM guide_sections WHERE collection_id=$1 RETURNING id",
    [collectionId,accountId,blocks.version,section.title,section.description,blocks,newId??null])).rows[0].id as string;
  if(existingId){
    const updated=await client.query("UPDATE guide_sections SET block_version=$4,title=$5,description=$6,blocks=$7,updated_at=now() "+
      "WHERE id=$1 AND collection_id=$2 AND account_id=$3",[id,collectionId,accountId,blocks.version,section.title,section.description,blocks]);
    if(!updated.rowCount) throw new CommandError("NOT_FOUND");
    await client.query("DELETE FROM guide_entry_refs WHERE section_id=$1 AND NOT(local_id=ANY($2::text[]))",[id,selected.map(e=>e.id)]);
  }
  for(const entry of selected){
    if(!prior.has(entry.id)){
      const binding=copiedRefs.find(ref=>ref.localId===entry.id);
      await client.query("INSERT INTO guide_entry_refs(section_id,local_id,target_id,source_list_id,source_recommendation_id,source_required) "+
        "VALUES($1,$2,$3,$4,$5,$6)",[id,entry.id,entry.targetId,binding?.sourceListId??null,
        binding?.sourceRecommendationId??null,binding?.sourceRequired??false]);
    }
  }
  await syncSectionPhotos(client,id,accountId,{...blocks,version:GUIDE_SECTION_BLOCK_VERSION,items:blocks.items.flatMap(item=>"targetId" in item?[]:[item])});
  return id;
}

type CopySource={id:string;revision:number}&({kind:"guide";legacyRevision:number}|{kind:"trip";planRevision:number});

export async function createGuidePlan(pool:Pool,actor:CommandActor,input:Create,requestId:string,copiedFrom?:CopySource,allowStandaloneExpenses=false){
  const accountId=await guideAccount(pool,actor);
  try {
    return await runCommand({
      actor,pool,requestId,payload:copiedFrom??input,scopeId:copiedFrom?.id??phase1GuideScope,operation:copiedFrom?.kind==="trip"?"trip.export":copiedFrom?"guide.copy":"guide.create",
      expectedVersions:{},
      async authorize(client){if(await guideAccount(client,actor)!==accountId)throw new CommandError("NOT_FOUND");},
      async readResult({client},receipt){
        const collectionRevisionNow=await collectionRevision(client,accountId,receipt.resultRef);
        if(collectionRevisionNow!==receipt.revision) throw new CommandError("CONFLICT");
        const {rows}=await client.query("SELECT id FROM guide_sections WHERE collection_id=$1 ORDER BY display_order,id",[receipt.resultRef]);
        return {collectionId:receipt.resultRef,collectionRevision:receipt.revision,affectedSectionIds:rows.map(row=>row.id as string)};
      },
    },{logins:[actor.userId],accounts:[accountId],categories:[{accountId,category:"guides"}]},async tx=>{
      let copiedRefs:readonly CopiedRef[][]=[];
      let copiedIds:readonly string[]=[];
      if(copiedFrom){
        const plan=copiedFrom.kind==="trip"
          ?await tripExportPlan(tx.client,actor,copiedFrom.id,copiedFrom.revision,copiedFrom.planRevision)
          :await tripPlan(tx.client,actor,accountId,{title:input.title,source:{kind:"guide",guideId:copiedFrom.id,
            expectedRevision:copiedFrom.revision,expectedLegacyRevision:copiedFrom.legacyRevision}},true);
        copiedRefs=plan.sections.map(section=>section.references);
        copiedIds=plan.sections.map(section=>section.id);
        input={...input,title:plan.title??input.title,
          details:guideCollectionDetailsSchema.parse({...emptyGuideDetails,...plan.details}),
          sections:plan.sections.map(section=>({title:section.title,description:section.description,blocks:section.blocks}))};
      }
      const collectionId=tx.actionId;
      const stem=input.title.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,150).replace(/-$/,"")||"guide";
      await tx.client.query("INSERT INTO collections(id,account_id,category,title,description,slug,display_order,guide_copy_source_id,guide_is_copy) "+
        "SELECT $1,$2,'guides',$3,$4,$5,coalesce(max(display_order)+1,0),$6,$6::uuid IS NOT NULL FROM collections WHERE account_id=$2 AND category='guides'",
        [collectionId,accountId,input.title,input.description,stem+"-"+collectionId.slice(0,12),copiedFrom?.kind==="guide"?copiedFrom.id:null]);
      const details={...input.details,numberOfDays:input.details.guideType==="itinerary"?input.sections.length:input.details.numberOfDays};
      if(details.guideType==="itinerary"&&(input.sections.length<1||input.sections.length>60)) throw new CommandError("INVALID_INPUT");
      await writeGuideDetails(tx.client,collectionId,accountId,await legacyRevision(tx.client,accountId),details);
      // Attach the owned cover before storing versioned days so the legacy writer's day guard stays in force.
      if(input.coverMediaId) await attachGuideCover(tx.client,collectionId,accountId,await legacyRevision(tx.client,accountId),input.coverMediaId);
      for(const [index,section] of input.sections.entries()){
        await storeSection(tx,actor,accountId,collectionId,section,undefined,copiedRefs[index],
          copiedFrom!==undefined||allowStandaloneExpenses,[],copiedIds[index]);
      }
      await assertGuideStayCheckout(tx.client,collectionId,accountId);
      return {resultRef:collectionId,revision:await collectionRevision(tx.client,accountId,collectionId)};
    });
  }catch(error){return translate(error);}
}

async function storeFirstThemeItem(tx:CommandTx,actor:CommandActor,accountId:string,collectionId:string,
  item:Extract<Change,{type:"firstThemeItem"}>["item"]){
  const {client,actionId:localId}=tx;
  const {rows:[theme]}=await client.query(
    "SELECT 1 FROM guide_collection_details d JOIN collections c ON c.id=d.collection_id "+
    "WHERE d.collection_id=$1 AND d.account_id=$2 AND d.guide_type='collection' AND c.trip_copy IS NULL",
    [collectionId,accountId]);
  if(!theme) throw new CommandError("INVALID_INPUT");
  if(await countGuideSections(client,collectionId,accountId)!==0) throw new CommandError("CONFLICT");

  let entry:Section["blocks"]["items"][number];
  switch(item.kind){
    case "listItem":
      entry=await resolveOwnedGuideListItem(client,accountId,item.ref,localId,item.timeLabel);
      break;
    case "experience":
      // storeSection replaces this value with the title of the eligible source before inserting.
      entry={...item,localId,snapshot:{title:"Unavailable item"}};
      break;
    case "place":
      entry={...item,localId,place:{...item.place,localId}};
      break;
    case "note":
      entry={...item,localId};
      break;
  }
  const blocks={...guideEmptySectionBlocks,version:GUIDE_SECTION_BLOCK_V3,items:[entry]};
  await storeSection(tx,actor,accountId,collectionId,{title:"",description:null,blocks},undefined,[],false,
    entry.kind==="listItem"?[entry]:[]);
}

export async function writePlan(tx:CommandTx,actor:CommandActor,accountId:string,collectionId:string,expected:number,legacyExpected:number,changes:Change[],allowStandaloneExpenses=false){
  const {client}=tx;
  if(changes.some(change=>change.type==="sections"||change.type==="addOwnedListItem"||change.type==="firstThemeItem"||change.type==="setCover")&&changes.length!==1)
    throw new CommandError("INVALID_INPUT");
  const sectionChanges=changes.filter(change=>change.type==="section");
  if(new Set(sectionChanges.map(change=>change.sectionId)).size!==sectionChanges.length)throw new CommandError("INVALID_INPUT");
  if(await collectionRevision(client,accountId,collectionId)!==expected||await legacyRevision(client,accountId)!==legacyExpected)
    throw new CommandError("CONFLICT");
  const priorBySection=new Map<string,OwnedListItem[]>();
  if(sectionChanges.length){
    const {rows}=await client.query<{id:string;blocks:unknown}>(
      "SELECT id,blocks FROM guide_sections WHERE collection_id=$1 AND account_id=$2 AND id=ANY($3::uuid[]) AND archived_at IS NULL",
      [collectionId,accountId,sectionChanges.map(change=>change.sectionId)]);
    for(const row of rows)priorBySection.set(row.id,ownedListItems(row.blocks));
  }
  // A cross-day move removes the matching owned item from its original day in this command.
  const moves=sectionChanges.flatMap(({sectionId,section})=>{
    const retained=new Set(section.blocks.items.map(item=>item.localId));
    return (priorBySection.get(sectionId)??[]).filter(item=>!retained.has(item.localId));
  });
  for(const change of changes){
    if(change.type==="details"){
      await writeGuideDetails(client,collectionId,accountId,await legacyRevision(client,accountId),change.details,true,true);
    }else if(change.type==="title"){
      await client.query("UPDATE collections SET title=$2,description=$3 WHERE id=$1",[collectionId,change.title,change.description]);
    }else if(change.type==="setCover"){
      await attachGuideCover(client,collectionId,accountId,legacyExpected,change.mediaId,true);
    }else if(change.type==="firstThemeItem"){
      await storeFirstThemeItem(tx,actor,accountId,collectionId,change.item);
    }else if(change.type==="addOwnedListItem"){
      const {rows:[row]}=await client.query<{title:string;description:string|null;blocks:unknown}>(
        "SELECT s.title,s.description,s.blocks FROM guide_sections s JOIN collections c ON c.id=s.collection_id "+
        "WHERE s.id=$1 AND s.collection_id=$2 AND s.account_id=$3 AND s.archived_at IS NULL AND c.trip_copy IS NULL FOR UPDATE OF s",
        [change.sectionId,collectionId,accountId]);
      if(!row)throw new CommandError("NOT_FOUND");
      const parsed=guideReadableBlocksSchema.safeParse(row.blocks);
      if(!parsed.success||parsed.data.version!=="guide-section-blocks/v3")throw new CommandError("INVALID_INPUT");
      const item=await resolveOwnedGuideListItem(client,accountId,change,tx.actionId,change.timeLabel);
      const items=[...parsed.data.items];
      items.splice(Math.min(change.at??items.length,items.length),0,item);
      await storeSection(tx,actor,accountId,collectionId,{...row,blocks:{...parsed.data,items}},change.sectionId,[],allowStandaloneExpenses,
        [...ownedListItems(parsed.data),item]);
    }else if(change.type==="section"){
      const {section,sectionId}=change;
      const retained=[...(priorBySection.get(sectionId)??[])];
      for(const item of ownedListItems(section.blocks)){
        if(retained.some(previous=>sameOwnedListItem(previous,item)))continue;
        const at=moves.findIndex(previous=>sameOwnedListItem(previous,item));
        if(at>=0)retained.push(...moves.splice(at,1));
      }
      await storeSection(tx,actor,accountId,collectionId,section,sectionId,[],allowStandaloneExpenses,retained);
    }else{
      const existing=(await client.query<{id:string;blocks:unknown}>(
        "SELECT id,blocks FROM guide_sections WHERE collection_id=$1 AND account_id=$2 AND archived_at IS NULL ORDER BY display_order,id FOR UPDATE",
        [collectionId,accountId])).rows;
      const existingIds=new Set(existing.map(row=>row.id));
      const requestedIds=change.sections.flatMap(section=>section.id?[section.id]:[]);
      if(new Set(requestedIds).size!==requestedIds.length||requestedIds.some(id=>!existingIds.has(id))||
        change.sections.some(section=>section.copyFromId&&!existingIds.has(section.copyFromId)))throw new CommandError("CONFLICT");
      if(change.sections.length>GUIDE_SECTION_LIMIT)throw new CommandError("INVALID_INPUT");
      const ordered:string[]=[];
      for(const section of change.sections){
        let copiedRefs:CopiedRef[]=[];
        let blocks=section.blocks;
        let newId:string|undefined;
        if(section.copyFromId){
          const source=existing.find(row=>row.id===section.copyFromId);
          const sourceBlocks=source&&guideReadableBlocksSchema.safeParse(source.blocks);
          const destination=guideReadableBlocksSchema.safeParse(section.blocks);
          if(!sourceBlocks||!sourceBlocks.success||!destination.success)throw new CommandError("CONFLICT");
          const duplicateId=globalThis.crypto.randomUUID();
          newId=duplicateId;
          const checkoutDays=sourceBlocks.data.stay.checkoutDays?.filter(checkout=>
            blocks.stay.accommodations.some(stay=>stay.localId===checkout.localId));
          if(checkoutDays)blocks={...blocks,stay:{...blocks.stay,
            checkoutDays:checkoutDays.map(checkout=>({...checkout,
              sectionId:checkout.sectionId===section.copyFromId?duplicateId:checkout.sectionId,
            }))}};
          if(sourceBlocks.data.dayTips)blocks={...blocks,
            dayTips:sourceBlocks.data.dayTips.map(tip=>({...tip,localId:globalThis.crypto.randomUUID()}))};
          const sourceRefs=(await client.query<{local_id:string;target_id:string;source_list_id:string|null;source_recommendation_id:string|null;source_required:boolean}>(
            "SELECT local_id,target_id,source_list_id,source_recommendation_id,source_required FROM guide_entry_refs WHERE section_id=$1 ORDER BY local_id",
            [section.copyFromId])).rows;
          const byLocal=new Map(sourceRefs.map(ref=>[ref.local_id,ref]));
          const oldEntries=sourceBlocks.data.items.filter(item=>"targetId" in item) as {kind:string;localId:string;targetId:string}[];
          const newEntries=destination.data.items.filter(item=>"targetId" in item) as {kind:string;localId:string;targetId:string}[];
          if(oldEntries.length!==newEntries.length)throw new CommandError("INVALID_INPUT");
          if(newEntries.some(entry=>!oldEntries.some(original=>original.localId===entry.localId&&
            original.targetId===entry.targetId&&original.kind===entry.kind)))throw new CommandError("INVALID_INPUT");
          copiedRefs=newEntries.flatMap(entry=>{
            const original=oldEntries.find(candidate=>candidate.localId===entry.localId)!;
            const binding=byLocal.get(original.localId);
            if(!binding)throw new CommandError("CONFLICT");
            return [{localId:entry.localId,sourceListId:binding.source_list_id,
              sourceRecommendationId:binding.source_recommendation_id,sourceRequired:binding.source_required}];
          });
        }
        const previous=existing.find(row=>row.id===(section.id??section.copyFromId));
        ordered.push(await storeSection(tx,actor,accountId,collectionId,
          {title:section.title,description:section.description,blocks},section.id,copiedRefs,allowStandaloneExpenses,ownedListItems(previous?.blocks),newId));
      }
      await client.query("DELETE FROM guide_sections WHERE collection_id=$1 AND account_id=$2 AND NOT(id=ANY($3::uuid[]))",
        [collectionId,accountId,ordered]);
      if(ordered.length)await client.query("UPDATE guide_sections s SET display_order=o.ordinal-1,updated_at=now() "+
        "FROM unnest($3::uuid[]) WITH ORDINALITY AS o(id,ordinal) WHERE s.id=o.id AND s.collection_id=$1 AND s.account_id=$2",
        [collectionId,accountId,ordered]);
      const {rows:[detail]}=await client.query("SELECT guide_type FROM guide_collection_details WHERE collection_id=$1 AND account_id=$2 FOR UPDATE",
        [collectionId,accountId]);
      if(detail?.guide_type==="itinerary"){
        if(ordered.length<1)throw new CommandError("INVALID_INPUT");
        await client.query("UPDATE guide_collection_details SET number_of_days=$3 WHERE collection_id=$1 AND account_id=$2",
          [collectionId,accountId,ordered.length]);
      }
    }
  }
  if(changes.some(change=>change.type==="section"||change.type==="sections"))await assertGuideStayCheckout(client,collectionId,accountId);
  const invalidPublication=await violatesGuidePublication(client,collectionId,actor.userId,actor.sessionId);
  if(invalidPublication===null)throw new CommandError("NOT_FOUND");
  if(invalidPublication)throw new CommandError("MAPPED_STOP_REQUIRED");
  const {rows:[result]}=await client.query("UPDATE collections SET revision=revision+1,updated_at=now() WHERE id=$1 RETURNING revision::float8",[collectionId]);
  return result.revision as number;
}

export async function updateGuidePlan(pool:Pool,actor:CommandActor,collectionId:string,input:Update,requestId:string,allowStandaloneExpenses=false){
  const accountId=await guideAccount(pool,actor,collectionId);
  const addsFirstThemeItem=input.changes[0]?.type==="firstThemeItem";
  const replacesSections=input.changes.some(change=>change.type==="sections");
  const affectedSectionIds=[...new Set(input.changes.flatMap(change=>change.type==="section"||change.type==="addOwnedListItem"?[change.sectionId]:
    change.type==="sections"?change.sections.flatMap(section=>section.id?[section.id]:[]):[]))];
  try {
    return await runCommand({
      actor,pool,requestId,scopeId:collectionId,operation:"guide.plan.edit",payload:input,
      expectedVersions:{collection:input.expectedRevision},
      async authorize(client){
        if(await guideAccount(client,actor,collectionId)!==accountId) throw new CommandError("NOT_FOUND");
      },
      async readResult({client,actionId},receipt){
        if(await collectionRevision(client,accountId,collectionId)!==receipt.revision) throw new CommandError("CONFLICT");
        if(addsFirstThemeItem){
          const {rows:[section]}=await client.query<{id:string}>(
            "SELECT id FROM guide_sections WHERE collection_id=$1 AND account_id=$2 AND archived_at IS NULL "+
            "AND blocks#>>'{items,0,localId}'=$3",[collectionId,accountId,actionId]);
          if(!section) throw new CommandError("CONFLICT");
          return {collectionId,collectionRevision:receipt.revision,affectedSectionIds:[section.id]};
        }
        if(replacesSections){
          const {rows}=await client.query("SELECT id FROM guide_sections WHERE collection_id=$1 ORDER BY display_order,id",[collectionId]);
          return {collectionId,collectionRevision:receipt.revision,affectedSectionIds:rows.map(row=>row.id as string)};
        }
        return {collectionId,collectionRevision:receipt.revision,affectedSectionIds};
      }
    },{logins:[actor.userId],accounts:[accountId],categories:[{accountId,category:"guides"}]},async tx=>{
      const revision=await writePlan(tx,actor,accountId,collectionId,input.expectedRevision,input.expectedLegacyRevision,input.changes,allowStandaloneExpenses);
      return {resultRef:collectionId,revision};
    });
  }catch(error){return translate(error);}
}

export async function copyGuide(pool:Pool,actor:CommandActor,id:string,revision:number,legacyRevision:number,requestId:string){
  const result=await createGuidePlan(pool,actor,{title:"Guide",description:null,sections:[],details:emptyGuideDetails},
    requestId,{kind:"guide",id,revision,legacyRevision});
  return {draftId:result.collectionId};
}

export async function exportTripGuide(pool:Pool,actor:CommandActor,id:string,revision:number,planRevision:number,requestId:string){
  const result=await createGuidePlan(pool,actor,{title:"Trip",description:null,sections:[],details:emptyGuideDetails},
    requestId,{kind:"trip",id,revision,planRevision});
  return {draftId:result.collectionId};
}
