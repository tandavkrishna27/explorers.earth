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

it("restores Guide search, a location filter and card focus from a later page",async()=>{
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
    const search=await screen.findByRole("textbox",{name:"Search guides, cities"});
    expect(screen.getAllByRole("heading",{name:"Featured"}).length).toBeGreaterThan(0);
    expect(screen.queryByText(/^(Theme( Guide)?|Collection)$/i)).toBeNull();
    fireEvent.click(screen.getByRole("button",{name:"Load more guides"}));
    fireEvent.click(screen.getByRole("button",{name:"Filters"}));
    const collection=screen.getAllByRole("option",{name:"Collection",exact:true})[0];
    expect(collection).toHaveValue("Theme");
    const guideTypeFilter=collection.closest("select")!;
    const listing=screen.getByRole("list",{name:"Public Guides"});
    fireEvent.change(guideTypeFilter,{target:{value:"Theme"}});
    expect(within(listing).getByRole("link",{name:/Bali Ridge/})).toBeVisible();
    expect(within(listing).queryByRole("link",{name:/Bali Coast/})).toBeNull();
    fireEvent.change(guideTypeFilter,{target:{value:""}});
    fireEvent.click(screen.getByRole("button",{name:"Filters"}));
    fireEvent.change(search,{target:{value:"Bali"}});
    fireEvent.click(screen.getByRole("button",{name:"Amed",exact:true}));
    const link=()=>within(screen.getByRole("list",{name:"Public Guides"})).getByRole("link",{name:/Bali Coast/});
    fireEvent.click(link());
    expect(trackClick).toHaveBeenCalledWith("guide-card",expect.objectContaining({listId:"coast"}));
    fireEvent.click(screen.getByRole("button",{name:"Browser back"}));
    expect(screen.getByRole("textbox",{name:"Search guides, cities"})).toHaveValue("Bali");
    await waitFor(()=>expect(link()).toHaveFocus());
    expect(screen.queryByRole("link",{name:/Bali Ridge/})).not.toBeInTheDocument();
    expect(scroll).toHaveBeenCalledWith({top:0,behavior:"instant"});
  }finally{
    scroll.mockRestore();
    vi.unstubAllGlobals();
  }
});
