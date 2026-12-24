export function parseDestinationCoordinates(value:string):{lat:number;lng:number}|null{
  const match=/^\s*(-?(?:\d+(?:\.\d+)?|\.\d+))\s*,\s*(-?(?:\d+(?:\.\d+)?|\.\d+))\s*$/.exec(value);
  if(!match)return null;
  const lat=Number(match[1]),lng=Number(match[2]);
  return Number.isFinite(lat)&&Number.isFinite(lng)&&Math.abs(lat)<=90&&Math.abs(lng)<=180?{lat,lng}:null;
}

export type DestinationCoordinates={lat:number;lng:number};
export function requestCurrentCoordinates():Promise<DestinationCoordinates>{
 return new Promise((resolve,reject)=>{
  if(!navigator.geolocation){reject(Object.assign(new Error("Location is unavailable in this browser."),{code:2}));return;}
  navigator.geolocation.getCurrentPosition(position=>resolve({lat:position.coords.latitude,lng:position.coords.longitude}),error=>reject(error),
   {enableHighAccuracy:true,timeout:10000});
 });
}
export function formatDestinationCoordinates(point:DestinationCoordinates){return `${point.lat.toFixed(6)}, ${point.lng.toFixed(6)}`;}
