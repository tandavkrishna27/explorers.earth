import {fireEvent,render,screen,waitFor,within} from "@testing-library/react";
import {MemoryRouter,Route,Routes,useNavigate} from "react-router-dom";
import {expect,it,vi} from "vitest";
import {request} from "../../Phase1/shareEntry";
import PublicTrips from "../PublicTrips";

vi.mock("../../Phase1/shareEntry",()=>({request:vi.fn()}));
vi.mock("react-i18next",()=>({useTranslation:()=>({
  t:(key:string,fallback:string|{defaultValue?:string})=>typeof fallback==="string"?fallback:fallback?.defaultValue??key,i18n:{resolvedLanguage:"en-US"},
})}));

it("re-reads earlier pages and restores the opened Trip card when going back",async()=>{
  const first={targetId:"bali",title:"Bali weekend",coverMediaId:null,startDate:null,endDate:null,destinationLabels:["Ubud"]};
  const later={...first,targetId:"coast",title:"Amed coast",destinationLabels:["Ubud","Amed"]};
  vi.mocked(request).mockReset().mockImplementation(async path=>path.includes("?after=")?
    {items:[later],next:null}:{items:[first],next:{after:"bali",day:null}});
  const scroll=vi.spyOn(window,"scrollTo").mockImplementation(()=>{});
  function Trip(){
    const navigate=useNavigate();
    return <button type="button" onClick={()=>navigate(-1)}>Back to listing</button>;
  }
  try{
    render(<MemoryRouter initialEntries={["/maya/trips"]}><Routes>
      <Route path="/:username/trips" element={<PublicTrips/>}/>
      <Route path="/:username/guides/trips/:targetId" element={<Trip/>}/>
    </Routes></MemoryRouter>);
    fireEvent.click(await screen.findByRole("button",{name:"Load more Trips"}));
    fireEvent.click(await screen.findByRole("link",{name:/Amed coast/}));
    fireEvent.click(await screen.findByRole("button",{name:"Back to listing"}));
    const restored=await screen.findByRole("link",{name:/Amed coast/});
    await waitFor(()=>expect(restored).toHaveFocus());
    expect(vi.mocked(request).mock.calls.map(([path])=>path)).toEqual([
      "public/trip-listings/maya","public/trip-listings/maya?after=bali",
      "public/trip-listings/maya","public/trip-listings/maya?after=bali",
    ]);
    expect(scroll).toHaveBeenCalledWith({top:0,behavior:"instant"});
  }finally{
    scroll.mockRestore();
  }
});

it("renders a saved pick outside the loading grid and keeps its link after a cover fails",async()=>{
  const publicCard={targetId:"bali",title:"Bali weekend",coverMediaId:null,startDate:null,endDate:null,destinationLabels:["Ubud"]};
  const pick={...publicCard,targetId:"coast",title:"Amed coast",coverMediaId:"trip-cover",destinationLabels:["Amed"]};
  vi.mocked(request).mockReset().mockResolvedValue({items:[publicCard],topPicks:[pick],next:null});
  render(<MemoryRouter initialEntries={["/maya/trips"]}><Routes>
    <Route path="/:username/trips" element={<PublicTrips/>}/>
  </Routes></MemoryRouter>);
  const hero=within(await screen.findByRole("region",{name:"Top Picks"}));
  const pickLink=hero.getByRole("link",{name:/Amed coast/});
  expect(pickLink).toHaveAttribute("href","/maya/guides/trips/coast");
  expect(pickLink).toHaveTextContent("Dates to be decided");
  const cover=pickLink.querySelector("img")!;
  expect(cover).toHaveAttribute("src","/api/explorers/v1/media/trip-cover/content");
  fireEvent.error(cover);
  expect(cover).not.toBeVisible();
  expect(pickLink).toBeVisible();
  expect(within(screen.getByRole("list",{name:"Public Trips"})).queryByText("Amed coast")).toBeNull();
});
