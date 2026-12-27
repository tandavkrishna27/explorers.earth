import {useRef,useState,type ReactNode} from "react";

export const listingMenuItemClass="rounded-md px-2.5 py-1.5 text-left hover:bg-white/5 disabled:opacity-50";

export default function ListingCardMenu({label,children,className=""}:{
  label:string;children:(close:()=>void)=>ReactNode;className?:string;
}){
  const [open,setOpen]=useState(false);
  const trigger=useRef<HTMLButtonElement>(null);
  const close=()=>{
    setOpen(false);
    trigger.current?.focus({preventScroll:true});
  };
  return <div className={"relative z-20 shrink-0 "+className}
    onKeyDown={event=>{
      if(event.key!=="Escape"||!open)return;
      event.stopPropagation();
      close();
    }}>
    <button ref={trigger} type="button" aria-haspopup="menu" aria-expanded={open} aria-label={label}
      onClick={event=>{event.stopPropagation();setOpen(value=>!value);}}
      className="grid h-[22px] w-6 place-items-center rounded-lg border border-white/[.09] bg-black/35 text-[13px] leading-none text-white min-h-[44px] md:min-h-[22px]">⋯</button>
    {open&&<div role="menu" onClick={event=>event.stopPropagation()}
      className="absolute right-0 top-full z-20 grid min-w-[150px] rounded-[10px] border border-white/[.09] bg-[#1f2430] p-1 text-xs text-gray-100">
      {children(close)}
    </div>}
  </div>;
}
