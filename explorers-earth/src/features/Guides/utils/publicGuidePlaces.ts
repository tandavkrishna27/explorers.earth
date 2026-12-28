import {publicJourneyDestinations} from "../../shared/publicJourneyCoverMetadata";

function record(value:unknown):Record<string,unknown>|undefined {
  return value&&typeof value==="object"&&!Array.isArray(value)?value as Record<string,unknown>:undefined;
}

export function publicGuidePlaceDetails(value:unknown){
  try {
    return record(typeof value==="string"?JSON.parse(value):value);
  }catch{
    return undefined;
  }
}

export function publicGuidePlaceNames(details:Record<string,unknown>|undefined):string[]{
  if(!details)return [];
  const places=details.isMultiCity===true?[
    details.starting??details.departure??details.from,
    ...(Array.isArray(details.intermediateCities)?details.intermediateCities:[]),
    details.ending??details.arrival??details.to,
  ]:[details];
  return publicJourneyDestinations(places.flatMap(place=>{
    const location=record(place);
    if(!location)return [];
    return [location.Place_Name,location.Place_Address]
      .find((label):label is string=>typeof label==="string"&&!!label.trim())??[];
  }));
}
