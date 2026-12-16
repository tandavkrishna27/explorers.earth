import {containsPoint,type ExploreBounds} from "./explore";

type Anchor={targetId:string;latitude:number;longitude:number};
type Group={id:string;latitude:number;longitude:number;targetIds:string[]};

const maxMercatorLatitude=85.05112878;
const radians=Math.PI/180;
function projectedY(latitude:number){
  const clamped=Math.max(-maxMercatorLatitude,Math.min(maxMercatorLatitude,latitude));
  const y=Math.log(Math.tan(Math.PI/4+clamped*radians/2));
  return (1-y/Math.PI)/2;
}

export function groupExploreAnchors(anchors:readonly Anchor[],bounds:ExploreBounds,zoom:number):Group[]{
  if(!Number.isFinite(zoom)||zoom<0||zoom>24)throw new RangeError("Invalid Explore zoom");
  const tiles=2**Math.floor(zoom);
  const gridSize=tiles*4;
  const groups=new Map<string,{anchor:Anchor;targetIds:Set<string>}>();
  for(const anchor of anchors){
    if(!containsPoint(bounds,anchor))continue;
    const longitude=((anchor.longitude+180)%360+360)%360-180;
    const x=Math.floor((longitude+180)/360*gridSize);
    const y=Math.max(0,Math.min(gridSize-1,Math.floor(projectedY(anchor.latitude)*gridSize)));
    const key=[Math.floor(zoom),x,y].join("/");
    let group=groups.get(key);
    if(!group){
      group={anchor:{...anchor,longitude},targetIds:new Set()};
      groups.set(key,group);
    }
    const previous=group.anchor;
    if(anchor.latitude<previous.latitude||(anchor.latitude===previous.latitude&&longitude<previous.longitude))
      group.anchor={...anchor,longitude};
    group.targetIds.add(anchor.targetId);
  }
  return [...groups].sort(([a],[b])=>a.localeCompare(b)).map(([id,group])=>({
    id,latitude:group.anchor.latitude,longitude:group.anchor.longitude,targetIds:[...group.targetIds].sort()
  }));
}
