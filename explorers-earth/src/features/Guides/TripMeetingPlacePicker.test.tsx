import {fireEvent,render,screen} from "@testing-library/react";
import {expect,it,vi} from "vitest";
vi.mock("./GuideEditor/GooglePlaceResults",()=>({useGooglePlaceResults:(query:string)=>query==="Marine lookout"?
 [{placeId:"provider-marine",name:"Marine lookout",formattedAddress:"West coast",lat:12.5,lng:74.2,types:["viewpoint"]}]:[]}));
import TripMeetingPlacePicker from "./TripMeetingPlacePicker";

it("keeps searched place selection in draft callbacks and validates local coordinate fallback",()=>{
 const onChange=vi.fn(),onPick=vi.fn();
 const view=render(<TripMeetingPlacePicker value="" onChange={onChange} onPick={onPick}/>);
 fireEvent.change(screen.getByLabelText("Meeting place name or coordinates"),{target:{value:"Marine lookout"}});
 expect(onPick).not.toHaveBeenCalled();
 view.rerender(<TripMeetingPlacePicker value="Marine lookout" onChange={onChange} onPick={onPick}/>);
 fireEvent.click(screen.getByRole("button",{name:/Marine lookout/}));
 expect(onPick).toHaveBeenCalledWith({name:"Marine lookout",latitude:12.5,longitude:74.2});
 view.rerender(<TripMeetingPlacePicker value="90, 180" onChange={onChange} onPick={onPick}/>);
 fireEvent.click(screen.getByRole("button",{name:"Use coordinates"}));
 expect(onPick).toHaveBeenLastCalledWith({name:"90, 180",latitude:90,longitude:180});
 view.rerender(<TripMeetingPlacePicker value="90.01, 180" onChange={onChange} onPick={onPick}/>);
 expect(screen.queryByRole("button",{name:"Use coordinates"})).toBeNull();
 view.rerender(<TripMeetingPlacePicker value="12.1," onChange={onChange} onPick={onPick}/>);
 expect(screen.queryByRole("button",{name:"Use coordinates"})).toBeNull();
});
