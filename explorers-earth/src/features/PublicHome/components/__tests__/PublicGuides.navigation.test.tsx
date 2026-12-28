import {fireEvent,render,screen,waitFor,within} from "@testing-library/react";
import {MemoryRouter,Route,Routes,useNavigate} from "react-router-dom";
import {HelmetProvider} from "react-helmet-async";
import {expect,it,vi} from "vitest";
import PublicGuides from "../PublicGuides";
import {PublicHeaderDescriptorProvider} from "../PublicHeaderDescriptorContext";

const trackClick=vi.hoisted(()=>vi.fn());
vi.mock("../../../../services/analyticsService",()=>({useTrackAnalytics:()=>({trackClick})}));
vi.mock("../../api/usePublicProfileShell",()=>({usePublicProfileShell:()=>({
  data:{username:"maya",Account_Name:"Maya",public_guides:"Yes"},loading:false,
})}));
vi.mock("../../api/usePublicRecommendationCategory",async()=>{
  const {useState}=await import("react");
  const first={documentId:"ridge",slug:"ridge",Title:"Bali Ridge",Guide_Type:"Theme",is_pinned:true,Place_Details:{Place_Name:"Ubud"}};
  const second={documentId:"coast",slug:"coast",Title:"Bali Coast",Guide_Type:"Itinerary",Number_Of_Days:2,Place_Details:{Place_Name:"Amed"}};
  return {usePublicRecommendationCategory:()=>{
    const [allLoaded,setAllLoaded]=useState(false);
    return {
      data:{guides:allLoaded?[first,second]:[first]},loading:false,hasMore:!allLoaded,
      loadMore:async()=>setAllLoaded(true),
    };
  }};
});

it("opens Top Picks and restores exact Guide links from the hero and paginated listing",async()=>{
  const scroll=vi.spyOn(window,"scrollTo").mockImplementation(()=>{});
  vi.stubGlobal("IntersectionObserver",undefined);
  function Reader(){
    const navigate=useNavigate();
    return <button onClick={()=>navigate(-1)}>Browser back</button>;
  }
  try{
    render(<HelmetProvider><MemoryRouter initialEntries={["/maya/guides"]}>
      <PublicHeaderDescriptorProvider username="maya" profileName="Maya">
        <Routes>
          <Route path="/:username/guides" element={<PublicGuides/>}/>
          <Route path="/:username/guides/:slug" element={<Reader/>}/>
        </Routes>
      </PublicHeaderDescriptorProvider>
    </MemoryRouter></HelmetProvider>);
    const hero=await screen.findByRole("region",{name:"Top Picks"});
    expect(within(hero).getByRole("heading",{name:"Bali Ridge"})).toBeVisible();
    expect(within(hero).queryByText(/\b(Theme|Collection)\b|\b\d+ days\b/i)).toBeNull();
    expect(screen.queryByRole("textbox",{name:"Search guides, cities"})).toBeNull();
    expect(screen.queryByRole("button",{name:"Filters"})).toBeNull();
    const pick=()=>within(screen.getByRole("region",{name:"Top Picks"})).getByRole("link",{name:/Bali Ridge/});
    fireEvent.click(pick());
    fireEvent.click(screen.getByRole("button",{name:"Browser back"}));
    await waitFor(()=>expect(pick()).toHaveFocus());

    fireEvent.click(screen.getByRole("button",{name:"Load more guides"}));
    const link=()=>within(screen.getByRole("list",{name:"Public Guides"})).getByRole("link",{name:/Bali Coast/});
    fireEvent.click(link());
    expect(trackClick).toHaveBeenCalledWith("guide-card",expect.objectContaining({listId:"coast"}));
    fireEvent.click(screen.getByRole("button",{name:"Browser back"}));
    await waitFor(()=>expect(link()).toHaveFocus());
    expect(within(screen.getByRole("list",{name:"Public Guides"})).getByRole("link",{name:/Bali Ridge/})).toBeVisible();
    expect(scroll).toHaveBeenCalledWith({top:0,behavior:"instant"});
  }finally{
    scroll.mockRestore();
    vi.unstubAllGlobals();
  }
});
