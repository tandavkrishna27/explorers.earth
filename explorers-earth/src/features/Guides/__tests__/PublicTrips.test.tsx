import {fireEvent,render,screen,waitFor} from "@testing-library/react";
import {MemoryRouter,Route,Routes,useNavigate} from "react-router-dom";
import {expect,it,vi} from "vitest";
import {request} from "../../Phase1/shareEntry";
import PublicTrips from "../PublicTrips";

vi.mock("../../Phase1/shareEntry",()=>({request:vi.fn()}));
vi.mock("react-i18next",()=>({useTranslation:()=>({
  t:(_key:string,fallback:string)=>fallback,i18n:{resolvedLanguage:"en-US"},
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
