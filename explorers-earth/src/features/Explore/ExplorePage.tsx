import {useEffect,useReducer,useRef,useState} from "react";
import {AdvancedMarker,Map as GoogleMap,type MapCameraChangedEvent} from "@vis.gl/react-google-maps";
import {GoogleMapsProvider} from "../../components/GoogleMapsProvider";
import {useMapsUsable} from "../PublicHome/components/useMapsUsable";
import {Link,useLocation,useNavigate} from "react-router-dom";
import {pendingChoice,SaveAction} from "../Saved/SaveAction";
import {BookOpen,ChevronDown,ChevronUp,Compass,Film,Gamepad2,MapPin,Route,ShoppingBag,Smartphone,Users} from "lucide-react";
import {useTranslation} from "react-i18next";
import VisitorMenu from "../Authentication/VisitorMenu";
import {exploreCategories,exploreOccurrenceCategories,type ExploreCategory} from "../../../../tunes/shared/phase1/explore";
import {initialExplore,reduceExplore} from "./exploreState";
import {request} from "../Phase1/shareEntry";
import {ScheduledStart} from "../shared/ScheduledStart";
import type {ExploreHistory} from "./exploreHistory";
import {ExploreDate,type HostedDateChoice} from "./ExploreDate";

type Profile={id:string;handle:string;name:string};
type Result={targetId:string;title:string;category:ExploreCategory;authorCount:number;facts?:string[]};
const categoryIcon={places:MapPin,movies:Film,books:BookOpen,games:Gamepad2,guides:Route,apps:Smartphone,products:ShoppingBag,people:Users,experiences:Compass};
type Opinion={id:string;name:string;handle:string;note:string|null;listTitle:string;listPath:string|null;listTarget:string|null};
type Detail={title:string;category:ExploreCategory;authorCount:number;facts:string[];recommendations:Opinion[];hostedDates?:HostedDateChoice[]};
const validTarget=(value:string|null):value is string=>!!value&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
type Panel={target:string;mode:"items"|"lists";source?:string;author?:string;offset?:number};
type ListDetail={title:string;category:ExploreCategory;memberCount:number;matchingCount:number;publicPath:string|null;nextOffset:number|null;
  members:{targetId:string;recommendationId:string;title:string;matches:boolean}[]};
type MapGroup={id:string;latitude:number;longitude:number;targetIds:string[];items:{targetId:string;title:string}[]};

type Camera={center:{lat:number;lng:number};zoom:number};
const initialCamera:Camera={center:{lat:12,lng:0},zoom:2};
type SheetHeight="collapsed"|"half"|"expanded";
const sheetHeights={collapsed:"max-h-16",half:"max-h-[45dvh]",expanded:"max-h-[75dvh]"};

function ExplorePlaceMap({groups,camera,onCamera,onSelect}:{groups:MapGroup[];camera:Camera;
  onCamera:(event:MapCameraChangedEvent)=>void;onSelect:(group:MapGroup,button:HTMLButtonElement)=>void}){
  const usable=useMapsUsable();
  return <div className="relative h-[55dvh] min-h-72 w-full overflow-hidden rounded-2xl border lg:h-[calc(100dvh-2rem)]">
    {!usable&&<p className="p-4" role="status">Map unavailable. You can continue exploring the list.</p>}
    {usable&&<GoogleMap defaultCenter={camera.center} defaultZoom={camera.zoom} mapId="DEMO_MAP_ID"
      gestureHandling="cooperative" onCameraChanged={onCamera}>
      {groups.map(group=><AdvancedMarker key={group.id} position={{lat:group.latitude,lng:group.longitude}}
        title={group.targetIds.length===1?group.items[0]?.title:group.targetIds.length+" mapped recommendations"}>
        <button type="button" aria-label={group.targetIds.length===1?group.items[0]?.title:group.targetIds.length+" mapped recommendations"}
          onClick={event=>onSelect(group,event.currentTarget)}
          className="flex size-11 items-center justify-center rounded-full border border-white bg-blue-700 font-semibold text-white">
          {group.targetIds.length}
        </button>
      </AdvancedMarker>)}
    </GoogleMap>}
  </div>;
}
function ExploreList({panel,author,search,nested,confirmSave,onBack,onOpen,onPage}:{panel:Panel;author:string|null;search:string;
  nested:boolean;confirmSave:boolean;onBack:()=>void;onOpen:(target:string,trigger:HTMLButtonElement)=>void;onPage:(offset:number)=>void}){
  const [detail,setDetail]=useState<ListDetail>();
  const [error,setError]=useState(false);
  const [retry,setRetry]=useState(0);
  const heading=useRef<HTMLHeadingElement>(null);
  useEffect(()=>{
    let active=true;
    const query=new URLSearchParams({mode:"lists",query:search});
    if(author)query.set("author",author);
    if(panel.offset)query.set("offset",String(panel.offset));
    request("public/explore/targets/"+panel.target+"?"+query).then(value=>{
      if(active)setDetail(value);
    },()=>{if(active)setError(true);});
    return ()=>{active=false;};
  },[author,panel.offset,panel.target,retry,search]);
  useEffect(()=>heading.current?.focus(),[detail]);
  return <div className="grid gap-3 py-3">
    <button type="button" className="justify-self-start underline" onClick={onBack}>{nested?"Back to recommendation":"Back to results"}</button>
    {!detail&&!error&&<p role="status">Loading list…</p>}
    {error&&<div role="alert">This list is unavailable.{" "}
      <button type="button" className="underline" onClick={()=>{setError(false);setRetry(value=>value+1);}}>Try again</button>
    </div>}
    {detail&&<>
      <h2 ref={heading} tabIndex={-1} className="break-words text-xl font-semibold">{detail.title}</h2>
      <p>{detail.memberCount} {detail.memberCount===1?"visible entry":"visible entries"}{search&&" · "+detail.matchingCount+" matching"}</p>
      <div><SaveAction id={panel.target} kind="target" confirm={confirmSave} list returnTo="/explore?tab=lists"/></div>
      {detail.publicPath&&<Link className="justify-self-start underline" to={detail.publicPath}>Open public list</Link>}
      <ol aria-label="Published list entries" className="grid gap-2">
        {detail.members.map(member=><li key={member.recommendationId} className="rounded-xl border p-3">
          <button type="button" className="underline" onClick={event=>onOpen(member.targetId,event.currentTarget)}>{member.title}</button>
          {search&&member.matches&&<span className="ml-2 text-sm text-dashboard-muted">Matches search</span>}
        </li>)}
      </ol>
      <div className="flex gap-3">
        {!!panel.offset&&<button type="button" className="underline" onClick={()=>onPage(Math.max(0,panel.offset!-24))}>Previous entries</button>}
        {detail.nextOffset!==null&&<button type="button" className="underline" onClick={()=>onPage(detail.nextOffset!)}>More entries</button>}
      </div>
    </>}
  </div>;
}

function ExploreDetail({target,source,author,confirmSave,onBack,onProfile,onList,onDate}:{target:string;source?:string;author:string|null;confirmSave:boolean;
  onBack:()=>void;onProfile:(profile:Profile)=>void;onList:(target:string,author:string,trigger:HTMLButtonElement)=>void;onDate:(target:string)=>void}){
  const [detail,setDetail]=useState<Detail>();
  const [error,setError]=useState(false);
  const [expanded,setExpanded]=useState(!author);
  const [retry,setRetry]=useState(0);
  const heading=useRef<HTMLHeadingElement>(null);
  const others=detail?detail.recommendations.filter(row=>row.id!==author):[];
  const authorIsPresent=!!author&&!!detail?.recommendations.some(row=>row.id===author);
  useEffect(()=>{
    let active=true;
    setDetail(undefined);
    setError(false);
    const query=new URLSearchParams({mode:"items"});
    if(author)query.set("author",author);
    if(source)query.set("source",source);
    request("public/explore/targets/"+target+"?"+query).then(value=>{
      if(active)setDetail(value);
    },()=>{if(active)setError(true);});
    return ()=>{active=false;};
  },[target,source,author,retry]);
  useEffect(()=>heading.current?.focus(),[detail]);
  return <div className="grid gap-3 py-3">
    <button type="button" className="justify-self-start underline" onClick={onBack}>{source?"Back to list":"Back to results"}</button>
    {!detail&&!error&&<p role="status">Loading recommendation…</p>}
    {error&&<div role="alert">This recommendation is unavailable.{" "}
      <button type="button" className="underline" onClick={()=>setRetry(value=>value+1)}>Try again</button>
    </div>}
    {detail&&<>
      <p className="capitalize text-dashboard-muted">{detail.category}</p>
      <h2 ref={heading} tabIndex={-1} className="break-words text-xl font-semibold">{detail.title}</h2>
      {!!detail.facts?.length&&<p className="text-dashboard-muted">{detail.facts.join(" · ")}</p>}
      <p>{detail.authorCount} {detail.authorCount===1?"recommender":"recommenders"}</p>
      <div><SaveAction id={target} kind="target" confirm={confirmSave} returnTo="/explore"/></div>
      {!!detail.hostedDates?.length&&<section aria-labelledby="explore-hosted-dates">
        <h3 id="explore-hosted-dates" className="font-semibold">Hosted dates</h3>
        <div className="mt-2 grid gap-2">
          {detail.hostedDates.map(date=><button key={date.targetId} type="button" className="rounded-xl border p-3 text-left"
            onClick={()=>onDate(date.targetId)}>
            <span className="block font-medium">{date.title}</span>
            <span className="block">Hosted by {date.host.displayName??date.host.handle}</span>
            <ScheduledStart instant={date.start.instant} eventZone={date.start.zone} offset={date.start.offset}/>
          </button>)}
        </div>
      </section>}
      {authorIsPresent&&others.length>0&&<button type="button" className="flex min-h-11 flex-wrap items-center gap-2 justify-self-start rounded-xl border px-3"
        aria-expanded={expanded} aria-controls="explore-opinions" onClick={()=>setExpanded(value=>!value)}>
        <span aria-hidden="true" className="flex -space-x-2">{others.slice(0,4).map(row=>
          <span key={row.id} className="grid size-7 place-items-center rounded-full border-2 border-white bg-blue-700 text-xs text-white">
            {Array.from(row.name||row.handle||"•")[0].toUpperCase()}
          </span>)}</span>
        {expanded?"Show fewer recommendations":"Also recommended by "+(detail.authorCount===2?"1 other":(detail.authorCount-1)+" others")}
      </button>}
      <ul id="explore-opinions" className="grid gap-2">
        {(expanded||!authorIsPresent?detail.recommendations:detail.recommendations.filter(row=>row.id===author)).map(row=><li key={row.id} className="rounded-xl border p-3">
          {row.handle?<div className="flex flex-wrap items-center justify-between gap-2">
            <Link className="font-semibold underline" to={"/"+encodeURIComponent(row.handle)}>{row.name}</Link>
            {row.id!==author&&<button type="button" className="min-h-11 underline"
              onClick={()=>onProfile(row)}>Show recommendations by {row.name}</button>}
          </div>:<span>{row.name}</span>}
          {row.note&&<div className="my-2 break-words" dangerouslySetInnerHTML={{__html:row.note}}/>}
          {row.listTarget&&row.listTarget!==source&&<button type="button" className="block underline"
            onClick={event=>onList(row.listTarget!,row.id,event.currentTarget)}>Source list: {row.listTitle}</button>}
          {row.listPath&&<Link className="block underline" to={row.listPath}>{row.listTitle}</Link>}
        </li>)}
      </ul>
      {expanded&&detail.authorCount>detail.recommendations.length&&<p>Showing {detail.recommendations.length} recommenders.</p>}
    </>}
  </div>;
}

export default function ExplorePage(){
  const {t}=useTranslation();
  const location=useLocation();
  const navigate=useNavigate();
  const query=new URLSearchParams(location.search);
  const dateTarget=query.get("date");
  const dateSource=query.get("source");
  const dateSelected=validTarget(dateTarget);
  const history=useRef<ExploreHistory|undefined>(location.state?.explore);
  const pending=location.state?.save?pendingChoice(location.state.save):undefined;
  const restored=pending?.kind==="target"&&/^[a-f0-9-]{36}$/i.test(pending.id)?pending:undefined;
  const [state,dispatch]=useReducer(reduceExplore,history.current?.state??{...initialExplore,layout:"list",
    mode:new URLSearchParams(location.search).get("tab")==="lists"?"lists":"items"});
  const [confirmSave,setConfirmSave]=useState(false);
  useEffect(()=>{
    if(!restored)return;
    setPanels([{target:restored.id,mode:state.mode}]);
    setConfirmSave(true);
  },[restored?.id]);
  const [items,setItems]=useState<Result[]>([]);
  const [groups,setGroups]=useState<MapGroup[]>([]);
  const [selectedGroup,setSelectedGroup]=useState<MapGroup>();
  const [previewIndex,setPreviewIndex]=useState(0);
  const markerOrigin=useRef<HTMLButtonElement|null>(null);
  const camera=useRef(history.current?.camera??initialCamera);
  const [sheet,setSheet]=useState<SheetHeight>(dateSelected?"expanded":"half");
  const [panels,setPanels]=useState<Panel[]>(()=>history.current?.panels??
    (history.current?.target?[{target:history.current.target,mode:state.mode}]:
      dateSelected&&validTarget(dateSource)?[{target:dateSource,mode:"items"}]:[]));
  const panel=panels.length?panels[panels.length-1]:undefined;
  const detailAuthor=panel?.author??state.author;
  const detailTrigger=useRef<{target:string;button:HTMLButtonElement}|null>(null);
  const sheetDrag=useRef<number|null>(null);
  function openPanel(next:Panel,trigger:HTMLButtonElement){
    if(!panel)detailTrigger.current={target:next.target,button:trigger};
    setConfirmSave(false);
    setPanels(current=>[...current,next]);
    setSheet("expanded");
  }
  function openDetail(target:string,trigger:HTMLButtonElement){
    openPanel({target,mode:state.mode},trigger);
  }
  function chooseHostedDate(target:string){
    query.set("date",target);
    if(panel)query.set("source",panel.target);
    navigate(location.pathname+"?"+query,{state:{explore:location.state?.explore},preventScrollReset:true});
    setSheet("expanded");
  }
  function backFromHostedDate(){
    query.delete("date");
    query.delete("source");
    navigate(location.pathname+(query.size?"?"+query:""),{replace:true,state:{explore:location.state?.explore},preventScrollReset:true});
  }
  function backFromPanel(){
    setPanels(current=>current.slice(0,-1));
    setConfirmSave(false);
    if(restored)navigate(location.pathname,{replace:true});
    if(panels.length===1)requestAnimationFrame(()=>{
      const trigger=detailTrigger.current;
      if(!trigger)return;
      if(trigger.button.isConnected){trigger.button.focus();return;}
      document.getElementById("explore-result-"+trigger.target)?.focus();
    });
  }
  const [mapQuery,setMapQuery]=useState(history.current?.mapQuery??{viewport:"-180,-85,180,85",zoom:2});
  const [listViewport,setListViewport]=useState(history.current?.listViewport);
  const [mapRetry,setMapRetry]=useState(0);
  const [mapError,setMapError]=useState(false);
  const [mapTruncated,setMapTruncated]=useState(false);
  const [profileQuery,setProfileQuery]=useState("");
  const [profiles,setProfiles]=useState<Profile[]>([]);
  const [profileResultTerm,setProfileResultTerm]=useState("");
  const [profileSearchError,setProfileSearchError]=useState(false);
  const [profileOffset,setProfileOffset]=useState<number|null>(null);
  const [profileRefine,setProfileRefine]=useState(false);
  const [loadingProfiles,setLoadingProfiles]=useState(false);
  const [profilePageError,setProfilePageError]=useState(false);
  const profileRequest=useRef(0);
  const profileCheck=useRef(0);
  const [selectedProfile,setSelectedProfile]=useState<Profile|null>(history.current?.profile??null);
  const [previewProfile,setPreviewProfile]=useState<Profile>();
  const profilePreviewButton=useRef<HTMLButtonElement|null>(null);
  const [total,setTotal]=useState(0);
  const [sort,setSort]=useState(history.current?.sort??"relevant");
  const [nextCursor,setNextCursor]=useState<string|null>(null);
  const [loadingMore,setLoadingMore]=useState(false);
  const [moreError,setMoreError]=useState("");
  const pageParams=new URLSearchParams({mode:state.mode,query:state.search,categories:state.categories.join(","),sort});
  if(state.author)pageParams.set("author",state.author);
  const areaSupported=state.categories.length===0||exploreOccurrenceCategories.some(category=>state.categories.includes(category));
  if(listViewport&&areaSupported)pageParams.set("listViewport",listViewport);
  const searchKey=pageParams.toString();
  const paginationGeneration=useRef(0);
  const [retry,setRetry]=useState(0);
  const [status,setStatus]=useState<"loading"|"ready"|"error">("loading");
  useEffect(()=>{
    let current=true;
    paginationGeneration.current++;
    setLoadingMore(false);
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
    const generation=paginationGeneration.current;
    setLoadingMore(true);
    setMoreError("");
    try{
      const result=await request("public/explore?"+query);
      if(paginationGeneration.current!==generation)return;
      setItems(current=>[...current,...result.list.items]);
      setNextCursor(result.list.nextCursor);
    }catch(error){
      if(paginationGeneration.current!==generation)return;
      if((error as {status?:number}).status===409){
        setNextCursor(null);
        setItems([]);
        setMoreError("Recommendations changed. Reload the results to continue.");
      }else setMoreError("Couldn’t load more results. Try again.");
    }finally{if(paginationGeneration.current===generation)setLoadingMore(false);}
  }
  useEffect(()=>{
    let current=true;
    setProfiles([]);
    setProfileResultTerm("");
    setProfileSearchError(false);
    setProfilePageError(false);
    setProfileOffset(null);
    setProfileRefine(false);
    setLoadingProfiles(false);
    profileRequest.current++;
    const term=profileQuery.trim();
    if(term.length<2)return;
    const timer=window.setTimeout(()=>{
      request("public/explore/profiles?"+new URLSearchParams({query:term})).then(result=>{
        if(current){setProfiles(result.profiles);setProfileResultTerm(term);setProfileOffset(result.nextOffset);}
      },()=>{if(current){setProfileResultTerm(term);setProfileSearchError(true);}});
    },200);
    return ()=>{current=false;window.clearTimeout(timer);};
  },[profileQuery]);

  async function loadMoreProfiles(){
    if(profileOffset===null||loadingProfiles)return;
    const generation=profileRequest.current;
    setLoadingProfiles(true);
    setProfilePageError(false);
    try{
      const response=await request("public/explore/profiles?"+new URLSearchParams({
        query:profileResultTerm,offset:String(profileOffset),
      }));
      if(generation!==profileRequest.current)return;
      setProfiles(response.profiles);
      setProfileRefine(response.refine===true);
      setProfileOffset(response.nextOffset);
    }catch{if(generation===profileRequest.current)setProfilePageError(true);}
    finally{if(generation===profileRequest.current)setLoadingProfiles(false);}
  }

  const markerQuery=new URLSearchParams(searchKey);
  markerQuery.delete("listViewport");
  const markerKey=markerQuery.toString();
  const previousSearch=useRef(markerKey);
  useEffect(()=>{
    if(previousSearch.current===markerKey)return;
    previousSearch.current=markerKey;
    setGroups([]);
    setSelectedGroup(undefined);
    setPanels([]);
    setConfirmSave(false);
  },[markerKey]);

  useEffect(()=>{
    if(state.layout!=="map")return;
    setMapError(false);
    setMapTruncated(false);
    let active=true;
    const timer=window.setTimeout(()=>{
      const query=new URLSearchParams(markerKey);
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
  },[markerKey,state.layout,mapQuery,mapRetry]);
  function mapSettled(event:MapCameraChangedEvent){
    const {west,south,east,north}=event.detail.bounds;
    const viewport=[west,south,east,north].map(value=>value.toFixed(4)).join(",");
    const {zoom,center}=event.detail;
    camera.current={center,zoom};
    setMapQuery(current=>current.viewport===viewport&&current.zoom===zoom?current:{viewport,zoom});
  }

  async function openPublicProfile(profile:Profile,action:"preview"|"filter"){
    const generation=profileRequest.current;
    const check=++profileCheck.current;
    setPreviewProfile(undefined);
    setProfileSearchError(false);
    try{
      const data=await request("public/explore/profiles?"+new URLSearchParams({id:profile.id}));
      if(generation!==profileRequest.current||check!==profileCheck.current)return;
      const fresh:Profile|undefined=data.profiles[0];
      if(fresh){
        if(action==="preview")setPreviewProfile(fresh);
        else showRecommendations(fresh);
        return;
      }
      setProfiles(current=>current.filter(item=>item.id!==profile.id));
    }catch{if(generation===profileRequest.current)setProfileSearchError(true);}
  }

  function showRecommendations(profile:Profile){
    setSelectedProfile(profile);
    setPreviewProfile(undefined);
    setProfileQuery("");
    dispatch({type:"setAuthor",author:profile.id});
  }

  useEffect(()=>{
    const explore:ExploreHistory={state,profile:selectedProfile,panels,camera:camera.current,listViewport,mapQuery,sort};
    if(JSON.stringify(location.state?.explore)===JSON.stringify(explore))return;
    navigate(location.pathname+location.search,{replace:true,state:{...location.state,explore},preventScrollReset:true});
  },[state,selectedProfile,panels,listViewport,mapQuery,sort,location.pathname,location.search,location.state,navigate]);

  const filter=(category:ExploreCategory)=>{
    const categories=state.categories.includes(category)?state.categories.filter(item=>item!==category):[...state.categories,category];
    if(categories.length&&!exploreOccurrenceCategories.some(mapped=>categories.includes(mapped)))setListViewport(undefined);
    dispatch({type:"setCategories",categories});
  };
  return <main className={"relative min-h-dvh bg-dashboard p-3 sm:p-4"+(state.layout==="map"?" pb-[50dvh] lg:pb-4":"")}>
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
          onChange={event=>{setPreviewProfile(undefined);setProfileQuery(event.target.value);}}/>
      </label>
      {selectedProfile&&<button className="rounded-full border px-3 py-1" type="button" onClick={()=>{
        setSelectedProfile(null);dispatch({type:"clearAuthor"});
      }}>{t("explore.clearProfile","Clear {{name}}",{name:selectedProfile.name})}</button>}
      {profileResultTerm===profileQuery.trim()&&profileResultTerm&&profiles.length===0&&
        <p role="status">{profileSearchError?"Profile search is unavailable.":"No public profiles match."}</p>}
      {!!profiles.length&&profileResultTerm===profileQuery.trim()&&<ul className="flex flex-wrap gap-2">{profiles.map(profile=><li key={profile.id}>
        <button className="rounded-lg border px-3 py-1" type="button" onClick={()=>{
          void openPublicProfile(profile,"filter");
        }}>{profile.name} · @{profile.handle}</button>
        <button type="button" className="min-h-11 px-2 underline" aria-label={"Preview "+profile.name}
          aria-expanded={previewProfile?.id===profile.id}
          onClick={event=>{profilePreviewButton.current=event.currentTarget;void openPublicProfile(profile,"preview");}}>Preview</button>
      </li>)}</ul>}
      {profileOffset!==null&&profileResultTerm===profileQuery.trim()&&<button type="button" className="min-h-11 underline"
        disabled={loadingProfiles} onClick={()=>void loadMoreProfiles()}>
        {loadingProfiles?"Loading profiles…":profilePageError?"Retry more profiles":"More profiles"}
      </button>}
      {profileRefine&&<p role="status">Narrow your search to find more profiles.</p>}
      {previewProfile&&<section className="rounded-xl border p-3" aria-label="Public profile preview" onKeyDown={event=>{
        if(event.key==="Escape"){setPreviewProfile(undefined);profilePreviewButton.current?.focus();}
      }}>
        <h2 className="font-semibold">{previewProfile.name}</h2>
        <p>@{previewProfile.handle}</p>
        <div className="flex flex-wrap items-center gap-3">
          <Link className="underline" to={"/"+encodeURIComponent(previewProfile.handle)}>Open public profile</Link>
          <button type="button" className="min-h-11 underline" onClick={()=>void openPublicProfile(previewProfile,"filter")}>Show their recommendations</button>
          <button type="button" className="min-h-11" onClick={()=>{setPreviewProfile(undefined);profilePreviewButton.current?.focus();}}>Close preview</button>
        </div>
      </section>}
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
    {state.layout==="map"&&<section aria-label="Recommendation map" className="relative min-w-0 lg:sticky lg:top-4 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-start">
      <GoogleMapsProvider><ExplorePlaceMap groups={groups} camera={camera.current} onCamera={mapSettled} onSelect={(group,button)=>{
        markerOrigin.current=button;
        setPreviewIndex(0);
        setSelectedGroup(group);
        setSheet("collapsed");
      }}/></GoogleMapsProvider>
      {areaSupported&&!mapError&&<button type="button"
        className="absolute left-3 top-3 rounded-full border bg-dashboard px-4 py-2 shadow-sm"
        disabled={listViewport===mapQuery.viewport} onClick={()=>setListViewport(mapQuery.viewport)}>
        {listViewport===mapQuery.viewport?"Searching this area":"Search this area"}
      </button>}
      {mapError&&<p role="alert">Couldn’t load map markers. <button className="underline" type="button"
        onClick={()=>setMapRetry(value=>value+1)}>Try again</button></p>}
      {mapTruncated&&<p role="status">Zoom in to see more mapped recommendations.</p>}
      {selectedGroup&&<section className="absolute inset-x-3 bottom-3 max-h-[40%] overflow-y-auto rounded-xl border bg-dashboard p-3 shadow-lg" aria-label="Mapped recommendations">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">{selectedGroup.targetIds.length===1?"Mapped recommendation":selectedGroup.targetIds.length+" mapped recommendations"}</h2>
          <button type="button" onClick={()=>{setSelectedGroup(undefined);markerOrigin.current?.focus();}}>Close</button>
        </div>
        {selectedGroup.items[previewIndex]&&<div className="flex flex-wrap items-center gap-2">
          <button type="button" className="min-h-11 underline" onClick={event=>
            openDetail(selectedGroup.items[previewIndex].targetId,event.currentTarget)}>
            {selectedGroup.items[previewIndex].title}
          </button>
          {selectedGroup.items.length>1&&<>
            <button type="button" className="min-h-11 rounded-lg border px-2" disabled={previewIndex===0}
              onClick={()=>setPreviewIndex(index=>index-1)}>Previous place</button>
            <p role="status">{previewIndex+1} of {selectedGroup.items.length}</p>
            <button type="button" className="min-h-11 rounded-lg border px-2"
              disabled={previewIndex===selectedGroup.items.length-1} onClick={()=>setPreviewIndex(index=>index+1)}>Next place</button>
          </>}
        </div>}
        {selectedGroup.targetIds.length>selectedGroup.items.length&&<p>Zoom in to see more results.</p>}
      </section>}
    </section>}
    <section aria-label="Explore results" className={"min-w-0 rounded-2xl border bg-dashboard p-4 lg:p-5"+
      (state.layout==="map"?" fixed inset-x-3 bottom-2 z-10 overflow-y-auto overscroll-contain shadow-xl lg:static lg:max-h-none lg:overflow-visible lg:shadow-none "+sheetHeights[sheet]:"")}>
    {state.layout==="map"&&<div className="sticky -top-4 z-10 -mx-4 -mt-4 flex min-h-14 items-center justify-between gap-2 rounded-t-2xl border-b bg-dashboard px-4 lg:hidden">
      <div className="flex min-h-11 flex-1 touch-none select-none items-center gap-2"
        onPointerDown={event=>{sheetDrag.current=event.clientY;event.currentTarget.setPointerCapture(event.pointerId);}}
        onPointerCancel={()=>{sheetDrag.current=null;}}
        onPointerUp={event=>{
          const start=sheetDrag.current;
          sheetDrag.current=null;
          if(start===null)return;
          const moved=event.clientY-start;
          if(moved<-28)setSheet(sheet==="collapsed"?"half":"expanded");
          if(moved>28)setSheet(sheet==="expanded"?"half":"collapsed");
        }}>
        <span aria-hidden="true" className="h-1 w-7 rounded-full bg-current opacity-30"/>
        <p className="font-semibold">{t("explore.results","Results")}</p>
      </div>
      <div className="flex gap-1">
        <button type="button" aria-label={t("explore.collapseResults","Show less of the results")}
          aria-controls="explore-result-body" disabled={sheet==="collapsed"} className="grid size-11 place-items-center rounded-xl border disabled:opacity-40"
          onClick={()=>setSheet(sheet==="expanded"?"half":"collapsed")}><ChevronDown aria-hidden="true"/></button>
        <button type="button" aria-label={t("explore.expandResults","Show more of the results")}
          aria-controls="explore-result-body" disabled={sheet==="expanded"} className="grid size-11 place-items-center rounded-xl border disabled:opacity-40"
          onClick={()=>setSheet(sheet==="collapsed"?"half":"expanded")}><ChevronUp aria-hidden="true"/></button>
      </div>
    </div>}
    <div id="explore-result-body" className={state.layout==="map"&&sheet==="collapsed"?"hidden lg:block":undefined}>
    {dateSelected?<ExploreDate key={dateTarget} targetId={dateTarget} returnTo={location.pathname+location.search}
      resume={location.state?.participation} context={location.state?.explore} hasSource={!!panel} onBack={backFromHostedDate}/>
    :panel?.mode==="lists"?<ExploreList key={JSON.stringify([panel,detailAuthor,state.search])} panel={panel}
      author={detailAuthor} search={state.search} nested={panels.length>1} confirmSave={confirmSave}
      onBack={backFromPanel} onOpen={(target,trigger)=>openPanel({target,mode:"items",source:panel.target,author:panel.author},trigger)}
      onPage={offset=>setPanels(current=>[...current.slice(0,-1),{...panel,offset}])}/>
    :panel?<ExploreDetail key={JSON.stringify([panel,detailAuthor])} target={panel.target} source={panel.source}
      author={detailAuthor} confirmSave={confirmSave} onBack={backFromPanel}
      onProfile={profile=>void openPublicProfile(profile,"filter")}
      onList={(target,author,trigger)=>openPanel({target,mode:"lists",author},trigger)} onDate={chooseHostedDate}/>:<>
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
    {listViewport&&areaSupported&&<p className="my-2 text-sm">
      Showing recommendations in the selected area.{" "}
      <button type="button" className="underline" onClick={()=>setListViewport(undefined)}>Search worldwide</button>
    </p>}
    {status==="ready"&&!total&&<div className="mt-4 space-y-2">
      <p>{t("explore.noResults","No recommendations match these filters.")}</p>
      {selectedProfile&&<button type="button" className="underline" onClick={()=>{
        setSelectedProfile(null);
        dispatch({type:"clearAuthor"});
      }}>{listViewport?"Explore everyone here":"Explore everyone’s recommendations"}</button>}
    </div>}
    <ul className="mt-5 grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,15rem),1fr))]">
      {items.map(item=>{
        const Icon=categoryIcon[item.category];
        return <li className="rounded-2xl border p-4" key={item.targetId}>
        <h2 className="font-semibold"><button type="button" id={"explore-result-"+item.targetId} className="text-left underline"
          onClick={event=>openDetail(item.targetId,event.currentTarget)}>{item.title}</button></h2>
        <div className="my-1 flex items-center gap-2">
          <Icon aria-hidden="true" className="size-4"/>
          <p className="capitalize">{t("explore.category."+item.category,item.category)}</p>
        </div>
        {!!item.facts?.length&&<p className="break-words text-sm text-dashboard-muted">{item.facts.join(" · ")}</p>}
        <p>{t("explore.recommendationCount","Recommended by {{count}}",{count:item.authorCount})}</p>
      </li>;})}
    </ul>
    {moreError&&<p role="alert" className="mt-4">{moreError}{" "}<button type="button" className="underline"
      onClick={()=>setRetry(value=>value+1)}>Reload results</button></p>}
    {nextCursor&&<button className="my-4 min-h-11 rounded-lg border px-4" type="button" disabled={loadingMore}
      onClick={()=>void loadMore()}>{loadingMore?"Loading…":"Load more results"}</button>}
    </>}
    </div>
    </section>
    </div>
  </main>;
}
