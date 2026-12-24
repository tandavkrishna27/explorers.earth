import { describe, expect, it, vi, onTestFinished } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (k: string, d?: string) => d ?? k }) }));
const exportElementPng = vi.hoisted(() => vi.fn().mockResolvedValue("data:image/png;base64,AA"));
const savePng = vi.hoisted(() => vi.fn());
vi.mock("../../../../utils/exportElementPng", () => ({ exportElementPng, savePng }));
vi.mock("qrcode.react",()=>({QRCodeSVG:({value}:{value:string})=><svg data-testid="share-qr" data-value={value}/> }));
import ShareTab from "../ShareTab";
import { adapterFixture, mockDisabledAccess } from "./adapterFixture";
import useAuthStore from "../../../../store/store";

function mockAccess(audience:"public"|"invited"|"private",published:boolean,publiclyVisible:boolean){
  const prior=useAuthStore.getState();
  const targetId="11111111-1111-4111-8111-111111111111",ownerId="22222222-2222-4222-8222-222222222222";
  useAuthStore.setState({accountId:ownerId,isAuthenticated:true});
  const read=vi.spyOn(globalThis,"fetch").mockResolvedValueOnce(Response.json({targetId,collectionId:targetId,ownerId,revision:4,audience,published,publiclyVisible,sharingEnabled:true,connections:[]}));
  onTestFinished(()=>{read.mockRestore();useAuthStore.setState(prior);});
  return targetId;
}

describe("ShareTab", () => {
  it("copies the public link", async () => {
    mockDisabledAccess("list_1");
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(<ShareTab adapter={adapterFixture({ status: "public" })} />);
    fireEvent.click(await screen.findByRole("button", { name: "Copy link" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("https://explorers.earth/smoketest1021/movies/comfort-movies"));
  });

  it("downloads the QR card at full size", async () => {
    mockDisabledAccess("list_1");
    render(<ShareTab adapter={adapterFixture({ status: "public" })} />);
    fireEvent.click(await screen.findByRole("button", { name: "Download QR" }));
    await waitFor(() => expect(exportElementPng).toHaveBeenCalledWith(screen.getByTestId("list-qr-card"), {}));
    await waitFor(() => expect(savePng).toHaveBeenCalledWith("data:image/png;base64,AA", "comfort-movies-qr.png"));
  });

  it("a draft list explains that the link works after publishing", async () => {
    mockDisabledAccess("list_1");
    render(<ShareTab adapter={adapterFixture({ status: "draft" })} />);
    expect(await screen.findByText("Publish this list to share it. Only you can see drafts.")).toBeInTheDocument();
    expect(screen.queryByTestId("list-qr-card")).toBeNull();
    expect(screen.queryByRole("button", { name: "Download QR" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Copy link" })).toBeNull();
    expect(screen.queryByLabelText("List link")).toBeNull();
  });

  it("hides the general canonical URL and QR for an invited-only published collection",async()=>{
    const targetId=mockAccess("invited",true,false);
    render(<ShareTab adapter={adapterFixture({status:"public",list:{id:targetId,title:"Comfort movies",description:null,slug:"comfort-movies",coverUrl:null,status:"public",itemCount:3,publicUrl:"https://explorers.earth/smoke/movies/comfort-movies"}})}/>);
    expect(await screen.findByText(/no public link/i)).toBeVisible();
    expect(screen.queryByLabelText("List link")).toBeNull();
    expect(screen.queryByRole("button",{name:"Copy link"})).toBeNull();
    expect(screen.queryByTestId("share-qr")).toBeNull();
  });

  it("uses the issued restricted URL for a link-only Guide without exposing its canonical URL",async()=>{
    const targetId=mockAccess("link",true,false),authorizedUrl=`${location.origin}/recommendations/access/${targetId}#${"b".repeat(43)}`;
    const read=vi.spyOn(globalThis,"fetch").mockResolvedValueOnce(Response.json({url:authorizedUrl}));
    onTestFinished(()=>read.mockRestore());
    const writeText=vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator,"clipboard",{value:{writeText},configurable:true});
    render(<ShareTab adapter={adapterFixture({status:"public",list:{id:targetId,title:"Coast",description:null,slug:"coast",coverUrl:null,status:"public",itemCount:3,publicUrl:"https://explorers.earth/smoke/guides/coast"}})}/>);
    fireEvent.click(await screen.findByRole("button",{name:"Get link"}));
    expect(await screen.findByLabelText("Restricted link")).toHaveValue(authorizedUrl);
    expect(screen.getByTestId("share-qr")).toHaveAttribute("data-value",authorizedUrl);
    expect(screen.queryByLabelText("List link")).toBeNull();
    fireEvent.click(screen.getByRole("button",{name:"Copy link"}));
    await waitFor(()=>expect(writeText).toHaveBeenCalledWith(authorizedUrl));
  });

  it("uses the same canonical public URL for Copy and QR only when visibility permits it",async()=>{
    const targetId=mockAccess("public",true,true),publicUrl="https://explorers.earth/smoke/guides/coast";
    render(<ShareTab adapter={adapterFixture({status:"public",list:{id:targetId,title:"Coast",description:null,slug:"coast",coverUrl:null,status:"public",itemCount:3,publicUrl}})}/>);
    expect(await screen.findByRole("button",{name:"Copy link"})).toBeEnabled();
    expect(screen.getByLabelText("List link")).toHaveValue(publicUrl);
    expect(screen.getByTestId("share-qr")).toHaveAttribute("data-value",publicUrl);
  });

  it("leaves the private-sharing placeholder out of published lists", async () => {
    mockDisabledAccess("list_1");
    render(<ShareTab adapter={adapterFixture({ status: "public" })} />);
    await screen.findByRole("button", {name:"Copy link"});
    expect(screen.queryByText(/Private sharing/)).toBeNull();
  });

  it("renders nothing without a list", () => {
    const { container } = render(<ShareTab adapter={adapterFixture({ list: null })} />);
    expect(container).toBeEmptyDOMElement();
  });
});
