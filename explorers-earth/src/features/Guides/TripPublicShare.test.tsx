import {fireEvent,render,screen,waitFor} from "@testing-library/react";
import {beforeEach,expect,it,vi} from "vitest";
import {exportElementPng,savePng} from "../../utils/exportElementPng";
vi.mock("qrcode.react",()=>({QRCodeSVG:({value}:{value:string})=><svg data-testid="trip-qr" data-value={value}/> }));
vi.mock("../../utils/exportElementPng",()=>({exportElementPng:vi.fn(),savePng:vi.fn()}));
import TripPublicShare from "./TripPublicShare";

const url="https://explorers.earth/host/guides/trips/trip-id";
const png="data:image/png;base64,qr";
beforeEach(()=>vi.resetAllMocks());

it("shows, opens and copies the exact canonical URL encoded in the downloaded QR",async()=>{
 const writeText=vi.fn(async()=>{});
 Object.defineProperty(navigator,"clipboard",{configurable:true,value:{writeText}});
 vi.mocked(exportElementPng).mockResolvedValue(png);
 render(<TripPublicShare url={url}/>);
 const address=screen.getByRole("textbox",{name:"Trip URL"});
 expect(address).toHaveValue(url);
 expect(address).toHaveAttribute("readonly");
 const open=screen.getByRole("link",{name:"Open public Trip"});
 expect(open).toHaveAttribute("href",url);
 const qr=screen.getByTestId("trip-qr");
 expect(qr).toHaveAttribute("data-value",url);
 expect(open.parentElement).toContainElement(qr);

 fireEvent.click(screen.getByRole("button",{name:"Copy link"}));
 await waitFor(()=>expect(writeText).toHaveBeenCalledWith(url));
 fireEvent.click(screen.getByRole("button",{name:"Download QR"}));
 await waitFor(()=>expect(savePng).toHaveBeenCalledExactlyOnceWith(png,"trip-qr.png"));
 expect(exportElementPng).toHaveBeenCalledExactlyOnceWith(qr.parentElement,{});
});

it("shows an export error and allows a retry with the same displayed QR",async()=>{
 vi.mocked(exportElementPng).mockRejectedValueOnce(new Error("Export failed")).mockResolvedValueOnce(png);
 render(<TripPublicShare url={url}/>);
 const download=screen.getByRole("button",{name:"Download QR"});
 fireEvent.click(download);
 expect(await screen.findByRole("status")).toHaveTextContent("Couldn’t download the QR code");
 expect(savePng).not.toHaveBeenCalled();
 fireEvent.click(download);
 await waitFor(()=>expect(savePng).toHaveBeenCalledExactlyOnceWith(png,"trip-qr.png"));
 expect(vi.mocked(exportElementPng).mock.calls[0]).toEqual(vi.mocked(exportElementPng).mock.calls[1]);
});
