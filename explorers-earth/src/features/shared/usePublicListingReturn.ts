import {useCallback,useEffect,useState,type MouseEvent} from "react";
import {useLocation,useNavigationType} from "react-router-dom";

type ListingVisit<View>={
  entry:string;
  pathname:string;
  cardId:string;
  top:number;
  loaded:number;
  view:View;
};
export type PublicListingHistory<View>={last?:ListingVisit<View>};

// The history entry remembers presentation state only. Cards always come from
// the route's current public listing, so removed records cannot be restored.
export function usePublicListingReturn<View>(history:PublicListingHistory<View>){
  const {key,pathname}=useLocation();
  const navigation=useNavigationType();
  const [pending,setPending]=useState(()=>navigation==="POP"&&history.last?.entry===key&&
    history.last.pathname===pathname?history.last:undefined);
  const done=useCallback(()=>setPending(undefined),[]);
  function remember(event:MouseEvent<HTMLAnchorElement>,loaded:number,view:View){
    if(event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
    history.last={entry:key,pathname,cardId:event.currentTarget.id,top:event.currentTarget.getBoundingClientRect().top,loaded,view};
  }
  return {pending,done,remember};
}

export function useRestorePublicListingCard<View>(pending:ListingVisit<View>|undefined,done:()=>void,{
  loading,failed,loaded,loadMore,
}:{
  loading:boolean;failed:boolean;loaded:number;loadMore?:()=>void;
}){
  useEffect(()=>{
    if(!pending||loading||failed)return;
    const card=document.getElementById(pending.cardId);
    if(card){
      const frame=requestAnimationFrame(()=>{
        window.scrollTo({top:window.scrollY+card.getBoundingClientRect().top-pending.top,behavior:"instant"});
        card.focus({preventScroll:true});
        done();
      });
      return ()=>cancelAnimationFrame(frame);
    }
    if(loadMore&&loaded<pending.loaded)loadMore();
    else done();
  },[pending,done,loading,failed,loaded,loadMore]);
}
