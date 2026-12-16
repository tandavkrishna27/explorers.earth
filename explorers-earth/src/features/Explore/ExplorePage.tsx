import {useEffect,useReducer,useState} from "react";
import {Link} from "react-router-dom";
import {useTranslation} from "react-i18next";
import {exploreCategories,type ExploreCategory} from "../../../../tunes/shared/phase1/explore";
import {initialExplore,reduceExplore} from "./exploreState";
import {request} from "../Phase1/shareEntry";

type Profile={id:string;handle:string;name:string};
type Result={targetId:string;title:string;category:ExploreCategory;authorCount:number};
export default function ExplorePage(){
  const {t}=useTranslation();
  const [state,dispatch]=useReducer(reduceExplore,{...initialExplore,layout:"list"});
  const [items,setItems]=useState<Result[]>([]);
  const [profileQuery,setProfileQuery]=useState("");
  const [profiles,setProfiles]=useState<Profile[]>([]);
  const [selectedProfile,setSelectedProfile]=useState<Profile|null>(null);
  const [total,setTotal]=useState(0);
  const [retry,setRetry]=useState(0);
  const [status,setStatus]=useState<"loading"|"ready"|"error">("loading");
  useEffect(()=>{
    let current=true;
    const params=new URLSearchParams({mode:state.mode,query:state.search,categories:state.categories.join(",")});
    if(state.author)params.set("author",state.author);
    setStatus("loading");
    request("public/explore?"+params.toString()).then(result=>{
      if(!current)return;
      setItems(result.list.items);
      setTotal(result.list.total);
      setStatus("ready");
    },()=>{if(current)setStatus("error");});
    return ()=>{current=false;};
  },[state.mode,state.search,state.categories,state.author,retry]);
  useEffect(()=>{
    let current=true;
    setProfiles([]);
    const term=profileQuery.trim();
    if(term.length<2)return;
    const timer=window.setTimeout(()=>{
      request("public/explore/profiles?"+new URLSearchParams({query:term})).then(result=>{
        if(current)setProfiles(result.profiles);
      },()=>{if(current)setProfiles([]);});
    },200);
    return ()=>{current=false;window.clearTimeout(timer);};
  },[profileQuery]);

  const filter=(category:ExploreCategory)=>{
    const categories=state.categories.includes(category)?state.categories.filter(item=>item!==category):[...state.categories,category];
    dispatch({type:"setCategories",categories});
  };
  return <main className="mx-auto min-h-screen max-w-6xl px-4 py-4">
    <div className="flex items-center justify-between gap-3">
      <Link className="text-xl font-semibold" to="/">Explorers.earth</Link>
      <Link className="rounded-full border px-4 py-2" to="/recommendations">{t("explore.dashboard","Dashboard")}</Link>
    </div>
    <h1 className="mb-5 mt-8 text-3xl font-semibold">{t("explore.title","Explore")}</h1>
    <form className="flex gap-2" onSubmit={event=>{event.preventDefault();dispatch({type:"submitSearch"});}}>
      <input aria-label={t("explore.search","Search recommendations")} type="search" value={state.draftSearch}
        className="min-w-0 flex-1 rounded-xl border px-3 py-2"
        onChange={event=>dispatch({type:"draftSearch",value:event.target.value})}/>
      <button type="submit" className="rounded-xl bg-blue-700 px-4 py-2 text-white">{t("explore.searchButton","Search")}</button>
    </form>
    <div className="mt-4 space-y-2">
      <label className="block">{t("explore.recommendedBy","Recommended by")}
        <input className="ml-2 rounded-lg border px-2 py-1" type="search" maxLength={80} value={profileQuery}
          onChange={event=>setProfileQuery(event.target.value)}/>
      </label>
      {selectedProfile&&<button className="rounded-full border px-3 py-1" type="button" onClick={()=>{
        setSelectedProfile(null);dispatch({type:"clearAuthor"});
      }}>{t("explore.clearProfile","Clear {{name}}",{name:selectedProfile.name})}</button>}
      {!!profiles.length&&<ul className="flex flex-wrap gap-2">{profiles.map(profile=><li key={profile.id}>
        <button className="rounded-lg border px-3 py-1" type="button" onClick={()=>{
          setSelectedProfile(profile);setProfileQuery("");dispatch({type:"setAuthor",author:profile.id});
        }}>{profile.name} · @{profile.handle}</button>
      </li>)}</ul>}
    </div>
    <div className="my-4 flex flex-wrap gap-2" aria-label={t("explore.categories","Categories")}>
      {exploreCategories.map(category=><button type="button" key={category} aria-pressed={state.categories.includes(category)}
        onClick={()=>filter(category)} className="rounded-full border px-3 py-1.5 capitalize aria-pressed:bg-blue-700 aria-pressed:text-white">
        {t("explore.category."+category,category)}
      </button>)}
    </div>
    <div className="flex gap-3" aria-label={t("explore.resultTypes","Result types")}>
      {(["items","lists"] as const).map(mode=><button type="button" key={mode} aria-pressed={state.mode===mode}
        onClick={()=>dispatch({type:"setMode",mode})} className="rounded-xl border px-3 py-2 aria-pressed:font-bold">
        {mode==="items"?t("explore.items","Items"):t("explore.lists","Lists")}
      </button>)}
    </div>
    {status==="loading"&&<p className="mt-4" role="status">{t("explore.loading","Loading recommendations…")}</p>}
    {status==="error"&&<p className="mt-4" role="alert">{t("explore.error","Couldn’t load recommendations.")}{" "}
      <button type="button" className="underline" onClick={()=>setRetry(value=>value+1)}>{t("explore.retry","Try again")}</button></p>}
    {status==="ready"&&!total&&<p className="mt-4">{t("explore.noResults","No recommendations match these filters.")}</p>}
    <ul className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {items.map(item=><li className="rounded-2xl border p-4" key={item.targetId}>
        <h2 className="font-semibold">{item.title}</h2>
        <p className="capitalize">{t("explore.category."+item.category,item.category)}</p>
        <p>{t("explore.recommendationCount","Recommended by {{count}}",{count:item.authorCount})}</p>
      </li>)}
    </ul>
  </main>;
}
