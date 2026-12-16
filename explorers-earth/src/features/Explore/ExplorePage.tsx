import {useEffect,useReducer,useRef,useState} from "react";
import {AdvancedMarker,Map as GoogleMap,type MapCameraChangedEvent} from "@vis.gl/react-google-maps";
import {GoogleMapsProvider} from "../../components/GoogleMapsProvider";
import {useMapsUsable} from "../PublicHome/components/useMapsUsable";
import {Link} from "react-router-dom";
import {useTranslation} from "react-i18next";
import VisitorMenu from "../Authentication/VisitorMenu";
import {exploreCategories,type ExploreCategory} from "../../../../tunes/shared/phase1/explore";
import {initialExplore,reduceExplore} from "./exploreState";
import {request} from "../Phase1/shareEntry";

type Profile={id:string;handle:string;name:string};
type Result={targetId:string;title:string;category:ExploreCategory;authorCount:number};
type MapGroup={id:string;latitude:number;longitude:number;targetIds:string[];items:{targetId:string;title:string}[]};

function ExplorePlaceMap({groups,onCamera,onSelect}:{groups:MapGroup[];onCamera:(event:MapCameraChangedEvent)=>void;onSelect:(group:MapGroup)=>void}){
  const usable=useMapsUsable();
  return <div className="relative h-[55dvh] min-h-72 w-full overflow-hidden rounded-2xl border lg:h-[calc(100dvh-2rem)]">
    {!usable&&<p className="p-4" role="status">Map unavailable. You can continue exploring the list.</p>}
    {usable&&<GoogleMap defaultCenter={{lat:12,lng:0}} defaultZoom={2} mapId="DEMO_MAP_ID"
      gestureHandling="cooperative" onCameraChanged={onCamera}>
      {groups.map(group=><AdvancedMarker key={group.id} position={{lat:group.latitude,lng:group.longitude}}
        onClick={()=>onSelect(group)} title={group.targetIds.length+" mapped recommendations"}>
        <span className="flex size-10 items-center justify-center rounded-full border border-white bg-blue-700 font-semibold text-white">
          {group.targetIds.length}
        </span>
      </AdvancedMarker>)}
    </GoogleMap>}
  </div>;
}
export default function ExplorePage(){
  const {t}=useTranslation();
  const [state,dispatch]=useReducer(reduceExplore,{...initialExplore,layout:"list"});
  const [items,setItems]=useState<Result[]>([]);
  const [groups,setGroups]=useState<MapGroup[]>([]);
  const [selectedGroup,setSelectedGroup]=useState<MapGroup>();
  const [mapQuery,setMapQuery]=useState({viewport:"-180,-85,180,85",zoom:2});
  const [mapError,setMapError]=useState(false);
  const [mapTruncated,setMapTruncated]=useState(false);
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

  useEffect(()=>{
    if(state.layout!=="map")return;
    setSelectedGroup(undefined);
    setMapError(false);
    setMapTruncated(false);
    let active=true;
    const timer=window.setTimeout(()=>{
      const query=new URLSearchParams(searchKey);
      query.set("viewport",mapQuery.viewport);
      query.set("zoom",String(mapQuery.zoom));
      request("public/explore?"+query).then(response=>{
        if(!active)return;
        setGroups(response.map?.groups??[]);
        setMapError(false);
        setMapTruncated(response.map?.truncated??false);
      },()=>{if(active){setGroups([]);setMapError(true);}});
    },250);
    return ()=>{active=false;window.clearTimeout(timer);};
  },[searchKey,state.layout,mapQuery,retry]);
  useEffect(()=>setGroups([]),[searchKey]);
  function mapSettled(event:MapCameraChangedEvent){
    const {west,south,east,north}=event.detail.bounds;
    const viewport=[west,south,east,north].map(value=>value.toFixed(4)).join(",");
    const zoom=event.detail.zoom;
    setMapQuery(current=>current.viewport===viewport&&current.zoom===zoom?current:{viewport,zoom});
    setSelectedGroup(undefined);
  }

  const filter=(category:ExploreCategory)=>{
    const categories=state.categories.includes(category)?state.categories.filter(item=>item!==category):[...state.categories,category];
    dispatch({type:"setCategories",categories});
  };
  return <main className="relative min-h-dvh bg-dashboard p-3 sm:p-4">
    <div className="absolute right-5 top-5 z-20 sm:right-7 sm:top-7"><VisitorMenu/></div>
    <div className={state.layout==="map"?"grid gap-3 lg:grid-cols-[minmax(19rem,25rem)_minmax(0,1fr)] lg:grid-rows-[auto_1fr]":"mx-auto max-w-6xl"}>
    <section aria-labelledby="explore-heading" className="min-w-0 rounded-2xl border bg-dashboard p-4 lg:p-5">
    <Link className="inline-flex min-h-11 items-center pr-24 text-lg font-semibold" to="/">Explorers.earth</Link>
    <h1 id="explore-heading" className="mb-4 mt-1 text-3xl font-semibold">{t("explore.title","Explore")}</h1>
    <form className="flex gap-2" onSubmit={event=>{event.preventDefault();dispatch({type:"submitSearch"});}}>
      <input aria-label={t("explore.search","Search recommendations")} type="search" value={state.draftSearch}
        className="min-w-0 flex-1 rounded-xl border px-3 py-2"
        onChange={event=>dispatch({type:"draftSearch",value:event.target.value})}/>
      <button type="submit" className="rounded-xl bg-blue-700 px-4 py-2 text-white">{t("explore.searchButton","Search")}</button>
    </form>
    <div className="mt-4 space-y-2">
      <label className="block">{t("explore.recommendedBy","Recommended by")}
        <input className="mt-1 block w-full min-w-0 rounded-lg border px-2 py-2" type="search" maxLength={80} value={profileQuery}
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
    <div className="my-3 flex gap-2" aria-label="Explore display">
      <button type="button" aria-pressed={state.layout==="list"} className="min-h-11 rounded-lg border px-3"
        onClick={()=>dispatch({type:"setLayout",layout:"list"})}>List view</button>
      <button type="button" aria-pressed={state.layout==="map"} className="min-h-11 rounded-lg border px-3"
        onClick={()=>dispatch({type:"setLayout",layout:"map"})}>Map view</button>
    </div>
    </section>
    {state.layout==="map"&&<section aria-label="Recommendation map" className="min-w-0 lg:sticky lg:top-4 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-start">
      <GoogleMapsProvider><ExplorePlaceMap groups={groups} onCamera={mapSettled} onSelect={setSelectedGroup}/></GoogleMapsProvider>
      {mapError&&<p role="alert">Couldn’t load map markers. <button className="underline" type="button"
        onClick={()=>setRetry(value=>value+1)}>Try again</button></p>}
      {mapTruncated&&<p role="status">Zoom in to see more mapped recommendations.</p>}
      {selectedGroup&&<section className="my-3 rounded-xl border p-3" aria-label="Mapped recommendations">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">{selectedGroup.targetIds.length} mapped recommendations</h2>
          <button type="button" onClick={()=>setSelectedGroup(undefined)}>Close</button>
        </div>
        <ul>{selectedGroup.items.map(item=><li key={item.targetId}>{item.title}</li>)}</ul>
        {selectedGroup.targetIds.length>selectedGroup.items.length&&<p>Zoom in to see more results.</p>}
      </section>}
    </section>}
    <section aria-label="Explore results" className="min-w-0 rounded-2xl border bg-dashboard p-4 lg:p-5">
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
    <ul className="mt-5 grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,15rem),1fr))]">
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
    </section>
    </div>
  </main>;
}
