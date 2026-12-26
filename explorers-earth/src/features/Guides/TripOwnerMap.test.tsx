import {fireEvent,render,screen,within} from "@testing-library/react";
import {describe,expect,it,vi} from "vitest";
import TripOwnerMap from "./TripOwnerMap";

vi.mock("@vis.gl/react-google-maps",()=>({
  Map:(props:any)=><div role="region" aria-label={props["aria-label"]}>{props.children}</div>,
  AdvancedMarker:(props:any)=><button type="button" aria-label={"Map stop: "+props.title} onClick={props.onClick}/> ,
  Pin:()=>null,useMap:()=>null,
}));
vi.mock("../../components/GoogleMapsProvider",()=>({GoogleMapsProvider:({children}:any)=>children}));
const mapState=vi.hoisted(()=>({usable:true}));
vi.mock("../PublicHome/components/useMapsUsable",()=>({useMapsUsable:()=>mapState.usable}));

const stops=[
  {dayId:"day-one",dayTitle:"Arrival",dayOrder:0,localId:"stop-one",name:"Harbor",lat:12.9,lng:77.6,tips:"East gate"},
  {dayId:"day-two",dayTitle:"Return",dayOrder:1,localId:"stop-two",name:"Harbor",lat:12.9,lng:77.6,tips:null},
];

describe("TripOwnerMap",()=>{
  it("keeps repeated visits individually selectable and returns the selected visit to Plan",()=>{
    const onViewInPlan=vi.fn();
    render(<TripOwnerMap stops={stops} onViewInPlan={onViewInPlan} hasMore={false} loadingMore={false} onLoadMore={vi.fn()} loadError={false}/>);
    expect(screen.getByRole("region",{name:"Trip map"})).toBeTruthy();
    expect(screen.queryByRole("list",{name:"Mapped Trip stops"})).toBeNull();
    fireEvent.click(within(screen.getByRole("region",{name:"Trip map"})).getByRole("button",{name:"Show stop list"}));
    expect(screen.getByRole("list",{name:"Mapped Trip stops"})).toBeVisible();
    fireEvent.click(screen.getByRole("button",{name:"Map stop: 2 visits at this location"}));
    fireEvent.click(within(screen.getByRole("region",{name:"Visits at this map point"})).getByRole("button",{name:"Return · Harbor"}));
    expect(screen.getByRole("heading",{name:"Harbor"})).toBeTruthy();
    expect(screen.getByText("Return · 12.9, 77.6")).toBeTruthy();
    fireEvent.click(screen.getByRole("button",{name:"View in Plan"}));
    expect(onViewInPlan).toHaveBeenCalledWith("day-two","stop-two");
  });
  it("offers a visible stop fallback and supports changing the day when the renderer is unavailable",()=>{
    mapState.usable=false;
    try{
      const onViewInPlan=vi.fn();
      render(<TripOwnerMap stops={stops} onViewInPlan={onViewInPlan} hasMore={false} loadingMore={false} onLoadMore={vi.fn()} loadError={false}/>);
      expect(screen.getByRole("status")).toHaveTextContent("Map unavailable");
      fireEvent.change(screen.getByRole("combobox",{name:"Filter map by day"}),{target:{value:"day-two"}});
      const list=screen.getByRole("list",{name:"Mapped Trip stops"});
      expect(within(list).queryByRole("button",{name:"Arrival · Harbor"})).toBeNull();
      const stop=within(list).getByRole("button",{name:"Return · Harbor"});
      fireEvent.click(stop);
      const heading=screen.getByRole("heading",{name:"Harbor"});
      expect(heading).toHaveFocus();
      fireEvent.keyDown(heading,{key:"Escape"});
      expect(stop).toHaveFocus();
      expect(screen.queryByRole("region",{name:"Selected map stop"})).toBeNull();
      fireEvent.click(stop);
      fireEvent.click(screen.getByRole("button",{name:"View in Plan"}));
      expect(onViewInPlan).toHaveBeenCalledWith("day-two","stop-two");
    }finally{mapState.usable=true;}
  });
  it("offers a bounded page continuation when more Trip days remain",()=>{
    const onLoadMore=vi.fn();
    render(<TripOwnerMap stops={stops} onViewInPlan={vi.fn()} hasMore loadingMore={false} onLoadMore={onLoadMore} loadError={false}/>);
    fireEvent.click(screen.getByRole("button",{name:"Load more stops"}));
    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });
});
