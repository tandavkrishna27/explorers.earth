import type {ExploreBounds,ExploreCategory} from "../../../../tunes/shared/phase1/explore";

export type ExploreState={
  categories:ExploreCategory[];
  author:string|null;
  search:string;
  draftSearch:string;
  area:string|null;
  viewport:ExploreBounds|null;
  listViewport:ExploreBounds|null;
  mode:"items"|"lists";
  layout:"map"|"list";
  selection:string[];
  preview:string|null;
  requestVersion:number;
};

export const initialExplore:ExploreState={
  categories:[],author:null,search:"",draftSearch:"",area:null,
  viewport:null,listViewport:null,mode:"items",layout:"map",selection:[],preview:null,requestVersion:0
};

type ExploreEvent=
  |{type:"draftSearch";value:string}
  |{type:"submitSearch"}
  |{type:"setAuthor";author:string}
  |{type:"clearAuthor"}
  |{type:"setCategories";categories:ExploreCategory[]}
  |{type:"setArea";area:string|null;viewport:ExploreBounds|null}
  |{type:"mapSettled";viewport:ExploreBounds}
  |{type:"searchThisArea"}
  |{type:"setMode";mode:ExploreState["mode"]}
  |{type:"setLayout";layout:ExploreState["layout"]}
  |{type:"preview";target:string|null}
  |{type:"open";target:string}
  |{type:"back"};

export function reduceExplore(state:ExploreState,event:ExploreEvent):ExploreState{
  const changed=(patch:Partial<ExploreState>):ExploreState=>({...state,...patch,requestVersion:state.requestVersion+1});
  switch(event.type){
    case "draftSearch":return {...state,draftSearch:event.value};
    case "submitSearch":return changed({search:state.draftSearch.trim(),preview:null});
    case "setAuthor":return changed({author:event.author,preview:null});
    case "clearAuthor":return changed({author:null,preview:null});
    case "setCategories":return changed({categories:[...new Set(event.categories)],preview:null});
    case "setArea":return changed({area:event.area,viewport:event.viewport,listViewport:event.viewport});
    case "mapSettled":return changed({viewport:event.viewport,...(!state.area&&{listViewport:event.viewport})});
    case "searchThisArea":return changed({area:null,listViewport:state.viewport});
    case "setMode":return changed({mode:event.mode,preview:null});
    case "setLayout":return {...state,layout:event.layout};
    case "preview":return {...state,preview:event.target};
    case "open":return {...state,preview:null,selection:state.selection[state.selection.length-1]===event.target
      ?state.selection:[...state.selection,event.target]};
    case "back":return {...state,preview:null,selection:state.selection.slice(0,-1)};
  }
}

export function acceptsExploreResponse(state:ExploreState,requestVersion:number){
  return state.requestVersion===requestVersion;
}
