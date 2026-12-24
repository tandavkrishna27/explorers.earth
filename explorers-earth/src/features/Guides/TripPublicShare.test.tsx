import {fireEvent,render,screen,waitFor} from "@testing-library/react";
import {expect,it,vi} from "vitest";
vi.mock("qrcode.react",()=>({QRCodeSVG:({value}:{value:string})=><svg data-testid="trip-qr" data-value={value}/> }));
import TripPublicShare from "./TripPublicShare";

it("copies the same canonical public Trip URL encoded by its QR",async()=>{
 const url="https://explorers.earth/host/guides/trips/trip-id",writeText=vi.fn(async()=>{});
 Object.defineProperty(navigator,"clipboard",{configurable:true,value:{writeText}});
 render(<TripPublicShare url={url}/>);
 expect(screen.getByRole("link",{name:"Open public Trip"})).toHaveAttribute("href",url);
 expect(screen.getByTestId("trip-qr")).toHaveAttribute("data-value",url);
 fireEvent.click(screen.getByRole("button",{name:"Copy link"}));
 await waitFor(()=>expect(writeText).toHaveBeenCalledWith(url));
});
