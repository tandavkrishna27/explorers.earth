import {request} from "../../Phase1/shareEntry";
import {GUIDE_SECTION_BLOCK_V3,guideEmptySectionBlocks,guideJourneySnapshotSchema} from "../../../../../tunes/shared/explorersGuideContract";
import {explorersApiClient} from '../../../lib/explorersApiClient';
import {GuidesClient, type GuideSectionDraft} from './guidesClient';
import {toCanonicalSectionBlocks} from './guidesViewModel';
import type {GuideCollectionDetails} from '../../../../../tunes/shared/explorersGuideContract';

// Ticket 5.3. Creating a guide.
//
// Strapi did this as one createGuide mutation with every field on it, then a separate
// createGuideSection per day, each needing the guide's internal numeric id fetched over
// REST first. Canonically a guide is a collection plus an aggregate, so creation is a
// collection create followed by writes against the guide it produced.
//
// That ordering is not an inconvenience to paper over. The collection is what makes the
// guide exist, be listed, be ordered and be archived; its details and sections are content
// written into it afterwards, at a revision that only exists once it does. A single
// "create everything" call would have to invent a revision for content that has no guide
// yet.
//
// What this means for a partial failure is stated plainly rather than hidden: if the
// collection is created and a later step fails, the guide exists as a draft with whatever
// was written before the failure. That is recoverable - the creator sees a draft guide and
// can finish it - and it is strictly better than the Strapi path, where a failed section
// create left a guide whose days were silently missing with no error surfaced per day.

const key = () => crypto.randomUUID();

/** Lowercase, hyphenated, and unique enough to not collide with the owner's other guides. */
export function guideSlug(title: string): string {
 const base = title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
 // The slug column requires ^[a-z0-9]+(-[a-z0-9]+)*$, so a title of only punctuation or
 // non-Latin script would produce an empty string and be refused.
 const stem = base.length > 0 ? base : 'guide';
 return `${stem}-${crypto.randomUUID().slice(0, 8)}`;
}

export type NewGuide = {
 title: string;
 description: string | null;
 details: GuideCollectionDetails;
 /** Each day or stop, in order. */
 sections: GuideSectionDraft[];
 cover: File | null;
};

export type CreatedGuide = {collectionId: string};

/**
 * Creates a guide and everything in it.
 *
 * Returns the collection id, which is the guide's id everywhere else in the app.
 */
export async function createGuide(input: NewGuide, signal?: AbortSignal): Promise<CreatedGuide> {
 const collection = await explorersApiClient.createMyCollection({
  category: 'guides', title: input.title, slug: guideSlug(input.title),
  ...(input.description === null ? {} : {description: input.description}),
 } as never, key(), signal);

 // Re-read rather than deriving a revision from the create response: the guide's revision
 // is the category content revision, which the create itself moved.
 let observation = await GuidesClient.observeWholeGuide(collection.id, signal);
 observation = await GuidesClient.writeDetails(GuidesClient.prepareIntent(observation), input.details, signal);

 for (const section of input.sections) {
  // Appended in order, each against the revision the previous write produced.
  observation = await GuidesClient.addSection(GuidesClient.prepareIntent(observation), section, undefined, signal);
 }

 if (input.cover) await GuidesClient.attachCover(GuidesClient.prepareIntent(observation), input.cover, signal);

 return {collectionId: collection.id};
}

export type NewTrip = {title: string; days: number; theme?:boolean; startDate: string | null; tags: string[];
 destination: {name: string; address: string | null; placeId: string | null; lat: number | null; lng: number | null} | null;
 route?:{name:string;address:string|null;placeId:string|null;lat:number|null;lng:number|null}[]};

function routeSnapshot(route:NonNullable<NewTrip["route"]>){
 if(route.length<2||route.length>20||route.some(stop=>!stop.name.trim()))throw Error("A route needs at least two named destinations");
 const stop=(value:typeof route[number])=>({Place_Id:value.placeId??value.name.trim(),Place_Name:value.name.trim(),
  Place_Address:value.address??"",Geometry:value.lat===null||value.lng===null?null:{lat:value.lat,lng:value.lng}});
 return guideJourneySnapshotSchema.parse({starting:stop(route[0]),ending:stop(route[route.length-1]),
  intermediateCities:route.slice(1,-1).map((entry,index)=>({...stop(entry),id:"route-"+(index+1),hasDate:false})),isMultiCity:true});
}

/** Create a private draft with the ordinary itinerary's empty days and selected metadata. */
export async function createTripGuide(input: NewTrip, signal?: AbortSignal, commandKey:string=key()): Promise<CreatedGuide> {
 const route=input.route?.length?routeSnapshot(input.route):undefined;
 if(import.meta.env.VITE_PHASE1_GUIDE_WRITER==="true"){
  if(!input.theme&&(!Number.isInteger(input.days)||input.days<1||input.days>60)) throw Error("Invalid Guide length");
  const place=input.destination ? {...input.destination,rating:null,ratingsCount:null}
    : {name:null,address:null,placeId:null,rating:null,ratingsCount:null,lat:null,lng:null};
  return request("guides",{
    title:input.title,description:null,
    details:{guideType:input.theme?"collection":"itinerary",multiCity:!!route,numberOfDays:input.theme?null:input.days,estimatedBudget:null,
      budgetCurrency:null,budgetEstimatePublic:false,publicSections:{transport:true,stay:true,tips:true},budgetType:null,budgetTier:null,startDate:input.startDate,bestTimeToVisit:[],
      categories:[],tags:input.tags,tipsNotes:null,place:route??place,locationEntityId:null},
    sections:Array.from({length:input.theme?0:input.days},()=>({title:"",description:null,
      blocks:{...guideEmptySectionBlocks,version:GUIDE_SECTION_BLOCK_V3}})),
  },undefined,"POST",commandKey);
 }
 const collection = await explorersApiClient.createMyCollection({category: 'guides', title: input.title, slug: guideSlug(input.title)} as never, key(), signal);
 let observation = await GuidesClient.observeWholeGuide(collection.id, signal);
 observation = await GuidesClient.writeDetails(GuidesClient.prepareIntent(observation), {
  guideType: 'itinerary', multiCity: !!route, numberOfDays: input.days, estimatedBudget: null, budgetCurrency: null,budgetEstimatePublic:false,
  publicSections:{transport:true,stay:true,tips:true},budgetType: null,
  budgetTier: null, startDate: input.startDate, bestTimeToVisit: [], categories: [], tags: input.tags, tipsNotes: null,
  place: route??(input.destination ? {name: input.destination.name, address: input.destination.address, placeId: input.destination.placeId,
   rating: null, ratingsCount: null, lat: input.destination.lat, lng: input.destination.lng} : {}),
  locationEntityId: null,
 }, signal);
 for (let i = 0; i < input.days; i += 1)
  observation = await GuidesClient.run(GuidesClient.prepareIntent(observation),
   (id, revision, k, s) => explorersApiClient.addMyGuideDay(id, {revision}, k, s), signal);
 return {collectionId: collection.id};
}

/** A day or stop, from the shapes the create wizard holds in state. */
export function guideSectionDraft(input: {
 title: string; description: string | null;
 Timeline?: unknown; Transport?: unknown; Stay?: unknown;
 Recommendation_Activity?: unknown; Budget?: unknown; Map_Details?: unknown;
 Packing_List?: unknown; Pre_Tasks?: unknown; Section_tags?: unknown;
}): GuideSectionDraft {
 return {
  title: input.title,
  description: input.description,
  blocks: toCanonicalSectionBlocks(input as never),
 };
}
