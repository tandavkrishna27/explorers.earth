export function tripTimeZoneOptions(current?:string){
  let zones:string[]=[];
  try{zones=(Intl as typeof Intl&{supportedValuesOf?:(key:"timeZone")=>string[]}).supportedValuesOf?.("timeZone")??[];}catch{zones=[];}
  if(!zones.length)zones=["UTC","America/Los_Angeles","America/New_York","Europe/London","Asia/Makassar","Asia/Tokyo"];
  const unique=new Set(zones);
  if(current)unique.add(current);
  return [...unique].sort((a,b)=>a.localeCompare(b));
}

export function browserTimeZone(zone=Intl.DateTimeFormat().resolvedOptions().timeZone){
  return zone||"UTC";
}
