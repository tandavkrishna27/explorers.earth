import {useEffect,useReducer,useRef,useState} from "react";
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
  const [sort,setSort]=useState("relevant");
  const [nextCursor,setNextCursor]=useState<string|null>(null);
  const [loadingMore,setLoadingMore]=useState(false);
  const [moreError,setMoreError]=useState("");
  const pageParams=new URLSearchParams({mode:state.mode,query:state.search,categories:state.categories.join(","),sort});
  if(state.author)pageParams.set("author",state.author);
  const searchKey=pageParams.toString();
  const latestSearch=useRef(searchKey);
  latestSearch.current=searchKey;
  const [retry,setRetry]=useState(0);
  const [status,setStatus]=useState<"loading"|"ready"|"error">("loading");
  useEffect(()=>{
    let current=true;
    setStatus("loading");
    setItems([]);
    setNextCursor(null);
    setMoreError("");
    request("public/explore?"+searchKey).then(result=>{
      if(!current)return;
      setItems(result.list.items);
      setTotal(result.list.total);
      setNextCursor(result.list.nextCursor);
      setStatus("ready");
    },()=>{if(current)setStatus("error");});
    return ()=>{current=false;};
  },[searchKey,retry]);

  async function loadMore(){
    if(!nextCursor||loadingMore)return;
    const query=new URLSearchParams(searchKey);
    query.set("cursor",nextCursor);
    setLoadingMore(true);
    setMoreError("");
    try{
      const result=await request("public/explore?"+query);
      if(latestSearch.current!==searchKey)return;
      setItems(current=>[...current,...result.list.items]);
      setNextCursor(result.list.nextCursor);
    }catch(error){
      if(latestSearch.current!==searchKey)return;
      if((error as {status?:number}).status===409){
        setNextCursor(null);
        setMoreError("Recommendations changed. Reload the results to continue.");
      }else setMoreError("Couldn’t load more results. Try again.");
    }finally{setLoadingMore(false);}
  }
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
    <label className="my-3 flex items-center gap-2">{t("explore.sort","Sort")}
      <select aria-label={t("explore.sort","Sort")} className="rounded-lg border bg-dashboard px-3 py-2" value={sort} onChange={event=>setSort(event.target.value)}>
        <option value="relevant">{t("explore.sortRelevant","Most relevant")}</option>
        <option value="most-recommended">{t("explore.sortRecommended","Most recommended")}</option>
        <option value="recent">{t("explore.sortRecent","Recently recommended")}</option>
      </select>
    </label>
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
    {moreError&&<p role="alert" className="mt-4">{moreError}{" "}<button type="button" className="underline"
      onClick={()=>setRetry(value=>value+1)}>Reload results</button></p>}
    {nextCursor&&<button className="my-4 min-h-11 rounded-lg border px-4" type="button" disabled={loadingMore}
      onClick={()=>void loadMore()}>{loadingMore?"Loading…":"Load more results"}</button>}
  </main>;
}
