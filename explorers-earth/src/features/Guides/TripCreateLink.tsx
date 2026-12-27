import {useEffect,useRef} from "react";
import {Link,type LinkProps,useLocation} from "react-router-dom";
import {restoreFocus} from "../../hooks/useDialogA11y";

const guidesPath="/recommendations/guides";
export const tripListingPath=guidesPath+"/trips";
export const createTripPath=tripListingPath+"?new=1";

type GuideTab="plan"|"map"|"trips"|"share"|"manage";
type TripCreationOrigin={kind:"guides"|"trips"}|{
  kind:"guide";guideId:string;tab:GuideTab;trigger:"guide-cover"|"guide-trips";
};

export function tripCreationReturn(locationState:unknown){
  const {tripCreateOrigin:origin}=locationState as {tripCreateOrigin?:Partial<TripCreationOrigin>}??{};
  if(origin?.kind==="guides"||origin?.kind==="trips"){
    return {path:origin.kind==="guides"?guidesPath:tripListingPath,state:{tripCreateReturnFocus:origin.kind}};
  }
  if(origin?.kind==="guide"&&typeof origin.guideId==="string"&&/^[a-z0-9_-]{1,100}$/i.test(origin.guideId)&&origin.guideId!=="trips"&&
    (origin.tab==="plan"||origin.tab==="map"||origin.tab==="trips"||origin.tab==="share"||origin.tab==="manage")&&
    (origin.trigger==="guide-cover"||origin.trigger==="guide-trips"&&origin.tab==="trips")){
    return {path:guidesPath+"/"+origin.guideId,state:{tab:origin.tab,tripCreateReturnFocus:origin.trigger}};
  }
  return {path:tripListingPath,state:null};
}

export function TripCreateLink({origin,...props}:Omit<LinkProps,"to"|"state">&{origin:TripCreationOrigin}){
  const location=useLocation();
  const link=useRef<HTMLAnchorElement>(null);
  const focusKey=origin.kind==="guide"?origin.trigger:origin.kind;
  const shouldFocus=(location.state as {tripCreateReturnFocus?:string}|null)?.tripCreateReturnFocus===focusKey;
  useEffect(()=>{
    if(shouldFocus&&link.current)restoreFocus(link.current);
  },[location.key,shouldFocus]);
  const to=origin.kind==="guide"?tripListingPath+"?guide="+encodeURIComponent(origin.guideId):createTripPath;
  return <Link {...props} ref={link} to={to} state={{tripCreateOrigin:origin}}/>;
}
